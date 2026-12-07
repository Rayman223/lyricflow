import {
    durations,
    eventTicks,
    tunings,
    uid,
    type ScoreEvent,
    type ScoreNote,
    type ScoreRhythm,
} from './score'

export type NoteTool = Pick<ScoreRhythm, 'duration' | 'triplet'> & { rest?: boolean }
export type NotePitch = Pick<ScoreNote, 'pitch' | 'spelling' | 'string' | 'fret'>

const restValues = durations
    .flatMap((duration) => ([0, 1, 2] as const).map((dots) => ({ duration, dots, triplet: false })))
    .sort((a, b) => eventTicks(b) - eventTicks(a))

function canWriteRests(ticks: number) {
    // At 96 ticks per quarter, the shortest ordinary rests are 6, 9 and 10.5
    // ticks. Together they can express all multiples of 1.5 from 15 onwards.
    return ticks % 1.5 === 0 && (ticks >= 15 || [0, 6, 9, 10.5, 12].includes(ticks))
}

export function restRhythms(ticks: number, preferredMax = Infinity): ScoreRhythm[] | undefined {
    if (!canWriteRests(ticks)) return
    const rests: ScoreRhythm[] = []
    while (ticks > 0) {
        const fits = (value: ScoreRhythm) => canWriteRests(ticks - eventTicks(value))
        const next =
            restValues.find((value) => eventTicks(value) <= preferredMax && fits(value)) ??
            restValues.find(fits)!
        rests.push(next)
        ticks -= eventTicks(next)
    }
    return rests
}

function pendingTripletRests(events: readonly ScoreEvent[]): ScoreRhythm[] {
    const last = events.at(-1)
    if (!last?.triplet || last.dots) return []
    let count = 0
    for (let i = events.length - 1; i >= 0; i--) {
        const event = events[i]!
        if (!event.triplet || event.dots || event.duration !== last.duration) break
        count++
    }
    const missing = (3 - (count % 3)) % 3
    return Array.from({ length: missing }, () => ({
        duration: last.duration,
        dots: 0,
        triplet: true,
    }))
}

export function remainingRests(
    events: readonly ScoreEvent[],
    measureTicks: number,
    preferredMax = Infinity,
) {
    const pending = pendingTripletRests(events)
    const remaining = [...events, ...pending].reduce(
        (ticks, event) => ticks - eventTicks(event),
        measureTicks,
    )
    const rests = restRhythms(remaining, preferredMax)
    return rests && [...pending, ...rests]
}

export function frettedPitch(
    instrument: 'guitar' | 'bass',
    pitch: number,
    preferred?: number,
    unavailable: readonly number[] = [],
): { string: number; fret: number } | undefined {
    const tuning = tunings[instrument]
    const fits = (index: number) =>
        !unavailable.includes(index + 1) && pitch >= tuning[index]! && pitch <= tuning[index]! + 24
    const index =
        preferred && fits(preferred - 1) ? preferred - 1 : tuning.findIndex((_, i) => fits(i))
    if (index >= 0) return { string: index + 1, fret: pitch - tuning[index]! }
}

export function pitchName(pitch: number) {
    return (
        ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'][pitch % 12]! +
        (Math.floor(pitch / 12) - 1)
    )
}

export function chordAccepts(notes: readonly ScoreNote[], pitch: NotePitch) {
    return !notes.some(
        (note) =>
            note.pitch === pitch.pitch ||
            (pitch.string !== undefined && note.string === pitch.string),
    )
}

interface NoteEntry {
    tick: number
    index: number
    existing?: ScoreEvent
    replace: number
    before: ScoreRhythm[]
    after: ScoreRhythm[]
}

export function noteEntry(
    events: readonly ScoreEvent[],
    clickTick: number,
    tool: NoteTool,
    measureTicks: number,
): NoteEntry | undefined {
    const rhythm = { duration: tool.duration, triplet: tool.triplet, dots: 0 } as const
    const length = eventTicks(rhythm)
    let end = 0
    const starts = events.map((event) => {
        const start = end
        end += eventTicks(event)
        return start
    })
    const hit = starts.findLastIndex((start) => start <= clickTick)
    const event = events[hit]
    const eventStart = starts[hit] ?? 0
    const inEvent = event && clickTick < eventStart + eventTicks(event)
    if (inEvent) {
        const sameRhythm =
            event.duration === tool.duration && event.triplet === tool.triplet && event.dots === 0
        if (event.notes.length > 0 || event.triplet || (tool.rest && sameRhythm)) {
            if (!sameRhythm || (tool.rest && event.notes.length > 0)) return
            return {
                tick: eventStart,
                index: hit,
                existing: event,
                replace: 0,
                before: [],
                after: [],
            }
        }
    }

    const pending = clickTick >= end ? pendingTripletRests(events) : []
    const pendingEnd = end + pending.reduce((total, rest) => total + eventTicks(rest), 0)
    if (clickTick < pendingEnd && pending.length) {
        const duration = pending[0]!.duration
        if (!tool.triplet || tool.duration !== duration) return
        const slot = Math.floor((clickTick - end) / length)
        const fit = Math.floor((measureTicks - end) / length)
        if (slot >= fit) return
        return {
            tick: end + slot * length,
            index: events.length + slot,
            replace: 0,
            before: pending.slice(0, slot),
            after: pending.slice(slot + 1, fit),
        }
    }

    // Subdivide silent beats at the selected resolution. Start a triplet
    // on a group boundary, then fill its available slots with triplet rests.
    const anchor = inEvent ? eventStart : pendingEnd
    const subdivision = tool.triplet ? length * 3 : length
    const tick = anchor + Math.floor((clickTick - anchor) / subdivision) * subdivision
    let previousTriplets = 0
    const previousIndex = starts.findLastIndex((start) => start < tick)
    const previousEvent = events[previousIndex]
    const previousEnd = previousEvent ? starts[previousIndex]! + eventTicks(previousEvent) : 0
    if (tool.triplet && previousEnd === tick) {
        for (let i = previousIndex; i >= 0; i--) {
            const previous = events[i]!
            if (!previous.triplet || previous.duration !== tool.duration || previous.dots !== 0)
                break
            previousTriplets++
        }
    }
    const freeSlots = Math.floor((measureTicks - tick) / length)
    if (freeSlots < 1) return
    const groupRests = tool.triplet ? Math.min(freeSlots - 1, 2 - (previousTriplets % 3)) : 0
    const stop = tick + length * (groupRests + 1)

    const first = inEvent ? hit : events.length
    let last = first
    while (last < events.length && starts[last]! < stop) {
        const covered = events[last]!
        if (covered.notes.length || covered.triplet) return
        last++
    }
    const before = restRhythms(tick - (starts[first] ?? pendingEnd))
    const after = restRhythms(Math.max(0, (starts[last] ?? end) - stop))
    if (!before || !after) return
    return {
        tick,
        index: first + pending.length + before.length,
        replace: last - first,
        before: [...pending, ...before],
        after: [...Array.from({ length: groupRests }, () => rhythm), ...after],
    }
}

export function writeNoteEntry(
    events: ScoreEvent[],
    entry: NoteEntry,
    tool: NoteTool,
    note?: NotePitch,
) {
    const notes = note ? [{ ...note, id: uid(), tie: false }] : []
    if (entry.existing) {
        events[entry.index]!.notes.push(...notes)
        return
    }
    const rest = (rhythm: ScoreRhythm) => ({ ...rhythm, id: uid(), notes: [] })
    events.splice(
        entry.index - entry.before.length,
        entry.replace,
        ...entry.before.map(rest),
        { duration: tool.duration, triplet: tool.triplet, dots: 0, id: uid(), notes },
        ...entry.after.map(rest),
    )
}
