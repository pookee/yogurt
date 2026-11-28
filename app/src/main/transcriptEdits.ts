import { AUDIO_SPEAKER } from '../shared/audioUpload'
import { ME_SPEAKER } from '../shared/ownLine'
import { speakerName } from './speakerName'
import type { Meeting, SegmentEdit } from './store'

/** at most this many lines change at once: a long meeting, every line corrected */
export const EDITS_MAX = 5000
/** a line's words, at most */
export const LINE_MAX = 4000

/** Why a meeting's transcript can't be corrected now: it records, or its lines are still being written or written again */
export type EditBlock = 'missing' | 'recording' | 'transcribing'
export function editBlock(m: Meeting | undefined): EditBlock | null {
  if (!m || m.trashedAt != null) return 'missing'
  if (m.state === 'recording' || m.state === 'prepared') return 'recording'
  if (m.transcriptionAgain || m.transcriptionState === 'preparing' || m.transcriptionState === 'queued' || m.transcriptionState === 'transcribing') return 'transcribing'
  return null
}

/** a line's words as saved: one line of text, spaces tidied */
export const lineText = (v: unknown): string | null => {
  if (typeof v !== 'string') return null
  const text = v.replace(/\s+/g, ' ').trim()
  return text && text.length <= LINE_MAX ? text : null
}

/**
 * Who said a line, as saved: 'me' for the person using Yogurt (their own name counts too), a name for anyone else,
 * null for the call's unnamed side, or an audio file's voice. undefined: not a name Yogurt keeps.
 */
export const lineSpeaker = (v: unknown, myNames: readonly string[] = []): string | null | undefined => {
  if (v === null || v === '') return null
  if (v === ME_SPEAKER || v === AUDIO_SPEAKER) return v
  const name = speakerName(v)
  if (!name) return undefined
  const fold = (s: string) => s.trim().toLowerCase()
  return myNames.some((n) => n.trim() && fold(n) === fold(name)) ? ME_SPEAKER : name
}

/**
 * The corrections asked for, checked: each line by its id, once, with new words, a speaker or remove. A bad one makes
 * the whole request bad (null), so nothing is half saved.
 */
export function cleanEdits(raw: unknown, myNames: readonly string[] = []): SegmentEdit[] | null {
  if (!Array.isArray(raw) || !raw.length || raw.length > EDITS_MAX) return null
  const seen = new Set<number>(), out: SegmentEdit[] = []
  for (const r of raw) {
    if (!r || typeof r !== 'object') return null
    const e = r as Record<string, unknown>
    if (!Number.isSafeInteger(e.id) || Number(e.id) < 1 || seen.has(Number(e.id))) return null
    const id = Number(e.id)
    seen.add(id)
    if (e.remove === true) { out.push({ id, remove: true }); continue }
    const edit: SegmentEdit = { id }
    if (e.text !== undefined) { const text = lineText(e.text); if (text === null) return null; edit.text = text }
    if (e.speaker !== undefined) { const speaker = lineSpeaker(e.speaker, myNames); if (speaker === undefined) return null; edit.speaker = speaker }
    if (edit.text === undefined && edit.speaker === undefined) return null
    out.push(edit)
  }
  return out
}
