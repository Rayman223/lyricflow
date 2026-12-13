import { expect, test } from '@playwright/test'

const title = 'Offline lyrics teleprompter for musicians'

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
        await expect(page.locator('#app')).toHaveCount(1)
    })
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
    await page.route('**/assets/index-*.js', async (route) => {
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

test('robots and sitemap advertise only the official public home', async ({ request }) => {
    const robots = await request.get('/robots.txt')
    expect(robots.ok()).toBeTruthy()
    expect(await robots.text()).toContain('Sitemap: https://lyricflow.duckdns.org/sitemap.xml')
    const sitemap = await request.get('/sitemap.xml')
    expect(sitemap.ok()).toBeTruthy()
    expect(await sitemap.text()).toContain('<loc>https://lyricflow.duckdns.org/</loc>')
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
