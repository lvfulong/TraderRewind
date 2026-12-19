import { open } from 'node:fs/promises'
import { basename } from 'node:path'
import type { SaveBarsParams } from '../db/bar-writer'

const RECORD_SIZE = 32
const MAX_BYTES = 64 * 1024 * 1024
const prefixes = {
  sh: /^(600|601|603|605|688|689)/,
  sz: /^(000|001|002|003|300|301|302)/,
  bj: /^(43|83|87|88|92)/
}

/** vipdoc 个股行情。分钟线用区间结束时间，回放引擎用区间开始时间。 */
export function parseTdx(file: string, data: Buffer, checkCanceled?: () => void): SaveBarsParams {
  const name = basename(file)
  const match = /^(sh|sz|bj)(\d{6})\.(day|lc1|lc5)$/.exec(name.toLowerCase())
  if (!match) throw new Error('请保留通达信原始文件名，例如 sh600000.day')
  const [, market, code, ext] = match
  if (!prefixes[market as keyof typeof prefixes].test(code)) {
    throw new Error('只支持沪深北 A 股个股')
  }
  if (!data.length || data.length % RECORD_SIZE) throw new Error('文件为空或记录不完整')
  const minutes = ext === 'day' ? 0 : ext === 'lc1' ? 1 : 5
  // 不同版本的分钟文件有浮点元和整数分两种编码。整份文件保持同一编码。
  const floats = minutes > 0 && data.readUInt32LE(4) >= 0x3a800000
  const price = (offset: number): number =>
    floats ? Math.round(data.readFloatLE(offset) * 100) / 100 : data.readUInt32LE(offset) / 100
  const bars: SaveBarsParams['bars'] = []
  for (let i = 0; i < data.length; i += RECORD_SIZE) {
    if (i % (4096 * RECORD_SIZE) === 0) checkCanceled?.()
    const date = minutes ? data.readUInt16LE(i) : data.readUInt32LE(i)
    const year = minutes ? 2004 + (date >> 11) : Math.floor(date / 10000)
    const md = minutes ? date & 2047 : date % 10000
    const month = Math.floor(md / 100)
    const day = md % 100
    const end = minutes ? data.readUInt16LE(i + 2) : 570
    const utc = new Date(Date.UTC(year, month - 1, day))
    if (year < 1990 || year > 2100 || utc.getUTCFullYear() !== year ||
        utc.getUTCMonth() !== month - 1 || utc.getUTCDate() !== day ||
        (minutes && (end % minutes || !((end > 570 && end <= 690) || (end > 780 && end <= 900))))) {
      throw new Error(`第 ${bars.length + 1} 条日期或交易时间无效`)
    }
    // 日线以北京时间开盘时刻标记，分钟线先减去周期再转 UTC 秒。
    const time = utc.getTime() / 1000 + (end - minutes - 480) * 60
    if (bars.length && time <= bars[bars.length - 1].time) {
      throw new Error(`第 ${bars.length + 1} 条时间重复或倒序`)
    }
    const open = price(i + 4)
    const high = price(i + 8)
    const low = price(i + 12)
    const close = price(i + 16)
    if (!(low > 0 && high < 1_000_000 && low <= Math.min(open, close) && high >= Math.max(open, close))) {
      throw new Error(`第 ${bars.length + 1} 条价格无效`)
    }
    bars.push({ time, open, high, low, close, volume: data.readUInt32LE(i + 24) })
  }
  return {
    name, symbol: market.toUpperCase() + code, market: 'cn_stock', source: 'tdx',
    timeframe: minutes === 0 ? 'D1' : minutes === 1 ? 'M1' : 'M5',
    timezone: 'UTC+8', pointSize: 0.01, bars
  }
}

export async function readTdx(file: string, checkCanceled?: () => void): Promise<SaveBarsParams> {
  const handle = await open(file, 'r')
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('请选择不超过 64 MB 的行情文件')
    return parseTdx(file, await handle.readFile(), checkCanceled)
  } finally {
    await handle.close()
  }
}
