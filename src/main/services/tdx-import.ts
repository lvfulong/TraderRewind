import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { WebContents } from 'electron'
import { IPC } from '@shared/constants/ipc'
import type { DbImportResult, TdxProgress } from '@shared/types/download'

let active: { owner: number; stop: Int32Array } | undefined

export function tdxBusy(): boolean {
  return !!active
}

export function cancelTdx(owner: number): void {
  if (active?.owner === owner) Atomics.store(active.stop, 0, 1)
}

export async function importTdx(files: string[], path: string, sender: WebContents): Promise<DbImportResult> {
  if (active) return { ok: false, error: '已有通达信导入任务' }
  const stop = new Int32Array(new SharedArrayBuffer(4))
  active = { owner: sender.id, stop }
  const cancel = (): void => { Atomics.store(stop, 0, 1) }
  sender.once('destroyed', cancel)
  try {
    return await new Promise<DbImportResult>((resolve, reject) => {
      const worker = new Worker(join(__dirname, 'tdx-import.worker.js'), {
        workerData: { files, path, stop }
      })
      worker.on('message', (msg: { progress: TdxProgress } | { result: DbImportResult }) => {
        if ('result' in msg) resolve(msg.result)
        else if (!sender.isDestroyed()) sender.send(IPC.TDX_PROGRESS, msg.progress)
      })
      worker.once('error', reject)
      worker.once('exit', (code) => reject(new Error(`通达信导入线程提前退出 (${code})`)))
    })
  } finally {
    sender.removeListener('destroyed', cancel)
    active = undefined
  }
}
