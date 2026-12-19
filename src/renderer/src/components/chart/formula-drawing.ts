import type { ISeriesApi, ISeriesPrimitive, IPrimitivePaneView, SeriesAttachedParameter, UTCTimestamp } from 'lightweight-charts'
import type { FormulaStyle } from '@shared/utils/formula'
import type { Bar } from '@shared/utils/timeframe'
import { indexAtTime } from '@shared/utils/timeframe'
import type { Series } from '@shared/utils/indicators'

type Plot = FormulaStyle & { values: Series; color?: string }
type Source = { plot: Plot; bars: Bar[]; count: number }
const sources = new WeakMap<ISeriesApi<'Line'>, Source>()

/** Each transparent anchor series belongs to its own pane and price scale. */
export function syncDrawing(api: ISeriesApi<'Line'>, plot: Plot, bars: Bar[], count: number): void {
  if (!plot.drawing) return
  const existing = sources.get(api)
  if (existing) {
    Object.assign(existing, { plot, bars, count })
    return
  }
  const src = { plot, bars, count }
  sources.set(api, src)
  let attached: SeriesAttachedParameter | undefined
  const view: IPrimitivePaneView = {
    zOrder: () => 'top',
    renderer: () => ({
      draw(target) {
        if (!attached || !src.count) return
        const scale = attached.chart.timeScale()
        const range = scale.getVisibleRange()
        const style = src.plot.drawing
        if (!range || !style) return
        const from = Math.max(0, indexAtTime(src.bars, Number(range.from)))
        const to = Math.min(src.count - 1, indexAtTime(src.bars, Number(range.to)))
        target.useMediaCoordinateSpace(({ context: ctx }) => {
          ctx.save()
          ctx.fillStyle = ctx.strokeStyle = src.plot.color ?? '#fbbf24'
          ctx.font = '12px "Microsoft YaHei", sans-serif'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          const width = Math.max(1, Math.min(1, Math.abs(style.width ?? 1) / 4) * scale.options().barSpacing)
          for (let i = from; i <= to; i++) {
            const value = src.plot.values[i]
            if (value == null) continue
            const x = scale.timeToCoordinate(src.bars[i].time as UTCTimestamp)
            const y = api.priceToCoordinate(value)
            if (x == null || y == null) continue
            if (style.text) ctx.fillText(style.text, x, y)
            const end = style.end?.[i]
            if (end == null) continue
            const y2 = api.priceToCoordinate(end)
            if (y2 == null) continue
            const height = Math.max(1, Math.abs(y2 - y))
            if (style.hollow) ctx.strokeRect(x - width / 2, Math.min(y, y2), width, height)
            else ctx.fillRect(x - width / 2, Math.min(y, y2), width, height)
          }
          ctx.restore()
        })
      }
    })
  }
  const primitive: ISeriesPrimitive = {
    attached(params) { attached = params },
    detached() { attached = undefined },
    paneViews: () => [view],
    autoscaleInfo(start, end) {
      const values = src.plot.drawing?.end
      if (!values) return null
      let minValue = Infinity, maxValue = -Infinity
      for (let i = Math.max(0, Math.floor(start)); i < Math.min(src.count, end + 1); i++) {
        const v = values[i]
        if (v == null) continue
        minValue = Math.min(minValue, v)
        maxValue = Math.max(maxValue, v)
      }
      return Number.isFinite(minValue) ? { priceRange: { minValue, maxValue } } : null
    }
  }
  api.attachPrimitive(primitive)
}

type Api = ISeriesApi<'Line'> | ISeriesApi<'Histogram'>
const synced = new WeakMap<Api, { values: Series; count: number; missing: boolean }>()

export function syncPlot(api: Api, plot: Plot & { type?: string; colors?: string[] }, bars: Bar[], count: number): void {
  if (plot.drawing) syncDrawing(api as ISeriesApi<'Line'>, plot, bars, count)
  const { values } = plot
  function point(i: number) {
    const time = bars[i].time as UTCTimestamp
    const value = values[i]
    if (value == null) return { time }
    // Lightweight Charts joins non-whitespace points using the start point's color.
    const color = plot.type === 'hist' ? plot.colors?.[i]
      : i + 1 < count && values[i + 1] == null ? 'transparent' : undefined
    return color ? { time, value, color } : { time, value }
  }
  const prev = synced.get(api)
  // A changed gap on the provisional bar also changes the preceding segment.
  if (prev && prev.values === values && prev.count > 0 && prev.count <= count && count - prev.count <= 32 &&
      prev.missing === (values[prev.count - 1] == null)) {
    for (let i = prev.count - 1; i < count; i++) api.update(point(i))
  } else {
    api.setData(Array.from({ length: count }, (_, i) => point(i)))
  }
  synced.set(api, { values, count, missing: values[count - 1] == null })
}
