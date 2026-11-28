import { useMemo, useState, type KeyboardEvent } from 'react'
import type { Segment, TranscriptEdit, TranscriptEditResult } from '../../../shared/types'
import { AUDIO_SPEAKER } from '../../../shared/audioUpload'
import { isOwnLine, ME_SPEAKER } from '../../../shared/ownLine'
import { clock } from '../../../shared/transcript'
import { t } from '../../../shared/i18n'
import { useLanguage } from '../i18n'
import { RotateCcw, X } from './Icons'

type Line = Pick<Segment, 'id' | 'track' | 'startMs' | 'text' | 'speaker'>
type Draft = { id: number; startMs: number; text: string; speaker: string | null; removed: boolean }

/** the picker's values that are not a name: the call's unnamed side, and a new name to type */
const THEM = '\u0000them', SOMEONE = '\u0000someone'
/** a line's speaker as saved: 'me' for the person using Yogurt, a name, or null for the call's unnamed side */
const speakerOf = (l: Pick<Line, 'track' | 'speaker'>) => (isOwnLine(l) ? ME_SPEAKER : l.speaker)
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim()
/** a name Yogurt keeps: one line, at most 60 characters and 6 words, with a letter (main/speakerName) */
const nameOk = (s: string) => s.length <= 60 && /\p{L}/u.test(s) && s.split(' ').length <= 6

/** what changed against the saved lines: only those go to Yogurt; an emptied line is removed */
export function transcriptEdits(saved: Line[], drafts: Draft[]): TranscriptEdit[] {
  const before = new Map(saved.map((l) => [l.id, l]))
  return drafts.flatMap((d): TranscriptEdit[] => {
    const was = before.get(d.id)
    if (!was) return []
    const text = tidy(d.text)
    if (d.removed || !text) return [{ id: d.id, remove: true }]
    const edit: TranscriptEdit = { id: d.id }
    if (text !== tidy(was.text)) edit.text = text
    if (d.speaker !== speakerOf(was)) edit.speaker = d.speaker
    return edit.text === undefined && edit.speaker === undefined ? [] : [edit]
  })
}

const failure = (r: TranscriptEditResult) =>
  r === 'invalid' ? t("Some changes couldn't be saved, so none were. Check that each name is short.")
    : r === 'missing' ? t('This meeting is gone.')
      : r === 'saved' ? '' : t("The transcript can't be corrected while Yogurt is still writing it.")

/**
 * The transcript, corrected by the person: who said each line (in a room everyone is heard on the one microphone),
 * its words, or the line gone. Nothing is saved until Save; the summary stays as it is until it is written again.
 */
export function TranscriptEditor({ id, lines, onDone }: { id: string; lines: Line[]; onDone: () => void }) {
  useLanguage()
  const [drafts, setDrafts] = useState<Draft[]>(() => lines.map((l) => ({ id: l.id, startMs: l.startMs, text: l.text, speaker: speakerOf(l), removed: false })))
  const [added, setAdded] = useState<string[]>([])
  /** the line whose new speaker is being typed */
  const [naming, setNaming] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const audio = useMemo(() => lines.some((l) => l.speaker === AUDIO_SPEAKER), [lines])
  const them = useMemo(() => lines.some((l) => l.track === 'them' && !l.speaker), [lines])
  // the names to pick from: the transcript's, in the order they first speak, then the ones typed here
  const names = useMemo(() => [...new Set([...drafts.map((d) => d.speaker), ...added]
    .filter((s): s is string => !!s && s !== ME_SPEAKER && s !== AUDIO_SPEAKER))], [drafts, added])
  const edits = useMemo(() => transcriptEdits(lines, drafts), [lines, drafts])
  const change = (lineId: number, patch: Partial<Draft>) => setDrafts((cur) => cur.map((d) => (d.id === lineId ? { ...d, ...patch } : d)))

  const pick = (lineId: number, value: string) => {
    if (value === SOMEONE) { setNaming(lineId); return }
    change(lineId, { speaker: value === THEM ? null : value })
  }
  const named = (lineId: number, value: string) => {
    const name = tidy(value)
    setNaming(null)
    if (!name || !nameOk(name)) return
    setAdded((cur) => (cur.includes(name) ? cur : [...cur, name]))
    change(lineId, { speaker: name })
  }
  const save = async () => {
    if (!edits.length) { onDone(); return }
    setSaving(true); setError('')
    try {
      const r = await window.yogurt.transcript.edit(id, edits)
      if (r === 'saved') onDone()
      else setError(failure(r))
    } catch (e) {
      console.error('could not save the transcript', e)
      setError(t("Couldn't save the transcript. Try again."))
    } finally { setSaving(false) }
  }
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && naming === null) { e.stopPropagation(); onDone() }
    else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void save() }
  }

  return (
    <div data-testid="transcript-editor" className="transcript-editor" onKeyDown={keys}>
      <div className="transcript-editor-head">
        <p className="transcript-editor-hint">{t('Pick who said each line, fix the words, or remove a line. The summary stays as it is until you write it again.')}</p>
        <div className="transcript-editor-actions">
          <button type="button" data-testid="transcript-edit-cancel" className="ghost-btn" onClick={onDone} disabled={saving}>{t('Cancel')}</button>
          <button type="button" data-testid="transcript-edit-save" className="workspace-button" onClick={() => void save()} disabled={saving}>
            {edits.length ? t('Save {count} changes', { count: edits.length }) : t('Done')}
          </button>
        </div>
      </div>
      {error && <p role="alert" data-testid="transcript-edit-error" className="transcript-editor-error">{error}</p>}
      <ol className="transcript-editor-lines">
        {drafts.map((d) => {
          const time = clock(d.startMs)
          const value = d.speaker === null ? THEM : d.speaker
          return (
            <li key={d.id} data-testid="transcript-edit-line" data-removed={d.removed || undefined} className="transcript-editor-line">
              <time className="transcript-editor-time tabular-nums text-muted">{time}</time>
              {naming === d.id
                ? <input autoFocus data-testid="transcript-edit-name" className="transcript-editor-field transcript-editor-who" maxLength={60}
                    placeholder={t('Their name')} aria-label={t('Who said this, at {time}', { time })}
                    onBlur={(e) => named(d.id, e.currentTarget.value)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing) return
                      if (e.key === 'Enter') { e.preventDefault(); named(d.id, e.currentTarget.value) }
                      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setNaming(null) }
                    }} />
                : <select data-testid="transcript-edit-who" className="transcript-editor-field transcript-editor-who" value={value} disabled={d.removed}
                    aria-label={t('Who said this, at {time}', { time })} onChange={(e) => pick(d.id, e.target.value)}>
                    <option value={ME_SPEAKER}>{t('You')}</option>
                    {names.map((n) => <option key={n} value={n}>{n}</option>)}
                    {them && <option value={THEM}>{t('Them')}</option>}
                    {audio && <option value={AUDIO_SPEAKER}>{t('Audio')}</option>}
                    <option value={SOMEONE}>{t('Someone else…')}</option>
                  </select>}
              <textarea data-testid="transcript-edit-text" dir="auto" rows={1} className="transcript-editor-field transcript-editor-text" value={d.text} disabled={d.removed}
                aria-label={t('What was said at {time}', { time })} onChange={(e) => change(d.id, { text: e.target.value })} />
              <button type="button" data-testid="transcript-edit-remove" className="ghost-btn workspace-icon"
                aria-label={d.removed ? t('Keep this line') : t('Remove this line')} title={d.removed ? t('Keep this line') : t('Remove this line')}
                onClick={() => change(d.id, { removed: !d.removed })}>
                {d.removed ? <RotateCcw size={14} aria-hidden="true" /> : <X size={14} aria-hidden="true" />}
              </button>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
