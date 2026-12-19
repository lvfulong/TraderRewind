import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { parseTdx } from '../src/main/services/tdx'
import { mergeBars } from '../src/main/db/bar-writer'
import { runMarketMigrations } from '../src/main/db/schema'
import { useTrainingStore } from '../src/renderer/src/stores/training-store'
import {
  aggregateBars, nextStockTime, partialBucketBar, stockBucketEnd, supportsStockTf
} from '../src/shared/utils/timeframe'

function record(end = 0, float = false) {
  const data = Buffer.alloc(32)
  if (end) {
    data.writeUInt16LE((2024 - 2004) * 2048 + 229)
    data.writeUInt16LE(end, 2)
  } else data.writeUInt32LE(20240229)
  for (const [i, cents] of [1021, 1100, 950, 1033].entries()) {
    if (float) data.writeFloatLE(cents / 100, 4 + i * 4)
    else data.writeUInt32LE(cents, 4 + i * 4)
  }
  data.writeFloatLE(8000, 20)
  data.writeUInt32LE(789, 24)
  return data
}

const day = parseTdx('SH600000.DAY', record())
assert.equal(parseTdx('sz302132.day', record()).symbol, 'SZ302132')
const m1 = parseTdx('sz000001.lc1', record(571, true))
const m5 = parseTdx('bj920001.lc5', Buffer.concat([record(690), record(785)]))
assert.deepEqual([day.timeframe, m1.timeframe, m5.timeframe], ['D1', 'M1', 'M5'])
assert.deepEqual(day.bars, m1.bars)
assert.deepEqual(m1.bars[0], {
  time: Date.parse('2024-02-29T09:30:00+08:00') / 1000,
  open: 10.21, high: 11, low: 9.5, close: 10.33, volume: 789
})
assert.equal(m5.bars[1].time - m5.bars[0].time, 95 * 60)
assert.throws(() => parseTdx('sh510300.day', record()))
assert.throws(() => parseTdx('sh600000.day', record().subarray(1)))
assert.throws(() => parseTdx('sz000001.lc1', record(720)))
assert.throws(() => parseTdx('sz000001.lc1', Buffer.concat([record(571), record(571)])))
const bad = record()
bad.writeUInt32LE(20240230)
assert.throws(() => parseTdx('sh600000.day', bad))

const minuteData = Buffer.concat(Array.from({ length: 240 }, (_, i) => {
  const bar = record(i < 120 ? 571 + i : 781 + i - 120, true)
  bar.writeFloatLE(10 + i / 100, 8)
  bar.writeFloatLE(10 + i / 100, 16)
  bar.writeFloatLE(10, 4)
  return bar
}))
const raw = parseTdx('sz302132.lc1', minuteData).bars
const hours = aggregateBars(raw, 'H1', true)
assert.deepEqual(hours.map(b => b.time), [0, 60, 120, 180].map(i => raw[i].time))
assert.deepEqual(hours.map(b => b.close), [10.59, 11.19, 11.79, 12.39])
assert.equal(aggregateBars(raw, 'H1').length, 5) // 非 A 股仍以整点为起点
assert.deepEqual(aggregateBars(raw, 'H4', true), aggregateBars(raw, 'D1', true))
assert.equal(aggregateBars(raw, 'H4', true).length, 1)
assert.equal(stockBucketEnd(raw, hours[1].time, 'H1'), raw[119].time)
assert.equal(nextStockTime(raw, raw[119].time, 'M1'), raw[120].time)
assert.equal(nextStockTime(raw, raw[119].time, 'H1'), raw[179].time)
assert.equal(nextStockTime(raw, raw[3].time, 'M5'), raw[4].time)
assert.equal(nextStockTime(raw, raw[239].time, 'M1'), raw[239].time)
const nextDay = { ...raw[0], time: raw[0].time + 4 * 86400 }
assert.equal(nextStockTime([...raw, nextDay], raw[239].time, 'M1'), nextDay.time)
assert.equal(partialBucketBar(raw, 'H4', raw[119].time, true)?.high, 11.19)
assert.equal(partialBucketBar(raw, 'H1', raw[119].time, true), null)
assert.deepEqual(partialBucketBar(raw, 'H1', raw[127].time, true),
  aggregateBars(raw.slice(120, 128), 'H1', true)[0])
assert.equal(supportsStockTf('D1', 'M5'), false)
assert.equal(supportsStockTf('D1', 'H4'), false)
assert.equal(supportsStockTf('D1', 'W1'), true)
assert.equal(supportsStockTf('M5', 'M1'), false)
assert.equal(supportsStockTf('M5', 'C7'), false)
assert.equal(supportsStockTf('M5', 'C10'), true)
assert.equal(supportsStockTf(undefined, 'M1'), true)
const db = new Database(':memory:')
runMarketMigrations(db)
for (const data of [day, m1, m5]) assert.equal(mergeBars(data, db).merged, false)
day.bars[0].close = 10.22
const result = mergeBars(day, db)
assert.equal(result.merged, true)
assert.deepEqual(db.prepare('SELECT count(*) AS n, close FROM candles WHERE dataset_id = ?').get(result.datasetId),
  { n: 1, close: 10.22 })
assert.deepEqual(db.prepare('SELECT name FROM groups').all(), [{ name: '通达信 A 股' }])
assert.throws(() => mergeBars({ ...day, symbol: 'SH600001', bars: [{ ...day.bars[0], close: NaN }] }, db))
assert.deepEqual(db.prepare('SELECT count(*) AS n FROM datasets').get(), { n: 3 })
assert.throws(() => mergeBars(m1, db, (n) => {
  if (n > 0) throw new Error('test cancel')
}), /test cancel/)
assert.throws(() => mergeBars({ ...day, symbol: 'SZ302132' }, db, (n) => {
  if (n > 0) throw new Error('test cancel')
}), /test cancel/)
assert.deepEqual(db.prepare('SELECT count(*) AS n FROM datasets').get(), { n: 3 })
db.close()

async function checkReplay() {
  const store = useTrainingStore
  const get = store.getState
  store.setState({ prefsLoaded: true, persistSoon() {}, persistState() {} })
  let base = 'M1'
  let records = [...raw, nextDay]
  let display = 'H4'
  let resume = raw[119].time
  const calls: number[] = []
  Object.assign(globalThis, { window: { api: {
    getSession: (id: number) => ({
      id, dataset_id: id, display_timeframe: display, current_bar_time: resume,
      start_time: records[0].time, end_time: records.at(-1)!.time, initial_balance: 10000
    }),
    getDataset: (id: number) => ({
      id, market: 'cn_stock', symbol: 'SZ302132', timeframe: base,
      first_time: records[0].time, last_time: records.at(-1)!.time
    }),
    getCandlesRange: (_: number, from: number, to: number) => {
      calls.push(from)
      const rows = records.filter(b => b.time >= from && b.time <= to)
      const batch = rows.slice(0, 120)
      return {
        count: batch.length, more: rows.length > batch.length,
        buffer: Float64Array.from(batch.flatMap(b => [b.time,b.open,b.high,b.low,b.close,b.volume])).buffer
      }
    },
    listDownloadedDatasets: () => [], listClosedTrades: () => []
  } } })
  await get().openSession(1)
  assert.equal(get().error, null)
  assert.equal(get().rawBars.length, 241)
  assert.deepEqual(calls, [raw[0].time, raw[119].time + 1, raw[239].time + 1])
  assert.equal(get().partialBar?.high, 11.19)
  assert.equal(get().skipToNextTradeWindow(), 'ok')
  assert.equal(get().cursorTime, raw[120].time)
  assert.equal(get().partialBar?.high, 11.2)
  get().setTimeframe('H1')
  assert.equal(get().partialBar?.time, raw[120].time)
  get().advance()
  assert.equal(get().cursorTime, raw[179].time)
  assert.equal(get().partialBar, null)
  base = 'D1'
  records = aggregateBars(records, 'D1', true)
  resume = records[0].time
  display = 'M5'
  await get().openSession(2)
  assert.equal(get().error, null)
  assert.equal(get().timeframe, 'D1')
  get().setTimeframe('M1')
  get().advance('M5')
  assert.equal(get().timeframe, 'D1')
  assert.equal(get().cursorTime, resume)
}
checkReplay().then(() => console.log('TDX import, rollback, paging and stock replay checks passed'))
  .catch(error => { console.error(error); process.exitCode = 1 })
