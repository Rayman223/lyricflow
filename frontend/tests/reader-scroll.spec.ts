import { expect, test, type Locator, type Page } from '@playwright/test'

async function openReader(page: Page, mode = 'line', lyrics?: string, countIn = '0') {
    await page.goto('/')
    await page.getByRole('button', { name: 'New song' }).click()
    await page
        .getByLabel('Lyrics', { exact: true })
        .fill(lyrics ?? Array.from({ length: 30 }, (_, i) => `Lyric number ${i + 1}`).join('\n'))
    await page.getByLabel('Count-in beats (0 = off)').fill(countIn)
    await page.getByLabel('Song BPM', { exact: true }).fill('60')
    if (mode === 'pixels') {
        await page.getByRole('combobox', { name: 'Speed', exact: true }).selectOption('pixels')
        await page.getByLabel('Pixels / second').fill('30')
    } else await page.getByLabel('Movement').selectOption(mode === 'line' ? 'line' : 'continuous')
    await page.getByRole('button', { name: 'Open prompter' }).click()
}

async function wheel(page: Page, delta: number) {
    const box = await page.getByTestId('lyrics-viewport').boundingBox()
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
    await page.mouse.wheel(0, delta)
}

async function scrollToEnd(viewport: Locator) {
    await viewport.press('End')
    await expect
        .poll(() =>
            viewport.evaluate((view) => view.scrollHeight - view.clientHeight - view.scrollTop),
        )
        .toBeLessThan(1)
}

test('reads only lyrics and section headings and restores the browsed prompter position', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 360, height: 800 })
    await openReader(
        page,
        'line',
        [
            '[section=Verse]',
            '\\[Literal lyric]',
            '',
            '',
            '[tempo=80%]',
            '[line beats=3] Second verse',
            '[/tempo]',
            '[pause bars=2]',
            '[section=Chorus]',
            ...Array.from(
                { length: 30 },
                (_, i) =>
                    `Chorus line ${i + 1}${i < 12 ? ' The line wraps across a narrow screen.'.repeat(3) : ''}`,
            ),
        ].join('\n'),
    )
    await page.getByLabel('Text size', { exact: true }).fill('42')
    await page.getByLabel('Text size', { exact: true }).blur()
    await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeEnabled()
    const prompter = page.getByTestId('lyrics-viewport')
    const effectiveSize = await prompter
        .locator('.lyric-row')
        .first()
        .evaluate((row) => getComputedStyle(row).fontSize)
    expect(parseFloat(effectiveSize)).toBeLessThanOrEqual(42)
    const prompterTop = () => prompter.evaluate((element) => element.scrollTop)
    await wheel(page, 600)
    await expect.poll(prompterTop).toBeGreaterThan(300)
    const browsedTop = await prompterTop()

    const readLyrics = page.getByRole('button', { name: 'Read lyrics', exact: true })
    const back = page.getByRole('button', { name: 'Back to prompter', exact: true })
    await readLyrics.click()
    const manual = page.getByRole('region', { name: 'Lyrics', exact: true })
    await expect(manual).toBeFocused()
    await expect(manual.getByRole('heading', { name: 'Verse' })).toBeVisible()
    await expect(manual.getByRole('heading', { name: 'Chorus' })).toBeVisible()
    await expect(manual.getByText('[Literal lyric]', { exact: true })).toHaveCSS(
        'font-size',
        effectiveSize,
    )
    await expect(manual.locator('.stanza-start')).toHaveText('Second verse')
    await expect(manual).not.toContainText(/\[pause|\[tempo|\[line|Wait/)
    await expect(manual.getByRole('button')).toHaveCount(0)
    await expect(page.getByRole('progressbar')).toHaveCount(0)
    await expect(page.getByLabel('Text size', { exact: true })).toBeHidden()
    await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeHidden()
    await expect(page.getByRole('button', { name: '← Your library', exact: true })).toBeHidden()
    await expect(back).toBeInViewport()
    const manualTop = () => manual.evaluate((element) => element.scrollTop)
    expect(await manualTop()).toBe(0)
    await swipeLyrics(page, manual)
    await expect.poll(manualTop).toBeGreaterThan(100)
    await scrollToEnd(manual)
    await expect(manual.getByText('Chorus line 30', { exact: true })).toBeInViewport()
    await manual.press('Home')
    await expect.poll(manualTop).toBe(0)

    await back.click()
    await expect(readLyrics).toBeFocused()
    await expect.poll(prompterTop).toBe(browsedTop)
    await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeVisible()

    const chorusLine = prompter.getByRole('button', { name: 'Chorus line 15', exact: true })
    await chorusLine.evaluate((line) => {
        const view = line.closest<HTMLElement>('.lyrics-viewport')!
        view.scrollTop += line.getBoundingClientRect().top - view.getBoundingClientRect().top - 32
    })
    await readLyrics.click()
    await page.setViewportSize({ width: 915, height: 412 })
    await expect(back).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(915)
    await manual.blur()
    await page.keyboard.press('Escape')
    await expect(readLyrics).toBeFocused()
    await expect(chorusLine).toBeInViewport()
})

test('opens at the active lyric or the preceding lyric during a wait and resumes the remaining time', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.clock.install({ time: new Date('2026-10-19T12:00:00Z') })
    const longLyric = 'This long lyric wraps as the reader gets narrower. '.repeat(5)
    const lines = Array.from(
        { length: 30 },
        (_, i) => `[line beats=2] Lyric ${i + 1}${i < 7 ? ` ${longLyric}` : ''}`,
    )
    lines.splice(8, 0, '[section=Break]', '[pause seconds=5]')
    await openReader(page, 'line', lines.join('\n'))
    await page.getByLabel('Text size', { exact: true }).fill('60')
    await page.getByLabel('Text size', { exact: true }).blur()
    await page.addStyleTag({ content: '.manual-lyrics { overflow-anchor: none; }' })
    await page.clock.pauseAt(new Date('2026-10-19T12:01:00Z'))
    const readerWidth = () => page.locator('.reader').evaluate((element) => element.clientWidth)
    await page.getByRole('button', { name: 'Start', exact: true }).click()
    await expect.poll(readerWidth).toBe(1440)
    await page
        .getByRole('button', { name: 'Lyric 8', exact: true, includeHidden: true })
        .evaluate((el: HTMLElement) => el.click())
    await page.clock.runFor(1000)

    const readLyrics = page.getByRole('button', { name: 'Read lyrics', exact: true })
    const back = page.getByRole('button', { name: 'Back to prompter', exact: true })
    const manual = page.getByRole('region', { name: 'Lyrics', exact: true })
    const resume = page.getByRole('button', { name: 'Resume', exact: true })
    const lyricAtTop = async () =>
        manual.getByText('Lyric 8', { exact: true }).evaluate((lyric) => {
            const viewport = lyric.closest('[role="region"]')!
            return Math.abs(
                lyric.getBoundingClientRect().top - viewport.getBoundingClientRect().top,
            )
        })

    await readLyrics.click()
    await expect.poll(readerWidth).toBe(1100)
    expect(await lyricAtTop()).toBeLessThan(20)
    await page.clock.runFor(10000)
    await back.click()
    await expect(resume).toBeVisible()
    await expect(page.locator('.lyric-row.active')).toHaveText('Lyric 8')
    await resume.click()
    await page.clock.runFor(1100)
    await expect(page.locator('.pause-row.active')).toBeVisible()
    await page.clock.runFor(1600)

    await readLyrics.click()
    expect(await lyricAtTop()).toBeLessThan(20)
    await page.clock.runFor(10000)
    await page.keyboard.press('Escape')
    await expect(resume).toBeVisible()
    await resume.click()
    await page.clock.runFor(3100)
    await expect(page.locator('.pause-row.active')).toBeVisible()
    await page.clock.runFor(350)
    await expect(page.locator('.lyric-row.active')).toHaveText('Lyric 9')

    await page
        .getByRole('button', { name: 'Lyric 30', exact: true, includeHidden: true })
        .evaluate((el: HTMLElement) => el.click())
    await page.clock.runFor(2100)
    const finished = page.getByText('End of song', { exact: true })
    await expect(finished).toBeVisible()
    await readLyrics.click()
    expect(await manual.evaluate((element) => element.scrollTop)).toBe(0)
    await back.click()
    await expect(finished).toBeVisible()
})

test('suspends the count-in while reading manually and continues it on explicit resume', async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.install({ time: new Date('2026-10-19T12:00:00Z') })
    await openReader(page, 'line', undefined, '4')
    await page.clock.pauseAt(new Date('2026-10-19T12:01:00Z'))
    const overlay = page.locator('.count-overlay strong')
    await page.getByRole('button', { name: 'Start', exact: true }).click()
    await page.clock.runFor(1200)
    await expect(overlay).toHaveText('3')
    await page.getByRole('button', { name: 'Read lyrics', exact: true }).click()
    await expect(overlay).toBeHidden()
    await page.clock.runFor(10000)
    await page.getByRole('button', { name: 'Back to prompter', exact: true }).click()
    await expect(overlay).toBeHidden()
    await page.getByRole('button', { name: 'Resume', exact: true }).click()
    await expect(overlay).toHaveText('3')
    await page.clock.runFor(3000)
    await expect(overlay).toBeHidden()
    await expect(page.locator('.lyric-row.active')).toHaveText('Lyric number 1')
})

for (const mode of ['line', 'continuous', 'pixels']) {
    test(`${mode}: browses at rest and resumes the suspended position`, async ({ page }) => {
        await page.clock.install()
        await openReader(page, mode)
        const viewport = page.getByTestId('lyrics-viewport')
        const top = () => viewport.evaluate((element) => element.scrollTop)
        await wheel(page, 700)
        await expect.poll(top).toBeGreaterThan(300)
        await expect(page.locator('.lyric-row.active')).toHaveText('Lyric number 1')
        await page.getByRole('button', { name: 'Start', exact: true }).click()
        await expect.poll(top).toBeLessThan(100)
        await page.clock.runFor(500)
        await wheel(page, 1000)
        await expect.poll(top).toBeLessThan(100)
        await page.getByRole('button', { name: 'Pause', exact: true }).click()
        const pausedTop = await top()
        const progress = await page.getByRole('progressbar').getAttribute('aria-valuenow')
        await wheel(page, 10000)
        await expect(
            page.getByRole('button', { name: 'Lyric number 30', exact: true }),
        ).toBeInViewport()
        await page.clock.runFor(1500)
        await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', progress!)
        await expect(page.locator('.lyric-row.active')).toHaveText('Lyric number 1')
        await page.getByRole('button', { name: 'Resume', exact: true }).click()
        await expect.poll(top).toBeLessThan(pausedTop + 100)
        await expect(page.locator('.lyric-row.active')).toHaveText('Lyric number 1')
        await page.getByRole('button', { name: 'Pause', exact: true }).click()
        await viewport.focus()
        await page.keyboard.press('End')
        await expect(
            page.getByRole('button', { name: 'Lyric number 30', exact: true }),
        ).toBeInViewport()
        await page.getByRole('button', { name: 'Lyric number 30', exact: true }).click()
        await expect(page.locator('.lyric-row.active')).toHaveText('Lyric number 30')
        await page.getByRole('button', { name: 'Resume', exact: true }).click()
        await page.clock.runFor(15000)
        await expect(page.getByText('End of song', { exact: true })).toBeVisible()
        await viewport.focus()
        await page.keyboard.press('Home')
        await expect(
            page.getByRole('button', { name: 'Lyric number 1', exact: true }),
        ).toBeInViewport()
        await page.getByRole('button', { name: 'Restart', exact: true }).click()
        await expect.poll(top).toBeLessThan(100)
        await expect(page.locator('.lyric-row.active')).toHaveText('Lyric number 1')
    })
}

for (const mode of ['continuous', 'pixels']) {
    for (const width of [390, 915]) {
        test(`${mode} at ${width}px: keeps the final lyric readable through its remaining duration`, async ({
            page,
        }) => {
            await page.clock.install({ time: new Date('2026-10-19T12:00:00Z') })
            await page.setViewportSize({ width, height: width === 390 ? 844 : 412 })
            await openReader(page, mode, 'Final lyric')
            // Advance playback only through runFor, independent of runner speed.
            await page.clock.pauseAt(new Date('2026-10-19T12:01:00Z'))
            const distance = await page
                .locator('.lyric-row')
                .evaluate((row) => row.clientHeight + 24)
            const duration = mode === 'pixels' ? (distance / 30) * 1000 : 4000
            await page.getByRole('button', { name: 'Start', exact: true }).click()
            const viewport = page.getByTestId('lyrics-viewport')
            const top = () => viewport.evaluate((element) => element.scrollTop)
            const before = await top()
            await page.clock.runFor(duration * 0.25)
            expect(await top()).toBeGreaterThan(before + distance * 0.15)
            await page.clock.runFor(duration * 0.65)
            await expect(page.getByRole('progressbar')).toHaveAttribute(
                'aria-valuenow',
                /^(8[5-9]|9[0-5])$/,
            )
            expect(
                await viewport.locator('.lyric-row.active').evaluate((row) => {
                    const view = row.closest('.lyrics-viewport')!.getBoundingClientRect()
                    const lyric = row.getBoundingClientRect()
                    return lyric.top >= view.top + 16 && lyric.bottom <= view.bottom - 24
                }),
            ).toBe(true)
            await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
        })
    }
}

test('locks manual scrolling during count-in and timed musical waits', async ({ page }) => {
    await page.clock.install()
    await openReader(
        page,
        'continuous',
        '[pause seconds=30]\n' + Array.from({ length: 20 }, (_, i) => `Line ${i}`).join('\n'),
        '4',
    )
    const viewport = page.getByTestId('lyrics-viewport')
    const top = () => viewport.evaluate((element) => element.scrollTop)
    await page.getByRole('button', { name: 'Start', exact: true }).click()
    await expect(page.locator('.count-overlay')).toBeVisible()
    const countingTop = await top()
    await wheel(page, 600)
    await page.clock.runFor(300)
    expect(await top()).toBe(countingTop)
    await page.getByRole('button', { name: 'Pause', exact: true }).click()
    await wheel(page, 600)
    await expect.poll(top).toBeGreaterThan(countingTop + 100)
    await page.getByRole('button', { name: 'Resume', exact: true }).click()
    await expect.poll(top).toBe(countingTop)
    await page.clock.runFor(4500)
    await expect(page.locator('.pause-row')).toHaveClass(/active/)
    const waitingTop = await top()
    await wheel(page, 600)
    await viewport.focus()
    await page.keyboard.press('End')
    await page.clock.runFor(300)
    expect(await top()).toBe(waitingTop)
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
})

async function swipeLyrics(page: Page, viewport: Locator) {
    const client = await page.context().newCDPSession(page)
    try {
        const box = (await viewport.boundingBox())!
        const x = box.x + box.width / 2
        const y = box.y + box.height * 0.8
        await client.send('Input.dispatchTouchEvent', {
            type: 'touchStart',
            touchPoints: [{ x, y }],
        })
        for (let step = 1; step <= 10; step++) {
            await client.send('Input.dispatchTouchEvent', {
                type: 'touchMove',
                touchPoints: [{ x, y: y - step * Math.min(22, box.height / 20) }],
            })
            // Give the compositor a frame between finger positions.
            await page.waitForTimeout(20)
        }
        await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    } finally {
        await client.detach()
    }
}

test('touch browses a tall lyric through resizing without changing the playback point', async ({
    page,
}) => {
    const longLine = 'A long lyric that keeps wrapping on this small screen. '.repeat(45)
    await openReader(page, 'line', `First\n${longLine}\nLast`)
    const viewport = page.getByTestId('lyrics-viewport')
    const top = () => viewport.evaluate((element) => element.scrollTop)
    await swipeLyrics(page, viewport)
    await expect.poll(top).toBeGreaterThan(100)
    await expect(page.locator('.lyric-row.active')).toHaveText('First')
    await page.getByRole('button', { name: 'Start', exact: true }).click()
    await swipeLyrics(page, viewport)
    await expect.poll(top).toBeLessThan(10)
    await page.getByRole('button', { name: 'Pause', exact: true }).click()
    await swipeLyrics(page, viewport)
    await expect.poll(top).toBeGreaterThan(100)
    await page.getByLabel('Text size', { exact: true }).fill('48')
    await page.getByLabel('Text size', { exact: true }).blur()
    await page.setViewportSize({ width: 915, height: 412 })
    await expect.poll(top).toBeGreaterThan(100)
    await expect(page.locator('.lyric-row.active')).toHaveText('First')
    await page.setViewportSize({ width: 390, height: 844 })
    const lastLyric = viewport.getByRole('button', { name: 'Last', exact: true })
    await expect(lastLyric).not.toBeInViewport()
    // The touch scroll can finish while Chromium is starting the keyboard scroll.
    await lastLyric.evaluate((lyric) => {
        const view = lyric.closest<HTMLElement>('.lyrics-viewport')!
        const markEndScrollComplete = () => {
            const last = lyric.getBoundingClientRect()
            const bounds = view.getBoundingClientRect()
            if (last.top >= bounds.bottom || last.bottom <= bounds.top) return
            view.dataset.endScrollComplete = 'true'
            view.removeEventListener('scrollend', markEndScrollComplete)
        }
        view.addEventListener('scrollend', markEndScrollComplete)
    })
    await viewport.press('End')
    await expect(viewport).toHaveAttribute('data-end-scroll-complete', 'true')
    await expect(lastLyric).toBeInViewport()
    await viewport.press('Home')
    await expect(page.getByRole('button', { name: 'First', exact: true })).toBeInViewport()
    await page.getByRole('button', { name: 'Resume', exact: true }).click()
    await expect.poll(top).toBeLessThan(10)
    await expect(page.locator('.lyric-row.active')).toHaveText('First')
})

test('schedules animation frames only while the prompter transport runs', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-10-19T12:00:00Z') })
    await openReader(page, 'line', '[line beats=1] Single lyric', '1')
    await page.evaluate(() => {
        const requestFrame = window.requestAnimationFrame.bind(window)
        document.body.dataset.frames = '0'
        window.requestAnimationFrame = (callback) => {
            document.body.dataset.frames = String(Number(document.body.dataset.frames) + 1)
            return requestFrame(callback)
        }
    })
    const frameCount = () => page.evaluate(() => Number(document.body.dataset.frames))
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await page.clock.pauseAt(new Date('2026-10-19T12:01:00Z'))
    const expectIdle = async () => {
        const previous = await frameCount()
        await page.clock.runFor(250)
        expect(await frameCount()).toBe(previous)
    }

    await expectIdle()
    await button('Start').click()
    await expect(page.getByText('Get ready', { exact: true }).first()).toBeVisible()
    await page.clock.runFor(250)
    expect(await frameCount()).toBeGreaterThan(0)

    await button('Pause').click()
    await expectIdle()
    await button('Read lyrics').click()
    await button('Back to prompter').click()
    await expectIdle()

    await button('Resume').click()
    await page.clock.runFor(2200)
    await expect(button('Start')).toBeVisible()
    await expectIdle()
})

for (const [mode, setting, value] of [
    ['line', 'Song BPM', '90'],
    ['pixels', 'Pixels / second', '60'],
]) {
    test(`cancels the pending frame when changing ${setting} ends playback`, async ({ page }) => {
        await page.clock.install({ time: new Date('2026-10-19T12:00:00Z') })
        await openReader(page, mode, '[line beats=1] Single lyric')
        await page.clock.pauseAt(new Date('2026-10-19T12:01:00Z'))
        await page.evaluate(() => {
            document.body.dataset.frameRan = 'false'
            // Let playback time elapse before the browser delivers its next frame.
            window.requestAnimationFrame = (callback) =>
                window.setTimeout(() => {
                    document.body.dataset.frameRan = 'true'
                    callback(performance.now())
                }, 20_000)
            window.cancelAnimationFrame = (id) => window.clearTimeout(id)
        })

        const start = page.getByRole('button', { name: 'Start', exact: true })
        await start.click()
        await page.clock.runFor(10_000)
        await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()

        const input = page.getByLabel(setting, { exact: true })
        await input.fill(value)
        await input.blur()
        await expect(start).toBeVisible()
        await page.clock.runFor(10_100)
        await expect(page.locator('body')).toHaveAttribute('data-frame-ran', 'false')
    })
}
