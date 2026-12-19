import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

function readObject(file: string): string | undefined {
  if (!existsSync(file)) return
  const text = readFileSync(file, 'utf8')
  try {
    const value = JSON.parse(text)
    if (value && typeof value === 'object' && !Array.isArray(value)) return text
  } catch { /* A truncated file must never replace the backup. */ }
}

function replaceFile(file: string, text: string): void {
  const temp = file + '.' + randomUUID() + '.tmp'
  const fd = openSync(temp, 'wx')
  try {
    try {
      writeFileSync(fd, text, 'utf8')
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    if (readFileSync(temp, 'utf8') !== text) throw Error('设置文件写入校验失败')
    renameSync(temp, file)
  } finally {
    rmSync(temp, { force: true })
  }
}

export function readSettingsFile(file: string): object | undefined {
  const primary = readObject(file)
  if (primary) return JSON.parse(primary)
  const backup = readObject(file + '.bak')
  if (backup) {
    try { replaceFile(file, backup) }
    catch (error) { console.warn('无法写回设置备份', error) }
    return JSON.parse(backup)
  }
}

export function writeSettingsFile(file: string, settings: object): void {
  const text = JSON.stringify(settings, null, 2)
  mkdirSync(dirname(file), { recursive: true })
  const previous = readObject(file)
  if (previous) replaceFile(file + '.bak', previous)
  else if (!existsSync(file + '.bak')) replaceFile(file + '.bak', text)
  replaceFile(file, text)
}
