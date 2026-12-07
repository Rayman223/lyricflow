import type { rendering } from '@coderline/alphatab'
import { eventTicks, tunings, type Duration, type ScoreStaff, type ScoreTrack } from './score'
import { frettedPitch, type NotePitch, type NoteTool } from './scoreEntry'

const degrees = [0, 2, 4, 5, 7, 9, 11]
const sharps = [3, 0, 4, 1, 5, 2, 6]
const flats = [6, 2, 5, 1, 4, 0, 3]

// Staff positions of the nine supported alphaTab 1.8.4 percussion articulations.
const percussion = [
    { pitch: 49, step: -2 },
    { pitch: 42, step: -1 },
    { pitch: 46, step: -1 },
    { pitch: 51, step: 0 },
    { pitch: 50, step: 1 },
    { pitch: 48, step: 2 },
    { pitch: 38, step: 3 },
    { pitch: 45, step: 5 },
    { pitch: 36, step: 7 },
]

interface RenderedStaff {
    bounds: rendering.BarBounds
    bar: rendering.BarBounds['bar']
    tab: boolean
    spacing: number
}

export function staffAt(lookup: rendering.BoundsLookup, x: number, y: number) {
    for (const system of lookup.staffSystems) {
        const { y: top, h } = system.realBounds
        if (y < top - 8 || y > top + h + 8) continue
        const master = system.findBarAtPos(x)
        if (!master || x < master.realBounds.x || x > master.realBounds.x + master.realBounds.w)
            continue
        let closest: RenderedStaff | undefined
        let distance = Infinity
        const shown = new Set<rendering.BarBounds['bar']['staff']>()
        for (const bounds of master.bars) {
            const { realBounds } = bounds
            // The worker restores the beat references, but leaves BarBounds.bar unset.
            const bar = bounds.beats[0]?.beat.voice.bar
            if (!bar) continue
            const staff = bar.staff
            const tab =
                staff.isStringed &&
                staff.showTablature &&
                (!staff.showStandardNotation || shown.has(staff))
            shown.add(staff)
            const spacing = realBounds.h / (tab ? staff.tuning.length - 1 : 4)
            if (!spacing) continue
            const candidate = { bounds, bar, tab, spacing }
            for (const beat of bounds.beats) {
                if (Math.abs(beat.onNotesX - x) > spacing * 3) continue
                const hit = beat.findNoteAtPos(x, y)
                if (hit) return { ...candidate, hit }
            }
            const gap = Math.max(realBounds.y - y, y - realBounds.y - realBounds.h, 0)
            if (gap < distance && gap <= spacing * (tab ? 1 : 4)) {
                closest = candidate
                distance = gap
            }
        }
        if (closest) return { ...closest, hit: null }
    }
}

export function beatTimeline(staff: RenderedStaff, voice: number) {
    let ticks = 0
    const points = staff.bounds.beats
        .filter((bounds) => bounds.beat.voice.index === voice)
        .map(({ beat, onNotesX }) => {
            const point = { ticks, x: onNotesX }
            ticks += eventTicks({
                duration: beat.duration as Duration,
                dots: beat.dots as 0 | 1 | 2,
                triplet: beat.tupletNumerator === 3,
            })
            return point
        })
    const { x, w } = staff.bounds.realBounds
    points.push({ ticks, x: x + w })
    return points
}

export function staffPitch(
    form: RenderedStaff,
    track: ScoreTrack,
    staff: ScoreStaff,
    y: number,
    key: number,
    fret: number,
    drum: number,
    original?: NotePitch,
    occupied: readonly number[] = [],
): { note: NotePitch; y: number } | undefined {
    const top = form.bounds.realBounds.y
    const instrument = track.instrument
    if (form.tab && (instrument === 'guitar' || instrument === 'bass')) {
        const tuning = tunings[instrument]
        const string = Math.max(
            1,
            Math.min(tuning.length, Math.round((y - top) / form.spacing) + 1),
        )
        const nextFret = original?.fret ?? fret
        if (nextFret < 0 || nextFret > 24 || !Number.isInteger(nextFret)) return
        return {
            note: {
                pitch: tuning[string - 1]! + nextFret,
                spelling: original?.spelling ?? 'auto',
                string,
                fret: nextFret,
            },
            y: top + (string - 1) * form.spacing,
        }
    }
    const halfSpace = form.spacing / 2
    const step = Math.round((y - top) / halfSpace)
    if (instrument === 'drums') {
        const preferred = original?.pitch ?? drum
        const hit = percussion.reduce((best, piece) => {
            const gap = Math.abs(step - piece.step)
            const bestGap = Math.abs(step - best.step)
            return gap < bestGap || (gap === bestGap && piece.pitch === preferred) ? piece : best
        })
        return { note: { pitch: hit.pitch, spelling: 'auto' }, y: top + hit.step * halfSpace }
    }

    // Top lines are F5 (treble) and A3 (bass). Apply the written key signature
    // to the diatonic position, including C-flat and B-sharp.
    const diatonic = (staff.clef === 'bass' ? 4 * 7 + 5 : 6 * 7 + 3) - step
    const degree = ((diatonic % 7) + 7) % 7
    const pitch =
        Math.floor(diatonic / 7) * 12 +
        degrees[degree]! +
        (key > 0 && sharps.slice(0, key).includes(degree) ? 1 : 0) -
        (key < 0 && flats.slice(0, -key).includes(degree) ? 1 : 0) +
        form.bar.staff.displayTranspositionPitch
    if (pitch < 0 || pitch > 127) return
    const spelling =
        key > 0 && sharps.slice(0, key).includes(degree)
            ? 'sharp'
            : key < 0 && flats.slice(0, -key).includes(degree)
              ? 'flat'
              : 'auto'
    const position =
        instrument === 'guitar' || instrument === 'bass'
            ? frettedPitch(instrument, pitch, original?.string, occupied)
            : {}
    if (position) return { note: { pitch, spelling, ...position }, y: top + step * halfSpace }
}

export interface ScoreLocation {
    track: number
    staff: number
    bar: number
    voice: number
}

export type PointerEdit =
    | {
          location: ScoreLocation
          tick: number
          tool: NoteTool
          pitch?: NotePitch
      }
    | { location: ScoreLocation; event: number; note: number; pitch: NotePitch }

export function timelineTick(
    points: ReturnType<typeof beatTimeline>,
    x: number,
    tolerance: number,
) {
    const onset = points.slice(0, -1).find((point) => Math.abs(point.x - x) <= tolerance)
    if (onset) return onset.ticks
    const index = points.findLastIndex((point) => point.x <= x)
    const from = points[index]
    const through = points[index + 1]
    if (!from) return 0
    if (!through) return from.ticks - 0.001
    return from.ticks + ((x - from.x) / (through.x - from.x)) * (through.ticks - from.ticks)
}

export function timelineX(points: ReturnType<typeof beatTimeline>, ticks: number) {
    const index = points.findLastIndex((point) => point.ticks <= ticks)
    const from = points[index]!
    const through = points[index + 1]
    if (!through) return from.x
    return from.x + ((ticks - from.ticks) / (through.ticks - from.ticks)) * (through.x - from.x)
}
