import { expect, test } from '@playwright/test'

const title = 'Offline lyrics teleprompter for musicians'
const official = 'https://lyricflow.duckdns.org'
const guides = [
    {
        path: '/tempo-demo',
        heading: 'Scroll lyrics at your song’s BPM',
        description: /scrolling at 120 BPM/,
    },
    {
        path: '/offline-guide',
        heading: 'Install LyricFlow and use it offline',
        description: /install LyricFlow on Android, iPhone, or iPad/i,
    },
]

test.describe('public SEO HTML', () => {
    test.use({ javaScriptEnabled: false })

    test('exposes the heading, metadata and app link without JavaScript', async ({ page }) => {
        await page.goto('/')
        await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible()
        await expect(page).toHaveTitle('LyricFlow — ' + title)
        await expect(page.locator('meta[name="description"]')).toHaveAttribute(
            'content',
            /offline lyrics teleprompter/,
        )
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
            'href',
            'https://lyricflow.duckdns.org/',
        )
        await expect(page.getByRole('link', { name: 'Try without an account' })).toHaveAttribute(
            'href',
            '#app',
        )
        for (const { path } of guides) {
            await expect(page.locator(`a[href="${path}"]`).first()).toBeVisible()
        }
        await expect(page.locator('#app')).toHaveCount(1)
    })

    for (const { path, heading, description } of guides) {
        test(`serves indexable HTML at ${path}`, async ({ page }) => {
            const response = await page.goto(path)
            expect(response?.status()).toBe(200)
            await expect(page).toHaveTitle(`${heading} | LyricFlow`)
            await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible()
            await expect(page.locator('meta[name="description"]')).toHaveAttribute(
                'content',
                description,
            )
            await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
                'href',
                official + path,
            )
            await expect(
                page.getByRole('link', { name: 'Try without an account' }),
            ).toHaveAttribute('href', '/#app')
        })
    }
})

test('the public introduction leads to the existing sample and hides in the editor', async ({
    page,
}) => {
    await page.goto('/')
    await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible()
    await page.getByRole('link', { name: 'Try without an account' }).click()
    await page.getByRole('link', { name: 'Find the sample in your library' }).click()
    await page.getByRole('button', { name: 'Try a sample' }).click()
    await expect(page.getByRole('heading', { name: 'Song editor' })).toBeVisible()
    await expect(page.locator('#public-home')).toBeHidden()
    await page.getByRole('button', { name: 'Open prompter' }).click()
    await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeVisible()
    await expect(page.locator('#public-home')).toBeHidden()
})

test('an installed app starts directly in its existing library', async ({ page }) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'standalone', { value: true })
    })
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Your library', level: 1 })).toBeVisible()
    await expect(page.locator('#public-home')).toBeHidden()
})

test('focuses the sample when its link is followed before the library loads', async ({ page }) => {
    let releaseScript!: () => void
    const scriptReady = new Promise<void>((resolve) => {
        releaseScript = resolve
    })
    await page.route('**/assets/*.js', async (route) => {
        await scriptReady
        await route.continue()
    })
    await page.goto('/', { waitUntil: 'commit' })
    const sample = page.getByRole('button', { name: 'Try a sample' })
    try {
        await page.getByRole('link', { name: 'Find the sample in your library' }).click()
        await expect(page).toHaveURL(/#try-sample$/)
        await expect(sample).toHaveCount(0)
    } finally {
        releaseScript()
    }
    await expect(sample).toBeFocused()
    await expect(sample).toBeInViewport()
})

test('robots and sitemap advertise the three official discovery pages', async ({ request }) => {
    const robots = await request.get('/robots.txt')
    expect(robots.ok()).toBeTruthy()
    expect(await robots.text()).toContain('Sitemap: https://lyricflow.duckdns.org/sitemap.xml')
    const sitemap = await request.get('/sitemap.xml')
    expect(sitemap.ok()).toBeTruthy()
    expect(
        Array.from((await sitemap.text()).matchAll(/<loc>(.*?)<\/loc>/g), (match) => match[1]),
    ).toEqual(['/', ...guides.map(({ path }) => path)].map((path) => official + path))
})

test('plays the 30-second tempo clip on demand', async ({ page }) => {
    const mediaPath = '/demo/lyricflow-tempo.mp4'
    const initialRequests: string[] = []
    page.on('request', (request) => {
        if (new URL(request.url()).pathname === mediaPath) initialRequests.push(request.url())
    })
    await page.goto('/tempo-demo')
    const video = page.locator('video')
    await expect(video).toBeVisible()
    await expect(video).toHaveAttribute('preload', 'none')
    expect(initialRequests).toEqual([])

    const loaded = page.waitForResponse(
        (response) => new URL(response.url()).pathname === mediaPath,
    )
    await video.evaluate((element: HTMLVideoElement) => element.play())
    expect((await loaded).ok()).toBe(true)
    const duration = await video.evaluate((element: HTMLVideoElement) => element.duration)
    expect(duration).toBeCloseTo(30, 0)
    await expect
        .poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime))
        .toBeGreaterThan(0)
})

test('the service worker opens each guide online and offline', async ({ page, context }) => {
    await page.goto('/')
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready
    })
    await page.reload()
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)

    for (const { path, heading } of guides) {
        await page.goto(path)
        await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible()
    }

    await context.setOffline(true)
    for (const { path, heading } of guides) {
        await page.goto(`${path}?source=guide`)
        await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible()
    }
    await page.getByRole('link', { name: 'Try without an account' }).click()
    await expect(page).toHaveURL(/\/#app$/)
    await expect(page.getByRole('button', { name: 'Try a sample' })).toBeVisible()
})

test('the service worker leaves sitemap and robots navigations to the server', async ({ page }) => {
    await page.goto('/')
    await page.evaluate(async () => {
        await navigator.serviceWorker.ready
    })
    await page.reload()
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)

    const sitemap = await page.goto('/sitemap.xml')
    expect(sitemap?.headers()['content-type']).toContain('xml')
    expect(await sitemap?.text()).toContain('<loc>https://lyricflow.duckdns.org/</loc>')
    const robots = await page.goto('/robots.txt')
    expect(robots?.headers()['content-type']).toContain('text/plain')
    expect(await robots?.text()).toContain('Sitemap: https://lyricflow.duckdns.org/sitemap.xml')
})

test('keeps long song metadata within a narrow library in both themes', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 })
    await page.goto('/')
    const viewportWidth = () => page.evaluate(() => document.documentElement.scrollWidth)
    expect(await viewportWidth()).toBe(320)
    await page.getByRole('link', { name: 'Try without an account' }).click()
    await page.getByRole('button', { name: 'New song' }).click()
    const artist = 'Artist'.repeat(16)
    await page.getByLabel('Title', { exact: true }).fill('Rehearsal')
    await page.getByLabel('Artist', { exact: true }).fill(artist)
    await page.getByLabel('Lyrics', { exact: true }).fill('One more line')
    await page.getByRole('button', { name: 'Save song', exact: true }).click()
    await expect(page.getByText(artist, { exact: true })).toBeVisible()
    for (const theme of ['dark', 'light']) {
        await page.getByRole('button', { name: 'Switch to ' + theme + ' mode' }).click()
        expect(await viewportWidth()).toBe(320)
        const artistFits = await page
            .getByText(artist, { exact: true })
            .evaluate((element) => element.scrollWidth <= element.clientWidth)
        expect(artistFits).toBe(true)
    }
})

test('the preview and browser color follow the library theme across reloads', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto('/')
    const preview = page.locator('.public-home-preview')
    const browserColor = page.locator('meta[name="theme-color"]')
    const colors = () =>
        preview.evaluate((panel) => ({
            surface: getComputedStyle(panel).backgroundColor,
            text: getComputedStyle(panel).color,
            line: getComputedStyle(panel.querySelector('.public-home-current')!).backgroundColor,
            wave: getComputedStyle(panel.querySelector('.public-home-wave path')!).stroke,
        }))
    await page.getByRole('button', { name: 'Switch to light mode' }).waitFor()
    const dark = await colors()
    const darkBar = await browserColor.getAttribute('content')
    await page.getByRole('button', { name: 'Switch to light mode' }).click()
    const light = await colors()
    expect(light.surface).not.toBe(dark.surface)
    expect(light.text).not.toBe(dark.text)
    expect(light.line).not.toBe(dark.line)
    expect(light.wave).not.toBe(dark.wave)
    const lightBar = await browserColor.getAttribute('content')
    expect(lightBar).not.toBe(darkBar)
    await page.reload()
    await expect(page.getByRole('button', { name: 'Switch to dark mode' })).toBeVisible()
    expect(await colors()).toEqual(light)
    await expect(browserColor).toHaveAttribute('content', lightBar!)
})

test('keeps library controls and song metadata separate with enlarged text', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 })
    await page.goto('/')
    await page.getByRole('button', { name: 'Try a sample' }).click()
    await page.getByLabel('Song BPM', { exact: true }).fill('1000')
    await page.getByRole('button', { name: 'Save song', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Account', exact: true })).toBeVisible()
    await page.evaluate(() => (document.documentElement.style.fontSize = '200%'))
    for (const selector of [
        '.app-header .brand',
        '.app-header .support-nav',
        '.account-button',
        '.song-text',
        '.song-tempo',
    ]) {
        const control = page.locator(selector)
        await expect(control).toBeVisible()
        expect(await control.evaluate((e) => e.scrollWidth <= e.clientWidth), selector).toBe(true)
    }
    const brand = await page.locator('.app-header .brand').boundingBox()
    const support = await page.locator('.app-header .support-nav').boundingBox()
    expect(brand!.x + brand!.width <= support!.x || brand!.y + brand!.height <= support!.y).toBe(
        true,
    )
    await page.getByRole('button', { name: 'Account', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Account', exact: true })).toBeVisible()
})

for (const path of ['/', '/support']) {
    test(`uses the saved dark browser color before Vue starts at ${path}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: 'light' })
        await page.addInitScript(() => localStorage.setItem('lyricflow.theme', 'dark'))
        await page.route('**/assets/*.js', (route) => route.abort())
        await page.goto(path)
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
        const background = await page.evaluate(() =>
            getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(),
        )
        await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
            'content',
            background,
        )
    })
}
