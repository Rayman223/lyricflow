<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { AlphaTabApi, model, NotationElement, synth } from '@coderline/alphatab'
import { alphaScore, prepareScoreMidi } from '../domain/alphaScore'
import {
    arrangementErrors,
    barTicks,
    scoreStructure,
    type Arrangement,
    type ScoreNote,
} from '../domain/score'
import { chordAccepts, noteEntry, pitchName, type NoteTool } from '../domain/scoreEntry'
import {
    beatTimeline,
    staffAt,
    staffPitch,
    timelineTick,
    timelineX,
    type PointerEdit,
    type ScoreLocation,
} from '../domain/scorePointer'
import { scoreText as s } from '../i18n/en'
const props = defineProps<{
    arrangement: Arrangement
    editable?: boolean
    editingDisabled?: boolean
    transportTarget?: HTMLElement
    showOptions?: boolean
    tool?: NoteTool | null
    selection?: Pick<ScoreLocation, 'track' | 'staff' | 'voice'>
    fret?: number
    drum?: number
}>()
const emit = defineEmits<{
    select: [track: number, staff: number, bar: number, voice: number, event: number]
    edit: [value: PointerEdit]
    entryError: [message: string]
    toggleOptions: []
}>()
const host = ref<HTMLElement>()
const optionsId = useId()
const layoutReady = ref(false)
const preview = ref<{
    x: number
    y: number
    label: string
    tab: boolean
    valid: boolean
    restGlyph?: string
}>()
let renderedArrangement: Arrangement | undefined
type StaffHit = NonNullable<ReturnType<typeof staffAt>>
interface Gesture {
    pointer: number
    form: StaffHit
    location: ScoreLocation
    x: number
    startY: number
    startClientY: number
    headY?: number
    tool?: NoteTool
    clickedTick?: number
    original?: ScoreNote
}
let gesture: Gesture | undefined

function sheetPoint(event: PointerEvent) {
    const surface = host.value?.querySelector('.at-surface')
    const bounds = surface?.getBoundingClientRect()
    if (bounds) return { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
}

function hitTest(event: PointerEvent): Omit<Gesture, 'pointer'> | undefined {
    if (
        !props.editable ||
        props.editingDisabled ||
        !layoutReady.value ||
        renderedArrangement !== props.arrangement
    )
        return
    const bounds = api?.boundsLookup
    const point = sheetPoint(event)
    if (!bounds || !point) return
    const form = staffAt(bounds, point.x, point.y)
    if (!form) return
    const bar = form.bar
    const track = bar.staff.track.index
    const staff = bar.staff.index
    const voices = props.arrangement.tracks[track]?.staves[staff]?.measures[bar.index]?.voices
    if (!voices?.length) return
    const requestedVoice =
        form.hit?.beat.voice.index ??
        (props.selection?.track === track && props.selection?.staff === staff
            ? props.selection.voice
            : 0)
    const voice = voices[requestedVoice] ? requestedVoice : 0
    const location = { track, staff, bar: bar.index, voice }
    const events = voices[voice]!.events
    const original = form.hit ? events[form.hit.beat.index]?.notes[form.hit.index] : undefined
    if (original && !props.tool?.rest) {
        const head = form.bounds.beats
            .find((beat) => beat.beat === form.hit!.beat)
            ?.notes?.find((note) => note.note === form.hit)?.noteHeadBounds
        return {
            form,
            location,
            original,
            x: head ? head.x + head.w / 2 : point.x,
            startY: point.y,
            startClientY: event.clientY,
            headY: head ? head.y + head.h / 2 : point.y,
        }
    }
    if (!props.tool) return
    const timeline = beatTimeline(form, voice)
    if (timeline.length < 2 || point.x < timeline[0]!.x - form.spacing) return
    const clickedTick = timelineTick(timeline, point.x, form.spacing / 2)
    const entry = noteEntry(events, clickedTick, props.tool, barTicks(props.arrangement))
    return {
        form,
        location,
        tool: props.tool,
        clickedTick,
        x: entry ? timelineX(timeline, entry.tick) : point.x,
        startY: point.y,
        startClientY: event.clientY,
    }
}

function previewEntry(target: Omit<Gesture, 'pointer'>, y: number) {
    const { form, location, tool, clickedTick, original } = target
    const track = props.arrangement.tracks[location.track]!
    const staff = track.staves[location.staff]!
    const events = staff.measures[location.bar]!.voices[location.voice]!.events
    const entry = tool && noteEntry(events, clickedTick!, tool, barTicks(props.arrangement))
    if (tool?.rest) {
        const { y, h } = form.bounds.realBounds
        preview.value = {
            x: target.x,
            y: y + h / 2,
            label: s.rest,
            tab: false,
            valid: !!entry,
            restGlyph: String.fromCodePoint(0xe4e3 + Math.log2(tool.duration)),
        }
        return entry ? null : undefined
    }
    const sounding = original
        ? events[form.hit!.beat.index]!.notes.filter((note) => note.id !== original.id)
        : (entry?.existing?.notes ?? [])
    const occupied = sounding.flatMap((note) => (note.string === undefined ? [] : [note.string]))
    const pitch = staffPitch(
        form,
        track,
        staff,
        target.headY === undefined ? y : target.headY + y - target.startY,
        props.arrangement.key,
        props.fret ?? 0,
        props.drum ?? 42,
        original,
        occupied,
    )
    const valid = !!pitch && (!!original || !!entry) && chordAccepts(sounding, pitch.note)
    const label =
        pitch &&
        (track.instrument === 'drums'
            ? s.drums[pitch.note.pitch as keyof typeof s.drums]
            : form.tab
              ? String(pitch.note.fret)
              : pitchName(pitch.note.pitch))
    preview.value = { x: target.x, y: pitch?.y ?? y, label: label ?? '', tab: form.tab, valid }
    return valid ? pitch.note : undefined
}

function pointerDown(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0 || gesture) return
    const target = hitTest(event)
    if (!target) return
    event.preventDefault()
    gesture = { ...target, pointer: event.pointerId }
    host.value?.setPointerCapture(event.pointerId)
    if (!target.original) previewEntry(target, target.startY)
}

function pointerMove(event: PointerEvent) {
    if (!event.isPrimary) return
    if (gesture) {
        const deltaY = event.clientY - gesture.startClientY
        if (!gesture.original || Math.abs(deltaY) >= 3)
            previewEntry(gesture, gesture.startY + deltaY)
        else preview.value = undefined
    } else if (event.pointerType === 'mouse') {
        const target = hitTest(event)
        if (target?.tool) previewEntry(target, target.startY)
        else preview.value = undefined
    }
}

function pointerUp(event: PointerEvent) {
    if (event.pointerId !== gesture?.pointer) return
    const target = gesture
    event.preventDefault()
    clearGesture()
    if (props.editingDisabled || renderedArrangement !== props.arrangement) return
    const { location, original, form, tool, clickedTick } = target
    const hit = form.hit
    // Keep the pitch stable if the sheet scrolls between moving and releasing.
    const deltaY = event.clientY - target.startClientY
    if (original && hit && Math.abs(deltaY) < 3) {
        emit('select', location.track, location.staff, location.bar, location.voice, hit.beat.index)
        return
    }
    const pitch = previewEntry(target, target.startY + deltaY)
    preview.value = undefined
    if (pitch === undefined) {
        emit('entryError', tool?.rest ? s.restBlocked : s.entryBlocked)
        return
    }
    if (original && hit && pitch) {
        if (pitch.pitch !== original.pitch || pitch.string !== original.string)
            emit('edit', { location, event: hit.beat.index, note: hit.index, pitch })
    } else if (tool && clickedTick !== undefined) {
        emit('edit', { location, tool, tick: clickedTick, pitch: pitch ?? undefined })
    }
}

function clearGesture() {
    gesture = undefined
    preview.value = undefined
}
function cancelPointer(event: PointerEvent) {
    if (event.pointerId === gesture?.pointer) clearGesture()
}
function pointerLeave() {
    if (!gesture) preview.value = undefined
}
const ready = ref(false),
    playing = ref(false),
    error = ref(''),
    zoom = ref(100),
    currentBar = ref(1)
const rangeStart = ref(1),
    rangeEnd = ref(props.arrangement.bars.length),
    loop = ref(false)
const notation = ref('both')
const mixer = ref<
    Record<string, { visible: boolean; enabled: boolean; solo: boolean; volume: number }>
>({})
const errors = computed(() => arrangementErrors(props.arrangement))
let api: AlphaTabApi | undefined,
    rendered: model.Score | undefined,
    timer: ReturnType<typeof setTimeout> | undefined
let layoutInFlight = false
let renderQueued = false
let displayQueued = false
function mixState(id: string) {
    return (mixer.value[id] ??= { visible: true, enabled: true, solo: false, volume: 100 })
}
function mix() {
    if (!api || !rendered || rendered.tracks.length !== props.arrangement.tracks.length) return
    for (const [i, t] of props.arrangement.tracks.entries()) {
        const state = mixState(t.id),
            track = rendered.tracks[i]!
        api.changeTrackMute([track], !state.enabled)
        api.changeTrackSolo([track], state.solo)
        api.changeTrackVolume([track], state.volume / 100)
    }
}
function display() {
    if (!api || !rendered || renderedArrangement !== props.arrangement) return
    if (layoutInFlight) {
        displayQueued = true
        return
    }
    const visible = rendered.tracks.filter(
        (track) => mixState(props.arrangement.tracks[track.index]!.id).visible,
    )
    if (!visible.length) {
        // Deleting the only visible track can leave only hidden tracks.
        mixState(props.arrangement.tracks[0]!.id).visible = true
        visible.push(rendered.tracks[0]!)
    }
    for (const t of rendered.tracks)
        for (const staff of t.staves) {
            staff.showStandardNotation = notation.value !== 'tab' || !staff.isStringed
            staff.showTablature = staff.isStringed && notation.value !== 'standard'
        }
    api.settings.display.scale = zoom.value / 100
    layoutInFlight = true
    layoutReady.value = false
    clearGesture()
    api.updateSettings()
    api.renderTracks(visible)
}
function render() {
    if (!api) return
    if (layoutInFlight) {
        renderQueued = true
        return
    }
    if (!scoreStructure([props.arrangement]) || !props.arrangement.tracks.length) {
        rendered = undefined
        error.value = s.incomplete
        return
    }
    error.value = ''
    ready.value = false
    try {
        rendered = alphaScore(props.arrangement)
        renderedArrangement = props.arrangement
        display()
        mix()
    } catch {
        layoutInFlight = false
        error.value = s.renderError
    }
}
function range() {
    if (!api || !rendered || rendered.masterBars.length !== props.arrangement.bars.length) return
    rangeStart.value = Math.max(
        1,
        Math.min(props.arrangement.bars.length, Math.floor(rangeStart.value) || 1),
    )
    rangeEnd.value = Math.max(
        rangeStart.value,
        Math.min(props.arrangement.bars.length, Math.floor(rangeEnd.value) || 1),
    )
    const last = rendered.masterBars[rangeEnd.value - 1]!
    api.playbackRange = {
        startTick: rendered.masterBars[rangeStart.value - 1]!.start,
        endTick: last.start + last.calculateDuration(),
    }
    api.isLooping = loop.value
}
function seek() {
    if (!api || !rendered) return
    currentBar.value = Math.max(
        1,
        Math.min(rendered.masterBars.length, Math.floor(currentBar.value) || 1),
    )
    api.tickPosition = rendered.masterBars[currentBar.value - 1]!.start
}
function play() {
    if (!errors.value.length && ready.value && renderedArrangement === props.arrangement) {
        range()
        api?.playPause()
    }
}
function pauseHidden() {
    if (document.hidden) api?.pause()
}
onMounted(() => {
    api = new AlphaTabApi(host.value!, {
        core: { fontDirectory: '/font/', includeNoteBounds: props.editable },
        notation: { elements: new Map([[NotationElement.ScoreTitle, !props.editable]]) },
        player: {
            enablePlayer: true,
            soundFont: '/soundfont/sonivox.sf2',
            enableCursor: true,
            enableAnimatedBeatCursor: true,
            enableUserInteraction: !props.editable,
            scrollElement: (host.value!.closest('.score-layout') as HTMLElement) || 'html',
        },
    })
    api.renderer.preRender.on(() => {
        layoutInFlight = true
        layoutReady.value = false
        clearGesture()
    })
    function finishLayout(success: boolean) {
        layoutInFlight = false
        layoutReady.value = success
        // The worker resolves bounds against api.score. Do not replace that
        // model while the previous layout's references are still in flight.
        const redraw = renderQueued
        const redisplay = displayQueued
        renderQueued = false
        displayQueued = false
        if (redraw) render()
        else if (redisplay) display()
    }
    api.postRenderFinished.on(() => finishLayout(true))
    api.renderer.error.on(() => finishLayout(false))
    api.midiLoad.on((file) => prepareScoreMidi(file, props.arrangement))
    api.playerReady.on(() => {
        ready.value = true
        mix()
        range()
    })
    api.playerStateChanged.on((e) => {
        playing.value = e.state === synth.PlayerState.Playing
    })
    api.playerPositionChanged.on((e) => {
        if (rendered)
            currentBar.value = Math.max(
                1,
                rendered.masterBars.findLastIndex((b) => b.start <= e.currentTick) + 1,
            )
    })
    api.beatMouseDown.on((beat) => {
        if (
            gesture ||
            props.tool ||
            props.editingDisabled ||
            renderedArrangement !== props.arrangement
        )
            return
        emit(
            'select',
            beat.voice.bar.staff.track.index,
            beat.voice.bar.staff.index,
            beat.voice.bar.index,
            beat.voice.index,
            beat.index,
        )
    })
    api.error.on(() => {
        error.value = s.renderError
    })
    document.addEventListener('visibilitychange', pauseHidden)
    render()
})
watch(
    () => props.arrangement,
    (next, previous) => {
        if (rangeStart.value === 1 && rangeEnd.value === previous.bars.length)
            rangeEnd.value = next.bars.length
        clearGesture()
        api?.stop()
        ready.value = false
        clearTimeout(timer)
        timer = setTimeout(render, 180)
    },
    { deep: true },
)
// Vue's select/checkbox model assignment and change handlers can run in
// different orders. Observe the committed control state before updating audio.
watch(mixer, mix, { deep: true })
watch(
    [
        zoom,
        notation,
        () => props.arrangement.tracks.map((t) => mixer.value[t.id]?.visible ?? true).join(','),
    ],
    display,
)
watch([rangeStart, rangeEnd, loop], range)
watch([() => props.tool, () => props.editingDisabled], clearGesture)
onBeforeUnmount(() => {
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', pauseHidden)
    api?.destroy()
})
</script>
<template>
    <section
        class="score-view"
        :class="{ 'score-view-editable': editable, 'score-view-playing': playing }"
        :aria-label="s.reader"
    >
        <Teleport :to="transportTarget" :disabled="!transportTarget">
            <div class="score-transport" role="group" :aria-label="s.playback">
                <button
                    class="score-icon-button score-transport-play"
                    :disabled="!ready || !!errors.length"
                    :aria-label="playing ? s.pause : s.playResume"
                    :title="playing ? s.pause : s.playResume"
                    @click="play"
                >
                    <span aria-hidden="true">{{ playing ? 'Ⅱ' : '▶' }}</span>
                </button>
                <button
                    class="score-icon-button"
                    :disabled="!ready"
                    :aria-label="s.stop"
                    :title="s.stop"
                    @click="api?.stop()"
                >
                    <span aria-hidden="true">■</span>
                </button>
                <button
                    class="score-icon-button"
                    :aria-label="s.playbackOptions"
                    :title="s.playbackOptions"
                    :aria-expanded="showOptions"
                    :aria-controls="optionsId"
                    @click="emit('toggleOptions')"
                >
                    <span aria-hidden="true">⋯</span>
                </button>
            </div>
        </Teleport>
        <section
            v-show="showOptions"
            :id="optionsId"
            :aria-label="s.playbackOptions"
            class="score-play-options"
        >
            <div class="score-controls">
                <label
                    >{{ s.goMeasure
                    }}<input
                        v-model.number="currentBar"
                        type="number"
                        min="1"
                        :max="arrangement.bars.length"
                        @change="seek"
                /></label>
                <label
                    >{{ s.from
                    }}<input
                        v-model.number="rangeStart"
                        type="number"
                        min="1"
                        :max="arrangement.bars.length"
                /></label>
                <label
                    >{{ s.to
                    }}<input
                        v-model.number="rangeEnd"
                        type="number"
                        min="1"
                        :max="arrangement.bars.length"
                /></label>
                <label class="check-row"
                    ><input v-model="loop" type="checkbox" />{{ s.loop }}</label
                >
                <label
                    >{{ s.zoom
                    }}<select v-model.number="zoom">
                        <option v-for="z in [50, 75, 100, 125, 150, 200]" :key="z" :value="z">
                            {{ z }}%
                        </option>
                    </select></label
                >
                <label
                    >{{ s.notation
                    }}<select v-model="notation">
                        <option value="both">{{ s.both }}</option>
                        <option value="standard">{{ s.standard }}</option>
                        <option value="tab">{{ s.tab }}</option>
                    </select></label
                >
            </div>
            <details class="score-mixer">
                <summary>{{ s.tracksAndSound }}</summary>
                <p>{{ s.visibilityHint }}</p>
                <div v-for="track in arrangement.tracks" :key="track.id" class="score-mix-row">
                    <strong>{{ track.name }}</strong>
                    <label class="check-row"
                        ><input
                            v-model="mixState(track.id).visible"
                            type="checkbox"
                            :disabled="
                                mixState(track.id).visible &&
                                arrangement.tracks.filter((t) => mixState(t.id).visible).length ===
                                    1
                            "
                        />{{ s.visible }}</label
                    >
                    <label class="check-row"
                        ><input v-model="mixState(track.id).enabled" type="checkbox" />{{
                            s.sound
                        }}</label
                    >
                    <label class="check-row"
                        ><input v-model="mixState(track.id).solo" type="checkbox" />{{
                            s.solo
                        }}</label
                    >
                    <label
                        >{{ s.volume
                        }}<input
                            v-model.number="mixState(track.id).volume"
                            type="range"
                            min="0"
                            max="100"
                    /></label>
                </div>
            </details>
        </section>
        <p v-if="error" role="alert" class="notice error">{{ error }}</p>
        <p v-else-if="!ready" role="status">{{ s.loading }}</p>
        <p v-if="!editable && errors.length" class="notice">{{ s.incomplete }}</p>
        <div v-show="arrangement.tracks.length" class="score-paper">
            <div class="score-sheet">
                <div
                    ref="host"
                    class="alpha-score"
                    :class="{ 'score-placing': tool && !editingDisabled }"
                    :aria-busy="!layoutReady || renderedArrangement !== arrangement"
                    @pointerdown="pointerDown"
                    @pointermove="pointerMove"
                    @pointerup="pointerUp"
                    @pointercancel="cancelPointer"
                    @lostpointercapture="cancelPointer"
                    @pointerleave="pointerLeave"
                />
                <span
                    v-if="preview"
                    class="score-note-preview"
                    :class="{
                        'score-note-preview-tab': preview.tab,
                        'score-note-preview-invalid': !preview.valid,
                    }"
                    :style="{ left: preview.x + 'px', top: preview.y + 'px' }"
                    aria-hidden="true"
                >
                    <span v-if="preview.restGlyph" class="score-rest-preview-glyph">{{
                        preview.restGlyph
                    }}</span>
                    <span v-else-if="!preview.tab" class="score-note-preview-head" />
                    {{ preview.label }}
                </span>
            </div>
        </div>
    </section>
</template>
