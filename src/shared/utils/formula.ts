import type { Bar } from './timeframe'

export type Dialect = 'tdx' | 'wenhua'
export interface FormulaParam { name: string; min: number; max: number; defaultValue: number }
export interface Formula {
  name: string
  formula: string
  dialect: Dialect
  isMain: boolean
  params: FormulaParam[]
}
export type FormulaId = `custom_${string}`
export type SavedFormula = Formula & { id: FormulaId }
type Expr = { op: string; args: Expr[]; value?: number; text?: string; scalar: boolean }
interface Statement {
  name: string
  expr: Expr
  visible: boolean
  color: string
  width: 1 | 2 | 3 | 4
  dashed: boolean
  hist: boolean
  tint?: string
}
export interface Program { params: FormulaParam[]; statements: Statement[] }
export interface FormulaStyle {
  lineWidth?: 1 | 2 | 3 | 4
  dashed?: boolean
  drawing?: { text?: string; end?: (number | null)[]; width?: number; hollow?: boolean }
}
const colors = new Map(Object.entries({
  RED: '#ef4444', GREEN: '#22c55e', BLUE: '#3b82f6', YELLOW: '#facc15', WHITE: '#ffffff',
  BLACK: '#000000', CYAN: '#22d3ee', MAGENTA: '#e879f9', GRAY: '#94a3b8', GREY: '#94a3b8',
  ORANGE: '#fb923c', PURPLE: '#a78bfa', PINK: '#f472b6', BROWN: '#a16207'
}))
const palette = ['#fbbf24', '#38bdf8', '#e879f9', '#4ade80', '#fb7185']
const fields = new Map<string, keyof Bar>([
  ['OPEN','open'], ['O','open'], ['HIGH','high'], ['H','high'], ['LOW','low'], ['L','low'],
  ['CLOSE','close'], ['C','close'], ['VOL','volume'], ['V','volume'], ['VOLUME','volume']
])
const precedence = new Map(Object.entries({
  OR: 1, '||': 1, AND: 2, '&&': 2, '=': 3, '==': 3, '!=': 3, '<>': 3,
  '<': 3, '>': 3, '<=': 3, '>=': 3, '+': 4, '-': 4, '*': 5, '/': 5, '%': 5
}))
const arity = new Map(Object.entries({
  MA: 2, EMA: 2, EXPMA: 2, SMA: 3, HHV: 2, LLV: 2, SUM: 2, COUNT: 2, STD: 2,
  EXIST: 2, EVERY: 2, REF: 2, CROSS: 2, IF: 3, IFELSE: 3, ABS: 1, MAX: 2, MIN: 2,
  SQRT: 1, POW: 2, ROUND: 1, INTPART: 1, NOT: 1, BARSLAST: 1,
  DRAWTEXT: 3, DRAWICON: 3, STICKLINE: 5
}))
const drawings = new Set(['DRAWTEXT', 'DRAWICON', 'STICKLINE'])
const windows = new Set(['MA','EMA','EXPMA','SMA','HHV','LLV','SUM','COUNT','STD','EXIST','EVERY'])
const identifier = /^[\p{L}_][\p{L}\d_]*$/u
const symbols = /[\s\u200b\ufeff]+|\/\/[^\n]*|\{[^}]*\}|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[\p{L}_][\p{L}\d_]*|'[^'\n]*'|"[^"\n]*"|:=|<>|!=|==|<=|>=|&&|\|\||./gu

/** Parse only the formula grammar. Input is never evaluated as JavaScript. */
export function compileFormula(source: string, dialect: Dialect = 'tdx', supplied: FormulaParam[] = []): Program {
  if (!source.trim() || source.length > 32768) throw Error('请输入公式，最多 32768 个字符')
  const text = source.replace(/[；，：（）＝＋－＊／]/g, c => String.fromCharCode(c.charCodeAt(0) - 65248))
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
  const params = new Map<string, FormulaParam>()
  function param(p: FormulaParam) {
    const name = p.name.trim().toUpperCase()
    if (!identifier.test(name) || fields.has(name) || name === 'DRAWNULL' ||
        ![p.min, p.max, p.defaultValue].every(Number.isFinite) ||
        p.min > p.defaultValue || p.max < p.defaultValue) throw Error('参数名称或范围无效 ' + name)
    params.set(name, { name, min: p.min, max: p.max, defaultValue: p.defaultValue })
    if (params.size > 32) throw Error('参数不能超过 32 个')
  }
  // Imported JSON may supply parameters absent from the source. A new local
  // assignment must not collide with a parameter inferred on an earlier edit.
  const fallback = new Map(supplied.map(p => [p.name.trim().toUpperCase(), p]))
  const tokens: { value: string; pos: number }[] = []
  for (const m of text.matchAll(symbols)) {
    const v = m[0]
    if (/^[\s\u200b\ufeff]/.test(v) || v.startsWith('//')) continue
    if (v.startsWith('{') && v.endsWith('}')) {
      const a = v.slice(1,-1).split(',').map(x => x.trim())
      if (dialect === 'tdx' && a.length === 4 && identifier.test(a[0])) {
        param({ name: a[0], min: +a[1], max: +a[2], defaultValue: +a[3] })
      }
      continue
    }
    tokens.push({ value: /^['"]/.test(v) ? v : v.toUpperCase(), pos: m.index! })
    if (tokens.length > 2048) throw Error('公式过于复杂，请拆分')
  }
  let i = 0
  const peek = () => tokens[i]?.value ?? ''
  function error(msg: string): never {
    const before = text.slice(0, tokens[i]?.pos ?? text.length).split('\n')
    throw Error('第 ' + before.length + ' 行，第 ' + (before.at(-1)!.length + 1) + ' 列 · ' + msg)
  }
  function take(value: string) {
    if (peek() !== value) return false
    i++
    return true
  }
  function need(v: string) {
    if (!take(v)) error(peek() === '#' ? '不支持跨周期引用' : '需要 ' + v + '，遇到 ' + (peek() || '结尾'))
  }
  const variables = new Map<string, boolean>()
  const constants = new Map<string, number>()
  const used = new Set<string>()
  const statements: Statement[] = []
  function expr(min = 1, depth = 0): Expr {
    if (depth > 48) error('嵌套过深')
    const op = peek()
    let node: Expr
    if (take('(')) {
      node = expr(1, depth + 1)
      need(')')
    } else if (take('-') || take('+') || take('!')) {
      const a = expr(6, depth + 1)
      node = { op: 'u' + op, args: [a], scalar: a.scalar }
    } else if (/^[\d.]/.test(op) && Number.isFinite(+op)) {
      i++
      node = { op: 'num', args: [], value: +op, scalar: true }
    } else if (identifier.test(op)) {
      if (['REFX','BACKSET','ZIG','ISLASTBAR','DYNAINFO','BARSNEXT'].includes(op)) error('回放禁用未来或重绘函数 ' + op)
      i++
      if (take('(')) {
        if (!arity.has(op)) error('不支持的函数 ' + op)
        if (drawings.has(op) && depth !== 0) error('绘图函数必须独立成句')
        const args: Expr[] = []
        let label: string | undefined
        if (peek() !== ')') do {
          if (op === 'DRAWTEXT' && args.length === 2) {
            if (!/^['"].*['"]$/.test(peek())) error('文字必须加引号')
            label = peek().slice(1,-1)
            if (!label || label.length > 80) error('文字长度应为 1 至 80 个字符')
            i++
            args.push({ op: 'num', value: 0, scalar: true, args: [] })
          } else args.push(expr(1, depth + 1))
        } while (take(','))
        need(')')
        if (args.length !== arity.get(op)) error(op + ' 需要 ' + arity.get(op) + ' 个参数')
        if (windows.has(op) && !args[1].scalar) error(op + ' 需要固定周期')
        if (op === 'SMA' && !args[2].scalar) error('SMA 权重必须为常量或参数')
        if (op === 'DRAWICON' && ![1,2].includes(args[2].value ?? 0)) error('支持图标 1（向上）或 2（向下）')
        if (op === 'STICKLINE' && (!args[3].scalar || !args[4].scalar)) error('柱宽和空心标记必须为常量或参数')
        const scalar = scalarCalls.has(op) && args.every(a => a.scalar)
        node = { op, args, text: label, scalar }
      } else {
        if (!fields.has(op) && op !== 'DRAWNULL' && !params.has(op) && !variables.has(op)) {
          const stored = fallback.get(op)
          if (!stored && !/^[NMP]\d*$/.test(op)) error('未知字段或变量 ' + op)
          param(stored ?? { name: op, min: dialect === 'tdx' ? 1 : 0, max: dialect === 'tdx' ? 300 : 1000,
            defaultValue: dialect === 'tdx' && op.startsWith('N') ? 10 : 5 })
        }
        if (params.has(op)) used.add(op)
        node = { op: 'var', text: op, args: [], scalar: params.has(op) || variables.get(op) === true }
      }
    } else error('需要表达式，遇到 ' + (op || '结尾'))
    while ((precedence.get(peek()) ?? 0) >= min) {
      const operator = peek()
      i++
      const rhs = expr(precedence.get(operator)! + 1, depth + 1)
      node = { op: operator, args: [node, rhs], scalar: node.scalar && rhs.scalar }
    }
    return node
  }
  while (peek()) {
    if (take(';')) continue
    if (dialect === 'wenhua' && take('PARAM')) {
      need('[')
      const name = peek()
      i++
      const numbers = Array.from({ length: 3 }, () => {
        need(',')
        const sign = take('-') ? -1 : 1
        const x = Number(peek())
        i++
        return sign * x
      })
      need(']')
      need(';')
      param({ name, min: numbers[0], max: numbers[1], defaultValue: numbers[2] })
      continue
    }
    const draw = drawings.has(peek())
    const name = draw ? '$' + statements.length : peek()
    if (!draw) {
      if (!identifier.test(name) || variables.has(name) || fields.has(name) || params.has(name)) error('重复或无效的变量名 ' + name)
      i++
    }
    const local = !draw && take(':=')
    if (!draw && !local) need(':')
    const node = expr()
    try {
      const num = checkExpression(node, key => constants.get(key) ?? params.get(key)?.defaultValue ?? NaN)
      if (node.scalar) constants.set(name, num)
    } catch (e) {
      error((e as Error).message)
    }
    if (draw !== drawings.has(node.op)) error('绘图函数必须独立成句')
    const st: Statement = { name, expr: node, visible: !local, width: 1, dashed: false, hist: false,
      color: palette[statements.filter(x => x.visible).length % palette.length] }
    while (take(',')) {
      const style = peek()
      if (style === 'NODRAW') st.visible = false
      else if (style === 'DOTLINE' || style === 'DASHLINE') st.dashed = true
      else if (/^LINETHICK[1-4]$/.test(style)) st.width = Number(style.at(-1)) as Statement['width']
      else if (['STICK','COLORSTICK','VOLSTICK'].includes(style)) {
        st.hist = true
        if (style !== 'STICK') st.tint = style
      }
      else if (style.startsWith('COLOR') && colors.has(style.slice(5))) st.color = colors.get(style.slice(5))!
      else if (/^COLOR[0-9A-F]{6}$/.test(style)) {
        const rgb = style.slice(5)
        st.color = '#' + (dialect === 'tdx' ? rgb.slice(4) + rgb.slice(2,4) + rgb.slice(0,2) : rgb)
      } else error('不支持的样式 ' + style)
      i++
    }
    if (peek()) need(';')
    variables.set(name, node.scalar)
    statements.push(st)
    if (statements.length > 64) error('最多 64 条语句')
  }
  const visible = statements.filter(st => st.visible)
  if (!visible.length) error('没有可见输出，请使用 名称:表达式; 或绘图函数')
  if (visible.length > 16) error('最多 16 个可见输出')
  return { params: [...params.values()].filter(p => used.has(p.name)), statements }
}

const scalarCalls = new Set(['ABS', 'MAX', 'MIN', 'ROUND', 'INTPART', 'SQRT', 'POW', 'IF', 'IFELSE', 'NOT'])

function checkExpression(node: Expr, lookup: (key: string) => number): number {
  if (node.op === 'num') return node.value!
  if (node.op === 'var') return lookup(node.text!)
  const [a, n, weight] = node.args.map(arg => checkExpression(arg, lookup))
  const op = node.op
  if (windows.has(op)) {
    const positive = ['EMA', 'EXPMA', 'SMA'].includes(op)
    const min = op === 'STD' ? 2 : positive ? 1 : 0
    if (!Number.isSafeInteger(n) || n < min) throw Error(op + ' 周期必须是 ≥ ' + min + ' 的整数')
    if (op === 'SMA' && !(weight > 0 && weight <= n)) throw Error('SMA 权重必须大于 0 且不超过周期')
  }
  if (op === 'REF' && node.args[1].scalar && (!Number.isSafeInteger(n) || n < 0)) {
    throw Error('REF 偏移量必须是非负整数')
  }
  return node.scalar ? point(op, a, n, weight) : NaN
}

export function validateFormulaParams(program: Program, params: Record<string, number>): void {
  const constants = new Map(program.params.map(p => [p.name, params[p.name] ?? p.defaultValue]))
  for (const { name, expr } of program.statements) {
    const v = checkExpression(expr, key => constants.get(key) ?? NaN)
    if (expr.scalar) constants.set(name, v)
  }
}

const yes = (v: number) => Number.isFinite(v) && v !== 0

function point(op: string, a: number, b: number, c: number): number {
  switch (op) {
    case 'IF': case 'IFELSE': return yes(a) ? b : c
    case 'NOT': case 'u!': return +!yes(a)
    case 'AND': case '&&': return +(yes(a) && yes(b))
    case 'OR': case '||': return +(yes(a) || yes(b))
    case 'u-': return -a
    case 'u+': return a
    case '+': return a + b
    case '-': return a - b
    case '*': return a * b
    case '/': return b === 0 ? NaN : a / b
    case '%': return a % b
    case '>': return +(a > b)
    case '<': return +(a < b)
    case '>=': return +(a >= b)
    case '<=': return +(a <= b)
    case '=': case '==': return +(a === b)
    case '!=': case '<>': return +(Number.isFinite(a) && Number.isFinite(b) && a !== b)
    case 'ABS': return Math.abs(a)
    case 'MAX': return Math.max(a, b)
    case 'MIN': return Math.min(a, b)
    case 'POW': return Math.pow(a, b)
    case 'SQRT': return Math.sqrt(a)
    case 'INTPART': return Math.trunc(a)
    case 'ROUND': return Math.round(a)
    default: return NaN
  }
}

export interface FormulaLine extends FormulaStyle {
  key: string
  slot: string
  color: string
  values: (number | null)[]
  type: 'line' | 'hist'
  colors?: string[]
}

// Preview the latest candle without advancing rolling state. Commit its
// final OHLC once when the following candle arrives.
type Tick = (bar: Bar, index: number, commit: boolean) => number
const missing: Tick = () => NaN

function rolling(op: string, source: Tick, n: number, weight: number): Tick {
  if (op === 'EMA' || op === 'EXPMA' || op === 'SMA') {
    const k = op === 'SMA' ? weight / n : 2 / (n + 1)
    let last = NaN
    return (bar, i, commit) => {
      const v = source(bar, i, commit)
      const next = !Number.isFinite(v) ? last : Number.isFinite(last) ? last + k * (v - last) : v
      if (commit) last = next
      return next
    }
  }
  // Grow only as data arrives, even for a large period in an imported file.
  const history: number[] = []
  const extrema = op === 'HHV' || op === 'LLV'
  const queue: number[] = []
  let head = 0, tail = 0, sum = 0, mean = 0, m2 = 0, count = 0, hits = 0, extreme = NaN
  return (bar, i, commit) => {
    const v = source(bar, i, commit)
    const old = n && i >= n ? history[i % n] : NaN
    const nextSum = sum - (Number.isFinite(old) ? old : 0) + (Number.isFinite(v) ? v : 0)
    const nextCount = count - Number(Number.isFinite(old)) + Number(Number.isFinite(v))
    const nextHits = hits - Number(yes(old)) + Number(yes(v))
    // Rolling sample variance without subtracting two large squared prices.
    let nextMean = mean, nextM2 = m2
    if (op === 'STD') {
      if (Number.isFinite(old)) {
        nextMean = count > 1 ? mean - (old - mean) / (count - 1) : 0
        nextM2 = count > 1 ? Math.max(0, m2 - (old - mean) * (old - nextMean)) : 0
      }
      if (Number.isFinite(v)) {
        const delta = v - nextMean
        nextMean += delta / nextCount
        nextM2 += delta * (v - nextMean)
      }
    }
    let nextExtreme = extreme
    if (extrema) {
      // Monotonic deque. Expiry depends only on the index, even on a preview.
      if (n && head < tail && queue[head % n] <= i - n) head++
      if (n) nextExtreme = head < tail ? history[queue[head % n] % n] : NaN
      if (Number.isFinite(v)) {
        if (!Number.isFinite(nextExtreme) || (op === 'HHV' ? v >= nextExtreme : v <= nextExtreme)) nextExtreme = v
        if (commit && n) {
          while (tail > head) {
            const prev = history[queue[(tail - 1) % n] % n]
            if (op === 'HHV' ? prev > v : prev < v) break
            tail--
          }
          queue[tail++ % n] = i
        }
      }
    }
    if (commit) {
      if (n) history[i % n] = v
      sum = nextSum
      mean = nextMean
      m2 = nextM2
      count = nextCount
      hits = nextHits
      extreme = nextExtreme
    }
    if (!nextCount || (n && nextCount < n)) return NaN
    if (extrema) return nextExtreme
    if (op === 'COUNT') return nextHits
    if (op === 'EVERY') return +(nextHits === nextCount)
    if (op === 'EXIST') return +(nextHits > 0)
    if (op === 'SUM') return nextSum
    if (op === 'STD') return Math.sqrt(Math.max(0, nextM2) / (nextCount - 1))
    return nextSum / nextCount
  }
}

function createRunner(program: Program, params: Record<string, number>, colors: Record<string, string>, divisor: number) {
  validateFormulaParams(program, params)
  const constants = new Map(program.params.map(p => [p.name, params[p.name] ?? p.defaultValue]))
  const scalar = (node: Expr) => checkExpression(node, key => constants.get(key) ?? NaN)
  const variables = new Map<string, Tick>()
  const steps: Tick[] = []
  const lines: FormulaLine[] = []
  function build(node: Expr): Tick {
    const { op, args } = node
    if (node.scalar) {
      const n = scalar(node)
      return () => n
    }
    if (op === 'var') {
      const key = node.text!
      const field = fields.get(key)
      if (!field) return variables.get(key) ?? missing
      return field === 'volume' ? bar => bar.volume / divisor : bar => bar[field]
    }
    const [a, b = missing, c = missing] = args.map(build)
    if (windows.has(op)) return rolling(op, a, scalar(args[1]), op === 'SMA' ? scalar(args[2]) : 0)
    if (op === 'REF') {
      const history: number[] = []
      const capacity = args[1].scalar ? Math.trunc(scalar(args[1])) : Infinity
      return (bar, i, commit) => {
        const x = a(bar, i, commit)
        const y = b(bar, i, commit)
        const offset = Math.trunc(y)
        const v = !(y >= 0 && offset <= i) ? NaN : offset === 0 ? x : history[(i - offset) % capacity]
        if (commit && capacity) history[i % capacity] = x
        return v
      }
    }
    if (op === 'CROSS') {
      let below = false
      return (bar, i, commit) => {
        const x = a(bar, i, commit), y = b(bar, i, commit)
        const crossed = below && x > y
        if (commit) below = x <= y
        return +crossed
      }
    }
    if (op === 'BARSLAST') {
      let previous = NaN
      return (bar, i, commit) => {
        const last = yes(a(bar, i, commit)) ? i : previous
        if (commit) previous = last
        return i - last
      }
    }
    // Both IF branches must advance even when one is hidden.
    return (bar, i, commit) => {
      const v = point(op, a(bar,i,commit), b(bar,i,commit), c(bar,i,commit))
      return Number.isFinite(v) ? v : NaN
    }
  }

  for (const st of program.statements) {
    const { name, expr } = st
    const draw = drawings.has(expr.op)
    if (expr.scalar) constants.set(name, scalar(expr))
    const [mask, calc, end] = draw ? expr.args.map(build) : [null, build(expr), null] as const
    const line: FormulaLine = {
      key: name, slot: name, color: colors[name] ?? st.color, lineWidth: st.width, dashed: st.dashed,
      type: st.hist && !draw ? 'hist' : 'line', values: []
    }
    if (draw) {
      line.drawing = expr.op === 'STICKLINE'
        ? { end: [], width: scalar(expr.args[3]), hollow: yes(scalar(expr.args[4])) }
        : { text: expr.text ?? (expr.args[2].value === 2 ? '↓' : '↑') }
    }
    if (st.tint) line.colors = []
    if (st.visible) lines.push(line)
    let current = NaN
    variables.set(name, () => current)
    steps.push((bar, i, commit) => {
      const show = !mask || yes(mask(bar,i,commit))
      current = calc(bar,i,commit)
      if (st.visible) {
        line.values[i] = show && Number.isFinite(current) ? current : null
        if (line.drawing?.end && end) {
          const other = end(bar,i,commit)
          line.drawing.end[i] = show && Number.isFinite(other) ? other : null
        }
        if (line.colors) line.colors[i] =
          (st.tint === 'VOLSTICK' ? bar.close >= bar.open : current >= 0) ? '#ef4444' : '#22c55e'
      }
      return current
    })
  }
  let committed = 0
  return {
    get committed() { return committed },
    update(bars: Bar[], count: number, lastBar?: Bar | null) {
      for (let i = committed; i < count; i++) {
        const commit = i + 1 < count
        const bar = !commit && lastBar ? lastBar : bars[i]
        for (const step of steps) step(bar, i, commit)
        if (commit) committed++
      }
      return lines
    }
  }
}

export interface FormulaReplay {
  lastBar?: Bar | null
  source: object
  instance: object
  count: number
}
interface Cached {
  source: object
  program: Program
  key: string
  runner: ReturnType<typeof createRunner>
}
const runners = new WeakMap<object, Cached>()

export function evaluateFormula(program: Program, bars: Bar[], params: Record<string, number> = {},
  overrides: Record<string, string> = {}, volumeDivisor = 1, replay?: FormulaReplay): FormulaLine[] {
  const values = Object.fromEntries(program.params.map(p => [p.name, Number.isFinite(params[p.name])
    ? Math.max(p.min, Math.min(p.max, params[p.name])) : p.defaultValue]))
  if (!replay) return createRunner(program, values, overrides, volumeDivisor).update(bars, bars.length)
  const count = Math.min(bars.length, Math.max(0, replay.count))
  const key = JSON.stringify([values, overrides, volumeDivisor])
  let cache = runners.get(replay.instance)
  if (!cache || cache.program !== program || cache.source !== replay.source || cache.key !== key ||
      count <= cache.runner.committed) {
    cache = { source: replay.source, program, key, runner: createRunner(program, values, overrides, volumeDivisor) }
    runners.set(replay.instance, cache)
  }
  return cache.runner.update(bars, count, replay.lastBar)
}
