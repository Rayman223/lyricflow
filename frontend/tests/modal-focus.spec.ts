import { expect, test } from '@playwright/test'

const title = 'Keyboard focus test'
const text = 'First line\nSecond line'

test.beforeEach(async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: '+ New song', exact: true }).click()
    await page.getByLabel('Title', { exact: true }).fill(title)
    await page.getByLabel('Lyrics', { exact: true }).fill(text)
})

test('cycles focus in the section dialog and resumes editing at the same selection', async ({
    page,
}) => {
    const lyrics = page.getByLabel('Lyrics', { exact: true })
    await lyrics.selectText()
    const open = page.getByRole('button', { name: '+ Section', exact: true })
    await open.press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Add an indication', exact: true })
    const section = dialog.getByRole('combobox', { name: 'Section', exact: true })
    await expect(section).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(dialog.getByRole('button', { name: 'Insert', exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(section).toBeFocused()
    await page.keyboard.press('Escape')

    await expect(dialog).toBeHidden()
    await expect(lyrics).toBeFocused()
    await expect(lyrics).toHaveValue(text)
    expect(
        await lyrics.evaluate((field: HTMLTextAreaElement) => [
            field.selectionStart,
            field.selectionEnd,
        ]),
    ).toEqual([0, text.length])
})

test('cycles focus in guest sharing and restores the trigger on Escape and Close', async ({
    page,
}) => {
    await page.getByRole('button', { name: 'Open prompter', exact: true }).click()
    const open = page.getByRole('button', { name: 'Share link', exact: true })
    const dialog = page.getByRole('dialog', { name: 'Share link', exact: true })
    const close = dialog.getByRole('button', { name: 'Close', exact: true })

    await open.press('Enter')
    await expect(close).toBeFocused()
    for (const key of ['Tab', 'Shift+Tab']) {
        await page.keyboard.press(key)
        await expect(close).toBeFocused()
    }
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(open).toBeFocused()

    await page.keyboard.press('Enter')
    await expect(close).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog).toBeHidden()
    await expect(open).toBeFocused()

    await open.click()
    await expect(close).toBeFocused()
    await page.mouse.click(4, 4)
    await expect(dialog).toBeHidden()
    await expect(open).toBeFocused()
})

test('restores focus after cancelling or confirming a deletion', async ({ page }) => {
    await page.getByRole('button', { name: 'Save song', exact: true }).click()
    const open = page.getByRole('button', { name: `Delete ${title}`, exact: true })
    const dialog = page.getByRole('dialog', { name: 'Delete this song?', exact: true })
    const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true })

    await open.press('Enter')
    await expect(cancel).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(dialog.getByRole('button', { name: 'Delete song', exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(cancel).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(open).toBeFocused()

    await page.keyboard.press('Enter')
    await expect(cancel).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog).toBeHidden()
    await expect(open).toBeFocused()

    await page.keyboard.press('Enter')
    await expect(cancel).toBeFocused()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect(dialog).toBeHidden()
    await expect(open).toHaveCount(0)
    await expect(page.getByRole('button', { name: '+ New song', exact: true })).toBeFocused()
})

test('announces a deletion failure inside the dialog and lets the user retry', async ({ page }) => {
    await page.getByRole('button', { name: 'Save song', exact: true }).click()
    await page.evaluate(() => {
        const remove = IDBObjectStore.prototype.delete
        IDBObjectStore.prototype.delete = function (key) {
            if (this.name === 'songs') {
                IDBObjectStore.prototype.delete = remove
                throw new DOMException('Test deletion failure', 'UnknownError')
            }
            return remove.call(this, key)
        }
    })
    await page.getByRole('button', { name: `Delete ${title}`, exact: true }).press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Delete this song?', exact: true })
    const confirm = dialog.getByRole('button', { name: 'Delete song', exact: true })

    await page.keyboard.press('Tab')
    await expect(confirm).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog.getByRole('alert')).toHaveText(
        'Could not update the library on this device. Try again.',
    )
    await expect(page.locator('.song-card')).toHaveCount(1)
    await expect(confirm).toBeFocused()

    await page.keyboard.press('Enter')
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('button', { name: '+ New song', exact: true })).toBeFocused()
})

test('returns focus to New song when another tab removes the delete trigger', async ({
    page,
    context,
}) => {
    await page.getByRole('button', { name: 'Save song', exact: true }).click()
    await page.getByRole('button', { name: `Delete ${title}`, exact: true }).press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Delete this song?', exact: true })
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()

    const other = await context.newPage()
    try {
        await other.goto('/')
        await other.getByRole('button', { name: `Delete ${title}`, exact: true }).click()
        await other.getByRole('button', { name: 'Delete song', exact: true }).click()
        await expect(other.locator('.song-card')).toHaveCount(0)

        await page.bringToFront()
        await page.evaluate(() => window.dispatchEvent(new Event('focus')))
        await expect(page.locator('.song-card')).toHaveCount(0)
        await page.keyboard.press('Escape')
        await expect(dialog).toBeHidden()
        await expect(page.getByRole('button', { name: '+ New song', exact: true })).toBeFocused()
    } finally {
        await other.close()
    }
})
