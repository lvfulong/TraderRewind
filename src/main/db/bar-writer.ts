import type Database from 'better-sqlite3'

export interface SaveBarsParams {
  symbol: string
  name: string
  timeframe: string
  market: string
  source: string
  timezone: string
  pointSize: number
  bars: Array<{
    time: number
    open: number
    high: number
    low: number
    close: number
    volume: number
  }>
}

/** 该数据源对应的分组名（导出 / 导入也要用它保持分组一致） */
export function groupNameFor(source: string, market: string): string {
  if (source === 'tdx') return '通达信 A 股'
  if (source === 'ctrader') return 'cTrader 外汇'
  if (source === 'okx') return 'OKX 加密'
  if (source === 'binance') return 'Binance 加密'
  if (market === 'cn_futures') return '国内期货'
  if (market === 'us_futures') return '美盘期货'
  return '导入数据'
}

/** 获取或创建分组 */
export function ensureGroup(db: any, name: string, kind: string): number {
  const existing = db.prepare('SELECT id FROM groups WHERE name = ?').get(name) as { id: number } | undefined
  if (existing) return existing.id
  const result = db
    .prepare('INSERT INTO groups (name, kind, created_at) VALUES (?, ?, ?)')
    .run(name, kind, Date.now())
  return Number(result.lastInsertRowid)
}

/** 分组、元数据和 K 线一起提交，失败时保留原数据集。 */
export function mergeBars(params: SaveBarsParams, db: Database.Database, progress?: (done: number) => void) {
  return db.transaction(() => writeBars(params, db, progress)).immediate()
}

function writeBars(params: SaveBarsParams, db: Database.Database, progress?: (done: number) => void) {
  const { symbol, name, timeframe, market, source, timezone, pointSize, bars } = params

  if (bars.length === 0) {
    throw new Error('没有可保存的 K 线数据')
  }

  const groupId = ensureGroup(db, groupNameFor(source, market), 'source')

  let datasetId: number
  const existing = db
    .prepare(
      'SELECT id FROM datasets WHERE symbol = ? AND timeframe = ? AND source = ? AND market = ?'
    )
    .get(symbol, timeframe, source, market) as { id: number } | undefined

  const firstTime = bars[0].time
  const lastTime = bars[bars.length - 1].time

  if (existing) {
    datasetId = existing.id
    db.prepare(
      `UPDATE datasets
         SET group_id = ?, timezone = ?, source_filename = ?, imported_at = ?, point_size = ?
       WHERE id = ?`
    ).run(groupId, timezone, name, Date.now(), pointSize, datasetId)
  } else {
    const result = db
      .prepare(
        `INSERT INTO datasets
           (group_id, symbol, timeframe, timezone, first_time, last_time, candle_count,
            source_filename, imported_at, kind, market, source, point_size)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'bar', ?, ?, ?)`
      )
      .run(
        groupId,
        symbol,
        timeframe,
        timezone,
        firstTime,
        lastTime,
        bars.length,
        name,
        Date.now(),
        market,
        source,
        pointSize
      )
    datasetId = Number(result.lastInsertRowid)
  }

  // 批量写入（事务 + 预编译语句）
  const insert = db.prepare(
    `INSERT OR REPLACE INTO candles (dataset_id, time, open, high, low, close, volume)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )

  for (let i = 0; i < bars.length; i++) {
    if (progress && i % 4096 === 0) progress(i)
    const bar = bars[i]
    insert.run(datasetId, bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume)
  }

  // 重算元数据
  const stats = db
    .prepare(
      'SELECT MIN(time) AS first_time, MAX(time) AS last_time, COUNT(*) AS cnt FROM candles WHERE dataset_id = ?'
    )
    .get(datasetId) as { first_time: number | null; last_time: number | null; cnt: number }

  db.prepare('UPDATE datasets SET first_time = ?, last_time = ?, candle_count = ? WHERE id = ?').run(
    stats.first_time ?? firstTime,
    stats.last_time ?? lastTime,
    stats.cnt,
    datasetId
  )

  progress?.(bars.length)
  return { datasetId, merged: Boolean(existing) }
}
