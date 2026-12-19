import { compileFormula, type Formula, type FormulaId, type Program, type SavedFormula } from './formula'

export const library = new Map<string, { definition: SavedFormula; program: Program }>()

export function validateFormula(raw: Formula): Formula {
  if (!raw || typeof raw.name !== 'string' || !raw.name.trim() || raw.name.trim().length > 48) {
    throw Error('请输入 1 至 48 个字符的指标名称')
  }
  if (typeof raw.formula !== 'string') throw Error('缺少 formula 公式源码')
  if (raw.dialect != null && raw.dialect !== 'wenhua' && raw.dialect !== 'tdx') throw Error('未知公式类型')
  const dialect = raw.dialect ?? 'tdx'
  const params = compileFormula(raw.formula, dialect, raw.params ?? []).params
  return { name: raw.name.trim(), formula: raw.formula, dialect, params, isMain: raw.isMain !== false }
}

export function readFormulaJson(text: string, dialect: Formula['dialect']): Formula[] {
  const raw = JSON.parse(text)
  const list = Array.isArray(raw) ? raw : [raw]
  if (!list.length || list.length > 100) throw Error('每次导入 1 至 100 个指标')
  return list.map((item, i) => {
    try { return validateFormula({ dialect, ...item }) }
    catch (e) { throw Error('第 ' + (i + 1) + ' 个指标 · ' + (e as Error).message) }
  })
}

export function prepareLibrary(list: SavedFormula[], restore = false): typeof library {
  const next: typeof library = new Map()
  const names = new Set<string>()
  if (!Array.isArray(list) || list.length > 100) throw Error('最多保存 100 个自定义指标')
  for (const item of list) {
    try {
      const def = validateFormula(item)
      const id: FormulaId = item.id
      if (!/^custom_[a-z0-9-]{1,64}$/i.test(id) || next.has(id)) throw Error('无效或重复的指标 ID')
      const key = def.dialect + '/' + def.name.toUpperCase()
      if (names.has(key)) throw Error('已有同名指标 ' + def.name)
      names.add(key)
      next.set(id, { definition: { ...def, id }, program: compileFormula(def.formula, def.dialect, def.params) })
    } catch (e) {
      if (!restore) throw e
      console.warn('跳过无法读取的自定义指标', e)
    }
  }
  return next
}

export function installLibrary(next: typeof library): SavedFormula[] {
  library.clear()
  for (const [id, entry] of next) library.set(id, entry)
  return [...next.values()].map(item => item.definition)
}
