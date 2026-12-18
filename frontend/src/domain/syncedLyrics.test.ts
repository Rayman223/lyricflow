import { describe, expect, it } from 'vitest'
import { possibleBreaks, prepareIntro, readLrc, timedLyrics } from './syncedLyrics'
import { parseLyrics } from './parser'
import { Transport } from './transport'
import { defaults } from './song'

const read = (lyrics: string, duration = 30) => readLrc({ lyrics, duration, album: 'Example' })

describe('synced lyric import', () => {
    it('aligns the countdown and pauses with the metronome at 116 BPM', () => {
        const version = read(
            '[00:18.53] First\n[00:20.61] Second\n[00:23.28]\n[00:26.90] Last',
            29,
        )!
        const source = timedLyrics(version, 116)!
        expect(source).toBe(
            '[pause beats=36]\n[line beats=4] First\n[line beats=5] Second\n[pause beats=7]\n[line beats=4] Last',
        )
        const { items, errors } = parseLyrics(source)
        expect(errors).toEqual([])
        const player = new Transport(items, { ...defaults, bpm: 116, countIn: 0 })
        player.start(0)
        const beat = 60000 / 116
        for (let i = 0; i < 4; i++) {
            player.tick((36 + i) * beat)
            expect(player.item?.text).toBe('First')
            expect(player.metronomeBeat).toBe(i + 1)
            expect(player.lineCountdown).toEqual({ unit: 'beats', beats: 4 - i, bars: 1 })
        }
        player.tick(40 * beat)
        expect(player.item?.text).toBe('Second')
    })
    it('bounds every cue and the end to half a beat without accumulating rounding errors', () => {
        const version = read('[00:00] First')!
        version.timeline = Array.from({ length: 200 }, (_, i) => ({ ms: i * 740, text: String(i) }))
        version.end = 200 * 740
        const { items, errors } = parseLyrics(timedLyrics(version, 120)!)
        expect(errors).toEqual([])
        expect(items).toHaveLength(200)
        let elapsed = 0
        for (const [i, item] of items.entries()) {
            expect(Math.abs(elapsed - i * 740)).toBeLessThanOrEqual(250)
            expect(Number.isInteger(item.beats)).toBe(true)
            elapsed += item.beats! * 500
        }
        expect(elapsed).toBe(version.end)
    })
    it('keeps whole-beat codes at a fractional song tempo', () => {
        const version = read('[00:01] First\n[00:03] Last', 5)!
        expect(timedLyrics(version, 115.7)).toBe(
            '[pause beats=2]\n[line beats=4] First\n[line beats=4] Last',
        )
    })
    it('never silently drops a vocal when two cues round to the same beat', () => {
        const version = read('[00:00] First\n[00:00.15] Second', 2)!
        expect(timedLyrics(version, 120)).toBeNull()
        expect(timedLyrics(version, 120, 'exact')).toBe(
            '[line beats=0.3] First\n[line beats=3.7] Second',
        )
    })
    it('skips zero-length pauses and splits long whole-beat intervals', () => {
        const version = read('[00:00.1] First\n[00:01]\n[00:01.1] Second', 1002)!
        expect(timedLyrics(version, 120)).toBe(
            '[line beats=2] First\n[line beats=1000] Second\n[pause beats=1000]\n[pause beats=2]',
        )
    })
    it.each([120, 164, 83, 115.7])(
        'preserves the recording at %i BPM through the player',
        (bpm) => {
            const version = read(
                '[ar:Band]\r\n[00:02.30] First\r\n[00:07.431] Second\n[00:14]\n[00:20.9] End',
            )!
            const { items, errors } = parseLyrics(timedLyrics(version, bpm, 'exact')!)
            expect(errors).toEqual([])
            const player = new Transport(items, { ...defaults, bpm, countIn: 0 })
            player.start(0)
            for (const [index, time] of [2300, 7431, 14000, 20900, 30000].entries()) {
                player.tick(time - 1)
                expect(player.index).toBe(index)
                player.tick(time + 1)
                expect(player.index).toBe(index + 1)
            }
            expect(player.state).toBe('ended')
        },
    )
    it('handles repeated and simultaneous timestamps, offsets, and literal codes', () => {
        const version = read('[00:08][00:01.5] [pause seconds=3]\n[00:08] Also\n[offset:+500]')!
        expect(version.vocals).toEqual([
            { ms: 1000, text: '[pause seconds=3]' },
            { ms: 7500, text: '[pause seconds=3] / Also' },
        ])
        const parsed = parseLyrics(timedLyrics(version, 120)!)
        expect(parsed.items.map((i) => i.kind)).toEqual(['pause', 'lyric', 'lyric'])
        expect(parsed.items[1]?.text).toBe('[pause seconds=3]')
    })
    it('merges redundant empty cues before checking the minimum pause duration', () => {
        const version = read('[00:00.001]\n[00:02] A\n[00:04]\n[00:04.007]\n[00:08] B')!
        expect(timedLyrics(version, 120, 'exact')).toBe(
            '[pause seconds=2]\n[line beats=4] A\n[pause seconds=4]\n[line beats=44] B',
        )
    })
    it('keeps Unicode line breaks within a single playable cue', () => {
        const version = read('[00:00] One\u2028two\u2029three')!
        const parsed = parseLyrics(timedLyrics(version, 120)!)
        expect(parsed.errors).toEqual([])
        expect(parsed.items.map((item) => item.text)).toEqual(['One two three'])
    })
    it('rejects unusable sources and out-of-range values', () => {
        for (const value of [
            '',
            '[00:03]',
            'plain text',
            '[01:90] Text',
            '[00:30] Text',
            '[00:00] Text\nmissing timing',
        ])
            expect(read(value)).toBeNull()
        const version = read('[00:00] First')!
        for (const bpm of [0, 1001, NaN]) expect(timedLyrics(version, bpm)).toBeNull()
        expect(timedLyrics(read('[00:00] ' + 'a'.repeat(99985))!, 120)).toBeNull()
        expect(timedLyrics(read('[00:00] A\n[00:00.001] B')!, 120)).toBeNull()
    })
    it('splits a long final wait into supported durations', () => {
        expect(timedLyrics(read('[00:00] Text', 500)!, 120, 'exact')).toBe('[line beats=1000] Text')
        const version = read('[00:00] Text', 520)!
        expect(timedLyrics(version, 120, 'exact')).toBe(
            '[line beats=1000] Text\n[pause seconds=20]',
        )
    })
    it.each([
        [120, 500001],
        [120, 500009],
        [120, 500010],
        [164, 365854],
    ] as const)('preserves the full duration at %i BPM for a %i ms line', (bpm, ms) => {
        const version = read('[00:00] Text', ms / 1000)!
        const { items, errors } = parseLyrics(timedLyrics(version, bpm, 'exact')!)
        expect(errors).toEqual([])
        expect(items[1]?.pause).toEqual({ unit: 'seconds', value: 0.01 })
        const player = new Transport(items, { ...defaults, bpm, countIn: 0 })
        player.start(0)
        player.tick(ms - 0.1)
        expect(player.state).toBe('playing')
        player.tick(ms + 0.1)
        expect(player.state).toBe('ended')
    })
})

describe('intro and instrumental adjustments', () => {
    it('offers only long unmarked intervals and keeps the following vocal aligned', () => {
        const version = read('[00:01] First\n[00:11.05] Second\n[00:21]\n[00:24] Last', 26)!
        expect(possibleBreaks(version, 116).map((c) => c.ms)).toEqual([1000])
        for (const timing of ['beats', 'exact'] as const) {
            const original = parseLyrics(timedLyrics(version, 116, timing)!).items
            const adjusted = parseLyrics(timedLyrics(version, 116, timing, new Set([1000]))!).items
            expect(adjusted[1]?.beats).toBe(4)
            const pause = adjusted[2]?.pause!
            const seconds = pause.value * (pause.unit === 'seconds' ? 1 : 60 / 116)
            expect(seconds + (4 * 60) / 116).toBeCloseTo((original[1]!.beats! * 60) / 116, 5)
            expect(adjusted.slice(3).map((i) => i.text)).toEqual(
                original.slice(2).map((i) => i.text),
            )
        }
    })
    it('adjusts just the intro and prevents negative or unplayable waits', () => {
        const text = '[line beats=4] First\n[pause beats=4]'
        const song = '[pause beats=36]\n' + text
        expect(prepareIntro(song, 116)(50)).toBe('[pause seconds=18.671]\n' + text)
        expect(prepareIntro(song, 116)(0)).toBe(song)
        expect(prepareIntro(text, 116)(-50)).toBeNull()
        expect(prepareIntro(text, 116)(50)).toBe('[pause seconds=0.05]\n' + text)
        expect(prepareIntro('[pause seconds=0.5]\n' + text, 116)(-500)).toBe(text)
        expect(prepareIntro('[pause seconds=0.505]\n' + text, 116)(-500)).toBeNull()
    })
    it('adjusts a musical wait after headings at the local tempo, preserving the rest', () => {
        const header = '[section=Intro]\r\n\r\n[tempo=50%]\r\n'
        const rest = '[/tempo]\r\nFirst\r\n[pause beats=4]'
        const song = header + '  [pause bars=2]  \r\n' + rest
        const adjust = prepareIntro(song, 120, 3)
        expect(adjust(-500)).toBe(header + '[pause seconds=5.5]\r\n' + rest)
        expect(adjust(-6000)).toBe(header + rest)
        expect(adjust(0)).toBe(song)
        expect(prepareIntro('First\n[pause seconds=1]', 120)(-50)).toBeNull()
    })
    it('realigns across boundaries during playback and pause without resetting the metronome', () => {
        const song = '[pause beats=2]\n[line beats=4] First\n[line beats=4] Last'
        const original = parseLyrics(song).items
        const shifted = parseLyrics(prepareIntro(song, 120)(500)!).items
        const player = new Transport(original, { ...defaults, countIn: 0 })
        player.start(0)
        player.tick(1100)
        expect(player.item?.text).toBe('First')
        player.replaceIntro(shifted, 1100)
        expect(player.item?.kind).toBe('pause')
        expect(player.remaining).toBeCloseTo(0.4)
        expect(player.metronomeBeat).toBe(3)
        player.pause(1200)
        player.replaceIntro(original, 3000)
        expect(player.state).toBe('paused')
        expect(player.item?.text).toBe('First')
        expect(player.remaining).toBeCloseTo(3.6)
        player.start(4000)
        player.tick(5800)
        expect(player.item?.text).toBe('Last')
        expect(player.metronomeBeat).toBe(3)
    })
})
