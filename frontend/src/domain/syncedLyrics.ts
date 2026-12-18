export interface ImportedSong {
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
    return { album: version.album, bpm: version.bpm, end, timeline: steps, vocals }
}

export type Timeline = NonNullable<ReturnType<typeof readLrc>>

// Durations come from the recording. BPM is a playback reference, not a tempo estimate.
export function timedLyrics({ timeline, end }: Timeline, bpm: number): string | null {
    if (!Number.isInteger(bpm) || bpm < 1 || bpm > 1000) return null
    const lines: string[] = []
    const maxLineMs = Math.floor((1000 * 60000) / bpm)
    const pause = (ms: number) => lines.push(`[pause seconds=${ms / 1000}]`)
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
        // Reserve the minimum playable pause before converting the remaining time to beats.
        const pauseMs = duration > maxLineMs ? Math.max(10, duration - maxLineMs) : 0
        const beats = Number((((duration - pauseMs) * bpm) / 60000).toFixed(6))
        if (beats < 0.01) return null
        // Every external line is literal text, even when it looks like a timing code.
        const text = cue.text.replace(/[\\[\]]/g, '\\$&')
        lines.push(`[line beats=${beats}] ${text}`)
        if (pauseMs) pause(pauseMs)
    }
    const result = lines.join('\n')
    return result.length <= 100000 ? result : null
}
