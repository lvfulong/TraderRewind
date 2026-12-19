// ============================================================
// TraderRewind — 数据集仓储（下载结果落库）
// ============================================================

import { getMarketDb } from './connection'

import { mergeBars, type SaveBarsParams } from './bar-writer'
export { ensureGroup, groupNameFor, type SaveBarsParams } from './bar-writer'

/**
 * 保存下载的 K 线。
 * - 同品种 + 同周期 + 同来源的数据集会被复用，K 线以 INSERT OR REPLACE 增量合并
 * - 保存后按实际库内数据重算 first_time / last_time / candle_count
 * @returns 数据集 ID
 */
export function saveDownloadedBars(params: SaveBarsParams): number {
  return mergeBars(params, getMarketDb()).datasetId
}

/** 列出全部数据集（含分组名），供数据管理页展示 */
export function listDatasetsWithGroup(): any[] {
  const db = getMarketDb()
  return db
    .prepare(
      `SELECT d.*, g.name AS group_name, g.kind AS group_kind
         FROM datasets d
         LEFT JOIN groups g ON g.id = d.group_id
        ORDER BY d.imported_at DESC`
    )
    .all()
}

/** 删除数据集（K 线随外键级联删除） */
export function deleteDatasetById(id: number): void {
  const db = getMarketDb()
  db.prepare('DELETE FROM datasets WHERE id = ?').run(id)
}

/** 读取指定数据集在时间区间内的 K 线 */
export function readCandles(
  datasetId: number,
  fromTime: number,
  toTime: number
): Array<{ time: number; open: number; high: number; low: number; close: number; volume: number }> {
  const db = getMarketDb()
  return db
    .prepare(
      `SELECT time, open, high, low, close, volume
         FROM candles
        WHERE dataset_id = ? AND time >= ? AND time <= ?
        ORDER BY time ASC`
    )
    .all(datasetId, fromTime, toTime) as any[]
}
