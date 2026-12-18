import { expect, test, type Page } from '@playwright/test'

const endpoint = '**/api/import/youtube-music'
const link = 'https://music.youtube.com/watch?v=ab_cde-fghi'
const result = {
    title: 'The Lantern',
    artist: 'Example Band',
    versions: [
        { album: 'First take', duration: 30, lyrics: '[00:02.30] First take only', bpm: 164 },
        { album: 'Second take', duration: 40, lyrics: '[00:04] Opening\n[00:06.50] Final' },
    ],
}
async function open(page: Page) {
    await page.goto('/')
    await page.getByRole('button', { name: 'New song' }).click()
    await page.getByText('Import from YouTube Music', { exact: true }).click()
    return page.getByLabel('YouTube Music share link')
}

test('previews versions, applies only on request, and saves an offline private song', async ({
    page,
    context,
}) => {
    const ids: unknown[] = []
    await page.route(endpoint, async (route) => {
        ids.push(route.request().postDataJSON())
        await route.fulfill({ json: result })
    })
    await page.setViewportSize({ width: 320, height: 680 })
    const input = await open(page)
    await input.fill(link + '&si=do-not-send&drli=1')
    await expect(page.getByText('First take only', { exact: true })).toBeVisible()
    await expect(page.getByLabel('Reference BPM')).toHaveValue('164')
    await expect(page.getByText(/ReccoBeats estimates 164 BPM/)).toBeVisible()
    await expect(page.getByRole('link', { name: 'Look up BPM on SongBPM' })).toBeVisible()
    expect(ids).toEqual([{ videoId: 'ab_cde-fghi', deferTempo: true }])
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('')
    await page.getByLabel('LRCLIB recording').selectOption({ index: 1 })
    await expect(page.getByText('Opening', { exact: true })).toBeVisible()
    await expect(page.getByLabel('Reference BPM')).toHaveValue('120')
    await expect(page.getByText(/No matching tempo found/)).toBeVisible()
    await expect(page.getByRole('link', { name: 'Look up BPM on SongBPM' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.getByLabel('Reference BPM').fill('96')
    const timing = page.getByRole('combobox', { name: 'Line timing' })
    await expect(timing).toHaveValue('beats')
    await expect(page.getByText(/First line at 0:03.75/)).toBeVisible()
    await timing.selectOption('exact')
    await expect(page.getByText(/First line at 0:04/)).toBeVisible()
    await page.getByRole('button', { name: 'Use in private draft' }).click()
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue(result.title)
    await expect(page.getByLabel('Artist', { exact: true })).toHaveValue(result.artist)
    await expect(page.getByLabel('YouTube Music link (optional)')).toHaveValue(link)
    await expect(page.getByLabel('Song BPM', { exact: true })).toHaveValue('96')
    await expect(page.getByLabel('Count-in beats (0 = off)')).toHaveValue('0')
    const lyrics = '[pause seconds=4]\n[line beats=4] Opening\n[line beats=53.6] Final'
    await expect(page.getByLabel('Lyrics', { exact: true })).toHaveValue(lyrics)
    await expect(input).toHaveCount(0)
    await page.getByRole('button', { name: 'Save song', exact: true }).click()
    await expect(page.locator('.song-open')).toHaveCount(1)
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready
    })
    await context.setOffline(true)
    await page.reload()
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await expect(page.getByLabel('Lyrics', { exact: true })).toHaveValue(lyrics)
    await expect(page.getByText('Import from YouTube Music')).toHaveCount(0)
})

test('keeps timing choices with each recording and accepts a fractional tempo', async ({
    page,
}) => {
    await page.route(endpoint, (route) => route.fulfill({ json: result }))
    await (await open(page)).fill(link)
    const recording = page.getByLabel('LRCLIB recording')
    const timing = page.getByRole('combobox', { name: 'Line timing' })
    await page.getByLabel('Reference BPM').fill('115.7')
    await timing.selectOption('exact')
    await page.getByText(/Adjust intro/).click()
    await page.getByRole('button', { name: 'Show lyrics 50 ms later' }).click()
    await page.getByText(/Possible instrumental breaks/).click()
    await page.getByRole('checkbox', { name: /First take only/ }).check()
    await recording.selectOption({ index: 1 })
    await expect(timing).toHaveValue('beats')
    await expect(page.getByText('Adjust intro · 0 ms')).toBeVisible()
    await recording.selectOption({ index: 0 })
    await expect(timing).toHaveValue('exact')
    await page.getByRole('button', { name: 'Use in private draft' }).click()
    await expect(page.getByLabel('Song BPM', { exact: true })).toHaveValue('115.7')
    await expect(page.getByLabel('Lyrics', { exact: true })).toHaveValue(
        /^\[pause seconds=2.35\]\n\[line beats=4\] First take only\n\[pause seconds=/,
    )
})

test('helps reset an invalid intro adjustment without changing the chosen timing', async ({
    page,
}) => {
    await page.route(endpoint, (route) =>
        route.fulfill({
            json: {
                ...result,
                versions: [{ album: 'Studio', duration: 4, lyrics: '[00:00.30] First', bpm: 120 }],
            },
        }),
    )
    const input = await open(page)
    await input.fill(link)
    const timing = page.getByRole('combobox', { name: 'Line timing' })
    const apply = page.getByRole('button', { name: 'Use in private draft' })
    await page.getByText('Adjust intro · 0 ms').click()
    await page.getByRole('button', { name: 'Show lyrics 500 ms earlier' }).click()
    await expect(apply).toBeEnabled()
    await timing.selectOption('exact')
    await expect(apply).toBeDisabled()
    await expect(page.getByText('Adjust intro · -500 ms')).toBeVisible()
    const alert = page.locator('.import-panel [role="alert"]')
    await expect(alert).toContainText('press the middle button to reset it to 0 ms')
    await page.getByRole('button', { name: 'Reset intro adjustment' }).click()
    await expect(alert).toHaveCount(0)
    await expect(timing).toHaveValue('exact')
    await expect(apply).toBeEnabled()
    await apply.click()
    await expect(page.getByLabel('Song BPM', { exact: true })).toHaveValue('120')
    await expect(page.getByLabel('Lyrics', { exact: true })).toHaveValue(
        '[pause seconds=0.3]\n[line beats=7.4] First',
    )
})

test('lets the user undo a break that exceeds the lyric limit without losing timing', async ({
    page,
}) => {
    const prefix =
        '[line beats=20] First\n[line beats=4] Second\n[line beats=4] Third\n[line beats=4] '
    const last = 'x'.repeat(100000 - prefix.length)
    const lyrics = '[00:00] First\n[00:10] Second\n[00:12] Third\n[00:14] ' + last
    await page.route(endpoint, (route) =>
        route.fulfill({
            json: { ...result, versions: [{ album: 'Studio', duration: 16, lyrics, bpm: 120 }] },
        }),
    )
    await (await open(page)).fill(link)
    const apply = page.getByRole('button', { name: 'Use in private draft' })
    const timing = page.getByRole('combobox', { name: 'Line timing' })
    await page.getByText(/Possible instrumental breaks/).click()
    const pause = page.getByRole('checkbox', { name: /First/ })
    const alert = page.locator('.import-panel [role="alert"]')
    for (const mode of ['beats', 'exact']) {
        await timing.selectOption(mode)
        await expect(apply).toBeEnabled()
        await pause.check()
        await expect(alert).toContainText('100,000-character limit')
        await expect(apply).toBeDisabled()
        await expect(pause).toBeVisible()
        await expect(pause).toBeChecked()
        await pause.uncheck()
        await expect(alert).toHaveCount(0)
        await expect(timing).toHaveValue(mode)
        await expect(apply).toBeEnabled()
    }
    await apply.click()
    await expect(page.getByLabel('Lyrics', { exact: true })).toHaveValue(prefix + last)
})

test('offers exact timestamps instead of losing lyrics shorter than a beat', async ({ page }) => {
    await page.route(endpoint, (route) =>
        route.fulfill({
            json: {
                ...result,
                versions: [
                    { album: 'Studio', duration: 2, lyrics: '[00:00] First\n[00:00.15] Second' },
                ],
            },
        }),
    )
    const input = await open(page)
    await input.fill(link)
    const apply = page.getByRole('button', { name: 'Use in private draft' })
    await expect(apply).toBeDisabled()
    await expect(page.getByText(/Choose Exact timestamps/)).toBeVisible()
    await page.getByRole('combobox', { name: 'Line timing' }).selectOption('exact')
    await apply.click()
    await expect(page.getByLabel('Lyrics', { exact: true })).toHaveValue(
        '[line beats=0.3] First\n[line beats=3.7] Second',
    )
})

test('opens a manual BPM search with only the artist and title and keeps the preview', async ({
    page,
    context,
}) => {
    const song = {
        ...result,
        artist: 'Band & Friends',
        title: 'Café + Moon',
        versions: [result.versions[1]],
        tempoUnavailable: true,
    }
    await page.route(endpoint, (route) => route.fulfill({ json: song }))
    const visits: string[] = []
    await context.route('https://songbpm.com/**', (route) => {
        visits.push(route.request().url())
        return route.fulfill({ contentType: 'text/html', body: 'Search' })
    })
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
            value: {
                writeText: (text: string) => {
                    document.body.dataset.copied = text
                },
            },
        })
    })
    const input = await open(page)
    await input.fill(link + '&si=private')
    await page.getByRole('button', { name: 'Copy artist and title' }).click()
    await expect(page.getByText(/Copied. Paste into SongBPM/)).toBeVisible()
    await expect(page.locator('body')).toHaveAttribute('data-copied', 'Band & Friends Café + Moon')
    expect(visits).toEqual([])
    const opened = context.waitForEvent('page')
    await page.getByRole('link', { name: 'Look up BPM on SongBPM' }).click()
    const tab = await opened
    await expect(tab).toHaveURL('https://songbpm.com/')
    expect(visits).toEqual(['https://songbpm.com/'])
    expect(await tab.evaluate(() => [window.opener === null, document.referrer])).toEqual([
        true,
        '',
    ])
    await tab.close()
    await expect(page.getByLabel('Reference BPM')).toHaveValue('120')
    await page.getByLabel('Reference BPM').fill('96')
    await page.getByRole('button', { name: 'Use in private draft' }).click()
    await expect(page.getByLabel('Song BPM', { exact: true })).toHaveValue('96')
    await expect(page.getByLabel('Lyrics', { exact: true })).toHaveValue(
        '[pause beats=6]\n[line beats=4] Opening\n[line beats=54] Final',
    )
})

test('distinguishes a tempo outage from a missing match and retries the lookup', async ({
    page,
}) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', { value: undefined })
    })
    let attempts = 0
    await page.route(endpoint, (route) =>
        route.fulfill({
            json: attempts++
                ? result
                : { ...result, versions: [result.versions[1]], tempoUnavailable: true },
        }),
    )
    const input = await open(page)
    await input.fill(link)
    await expect(page.getByText(/Tempo lookup is unavailable/)).toBeVisible()
    await expect(page.getByText(/No matching tempo found/)).toHaveCount(0)
    await expect(page.getByLabel('Reference BPM')).toHaveValue('120')
    await expect(page.getByRole('button', { name: 'Use in private draft' })).toBeEnabled()
    await page.getByRole('button', { name: 'Copy artist and title' }).click()
    const manual = page.getByLabel('Copy this text and paste it into SongBPM')
    await expect(manual).toHaveValue('Example Band The Lantern')
    const retry = page.getByRole('button', { name: 'Restart song lookup' })
    await retry.click()
    await expect(page.getByLabel('Reference BPM')).toHaveValue('164')
    await expect(retry).toHaveCount(0)
    await expect(manual).toHaveCount(0)
})

test('rejects invalid URLs, recovers from failures, and leaves manual edits alone', async ({
    page,
}) => {
    let count = 0
    await page.route(endpoint, async (route) => {
        count++
        if (count === 1) await route.fulfill({ status: 502, json: {} })
        else await route.fulfill({ json: { ...result, versions: [] } })
    })
    const input = await open(page)
    await input.fill(link.replace('.com', '.com.example'))
    await expect(input).toHaveAttribute('aria-invalid', 'true')
    await input.fill(link)
    await expect(page.getByText(/Could not reach the song lookup/)).toBeVisible()
    await page.getByRole('button', { name: 'Try again', exact: true }).click()
    await expect(page.getByText(/No matching synced lyrics/)).toBeVisible()
    expect(count).toBe(2)
    await page.getByLabel('Lyrics', { exact: true }).fill('My own words')
    await expect(input).toHaveCount(0)
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('')
})

test('preserves an existing arrangement when importing into an untitled draft', async ({
    page,
}) => {
    await page.route(endpoint, (route) => route.fulfill({ json: result }))
    const input = await open(page)
    await page.getByRole('button', { name: 'New arrangement' }).click()
    const workspace = page.getByRole('dialog', { name: 'Score workspace' })
    await workspace.getByRole('button', { name: 'Tools', exact: true }).click()
    await workspace.getByLabel('Arrangement name', { exact: true }).fill('Intro study')
    await workspace.getByRole('button', { name: 'Back to song' }).click()
    await input.fill(link)
    await page.getByRole('button', { name: 'Use in private draft' }).click()
    await page.getByRole('button', { name: 'Back to library' }).click()
    // The library appears after the pending IndexedDB draft write completes.
    await expect(page.locator('.draft-card strong')).toHaveText(result.title)
    await page.reload()
    await page.getByRole('button', { name: 'Continue editing', exact: true }).click()
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue(result.title)
    await expect(page.getByLabel('Song BPM', { exact: true })).toHaveValue('164')
    await expect(page.getByLabel('Lyrics', { exact: true })).toHaveValue(/First take only/)
    await expect(page.locator('.score-list-row')).toContainText('Intro study')
    await page.getByRole('button', { name: 'Save song', exact: true }).click()
    await expect(page.locator('.song-open')).toHaveCount(1)
})

test('discards results for a previous link', async ({ page }) => {
    let finish!: () => void
    const gate = new Promise<void>((resolve) => {
        finish = resolve
    })
    await page.route(endpoint, async (route) => {
        if (route.request().postDataJSON().videoId === 'ab_cde-fghi') {
            await gate
            await route.fulfill({ json: result })
        } else await route.fulfill({ json: { ...result, title: 'Different track' } })
    })
    const input = await open(page)
    const first = page.waitForRequest(endpoint)
    await input.fill(link)
    await first
    await input.fill(link.replace('ab_cde-fghi', '01234567890'))
    await expect(page.getByText(/Different track/)).toBeVisible()
    const old = page.waitForResponse(endpoint)
    finish()
    await (await old).finished()
    await page.getByRole('button', { name: 'Use in private draft' }).click()
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Different track')
    await expect(page.getByLabel('Song BPM', { exact: true })).toHaveValue('164')
})

test('previews before tempo, retries independently and respects per-recording edits', async ({
    page,
}) => {
    let release!: () => void
    const gate = new Promise<void>((r) => {
        release = r
    })
    let calls = 0
    await page.route(endpoint, (route) =>
        route.fulfill({
            json: {
                ...result,
                tempoToken: 'test',
                versions: [
                    { album: 'Invalid', duration: 30, lyrics: 'no timestamps' },
                    ...result.versions.map((v) => ({ ...v, bpm: undefined })),
                ],
            },
        }),
    )
    await page.route('**/api/import/tempo', async (route) => {
        expect(route.request().postDataJSON()).toEqual({ token: 'test' })
        if (!calls++) {
            await gate
            return route.fulfill({ json: { tempos: null } })
        }
        return route.fulfill({ json: { tempos: { 1: 116, 2: 164 } } })
    })
    await (await open(page)).fill(link)
    await expect(page.getByText(/Looking up tempo/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Use in private draft' })).toBeDisabled()
    await page.getByText('Compare original LRCLIB timings').click()
    await page.getByRole('button', { name: /Second take.*Starts at 0:04/ }).click()
    await expect(page.getByText('Opening', { exact: true })).toBeVisible()
    const bpm = page.getByLabel('Reference BPM')
    await bpm.fill('97')
    release()
    await page.getByRole('button', { name: 'Retry tempo lookup' }).click()
    await expect(page.getByText(/ReccoBeats estimates 164 BPM/)).toBeVisible()
    await expect(bpm).toHaveValue('97')
    const select = page.getByLabel('LRCLIB recording')
    await select.selectOption({ index: 0 })
    await expect(bpm).toHaveValue('116')
    await select.selectOption({ index: 1 })
    await expect(bpm).toHaveValue('97')
})

test('splits a long line, shifts the intro while playing and restores private timings offline', async ({
    page,
    context,
}) => {
    await page.route(endpoint, (route) =>
        route.fulfill({
            json: {
                ...result,
                versions: [
                    {
                        album: 'One',
                        duration: 16,
                        lyrics: '[00:02.30] First\n[00:12.30] Next',
                        bpm: 120,
                    },
                ],
            },
        }),
    )
    await (await open(page)).fill(link)
    await page.getByText(/Possible instrumental breaks/).click()
    await page.getByRole('checkbox', { name: /About 20 beats/ }).check()
    await page.getByText('Preview lyric codes').click()
    await expect(page.locator('.import-panel pre')).toContainText('[pause beats=16]')
    await page.getByRole('button', { name: 'Use in private draft' }).click()
    await page.getByRole('button', { name: 'Open prompter' }).click()
    await page.getByRole('button', { name: 'Start', exact: true }).click()
    await page.getByText(/Adjust intro/).click()
    await page.getByRole('button', { name: 'Show lyrics 500 ms earlier' }).click()
    await page.getByRole('button', { name: 'Show lyrics 50 ms later' }).click()
    await page.getByRole('button', { name: 'Pause', exact: true }).click()
    await page.getByRole('button', { name: /Your library/ }).click()
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready
    })
    await context.setOffline(true)
    await page.reload()
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    const lyrics = page.getByLabel('Lyrics', { exact: true })
    const edited =
        '[pause seconds=2.05]\n[line beats=4] First\n[pause beats=16]\n[line beats=7] Next'
    await expect(lyrics).toHaveValue(edited)
    await page.getByLabel('Song BPM', { exact: true }).fill('60')
    await page.getByText('Original LRCLIB timings', { exact: true }).click()
    const rebuild = page.getByRole('button', { name: 'Rebuild lyrics and timing' })
    page.once('dialog', (dialog) => dialog.dismiss())
    await rebuild.click()
    await expect(lyrics).toHaveValue(edited)
    page.once('dialog', (dialog) => dialog.accept())
    await rebuild.click()
    await expect(lyrics).toHaveValue('[pause beats=2]\n[line beats=10] First\n[line beats=4] Next')
    page.once('dialog', (dialog) => dialog.accept())
    await page.getByRole('button', { name: /Restore original timestamps/ }).click()
    await expect(lyrics).toHaveValue(
        '[pause seconds=2.3]\n[line beats=20] First\n[line beats=7.4] Next',
    )
    await expect(page.getByLabel('Song BPM', { exact: true })).toHaveValue('120')
})
