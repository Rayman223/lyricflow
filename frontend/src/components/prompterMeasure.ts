import type { Item } from '../domain/parser'
import {
    bottomFade,
    fitsHeight,
    limitingRow,
    lyricNeighbors,
    maxLyricSize,
    minLyricSize,
    topFade,
} from '../domain/prompterLayout'

type Labels = { pause: string; wakeRetry?: string; wait: string }
type Sample = { kind: Item['kind']; text: string; active?: boolean }

function nextBatch() {
    return new Promise<void>((resolve) => {
        const channel = new MessageChannel()
        channel.port1.onmessage = () => {
            channel.port1.close()
            channel.port2.close()
            resolve()
        }
        channel.port2.postMessage(null)
    })
}

function playingShell(reader: HTMLElement, labels: Labels) {
    const shell = reader.closest('.reading-shell')
    const outer =
        (shell?.cloneNode(false) as HTMLElement | undefined) ?? document.createElement('div')
    outer.classList.add('app-shell', 'reading-shell', 'reader-measure-shell')
    outer.inert = true
    outer.setAttribute('aria-hidden', 'true')

    const copy = reader.cloneNode(false) as HTMLElement
    copy.classList.remove('is-manual')
    copy.classList.add('is-running')
    const viewport = document.createElement('div')
    viewport.className = 'lyrics-viewport'
    const track = document.createElement('div')
    track.className = 'lyrics-track'
    viewport.append(track)
    for (const child of reader.children) {
        if (child.classList.contains('lyrics-window')) {
            const window = child.cloneNode(false) as HTMLElement
            window.style.removeProperty('display')
            window.append(viewport)
            copy.append(window)
        } else if (!child.matches('.manual-reader-header, .manual-lyrics, .reader-message')) {
            copy.append(child.cloneNode(true))
        }
    }

    const play = copy.querySelector('.transport .play')!
    play.textContent = labels.pause
    if (labels.wakeRetry) {
        const wake = document.createElement('button')
        wake.className = 'quiet reader-wake-retry'
        const icon = document.createElement('span')
        icon.textContent = '⚠'
        wake.append(icon, labels.wakeRetry)
        copy.querySelector('.reader-title')?.before(wake)
    }
    copy.querySelector('.wake-status')?.remove()
    const banner = shell?.querySelector(':scope > .global-error')
    if (banner) outer.append(banner.cloneNode(true))
    outer.append(copy)
    // Keep the copied labels' geometry while detaching them from all form controls.
    for (const element of outer.querySelectorAll('[id], [aria-label], [aria-labelledby]')) {
        element.removeAttribute('id')
        element.removeAttribute('aria-label')
        element.removeAttribute('aria-labelledby')
    }
    for (const label of outer.querySelectorAll('label')) label.htmlFor = ''
    document.body.append(outer)
    return { outer, copy, viewport, track }
}

function sampleRow({ kind, text, active }: Sample) {
    const row = document.createElement(kind === 'section' ? 'p' : 'div')
    if (kind === 'section') {
        row.className = 'section-row'
        row.textContent = text
        return { row, textBox: row }
    }

    row.className = 'timed-row'
    const textBox = document.createElement(kind === 'lyric' ? 'button' : 'div')
    textBox.className = kind === 'lyric' ? 'lyric-row' : 'pause-row'
    textBox.classList.toggle('active', !!active)
    textBox.textContent = text
    row.append(textBox)
    return { row, textBox }
}

/** Measure the fully expanded playing viewport with the same styles as the live reader. */
export async function measureFontCeiling(
    reader: HTMLElement,
    items: readonly Item[],
    labels: Labels,
    pauseText: (item: Item) => string,
    signal: AbortSignal,
) {
    const cases = items.flatMap((item, index) => (item.kind === 'section' ? [] : [index]))
    if (!cases.length) return maxLyricSize

    const { outer, copy, viewport, track } = playingShell(reader, labels)
    const remove = () => outer.remove()
    async function yieldBatch() {
        // Leave the live controls as the only connected controls between measurements.
        remove()
        await nextBatch()
        signal.throwIfAborted()
        document.body.append(outer)
    }
    signal.addEventListener('abort', remove, { once: true })
    try {
        const available = viewport.getBoundingClientRect().height - topFade - bottomFade - 1
        track.style.width = `${track.getBoundingClientRect().width}px`
        const { next } = lyricNeighbors(items)
        const unique = new Map<string, Sample>()
        function keyFor(sample: Sample) {
            const key = JSON.stringify([sample.kind, sample.text, !!sample.active])
            if (!unique.has(key)) unique.set(key, sample)
            return key
        }
        const normal = items.map((item) =>
            keyFor({ kind: item.kind, text: item.kind === 'pause' ? labels.wait : item.text }),
        )
        const active = new Map(
            cases.map((index) => {
                const item = items[index]!
                return [
                    index,
                    keyFor({
                        kind: item.kind,
                        text: item.kind === 'pause' ? pauseText(item) : item.text,
                        active: true,
                    }),
                ]
            }),
        )
        let limiting: number | undefined
        for (let size = maxLyricSize; size >= minLyricSize; size--) {
            signal.throwIfAborted()
            copy.style.setProperty('--lyric-size', `${size}px`)
            const heights = new Map<string, number>()
            async function measure(keys: Iterable<string>) {
                const pending = Array.from(new Set(keys)).filter((key) => !heights.has(key))
                for (let start = 0; start < pending.length; start += 128) {
                    signal.throwIfAborted()
                    const batch = pending.slice(start, start + 128).map((key) => ({
                        key,
                        ...sampleRow(unique.get(key)!),
                    }))
                    track.replaceChildren(...batch.map(({ row }) => row))
                    for (const { key, row, textBox } of batch) {
                        heights.set(
                            key,
                            textBox.scrollWidth > textBox.clientWidth
                                ? Infinity
                                : row.getBoundingClientRect().height,
                        )
                    }
                    if (start + 128 < pending.length) await yieldBatch()
                }
                track.replaceChildren()
            }

            const key = limiting === undefined ? undefined : active.get(limiting)
            if (limiting !== undefined && key !== undefined) {
                const following = normal.slice(limiting + 1, (next[limiting] ?? -1) + 1)
                await measure([key, ...following])
                const height = following.reduce(
                    (sum, row) => sum + heights.get(row)!,
                    heights.get(key)!,
                )
                if (!fitsHeight(height, available)) {
                    if (size % 8 === 0) await yieldBatch()
                    continue
                }
            }

            await measure(unique.keys())
            limiting = limitingRow(
                items,
                normal.map((key) => heights.get(key)!),
                items.map((_, index) => {
                    const key = active.get(index)
                    return key === undefined ? undefined : heights.get(key)
                }),
                available,
            )
            if (limiting === undefined) return size
            if (size % 8 === 0) await yieldBatch()
        }
        return null
    } finally {
        remove()
        signal.removeEventListener('abort', remove)
    }
}
