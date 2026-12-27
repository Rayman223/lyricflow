import { describe, expect, it } from 'vitest'
import { parseLyrics } from './parser'
import { defaults } from './song'
import { Transport } from './transport'
import {
    fitsHeight,
    limitingRow,
    lyricNeighbors,
    scrollBounds,
    visibleRows,
} from './prompterLayout'

function track(heights: number[]) {
    let top = 70
    return heights.map((height) => {
        const row = { top, bottom: top + height }
        top = row.bottom
        return row
    })
}

describe('prompter layout', () => {
    it('checks the final pair using active and ordinary weights, and allows an exact fit', () => {
        const { items } = parseLyrics('A\nB\nC\nD')
        const normal = [20, 20, 30, 30]
        const active = [22, 22, 55, 55]
        expect(limitingRow(items, normal, active, 85)).toBeUndefined()
        expect(limitingRow(items, normal, active, 84.9)).toBe(2)
        expect(limitingRow(items, normal, active, 54)).toBe(3)
    })

    it('includes intervening headings and consecutive waits in all three units', () => {
        const { items } = parseLyrics(
            '\\[Square brackets\\]\r\n\r\n[section=Interlude]\r\n[pause bars=2]\r\n[pause beats=3]\r\n[pause seconds=1.5]\r\nNext\r\n[pause seconds=2]',
        )
        expect(items[0]!.text).toBe('[Square brackets]')
        const neighbors = lyricNeighbors(items)
        expect(neighbors.next).toEqual([5, 5, 5, 5, 5, -1, -1])
        expect(neighbors.nextTimed).toEqual([2, 2, 3, 4, 5, 6, 7])
        const normal = [30, 10, 10, 10, 10, 30, 20]
        const active = [31, undefined, 26, 26, 26, 31, 27]
        expect(limitingRow(items, normal, active, 101)).toBeUndefined()
        expect(limitingRow(items, normal, active, 100.9)).toBe(0)
        expect(limitingRow(items, normal, active, 26)).toBe(6)
    })

    it('handles empty, single, and unmeasurable text', () => {
        expect(limitingRow([], [], [], 0)).toBeUndefined()
        const { items } = parseLyrics('Only')
        expect(limitingRow(items, [30], [40], 40)).toBeUndefined()
        expect(limitingRow(items, [30], [40], 39.9)).toBe(0)
        expect(limitingRow(items, [Infinity], [40], 90)).toBe(0)
        expect(limitingRow(items, [0], [0], 90)).toBe(0)
        expect(limitingRow(items, [30], [NaN], 90)).toBe(0)
        expect(fitsHeight(40, NaN)).toBe(false)
    })

    it('prefers the preceding lyric before adding as many complete future lyrics as fit', () => {
        const neighbors = lyricNeighbors(parseLyrics('A\nB\nC\nD\nE').items)
        expect(visibleRows(track([50, 20, 20, 20, 20]), neighbors, 1, 130, 300)).toEqual({
            first: 0,
            last: 2,
            bounds: { minimum: 54, maximum: 54 },
        })
        expect(visibleRows(track([50, 20, 20, 20, 20]), neighbors, 1, 129.9, 300)).toMatchObject({
            first: 1,
            last: 4,
        })
        expect(visibleRows(track([50, 20, 20, 80, 20]), neighbors, 1, 129.9, 300)).toMatchObject({
            first: 1,
            last: 2,
        })
    })

    it('adds opening headings only after the priority lyrics and futures fit', () => {
        const neighbors = lyricNeighbors(parseLyrics('[section=Intro]\nA\nB\nC').items)
        const rows = track([20, 20, 20, 20])
        expect(visibleRows(rows, neighbors, 1, 120, 300)).toMatchObject({ first: 0, last: 3 })
        expect(visibleRows(rows, neighbors, 1, 100, 300)).toMatchObject({ first: 1, last: 3 })
    })

    it('can keep the opening heading across an instrumental wait into the first lyric', () => {
        const neighbors = lyricNeighbors(
            parseLyrics('[section=Intro]\n[pause seconds=1]\nA\nB\nC').items,
        )
        const rows = track([20, 30, 20, 20, 20])
        expect(visibleRows(rows, neighbors, 2, 150, 300)).toMatchObject({ first: 0, last: 4 })
        expect(visibleRows(rows, neighbors, 2, 130, 300)).toMatchObject({ first: 2, last: 4 })
    })

    it('ignores overwide headings outside priority blocks and checks intervening headings', () => {
        const { items } = parseLyrics('[section=Intro]\nA\n[section=Bridge]\nB\n[section=Outro]')
        const normal = [Infinity, 20, 10, 20, Infinity]
        const active = [undefined, 24, undefined, 24, undefined]
        expect(limitingRow(items, normal, active, 54)).toBeUndefined()
        normal[2] = Infinity
        expect(limitingRow(items, normal, active, 54)).toBe(2)
    })

    it('excludes overwide secondary rows and reports an overwide priority row', () => {
        const neighbors = lyricNeighbors(parseLyrics('A\nB\nC\nD\nE').items)
        const rows = track([20, 20, 20, 20, 20]).map((row, i) => ({
            ...row,
            overflows: i === 0 || i === 4,
        }))
        expect(visibleRows(rows, neighbors, 1, 200, 300)).toMatchObject({ first: 1, last: 3 })
        expect(visibleRows(rows, neighbors, 3, 200, 300)).toBeUndefined()
    })

    it('rounds each bound inward and honors the end of the scroll range', () => {
        expect(scrollBounds(70, 160, 130, 100)).toEqual({ minimum: 54, maximum: 54 })
        expect(scrollBounds(70, 160.1, 130, 100)).toBeUndefined()
        expect(scrollBounds(70, 160, 130, 53)).toBeUndefined()
        expect(scrollBounds(70.9, 159.01, 130, 54)).toEqual({ minimum: 54, maximum: 54 })
    })

    it('keeps transport progress when measured row distances change', () => {
        const { items } = parseLyrics('A\n[section=Bridge]\nB')
        const engine = new Transport(items, { ...defaults, speedMode: 'pixels', countIn: 0 })
        engine.setPositions([0, 40, 75, 120])
        engine.start(0)
        engine.tick(100)
        const { progress } = engine
        expect(progress).toBeGreaterThan(0)
        expect(progress).toBeLessThan(1)
        engine.setPositions([0, 55, 110, 150])
        expect(engine.progress).toBeCloseTo(progress)
    })

    it('checks an input at the 100,000 character limit', () => {
        const { items } = parseLyrics('z'.repeat(100_000))
        expect(items[0]?.text).toHaveLength(100_000)
        expect(limitingRow(items, [50_000], [60_000], 400)).toBe(0)
    })
})
