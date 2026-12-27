import type { Item } from './parser'

export const minLyricSize = 18
export const maxLyricSize = 80
export const topFade = 16
export const bottomFade = 24

export type RowBox = { top: number; bottom: number; overflows?: boolean }
export type ScrollBounds = { minimum: number; maximum: number }

export function lyricNeighbors(items: readonly Item[]) {
    const previous: number[] = []
    const next: number[] = []
    const nextTimed: number[] = []
    const openingHeadingBefore: number[] = []
    let lyric = -1
    let heading = -1
    for (let i = 0; i < items.length; i++) {
        previous.push(lyric)
        openingHeadingBefore.push(lyric < 0 ? heading : -1)
        const kind = items[i]!.kind
        if (kind === 'lyric') lyric = i
        else if (kind === 'section' && lyric < 0) heading = i
    }
    lyric = -1
    let timed = items.length
    for (let i = items.length - 1; i >= 0; i--) {
        next[i] = lyric
        nextTimed[i] = timed
        const kind = items[i]!.kind
        if (kind === 'lyric') lyric = i
        if (kind !== 'section') timed = i
    }
    return { previous, next, nextTimed, openingHeadingBefore }
}

export function fitsHeight(needed: number, available: number) {
    return (
        Number.isFinite(needed) && needed > 0 && Number.isFinite(available) && needed <= available
    )
}

/** Scan from the end so each intervening heading and pause is counted once. */
export function limitingRow(
    items: readonly Item[],
    normal: readonly number[],
    active: readonly (number | undefined)[],
    available: number,
) {
    const firstTimed = items.findIndex((item) => item.kind !== 'section')
    if (firstTimed < 0) return

    let following = 0
    let hasFollowingLyric = false
    for (let i = items.length - 1; i >= firstTimed; i--) {
        const kind = items[i]!.kind
        if (kind === 'section' && !hasFollowingLyric) continue

        const height = normal[i]!
        const activeHeight = active[i]
        if (
            !Number.isFinite(height) ||
            height <= 0 ||
            (kind !== 'section' && !fitsHeight(activeHeight ?? NaN, available - following))
        ) {
            return i
        }
        if (kind === 'lyric') {
            hasFollowingLyric = true
            following = height
        } else if (hasFollowingLyric) following += height
    }
}

export function scrollBounds(top: number, bottom: number, height: number, end: number) {
    const minimum = Math.max(0, Math.ceil(bottom - height + bottomFade))
    const maximum = Math.min(end, Math.floor(top - topFade))
    if (minimum <= maximum) return { minimum, maximum }
}

export function rowBounds(
    rows: readonly RowBox[],
    first: number,
    last: number,
    height: number,
    end: number,
) {
    const bounds = scrollBounds(rows[first]!.top, rows[last]!.bottom, height, end)
    if (!bounds) return
    for (let i = first; i <= last; i++) {
        if (rows[i]!.overflows) return
    }
    return bounds
}

export function visibleRows(
    rows: readonly RowBox[],
    neighbors: ReturnType<typeof lyricNeighbors>,
    active: number,
    height: number,
    end: number,
) {
    if (!rows[active]) return
    let first = active
    let last = neighbors.next[active] ?? -1
    if (last < 0) last = active
    const boundsFor = (from: number, through: number) => rowBounds(rows, from, through, height, end)
    let bounds = boundsFor(first, last)
    if (!bounds) return

    const previous = neighbors.previous[first] ?? -1
    if (previous >= 0) {
        const withPrevious = boundsFor(previous, last)
        if (withPrevious) {
            first = previous
            bounds = withPrevious
        }
    }

    for (let future = neighbors.next[last] ?? -1; future >= 0; future = neighbors.next[future]!) {
        const withFuture = boundsFor(first, future)
        if (!withFuture) break
        last = future
        bounds = withFuture
    }

    // Opening headings use any space left after all lyric priorities are fulfilled.
    for (
        let heading = neighbors.openingHeadingBefore[first] ?? -1;
        heading >= 0;
        heading = neighbors.openingHeadingBefore[heading]!
    ) {
        const withHeading = boundsFor(heading, last)
        if (!withHeading) break
        first = heading
        bounds = withHeading
    }
    return { first, last, bounds }
}
