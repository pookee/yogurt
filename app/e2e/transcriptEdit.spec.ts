import { _electron as electron, expect, test, type ElectronApplication } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const main = join(import.meta.dirname, '../out/main/index.js')
const fake = <T>(app: ElectronApplication, fn: string, arg?: unknown): Promise<T> =>
  app.evaluate((_e, [fn, arg]) => (globalThis as unknown as Record<string, Record<string, (a?: unknown) => unknown>>).__fake__[fn as string](arg), [fn, arg] as const) as Promise<T>

test('correcting the transcript names a voice in the room, fixes words and removes a line, all saved at once', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'yogurt-transcript-edit-'))
  const app = await electron.launch({ args: [main], env: { ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: userData } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    const id = await fake<string>(app, 'bigMeeting', 6)
    await fake(app, 'go', `/note/${id}`)
    await page.getByRole('tab', { name: 'Transcript', exact: true }).click()
    await expect(page.getByTestId('transcript-line').first()).toBeVisible()
    const before = await page.evaluate((id) => window.yogurt.transcript.get(id), id)
    const mine = before.findIndex((l) => l.track === 'me')

    await page.getByTestId('transcript-edit').click()
    const rows = page.getByTestId('transcript-edit-line')
    await expect(rows).toHaveCount(before.length)
    // a mic line goes to someone in the room, typed once, then picked again for another line
    await rows.nth(mine).getByTestId('transcript-edit-who').selectOption({ label: 'Someone else…' })
    await rows.nth(mine).getByTestId('transcript-edit-name').fill('Marie')
    await rows.nth(mine).getByTestId('transcript-edit-name').press('Enter')
    await expect(rows.nth(mine).getByTestId('transcript-edit-who')).toHaveValue('Marie')
    await rows.nth(1).getByTestId('transcript-edit-text').fill('Corrected words.')
    await rows.nth(2).getByTestId('transcript-edit-remove').click()
    await expect(rows.nth(2)).toHaveAttribute('data-removed', 'true')
    await expect(page.getByTestId('transcript-edit-save')).toHaveText(/Save 3 changes|Save 2 changes/)
    await page.screenshot({ path: join(process.env.YOGURT_SHOTS ?? userData, 'transcript-editor.png') })
    await page.getByTestId('transcript-edit-save').click()

    await expect(page.getByTestId('transcript-editor')).toHaveCount(0)
    await expect(page.getByTestId('transcript-who').filter({ hasText: 'Marie' })).toHaveCount(1)
    await expect(page.getByTestId('transcript-text').filter({ hasText: 'Corrected words.' })).toHaveCount(1)
    const after = await page.evaluate((id) => window.yogurt.transcript.get(id), id)
    expect(after).toHaveLength(before.length - 1)
    expect(after.find((l) => l.id === before[mine].id)).toMatchObject({ track: 'me', speaker: 'Marie' })
    expect(after.find((l) => l.id === before[2].id)).toBeUndefined()
    await page.screenshot({ path: join(process.env.YOGURT_SHOTS ?? userData, 'transcript-corrected.png') })
  } finally {
    await app.close()
  }
})
