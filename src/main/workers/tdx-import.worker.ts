import { parentPort, workerData } from 'node:worker_threads'
import { basename } from 'node:path'
import Database from 'better-sqlite3'
import { mergeBars } from '../db/bar-writer'
import { readTdx } from '../services/tdx'
import type { DbImportResult } from '@shared/types/download'

const { files, path, stop }: { files: string[]; path: string; stop: Int32Array } = workerData
const canceled = new Error('已取消')
function checkCanceled(): void {
  if (Atomics.load(stop, 0)) throw canceled
}

async function run(): Promise<DbImportResult> {
  const db = new Database(path, { fileMustExist: true })
  const errors: string[] = []
  let added = 0
  let merged = 0
  let bars = 0
  let stopped = false
  try {
    for (const [i, file] of files.entries()) {
      const progress = (percent: number): void => {
        checkCanceled()
        parentPort!.postMessage({ progress: { file: basename(file), index: i + 1, total: files.length, percent } })
      }
      try {
        progress(0)
        const data = await readTdx(file, checkCanceled)
        const result = mergeBars(data, db, (n) => progress(Math.floor(100 * n / data.bars.length)))
        if (result.merged) merged++
        else added++
        bars += data.bars.length
      } catch (e) {
        if (e === canceled) {
          stopped = true
          break
        }
        errors.push(`${basename(file)}：${e instanceof Error ? e.message : String(e)}`)
      }
    }
  } finally {
    db.close()
  }
  const error = errors.slice(0, 5).join('；') + (errors.length > 5 ? `…共 ${errors.length} 个失败` : '')
  return { ok: !errors.length && !stopped, stopped, files: files.length, added, merged, bars, error }
}

void run().then((result) => parentPort!.postMessage({ result }))
