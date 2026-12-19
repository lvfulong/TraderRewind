import React, { useEffect, useMemo, useRef, useState } from 'react'
import { FileUp, Plus, Trash2, X } from 'lucide-react'
import { compileFormula, type Formula, type SavedFormula } from '@shared/utils/formula'
import { prepareLibrary, readFormulaJson, validateFormula } from '@shared/utils/formula-library'
import { createInstanceUid } from '@shared/utils/indicators'
import { useT } from '../../i18n'

const example = "{N,1,60,2}\nAVGX:=MA(CLOSE,N);\nBASE:AVGX,COLORRED,LINETHICK2;\nDRAWTEXT(CROSS(CLOSE,AVGX),LOW,'上穿'),COLORYELLOW;"
const empty: Formula = { name: '', formula: '', dialect: 'tdx', isMain: true, params: [] }
const input = 'rounded-md border border-[var(--border-strong)] bg-[var(--surface-1)] px-2 py-1.5 outline-none focus:border-[var(--c-accent)]'
const button = 'inline-flex items-center justify-center gap-1.5 rounded-md border border-[var(--border-strong)] px-3 py-1.5 hover:bg-[var(--surface-3)] disabled:opacity-40'

interface Props {
  list: SavedFormula[]
  target?: string
  onClose: () => void
  onSave: (next: SavedFormula[], apply?: SavedFormula) => Promise<void>
}

export function FormulaDialog({ list, target, onClose, onSave }: Props) {
  const { locale } = useT()
  const en = locale === 'en'
  const ref = useRef<HTMLDialogElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<Formula>(empty)
  const [id, setId] = useState('')
  const [batch, setBatch] = useState<Formula[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState(false)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  const check = useMemo(() => {
    if (!draft.formula.trim()) return {}
    try { return { program: compileFormula(draft.formula, draft.dialect, draft.params) } }
    catch (e) { return { message: (e as Error).message } }
  }, [draft])
  function select(item?: SavedFormula) {
    setId(item?.id ?? '')
    setDraft(item ?? empty)
    setBatch([])
    setError('')
    setDeleting(false)
  }
  async function read(file: File) {
    setError('')
    setDeleting(false)
    try {
      if (file.size > 1024 * 1024) throw Error('文件最大 1 MB')
      const bytes = await file.arrayBuffer()
      let text: string
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
      catch { text = new TextDecoder('gb18030').decode(bytes) }
      if (text.includes('\0')) throw Error('仅支持纯文本和 JSON 公式')
      const dialect = /\.wh$/i.test(file.name) || /^\s*PARAM\s*\[/im.test(text)
        ? 'wenhua' : /\.tdx$/i.test(file.name) ? 'tdx' : draft.dialect
      const imported = /\.json$/i.test(file.name)
        ? readFormulaJson(text, dialect)
        : [{ ...empty, dialect, isMain: draft.isMain, name: file.name.replace(/\.[^.]+$/, ''), formula: text }]
      select()
      setDraft(imported[0])
      if (imported.length > 1) setBatch(imported)
    } catch (e) { setError((e as Error).message) }
  }
  async function save(apply = false, remove = false) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const added: SavedFormula[] = remove ? [] : (batch.length ? batch : [draft]).map(item => ({
        ...validateFormula(item), id: (id || 'custom_' + createInstanceUid()) as SavedFormula['id']
      }))
      const next = id ? list.flatMap(item => item.id === id ? added : [item]) : [...list, ...added]
      prepareLibrary(next)
      await onSave(next, apply ? added[0] : undefined)
      onClose()
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  const disabled = busy || !draft.name.trim() || !check.program
  return (
    <dialog ref={ref} aria-label={en ? 'Custom indicators' : '自定义指标'}
      onCancel={e => { e.preventDefault(); if (!busy) onClose() }}
      onKeyDown={e => e.stopPropagation()}
      onChange={() => { setDeleting(false); setError('') }}
      className="m-auto w-[800px] max-w-[94vw] rounded-xl border border-[var(--border-strong)] bg-[var(--surface-2)] p-0 text-xs text-[var(--text-primary)] shadow-2xl backdrop:bg-black/60">
      <header className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3">
        <strong className="text-sm">{en ? 'Custom indicators' : '自定义指标'}</strong>
        <button disabled={busy} onClick={onClose} aria-label={en ? 'Close' : '关闭'}><X size={17}/></button>
      </header>
      <div className="flex max-h-[76vh] overflow-y-auto">
        <aside className="w-44 shrink-0 overflow-y-auto border-r border-[var(--border-subtle)] bg-[var(--surface-1)] p-3">
          <button className={button + ' w-full'} onClick={() => select()}><Plus size={14}/>{en ? 'New formula' : '新建公式'}</button>
          <div className="mb-2 mt-5 text-[11px] text-[var(--text-faint)]">{en ? 'My indicators' : '我的指标'} · {list.length}</div>
          {list.map(item => (
            <button key={item.id} onClick={() => select(item)}
              className={'block w-full truncate rounded px-2 py-2 text-left hover:bg-[var(--surface-3)] ' + (item.id === id ? 'bg-[var(--c-accent-tint)] text-[var(--c-accent)]' : '')}>
              <small className="mr-2 text-[var(--text-faint)]">{item.dialect === 'tdx' ? 'TDX' : 'WH'}</small>{item.name}
            </button>
          ))}
        </aside>
        <div className="min-w-0 flex-1 space-y-3 p-5">
          <div className="flex items-center gap-3">
            <input type="file" hidden ref={picker} accept=".txt,.json,.tdx,.wh,.formula" onChange={e => {
              const file = e.target.files?.[0]
              if (file) void read(file)
              e.target.value = ''
            }}/>
            <button className={button} onClick={() => picker.current?.click()}><FileUp size={14}/>{en ? 'Import file' : '导入文件'}</button>
            <span className="text-[11px] text-[var(--text-faint)]">TXT · JSON · UTF-8 / GBK</span>
            <button className="ml-auto text-[var(--c-accent)]" onClick={() => {
              select()
              setDraft({ ...empty, name: 'DEMO', formula: example })
            }}>{en ? 'Load example' : '载入示例'}</button>
          </div>
          {batch.length ? (
            <div className="max-h-72 overflow-auto rounded-md bg-[var(--surface-1)] p-3">
              {batch.map((item,i) => <p key={i} className="py-1">{item.dialect.toUpperCase()} · {item.name}</p>)}
            </div>
          ) : <>
            <div className="flex gap-2">
              <input value={draft.name} maxLength={48} placeholder={en ? 'Indicator name' : '指标名称'}
                className={input + ' min-w-0 flex-1'} onChange={e => setDraft({ ...draft, name: e.target.value })}/>
              <select className={input} value={draft.dialect} onChange={e => setDraft({ ...draft, dialect: e.target.value as Formula['dialect'], params: [] })}>
                <option value="tdx">{en ? 'Tongdaxin' : '通达信'}</option>
                <option value="wenhua">{en ? 'Wenhua' : '文华财经'}</option>
              </select>
              <select className={input} value={draft.isMain ? 'main' : 'sub'} onChange={e => setDraft({ ...draft, isMain: e.target.value === 'main' })}>
                <option value="main">{en ? 'Overlay' : '主图叠加'}</option>
                <option value="sub">{en ? 'Subpane' : '独立副图'}</option>
              </select>
            </div>
            <textarea spellCheck={false} value={draft.formula} maxLength={32768}
              placeholder={en ? 'Paste formula here' : '在这里粘贴指标公式'}
              className={input + ' min-h-[160px] w-full resize-y font-mono text-[13px] leading-6'} rows={9}
              onChange={e => setDraft({ ...draft, formula: e.target.value })}/>
            <div className="text-[11px] leading-5 text-[var(--text-muted)]">
              {en ? 'Parameter' : '参数'} · <code>{draft.dialect === 'tdx' ? '{N,1,60,2}' : 'PARAM[N,1,60,2];'}</code>
              <span className="mx-3">|</span>MA · EMA · SMA · REF · CROSS · IF · HHV · LLV · DRAWTEXT
              {check.program && <div className="text-[var(--c-accent)]">
                {check.program.statements.filter(s => s.visible).map(s => s.name.startsWith('$') ? s.expr.op : s.name).join(' · ')}
                {check.program.params.map(p => <span className="ml-3" key={p.name}>{p.name}={p.defaultValue} [{p.min}, {p.max}]</span>)}
              </div>}
            </div>
          </>}
          {(check.message || error) && <p role="alert" className="break-words text-rose-400">{check.message || error}</p>}
          <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] pt-3">
            {id && <button disabled={busy} onClick={() => deleting ? void save(false, true) : setDeleting(true)}
              className="mr-auto flex items-center gap-1 text-rose-400"><Trash2 size={13}/>
              {deleting ? (en ? 'Confirm deletion' : '确认删除并移除实例') : (en ? 'Delete' : '删除')}</button>}
            <button disabled={disabled} className={button} onClick={() => void save()}>
              {batch.length ? (en ? 'Import ' : '批量导入 ') + batch.length : (en ? 'Save' : '保存')}
            </button>
            {target && !batch.length && <button disabled={disabled}
              className="rounded-md bg-[var(--c-accent)] px-3 py-2 font-medium text-white disabled:opacity-40"
              onClick={() => void save(true)}>{en ? 'Save and add to ' : '保存并添加到'}{target}</button>}
          </div>
        </div>
      </div>
    </dialog>
  )
}
