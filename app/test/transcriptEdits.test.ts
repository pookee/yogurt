import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AUDIO_SPEAKER } from '../src/shared/audioUpload'
import { isOwnLine } from '../src/shared/ownLine'
import { speakerColor } from '../src/shared/speakerColors'
import { transcriptSpeaker } from '../src/shared/transcript'
import { openStore, type Store } from '../src/main/store'
import { cleanEdits, editBlock, lineSpeaker, EDITS_MAX, LINE_MAX } from '../src/main/transcriptEdits'
import { transcriptEdits } from '../src/renderer/src/components/TranscriptEditor'
import { setup, call, json } from './mcpRig'

const dirs: string[] = []
const stores: Store[] = []
function fresh(): Store {
  const d = mkdtempSync(join(tmpdir(), 'yogurt-edit-'))
  dirs.push(d)
  const s = openStore(join(d, 'yogurt.db'))
  stores.push(s)
  return s
}
afterEach(() => {
  stores.splice(0).forEach((s) => s.close())
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }))
})
const base = { title: 'Kitchen table', endedAt: null, eventId: null, app: null, attendees: [], state: 'done' as const }

/** a talk in a room: both voices on the one microphone, so every line starts as the person's own */
function room(s: Store) {
  const m = s.createMeeting({ ...base, startedAt: Date.now() })
  s.addSegments([
    { meetingId: m.id, track: 'me', startMs: 1_000, endMs: 2_000, text: 'Did they tell you anything?', speaker: 'me' },
    { meetingId: m.id, track: 'me', startMs: 3_000, endMs: 4_000, text: 'No.', speaker: 'me' },
    { meetingId: m.id, track: 'me', startMs: 5_000, endMs: 6_000, text: 'She was at the', speaker: 'me' },
    { meetingId: m.id, track: 'me', startMs: 6_000, endMs: 7_000, text: 'bookshop.', speaker: 'me' },
  ])
  return { m, ids: s.segments(m.id).map((l) => l.id) }
}

describe('who said a line', () => {
  it('the speaker decides; the track only says which audio it was heard on', () => {
    expect(isOwnLine({ track: 'me', speaker: 'me' })).toBe(true)
    expect(isOwnLine({ track: 'me', speaker: null })).toBe(true)
    expect(isOwnLine({ track: 'me', speaker: 'Marie' })).toBe(false)
    expect(isOwnLine({ track: 'them', speaker: 'me' })).toBe(true)
    expect(isOwnLine({ track: 'them', speaker: null })).toBe(false)
    expect(transcriptSpeaker({ track: 'me', speaker: 'Marie' })).toBe('Marie')
    expect(transcriptSpeaker({ track: 'me', speaker: 'me' })).toBe('You')
    expect(transcriptSpeaker({ track: 'them', speaker: null })).toBe('Them')
  })
  it('someone in the room gets a colour, like a name from the call; the person and an audio file do not', () => {
    const order = ['Marie', 'Ann Lee']
    expect(speakerColor('me', 'Marie', order)).toBe(0)
    expect(speakerColor('them', 'Ann Lee', order)).toBe(1)
    expect(speakerColor('me', 'me', order)).toBeUndefined()
    expect(speakerColor('them', AUDIO_SPEAKER, [AUDIO_SPEAKER])).toBeUndefined()
  })
})

describe('checking corrections', () => {
  it('keeps words tidied, names Yogurt keeps, and the person under their own name', () => {
    expect(cleanEdits([{ id: 3, text: '  Ah  non,\nnon. ' }, { id: 4, speaker: 'Marie' }, { id: 5, speaker: 'sam rivera' }, { id: 6, speaker: '' }, { id: 7, remove: true }], ['Sam Rivera']))
      .toEqual([{ id: 3, text: 'Ah non, non.' }, { id: 4, speaker: 'Marie' }, { id: 5, speaker: 'me' }, { id: 6, speaker: null }, { id: 7, remove: true }])
    expect(lineSpeaker(AUDIO_SPEAKER)).toBe(AUDIO_SPEAKER)
  })
  it('turns the whole request down for one bad change, so nothing is half saved', () => {
    expect(cleanEdits([])).toBeNull()
    expect(cleanEdits('nope')).toBeNull()
    expect(cleanEdits([{ id: 1, text: 'fine' }, { id: 2, text: '   ' }])).toBeNull()
    expect(cleanEdits([{ id: 1, text: 'x'.repeat(LINE_MAX + 1) }])).toBeNull()
    expect(cleanEdits([{ id: 1, speaker: 'Someone: with a caption' }])).toBeNull()
    expect(cleanEdits([{ id: 1, speaker: 'one two three four five six seven' }])).toBeNull()
    expect(cleanEdits([{ id: 1, text: 'a' }, { id: 1, text: 'b' }])).toBeNull()
    expect(cleanEdits([{ id: 1.5, text: 'a' }])).toBeNull()
    expect(cleanEdits([{ id: 1 }])).toBeNull()
    expect(cleanEdits(Array.from({ length: EDITS_MAX + 1 }, (_, i) => ({ id: i + 1, remove: true })))).toBeNull()
  })
  it('waits while the meeting records or its transcript is still being written', () => {
    const s = fresh()
    expect(editBlock(undefined)).toBe('missing')
    expect(editBlock(s.createMeeting({ ...base, state: 'recording', startedAt: 1 }))).toBe('recording')
    const again = s.createMeeting({ ...base, startedAt: 2 })
    s.updateMeeting(again.id, { transcriptionAgain: true })
    expect(editBlock(s.meeting(again.id))).toBe('transcribing')
    const writing = s.createMeeting({ ...base, startedAt: 3 })
    s.updateMeeting(writing.id, { transcriptionState: 'transcribing' })
    expect(editBlock(s.meeting(writing.id))).toBe('transcribing')
    expect(editBlock(s.createMeeting({ ...base, startedAt: 4 }))).toBeNull()
    const trashed = s.createMeeting({ ...base, startedAt: 5 })
    s.trashMeeting(trashed.id)
    expect(editBlock(s.meeting(trashed.id))).toBe('missing')
  })
})

describe('saving corrections', () => {
  it('gives a line in the room to someone else, joins two lines and keeps the audio track', () => {
    const s = fresh()
    const { m, ids: [ask, no, start, end] } = room(s)
    expect(s.editSegments(m.id, [{ id: no, speaker: 'Marie' }, { id: start, text: 'She was at the bookshop.', speaker: 'Marie' }, { id: end, remove: true }])).toBe(3)
    expect(s.segments(m.id).map((l) => [l.id, l.track, l.speaker, l.text])).toEqual([
      [ask, 'me', 'me', 'Did they tell you anything?'],
      [no, 'me', 'Marie', 'No.'],
      [start, 'me', 'Marie', 'She was at the bookshop.'],
    ])
    expect(s.speakerOrder(m.id)).toEqual(['Marie'])
  })
  it('search finds the corrected words and no longer the old ones', () => {
    const s = fresh()
    const { m, ids: [, , start, end] } = room(s)
    s.editSegments(m.id, [{ id: start, text: 'She was at the FNAC.' }, { id: end, remove: true }])
    expect(s.search('FNAC', 10).map((h) => h.meetingId)).toEqual([m.id])
    expect(s.search('bookshop', 10)).toEqual([])
  })
  it('leaves other meetings alone and counts only real changes', () => {
    const s = fresh()
    const a = room(s), b = room(s)
    expect(s.editSegments(a.m.id, [{ id: b.ids[0], remove: true }, { id: a.ids[0], text: 'Did they tell you anything?' }, { id: a.ids[1], speaker: 'me' }])).toBe(0)
    expect(s.segments(b.m.id)).toHaveLength(4)
  })
})

describe('the editor sends only what changed', () => {
  const saved = [
    { id: 1, track: 'me' as const, startMs: 0, text: 'Hello there', speaker: 'me' },
    { id: 2, track: 'me' as const, startMs: 1, text: 'Hi', speaker: 'me' },
    { id: 3, track: 'them' as const, startMs: 2, text: 'Bye', speaker: null },
  ]
  it('new words, a new speaker, and an emptied or removed line', () => {
    expect(transcriptEdits(saved, [
      { id: 1, startMs: 0, text: 'Hello  there ', speaker: 'me', removed: false },
      { id: 2, startMs: 1, text: 'Hi!', speaker: 'Marie', removed: false },
      { id: 3, startMs: 2, text: ' ', speaker: null, removed: false },
    ])).toEqual([{ id: 2, text: 'Hi!', speaker: 'Marie' }, { id: 3, remove: true }])
    expect(transcriptEdits(saved, saved.map((l) => ({ id: l.id, startMs: l.startMs, text: l.text, speaker: l.speaker, removed: l.id === 1 })))).toEqual([{ id: 1, remove: true }])
  })
})

describe('edit_transcript, for AI apps', () => {
  it('names the voices in the transcript and gives each line its id', async () => {
    const { mcp, older, logs } = setup({ changes: true })
    const lines = await json(mcp, 'get_transcript', { id: older.id, format: 'lines' }) as Array<{ line: number; speaker: string; is_me: boolean; text: string }>
    expect(lines.map((l) => [l.speaker, l.is_me])).toEqual([['Sam Rivera', true], ['Ann Lee', false], ['Them', false]])
    const r = await call(mcp, 'edit_transcript', { id: older.id, changes: [
      { line: lines[0].line, speaker: 'Dana Smith', text: 'Can we keep travel flat, Ann?' },
      { line: lines[2].line, speaker: 'Sam Rivera' },
      { line: lines[1].line, remove: true },
    ] })
    expect(r.isError).toBe(false)
    expect((await call(mcp, 'get_transcript', { id: older.id })).text).toBe('[00:05] Dana Smith: Can we keep travel flat, Ann?\n[01:10] Sam Rivera: Sure.')
    expect(logs).toContain(`edit_transcript changed ${older.id}`)
  })
  it('says which line it does not know, and saves nothing', async () => {
    const { mcp, store, older } = setup({ changes: true })
    const before = JSON.stringify(store.segments(older.id))
    const lines = await json(mcp, 'get_transcript', { id: older.id, format: 'lines' }) as Array<{ line: number }>
    const r = await call(mcp, 'edit_transcript', { id: older.id, changes: [{ line: lines[0].line, text: 'changed' }, { line: 999_999, text: 'x' }] })
    expect(r).toEqual({ isError: true, text: expect.stringContaining('No line 999999') })
    expect(JSON.stringify(store.segments(older.id))).toBe(before)
  })
  it('turns down a bad change with what is allowed', async () => {
    const { mcp, older } = setup({ changes: true })
    const [first] = await json(mcp, 'get_transcript', { id: older.id, format: 'lines' }) as Array<{ line: number }>
    expect((await call(mcp, 'edit_transcript', { id: older.id, changes: [{ line: first.line, text: '' }] })).text).toContain("can't be saved, so none were")
  })
  it('waits for a recording to stop', async () => {
    const { mcp, store } = setup({ changes: true })
    const live = store.createMeeting({ title: 'Live', endedAt: null, eventId: null, app: null, attendees: [], state: 'recording', startedAt: Date.now() })
    store.addSegments([{ meetingId: live.id, track: 'me', startMs: 0, endMs: 1, text: 'hi', speaker: 'me' }])
    const [line] = store.segments(live.id)
    expect((await call(mcp, 'edit_transcript', { id: live.id, changes: [{ line: line.id, speaker: 'Marie' }] })).text).toContain('is recording')
  })
})
