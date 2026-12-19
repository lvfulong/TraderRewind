// node scripts/test-formulas.mjs
import { mkdtempSync, readFileSync, writeFileSync, unlinkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildSync } from 'esbuild'
import assert from 'node:assert/strict'
const source = buildSync({
  stdin: { contents: [
    'export * from "./src/main/settings-file"',
    'export * from "./src/renderer/src/components/chart/formula-drawing"',
    'export * from "./src/shared/utils/formula"',
    'export * from "./src/shared/utils/formula-library"',
    'export * from "./src/shared/utils/indicators"',
    'export * from "./src/shared/types/indicator-prefs"'
  ].join('\n'), resolveDir: process.cwd() },
  bundle: true, format: 'esm', platform: 'node', write: false
})
const {
  readSettingsFile, writeSettingsFile, syncPlot, planFormulaChange, validateFormulaParams,
  compileFormula, evaluateFormula, readFormulaJson, installLibrary, prepareLibrary, library,
  makeInstance, overlayLines, subPaneView, normalizeIndicatorPrefs, migrateFormulas
} = await import('data:text/javascript;base64,' + Buffer.from(source.outputFiles[0].text + '\n//# sourceURL=formula-tests.js').toString('base64'))

const bars = [3, 2, 1, 4].map((close, i) => ({
  time: i, open: 2, low: [2.8,1.8,0.8,3.6][i], high: close + 1, close, volume: (i + 1) * 100
}))
const formula = "{N,1,60,2}\nAVGX:=MA(CLOSE,N);\nBASE:AVGX,COLORRED;\nDRAWTEXT(CROSS(CLOSE,AVGX),LOW,'上穿');"
const def = compileFormula(formula)
const [line, mark] = evaluateFormula(def, bars)
assert.deepEqual(line.values, [null,2.5,1.5,2.5])
assert.equal(line.color, '#ef4444')
assert.deepEqual(mark.values, [null,null,null,3.6])
assert.equal(mark.drawing.text, '上穿')
assert.deepEqual(evaluateFormula(def, bars.slice(0,3))[1].values, [null,null,null])
const values = src => evaluateFormula(compileFormula('RESULT:' + src + ';'), bars)[0].values
assert.deepEqual(values('STD(C+1000000000,2)'), [null,Math.sqrt(0.5),Math.sqrt(0.5),Math.sqrt(4.5)])
assert.deepEqual(values('MA(C,0)'), [3,2.5,2,2.5])
assert.deepEqual(values('EMA(C,3)'), [3,2.5,1.75,2.875])
assert.deepEqual(values('REF(C,1)'), [null,3,2,1])
assert.deepEqual(values('HHV(C,2)'), [null,3,2,4])
assert.deepEqual(values('LLV(C,2)'), [null,2,1,1])
assert.deepEqual(values('COUNT(C>1,2)'), [null,2,1,1])
assert.deepEqual(values('IF(C>=2 AND C<>3,2+3*4,DRAWNULL)'), [null,14,null,14])
assert.deepEqual(values('1/0'), [null,null,null,null])
assert.deepEqual(values('ma（close，2）'), [null,2.5,1.5,2.5])
const wh = compileFormula('PARAM[N,1,30,2]; X:MA(C,N),STICK;', 'wenhua')
assert.equal(evaluateFormula(wh,bars)[0].type, 'hist')
assert.deepEqual(evaluateFormula(wh,bars)[0].values, line.values)
assert.deepEqual(evaluateFormula(compileFormula('STICKLINE(C>2,C,O,2,0);'),bars)[0].drawing.end,[2,null,null,2])
for (const invalid of ['X:MA(C,-1);','X:MA(C,1.5);','X:EMA(C,0);','X:SMA(C,2,3);',
  'X:REF(C,0-1);','X:REF(C,1.5);','N:=2; X:STD(C,N-1);','A:=C;', 'X:C,NODRAW;', 'X:MA(C);', 'X:REFX(C,1);','X:REF(C,-1);',
  'X:C#DAY;', 'X:window.alert(1);','X:UNKNOWN;', '{N,2,4,1} X:MA(C,N);', 'X:MA(C,2;',
  "DRAWTEXT(1,L,'bad);", 'X:BACKSET(C,1);']) assert.throws(() => compileFormula(invalid), Error, invalid)

const [item] = readFormulaJson(JSON.stringify([{ name: 'DEMO', formula, isMain: true }]), 'tdx')
const saved = { ...item, id: 'custom_test' }
assert.throws(() => prepareLibrary([saved, { ...saved, id: 'custom_dup', name: 'demo' }]))
installLibrary(prepareLibrary([saved]))
const instance = makeInstance(saved.id)
assert.equal(instance.params.N,2)
instance.params.N = 3
assert.deepEqual(overlayLines(saved.id, bars, instance.params)[0].values,[null,null,2,7/3])
const prefs = normalizeIndicatorPrefs({ overlays: [instance], customized: true })
assert.deepEqual(prefs.overlays, [instance])
const local = compileFormula('N:=3; X:MA(C,N);', 'tdx', saved.params)
assert.deepEqual(local.params, [])
assert.deepEqual(evaluateFormula(local, bars)[0].values, [null,null,2,7/3])
assert.throws(() => validateFormulaParams(def, { N: 1.5 }))
const updated = prepareLibrary([{ ...saved, isMain: false }])
const empty = { overlays: [], subPanes: [] }
const full = { overlays: [instance], subPanes: Array.from({ length: 3 }, () => makeInstance('macd')) }
assert.throws(() => planFormulaChange(updated, [empty, full], 1, saved.id, 'limit'), /limit/)
assert.equal(library.get(saved.id).definition.isMain, true)
const plan = planFormulaChange(updated, [empty, full], 0, saved.id, 'limit')
assert.deepEqual(plan.map(p => p.subPanes.length), [1,4])
assert.equal(plan[1].subPanes[0].uid, instance.uid)
assert.equal(full.subPanes.length, 3)
const before = new Map(library)
installLibrary(prepareLibrary([{ ...saved, isMain: false, formula: '{N,1,2,1} AVG:MA(V,N);' }]))
const moved = migrateFormulas(prefs,before)
assert.equal(moved.overlays.length,0)
assert.equal(moved.subPanes[0].params.N,2)
assert.deepEqual(subPaneView(saved.id,bars,moved.subPanes[0].params,{},null,true).series[0].values,[null,1.5,2.5,3.5])
installLibrary(new Map())
assert.equal(migrateFormulas(moved,before).subPanes.length,0)
const program = compileFormula('D:=EMA(C,3)-EMA(C,5); X:D-EMA(D,4); Y:HHV(H,3)-LLV(L,2); DEV:STD(C,3); Z:REF(C,2); Q:IF(C>2,MA(C,2),DRAWNULL);')
const data = Array.from({ length: 128 }, (_, i) => ({ ...bars[i%4], time: i, high: i%7 }))
const replay = { source: data, instance: {}, count: 0 }
for (const count of [1,2,3,3,4,7,128,27,28,0,23]) {
  const lastBar = { ...data[count-1], close: 9, high: 10 }
  for (const partial of [lastBar, null]) {
    const prefix = data.slice(0,count)
    if (partial && count) prefix[count-1] = partial
    const incremental = evaluateFormula(program, data, {}, {}, 1, { ...replay, count, lastBar: partial })
    assert.deepEqual(incremental, evaluateFormula(program, prefix))
  }
}
let reads = 0
const tracked = new Proxy(data, { get(target, key) {
  if (Number.isInteger(Number(key))) reads++
  return target[key]
} })
evaluateFormula(program, tracked, {}, {}, 1, { ...replay, source: tracked, count: 120 })
reads = 0
evaluateFormula(program, tracked, {}, {}, 1, { ...replay, source: tracked, count: 121 })
assert.equal(reads, 2)

let points = []
const api = {
  setData(arr) { points = arr },
  update(p) { points[p.time] = p }
}
const plot = { values: [2,3,null,4] }
syncPlot(api, plot, bars, 2)
assert.equal(points[1].color, undefined)
syncPlot(api, plot, bars, 4)
assert.equal(points[1].color, 'transparent')
assert.deepEqual(points[2], { time: 2 })
plot.values[3] = null
syncPlot(api, plot, bars, 4)
assert.deepEqual(points[3], { time: 3 })
syncPlot(api, { values: [1,null], type: 'hist' }, bars, 2)
assert.equal(points[0].color, undefined)

const dir = mkdtempSync(join(tmpdir(), 'tr-settings-'))
try {
  const file = join(dir, 'settings.json')
  writeSettingsFile(file, { formulas: [saved] })
  writeSettingsFile(file, { formulas: [] })
  writeFileSync(file, '{')
  assert.deepEqual(readSettingsFile(file), { formulas: [saved] })
  assert.deepEqual(JSON.parse(readFileSync(file,'utf8')), { formulas: [saved] })
  unlinkSync(file)
  assert.deepEqual(readSettingsFile(file), { formulas: [saved] })
  assert.throws(() => writeSettingsFile(file, { invalid: 1n }))
  assert.deepEqual(readSettingsFile(file), { formulas: [saved] })
} finally {
  rmSync(dir, { recursive: true })
}
console.log('Formula parsing, historical calculations, drawing, persistence and migration checks passed')
