import { expect, test, type Page } from '@playwright/test'

const witnessedLyrics = [
    'A',
    'B',
    'C',
    'D',
    'Quartz vague Quartz vague Quartz vague Quartz vague Quartz vague',
    'Miroir cuivre Miroir cuivre Miroir cuivre Miroir cuivre Miroir cuivre',
]

const viewport = (page: Page) => page.getByTestId('lyrics-viewport')
const rows = (page: Page) => viewport(page).locator('.lyric-row')
const control = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const font = (page: Page) =>
    rows(page)
        .first()
        .evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
const statusText = 'Reopen the prompter to fit this screen'

async function openReader(
    page: Page,
    mode = 'line',
    lyrics = witnessedLyrics.join('\n'),
    countIn = '0',
    audible = false,
) {
    await page.goto('/')
    await control(page, '+ New song').click()
    await page.getByLabel('Title', { exact: true }).fill('Layout exercise')
    await page.getByLabel('Lyrics', { exact: true }).fill(lyrics)
    await page.getByLabel('Count-in beats (0 = off)').fill(countIn)
    if (audible) await page.getByLabel('Audible count-in').check()
    await page.getByLabel('Text size', { exact: true }).fill('80')
    await page.getByLabel('Song BPM', { exact: true }).fill('30')
    if (mode === 'pixels') {
        await page.getByRole('combobox', { name: 'Speed', exact: true }).selectOption('pixels')
        await page.getByLabel('Pixels / second').fill('40')
    } else await page.getByLabel('Movement').selectOption(mode)
    await control(page, 'Open prompter').click()
    await expect(control(page, 'Start')).toBeEnabled()
}

test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'wakeLock', { value: undefined })
        const state = { openings: 0 }
        const shells = new WeakSet<Element>()
        Object.defineProperty(window, 'measuredPrompters', { get: () => state.openings })
        new MutationObserver((changes) => {
            for (const change of changes) {
                for (const node of change.addedNodes) {
                    if (
                        node instanceof Element &&
                        node.matches('.reader-measure-shell') &&
                        !shells.has(node)
                    ) {
                        shells.add(node)
                        state.openings++
                    }
                }
            }
        }).observe(document, { childList: true, subtree: true })
    })
})

async function expectedCeiling(page: Page) {
    return viewport(page).evaluate((view) => {
        const live = view.querySelector<HTMLElement>('.lyrics-track')!
        const probe = live.cloneNode(true) as HTMLElement
        probe.style.cssText = `position:fixed;visibility:hidden;width:${live.getBoundingClientRect().width}px`
        const samples = Array.from(probe.querySelectorAll<HTMLElement>('.lyric-row'))
        for (const countdown of probe.querySelectorAll('.line-countdown')) countdown.remove()
        document.body.append(probe)
        try {
            const available = view.getBoundingClientRect().height - 41
            for (let size = 80; size >= 18; size--) {
                probe.style.setProperty('--lyric-size', `${size}px`)
                if (
                    samples.every((row, i) => {
                        row.classList.add('active')
                        const next = samples[i + 1]
                        const h =
                            row.getBoundingClientRect().height +
                            (next?.getBoundingClientRect().height ?? 0)
                        const fits = h <= available && row.scrollWidth <= row.clientWidth
                        row.classList.remove('active')
                        return fits
                    })
                )
                    return size
            }
            return 18
        } finally {
            probe.remove()
        }
    })
}

async function visibleFragments(page: Page, selector: string, start: number, end = start) {
    return viewport(page).evaluate(
        (view, { selector, start, end }) => {
            const box = view.getBoundingClientRect()
            const lyrics = Array.from(view.querySelectorAll(selector)).slice(start, end + 1)
            const header = document.querySelector('.reader-header')!.getBoundingClientRect()
            const controls = document.querySelector('.reader-controls')!.getBoundingClientRect()
            const tolerance = 0.1
            return (
                lyrics.length === end - start + 1 &&
                lyrics.every((row) => {
                    const range = document.createRange()
                    const text = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
                    const fragments: DOMRect[] = []
                    for (let node = text.nextNode(); node; node = text.nextNode()) {
                        // pre-wrap allows trailing spaces to hang past the edge without painting.
                        for (const word of (node.textContent ?? '').matchAll(/\S+/gu)) {
                            range.setStart(node, word.index)
                            range.setEnd(node, word.index + word[0].length)
                            fragments.push(...range.getClientRects())
                        }
                    }
                    return (
                        getComputedStyle(row).visibility === 'visible' &&
                        fragments.length > 0 &&
                        fragments.every(
                            ({ top, bottom, left, right }) =>
                                top >= Math.max(box.top + 16, header.bottom) - tolerance &&
                                bottom <= Math.min(box.bottom - 24, controls.top) + tolerance &&
                                left >= row.getBoundingClientRect().left - tolerance &&
                                right <= box.right + tolerance,
                        )
                    )
                })
            )
        },
        { selector, start, end },
    )
}

const dimensions = [
    [360, 640],
    [390, 844],
    [844, 390],
    [768, 1024],
    [1024, 768],
    [1440, 900],
] as const

for (const [width, height] of dimensions) {
    for (const mode of ['line', 'continuous', 'pixels']) {
        test(`${width} × ${height} · ${mode} fits every priority pair at a fixed size`, async ({
            page,
        }) => {
            await page.setViewportSize({ width, height })
            await page.emulateMedia({
                reducedMotion: mode === 'continuous' ? 'reduce' : 'no-preference',
            })
            await page.clock.install({ time: new Date('2026-12-26T12:00:00Z') })
            await openReader(page, mode)
            await page.clock.pauseAt(new Date('2026-12-26T12:01:00Z'))
            await control(page, 'Start').click()
            const ceiling = await expectedCeiling(page)
            expect(await font(page)).toBe(ceiling)
            for (let i = 0; i < witnessedLyrics.length; i++) {
                await rows(page)
                    .nth(i)
                    .evaluate((row: HTMLElement) => row.click())
                const end = Math.min(i + 1, witnessedLyrics.length - 1)
                const check = () => visibleFragments(page, '.lyric-row', i, end)
                expect(await check(), `click on lyric ${i + 1}`).toBe(true)
                const duration =
                    mode === 'pixels'
                        ? ((await rows(page)
                              .nth(i)
                              .evaluate(
                                  (row) =>
                                      row.getBoundingClientRect().height +
                                      (row.closest('[data-row]')?.nextElementSibling ? 0 : 24),
                              )) /
                              40) *
                          1000
                        : 8000
                let elapsed = 0
                for (const fraction of [0.1, 0.5, 0.95]) {
                    const target = Math.round(fraction * duration)
                    await page.clock.fastForward(target - elapsed)
                    elapsed = target
                    await expect(rows(page).nth(i)).toHaveAttribute('aria-current', 'step')
                    expect(await check(), `lyric ${i + 1} at ${fraction}`).toBe(true)
                    expect(await font(page)).toBe(ceiling)
                    const progress = await page
                        .getByRole('progressbar')
                        .getAttribute('aria-valuenow')
                    expect(Math.abs(Number(progress) - fraction * 100)).toBeLessThanOrEqual(4)
                }
                if (i === 3) {
                    await page.clock.fastForward(Math.round(duration * 0.1))
                    await expect(rows(page).nth(4)).toHaveAttribute('aria-current', 'step')
                    expect(await visibleFragments(page, '.lyric-row', 4, 5)).toBe(true)
                }
            }
            expect(await page.evaluate(() => Reflect.get(window, 'measuredPrompters'))).toBe(1)
            await expect(page.getByText(statusText)).toBeHidden()
        })
    }
}

test('shows an opening heading without fitting a wide terminal heading', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.clock.install({ time: new Date('2026-12-26T12:00:00Z') })
    const cluster = Array(110).fill('🎵').join('\u200d')
    await openReader(
        page,
        'line',
        `[section=Intro]\n[pause seconds=1]\nFirst\nLast\n[section=${cluster}]`,
    )
    const headings = viewport(page).locator('.section-row')
    expect(
        await headings.last().evaluate((heading) => heading.scrollWidth > heading.clientWidth),
    ).toBe(true)
    expect(await font(page)).toBe(80)
    await page.clock.pauseAt(new Date('2026-12-26T12:01:00Z'))
    await control(page, 'Start').click()
    expect(await visibleFragments(page, '.section-row', 0)).toBe(true)
    await page.clock.fastForward(1040)
    await expect(rows(page).first()).toHaveAttribute('aria-current', 'step')
    expect(await visibleFragments(page, '.section-row', 0)).toBe(true)
    expect(await visibleFragments(page, '.lyric-row', 0, 1)).toBe(true)
    await expect(headings.last()).toBeHidden()
    await expect(page.getByText(statusText)).toBeHidden()
})

test('rotates at a frozen ceiling, clears the warning and fits again on reopening', async ({
    page,
}) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openReader(page)
    await control(page, 'Start').click()
    await rows(page)
        .nth(4)
        .evaluate((row: HTMLElement) => row.click())
    const portrait = await font(page)
    await page.setViewportSize({ width: 844, height: 390 })
    await expect(page.getByText(statusText)).toBeVisible()
    expect(await font(page)).toBe(portrait)
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.getByText(statusText)).toBeHidden()
    expect(await visibleFragments(page, '.lyric-row', 4, 5)).toBe(true)
    await page.setViewportSize({ width: 844, height: 390 })
    await control(page, '← Your library').click()
    await page.getByText('Layout exercise', { exact: true }).click()
    await control(page, 'Start').click()
    expect(await font(page)).toBeLessThan(portrait)
    expect(await page.evaluate(() => Reflect.get(window, 'measuredPrompters'))).toBe(2)
})

test('keeps the reader inside the screen when saving a reader setting fails', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.clock.install({ time: new Date('2026-12-26T12:00:00Z') })
    await openReader(page, 'line', 'First\nLast')
    await page.clock.pauseAt(new Date('2026-12-26T12:01:00Z'))
    await control(page, 'Start').click()
    const originalSize = await font(page)

    await page.evaluate(() => {
        const original = IDBObjectStore.prototype.put
        IDBObjectStore.prototype.put = function (...args: Parameters<typeof original>) {
            if (this.name === 'songs')
                throw new DOMException('Test device full', 'QuotaExceededError')
            return original.apply(this, args)
        }
    })
    const bpm = page.getByLabel('Song BPM', { exact: true })
    await bpm.fill('31')
    await bpm.blur()
    const alert = page.getByRole('alert').filter({ hasText: 'Could not save on this device' })
    await expect(alert).toBeVisible()
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(page.locator('.reader-controls')).toBeInViewport({ ratio: 1 })
    expect(await visibleFragments(page, '.lyric-row', 0, 1)).toBe(true)
    expect(await font(page)).toBe(originalSize)

    await page.setViewportSize({ width: 844, height: 500 })
    await expect(page.getByText(statusText)).toBeVisible()
    await expect(page.locator('.reader-controls')).toBeInViewport({ ratio: 1 })
    expect(await font(page)).toBe(originalSize)

    await control(page, '← Your library').click()
    await page.getByText('Layout exercise', { exact: true }).click()
    await expect(alert).toBeVisible()
    await control(page, 'Start').click()
    const fittedSize = await font(page)
    expect(fittedSize).toBeLessThan(originalSize)
    expect(await visibleFragments(page, '.lyric-row', 0, 1)).toBe(true)
    await expect(page.getByText(statusText)).toBeHidden()
    await alert.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(alert).toBeHidden()
    expect(await font(page)).toBe(fittedSize)
})

test('keeps the explicit decimal preference above the cap when reopening a private song', async ({
    page,
}) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openReader(page)
    const cap = await font(page)
    expect(cap).toBeGreaterThan(22.5)
    expect(cap).toBeLessThan(79)
    const input = page.getByLabel('Text size', { exact: true })
    await expect(input).toHaveValue('80')
    await control(page, 'Start').click()
    await input.fill('22.5')
    await input.blur()
    await expect.poll(() => font(page)).toBe(22.5)
    await input.fill('79')
    await input.blur()
    await expect.poll(() => font(page)).toBe(cap)
    await input.fill('')
    await input.blur()
    await expect(input).toHaveValue('79')
    await control(page, '← Your library').click()
    await page.reload()
    await page.getByText('Layout exercise', { exact: true }).click()
    await expect(control(page, 'Start')).toBeEnabled()
    await expect(input).toHaveValue('79')
    expect(await font(page)).toBe(cap)
})

test('shows a minimum-size warning with access to the full text', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    const lyric = 'é\u0301漢字🎵'.repeat(170)
    await openReader(page, 'line', `A\n\n${lyric}\nC`)
    expect(await font(page)).toBe(18)
    await expect(
        page.getByText(
            'These lines don’t fit at the minimum text size. Try landscape or Read lyrics.',
        ),
    ).toBeVisible()
    await control(page, 'Read lyrics').click()
    await expect(page.locator('.manual-lyrics p').nth(1)).toHaveText(lyric)
    await page.keyboard.press('Escape')
    await expect(control(page, 'Read lyrics')).toBeFocused()
    await expect(page.getByLabel('Text size', { exact: true })).toHaveValue('80')
})

test('clears the minimum-size warning when the viewport can display the pair', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    await page.clock.install({ time: new Date('2026-12-26T12:00:00Z') })
    await openReader(page, 'line', `First\n${'A long line '.repeat(60)}\nLast`)
    await page.clock.pauseAt(new Date('2026-12-26T12:01:00Z'))
    await control(page, 'Start').click()
    const warning = page.getByText('These lines don’t fit at the minimum text size.', {
        exact: false,
    })
    await expect(warning).toBeVisible()
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(warning).toBeHidden()
    expect(await visibleFragments(page, '.lyric-row', 0, 1)).toBe(true)
    expect(await font(page)).toBe(18)
    await page.setViewportSize({ width: 320, height: 568 })
    await expect(warning).toBeVisible()
    expect(await page.evaluate(() => Reflect.get(window, 'measuredPrompters'))).toBe(1)
})

test('warns when an emoji cluster becomes too wide for the priority pair', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.clock.install({ time: new Date('2026-12-26T12:00:00Z') })
    const cluster = Array(9).fill('🎵').join('\u200d')
    await openReader(page, 'line', `First\n${cluster}\nLast`)
    await page.clock.pauseAt(new Date('2026-12-26T12:01:00Z'))
    await control(page, 'Start').click()
    expect(await font(page)).toBe(80)
    await page.setViewportSize({ width: 320, height: 844 })
    expect(
        await rows(page)
            .nth(1)
            .evaluate((row) => row.scrollWidth > row.clientWidth),
    ).toBe(true)
    await expect(page.getByText(statusText)).toBeVisible()
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(page.getByText(statusText)).toBeHidden()
    expect(await visibleFragments(page, '.lyric-row', 0, 1)).toBe(true)
    expect(await font(page)).toBe(80)
})

test('keeps the priority pair visible after an audio failure in the count-in', async ({ page }) => {
    await page.addInitScript(() => {
        window.AudioContext = class {
            constructor() {
                throw new Error('Audio is unavailable')
            }
        } as unknown as typeof AudioContext
    })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.clock.install({ time: new Date('2026-12-26T12:00:00Z') })
    await openReader(page, 'line', witnessedLyrics.slice(-2).join('\n'), '1', true)
    await page.clock.pauseAt(new Date('2026-12-26T12:01:00Z'))
    await control(page, 'Start').click()
    await expect(
        page.getByText('Sound is unavailable. The visual count-in will continue.'),
    ).toBeVisible()
    await page.clock.fastForward(2040)
    await expect(page.locator('.count-overlay')).toBeHidden()
    expect(await visibleFragments(page, '.lyric-row', 0, 1)).toBe(true)
    await expect(page.getByText(statusText)).toBeHidden()
})

test('keeps the active wait and upcoming lyric visible through count-in and timed pauses', async ({
    page,
}) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.clock.install({ time: new Date('2026-12-26T12:00:00Z') })
    await openReader(
        page,
        'continuous',
        '\\[Opening\\]\n[section=Bridge]\n[pause beats=1]\n[pause seconds=1]\n' +
            'Accent e\u0301 漢字 🎵 ' +
            'unbreakable'.repeat(20) +
            '\nLast',
        '2',
    )
    await page.clock.pauseAt(new Date('2026-12-26T12:01:00Z'))
    await control(page, 'Start').click()
    await expect(page.locator('.count-overlay strong')).toHaveText('2')
    await page.clock.fastForward(12040)
    await expect(page.locator('.count-overlay')).toBeHidden()
    await expect(viewport(page).locator('.pause-row.active')).toContainText('1 beat remaining')
    expect(await visibleFragments(page, '.pause-row', 0)).toBe(true)
    expect(await visibleFragments(page, '.lyric-row', 1)).toBe(true)
    await page.clock.fastForward(2000)
    await expect(viewport(page).locator('.pause-row.active')).toContainText('1s')
    expect(await visibleFragments(page, '.lyric-row', 1)).toBe(true)
    await page.clock.fastForward(1000)
    expect(await visibleFragments(page, '.lyric-row', 1, 2)).toBe(true)
})

test('applies the requested pixels per second while the viewport is between its bounds', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.clock.install({ time: new Date('2026-12-26T12:00:00Z') })
    await openReader(page, 'pixels', 'First\nLast')
    await page.clock.pauseAt(new Date('2026-12-26T12:01:00Z'))
    await control(page, 'Start').click()
    const position = () => viewport(page).evaluate((el) => el.scrollTop)
    await page.clock.runFor(100)
    const before = await position()
    await page.clock.runFor(500)
    expect(Math.abs((await position()) - before - 20)).toBeLessThanOrEqual(1)
    expect(await visibleFragments(page, '.lyric-row', 0, 1)).toBe(true)
})

test('applies a public text-size change for the open reader only', async ({ page }) => {
    const id = 'a4d5aecd-e43b-4aeb-9fd8-4a414b880953'
    await page.setViewportSize({ width: 390, height: 844 })
    await page.route(`**/api/publications/${id}/prompter`, (route) =>
        route.fulfill({
            json: {
                publication: {
                    id,
                    revision: 1,
                    author: 'Example',
                    content: {
                        formatVersion: 1,
                        title: 'Public exercise',
                        artist: '',
                        lyrics: witnessedLyrics.join('\n'),
                        music: { bpm: 30, beatsPerBar: 4, barsPerLine: 1 },
                    },
                },
            },
        }),
    )
    await page.goto(`/#song=${id}`)
    await expect(control(page, 'Start')).toBeEnabled()
    const input = page.getByLabel('Text size', { exact: true })
    await expect(input).toHaveValue('32')
    await input.fill('22.5')
    await input.blur()
    expect(await font(page)).toBe(22.5)
    expect(await page.evaluate(async () => (await indexedDB.databases()).length)).toBe(0)
    await page.reload()
    await expect(control(page, 'Start')).toBeEnabled()
    await expect(input).toHaveValue('32')
})

test('fits a 100,000 character song on each opening without writing a capped preference', async ({
    page,
}) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openReader(page, 'line', 'X'.repeat(100_000))
    expect(await font(page)).toBe(18)
    await expect(page.locator('.reader-measure-shell')).toHaveCount(0)
    await control(page, '← Your library').click()
    await page.evaluate(() => {
        const original = IDBObjectStore.prototype.put
        const writes: string[] = []
        Object.defineProperty(window, 'readerWrites', { value: writes })
        IDBObjectStore.prototype.put = function (...args: Parameters<typeof original>) {
            if (['songs', 'drafts', 'sync'].includes(this.name)) writes.push(this.name)
            return original.apply(this, args)
        }
    })
    await page.getByText('Layout exercise', { exact: true }).click()
    await expect(control(page, 'Start')).toBeEnabled()
    await expect(page.getByLabel('Text size', { exact: true })).toHaveValue('80')
    expect(await font(page)).toBe(18)
    expect(await page.evaluate(() => Reflect.get(window, 'readerWrites'))).toEqual([])
})
