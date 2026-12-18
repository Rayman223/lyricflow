import { effectiveBpm, parseLyrics } from './parser'

export interface ImportSource {
    lyrics: string
    duration: number
    timing: ImportTiming
    bpm: number
}

export interface ImportedSong {
    importSource: ImportSource
    title: string
    artist: string
    videoId: string
    lyrics: string
    bpm: number
}

export interface LyricsVersion {
    album: string
    duration: number
    lyrics: string
    bpm?: number
}

interface Cue {
    ms: number
    text: string
}

// LRC may repeat a line at several timestamps, or put backing vocals at the same time.
export function readLrc(version: LyricsVersion) {
    const end = Math.round(version.duration * 1000)
    if (!Number.isSafeInteger(end) || end <= 0 || end > 86400000 || version.lyrics.length > 100000)
        return null

    const cues: Cue[] = []
    let offset = 0
    for (const raw of version.lyrics.split(/\r\n|\r|\n/)) {
        const line = raw.trim()
        if (!line || /^\[(ar|al|ti|au|by|length|re|ve):.*\]$/i.test(line)) continue
        const shift = /^\[offset:([+-]?\d+)\]$/i.exec(line)
        if (shift) {
            offset = Number(shift[1])
            continue
        }
        const timestamps = []
        let position = 0
        const stamp = /\[(\d{1,4}):([0-5]\d)(?:\.(\d{1,3}))?\]\s*/y
        for (let match; (match = stamp.exec(line));) {
            position = stamp.lastIndex
            timestamps.push(
                Number(match[1]) * 60000 +
                    Number(match[2]) * 1000 +
                    Number((match[3] ?? '').padEnd(3, '0')),
            )
        }
        if (!timestamps.length) return null
        // A Unicode line separator inside a cue must not break the player's line grammar.
        const text = line.slice(position).replace(/[\u2028\u2029]/g, ' ')
        for (const ms of timestamps) cues.push({ ms, text })
    }
    const timeline: Cue[] = []
    let size = 0
    for (const cue of cues.sort((a, b) => a.ms - b.ms)) {
        const ms = Math.max(0, cue.ms - offset)
        if (!Number.isSafeInteger(ms) || (ms >= end && cue.text)) return null
        if (ms >= end) continue
        size += cue.text.length
        if (size > 100000) return null
        const prev = timeline.at(-1)
        if (prev?.ms === ms) {
            if (cue.text) prev.text = prev.text ? prev.text + ' / ' + cue.text : cue.text
        } else timeline.push({ ms, text: cue.text })
    }
    // An empty timestamp ends a vocal. Further silent markers do not split the pause.
    const steps = timeline.filter((cue, i) => cue.text || timeline[i - 1]?.text)
    const vocals = steps.filter((cue) => cue.text)
    if (!vocals.length) return null
    return { ...version, end, timeline: steps, vocals }
}

export type Timeline = NonNullable<ReturnType<typeof readLrc>>
export type ImportTiming = 'beats' | 'exact'

// Every external line is literal text, even when it looks like a timing code.
const lyric = (beats: number, text: string) =>
    `[line beats=${beats}] ${text.replace(/[\\[\]]/g, '\\$&')}`

export function nearestBeat(ms: number, bpm: number) {
    return Math.round((ms * bpm) / 60000)
}

// A long unmarked interval could be a sustained vocal. Only suggest a split.
export function possibleBreaks({ timeline, end }: Timeline, bpm: number) {
    return timeline.flatMap((cue, i) => {
        const next = timeline[i + 1]
        if (!cue.text || next?.text === '') return []
        const beats = (((next?.ms ?? end) - cue.ms) * bpm) / 60000
        return beats >= 16 ? [{ ...cue, beats: Math.round(beats) }] : []
    })
}

function wholeBeatLyrics(
    { timeline, end }: Timeline,
    bpm: number,
    breaks: ReadonlySet<number>,
): string | null {
    const lines: string[] = []
    const pause = (beats: number) => {
        for (; beats > 0; beats -= 1000) lines.push(`[pause beats=${Math.min(beats, 1000)}]`)
    }
    // Round absolute boundaries so the rounding error never accumulates between lines.
    let start = nearestBeat(timeline[0]!.ms, bpm)
    pause(start)
    for (const [i, cue] of timeline.entries()) {
        const next = nearestBeat(timeline[i + 1]?.ms ?? end, bpm)
        const duration = next - start
        if (cue.text) {
            if (duration === 0) return null
            const beats = Math.min(duration, breaks.has(cue.ms) ? 4 : 1000)
            lines.push(lyric(beats, cue.text))
            pause(duration - beats)
        } else pause(duration)
        start = next
    }
    return lines.join('\n')
}

export function timedLyrics(
    version: Timeline,
    bpm: number,
    timing: ImportTiming = 'beats',
    breaks: ReadonlySet<number> = new Set(),
): string | null {
    if (!Number.isFinite(bpm) || bpm < 1 || bpm > 1000) return null
    const result =
        timing === 'beats'
            ? wholeBeatLyrics(version, bpm, breaks)
            : exactLyrics(version, bpm, breaks)
    return result && result.length <= 100000 ? result : null
}

function exactLyrics(
    { timeline, end }: Timeline,
    bpm: number,
    breaks: ReadonlySet<number>,
): string | null {
    const lines: string[] = []
    const maxLineMs = Math.floor((1000 * 60000) / bpm)
    const pause = (ms: number) => lines.push(`[pause seconds=${Number((ms / 1000).toFixed(9))}]`)
    const start = timeline[0]!.ms
    if (start > 0 && start < 10) return null
    if (start) pause(start)
    for (const [i, cue] of timeline.entries()) {
        const duration = (timeline[i + 1]?.ms ?? end) - cue.ms
        if (!cue.text) {
            if (duration < 10) return null
            pause(duration)
            continue
        }
        if (breaks.has(cue.ms) && duration > (4 * 60000) / bpm + 10) {
            lines.push(lyric(4, cue.text))
            pause(duration - (4 * 60000) / bpm)
            continue
        }
        // Reserve the minimum playable pause before converting the remaining time to beats.
        const pauseMs = duration > maxLineMs ? Math.max(10, duration - maxLineMs) : 0
        const beats = Number((((duration - pauseMs) * bpm) / 60000).toFixed(6))
        if (beats < 0.01) return null
        lines.push(lyric(beats, cue.text))
        if (pauseMs) pause(pauseMs)
    }
    return lines.join('\n')
}

// Resolve the first timed step once for the controls and for playback. Keep
// sections, tempo blocks and line endings intact when changing the wait.
export function prepareIntro(
    lyrics: string,
    bpm: number,
    beatsPerBar = 4,
    items = parseLyrics(lyrics).items,
) {
    const first = items.find((item) => item.kind !== 'section')
    let before = ''
    let after = lyrics
    let start = 0
    if (first?.pause) {
        const { unit, value } = first.pause
        const beats = unit === 'bars' ? value * beatsPerBar : value
        start = unit === 'seconds' ? value * 1000 : (beats * 60000) / effectiveBpm(first.tempo, bpm)
        const lines = lyrics.split(/(\r\n?|\n)/)
        const index = (first.sourceLine - 1) * 2
        before = lines.slice(0, index).join('')
        after = lines.slice(index + 2).join('')
    }
    const newline = lyrics.match(/\r\n?|\n/)?.[0] ?? '\n'
    return (shiftMs: number): string | null => {
        if (shiftMs === 0) return lyrics
        const ms = Math.round(start + shiftMs)
        if (!Number.isFinite(ms) || (ms !== 0 && ms < 10) || ms > 86400000) return null
        const shifted = before + (ms ? `[pause seconds=${ms / 1000}]${newline}` : '') + after
        return shifted.length <= 100000 ? shifted : null
    }
}

export const clock = (ms: number) => {
    const seconds = Math.floor(ms / 1000)
    return (
        Math.floor(seconds / 60) +
        ':' +
        String(seconds % 60).padStart(2, '0') +
        (ms % 1000
            ? '.' +
              String(ms % 1000)
                  .padStart(3, '0')
                  .replace(/0+$/, '')
            : '')
    )
}
