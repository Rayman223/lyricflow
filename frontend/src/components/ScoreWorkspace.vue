<script setup lang="ts">
import { computed, defineAsyncComponent, ref, toRaw, useId, watch } from 'vue'
import {
    addBar,
    arrangementErrors,
    barTicks,
    cloneMusic,
    copyBars,
    durations,
    instruments,
    newTrack,
    remainingRests,
    scoreStructure,
    tunings,
    uid,
    voiceTicks,
    type Arrangement,
    type Duration,
    type Instrument,
    type ScoreEvent,
    type ScoreNote,
} from '../domain/score'
import {
    frettedPitch,
    noteEntry,
    pitchName,
    writeNoteEntry,
    type NoteTool,
} from '../domain/scoreEntry'
import type { PointerEdit } from '../domain/scorePointer'
import { scoreText as s } from '../i18n/en'
import ModalDialog from './ModalDialog.vue'
const ScoreView = defineAsyncComponent(() => import('./ScoreView.vue'))
const props = defineProps<{
    arrangement: Arrangement
    readonly?: boolean
    busy?: boolean
    returnFocus?: HTMLElement
    status?: string
    siblings?: Arrangement[]
}>()
const emit = defineEmits<{ change: [value: Arrangement]; close: [] }>()
const a = ref<Arrangement>(structuredClone(toRaw(props.arrangement)))
const ti = ref(0),
    si = ref(0),
    bi = ref(0),
    vi = ref(0),
    ei = ref(0)
const track = computed(() => a.value.tracks[ti.value])
const staff = computed(() => track.value?.staves[si.value])
const measure = computed(() => staff.value?.measures[bi.value])
const voice = computed(() => measure.value?.voices[vi.value])
const event = computed(() => voice.value?.events[ei.value])
const errors = computed(() => arrangementErrors(a.value))
const localError = ref(''),
    duration = ref<Duration>(4),
    dots = ref<0 | 1 | 2>(0),
    triplet = ref(false)
const tool = ref<NoteTool | null>(null)
const restMode = ref(false)
const pointerTool = computed(() => (tool.value ? { ...tool.value, rest: restMode.value } : null))
const entryHint = computed(() => {
    if (restMode.value) return tool.value ? s.placeRestHint : s.chooseRestDuration
    return tool.value ? s.placeHint : s.selectHint
})
type ScorePanel = 'editing' | 'playback'
const panel = ref<ScorePanel>()
const layout = ref<HTMLElement>()
const toolsId = useId()
const transport = ref<HTMLElement>()
const palette = [
    { duration: 1, glyph: '' },
    { duration: 2, glyph: '' },
    { duration: 4, glyph: '' },
    { duration: 8, glyph: '' },
    { duration: 16, glyph: '' },
    { duration: 32, glyph: '' },
] as const
const instrument = ref<Instrument>('guitar'),
    inputMode = ref('tab'),
    noteName = ref(0),
    octave = ref(4),
    accidental = ref(0),
    string = ref(1),
    fret = ref(0),
    drum = ref(36),
    tie = ref(false)
const copyStart = ref(1),
    copyEnd = ref(1)
const past = ref<Arrangement[]>([]),
    future = ref<Arrangement[]>([])
const snapshot = () => structuredClone(toRaw(a.value))
function commit(edit: (value: Arrangement) => void) {
    if (props.readonly || props.busy) return
    const before = snapshot(),
        next = snapshot()
    edit(next)
    if (!scoreStructure([...(props.siblings ?? []), next])) {
        localError.value = s.limit
        return
    }
    past.value.push(before)
    if (past.value.length > 50) past.value.shift()
    future.value = []
    a.value = next
    localError.value = ''
    emit('change', snapshot())
    return true
}
function history(redo = false) {
    if (props.busy) return
    const from = redo ? future : past,
        to = redo ? past : future
    const next = from.value.pop()
    if (!next) return
    to.value.push(snapshot())
    a.value = next
    reset()
    emit('change', snapshot())
}
function reset() {
    ti.value = Math.max(0, Math.min(ti.value, a.value.tracks.length - 1))
    si.value = 0
    bi.value = Math.min(bi.value, a.value.bars.length - 1)
    vi.value = 0
    ei.value = 0
}
function selected(t: number, st: number, bar: number, v: number, e: number) {
    ti.value = t
    si.value = st
    bi.value = bar
    const voices = a.value.tracks[t]!.staves[st]!.measures[bar]!.voices
    vi.value = Math.min(v, voices.length - 1)
    const eventCount = voices[vi.value]!.events.length
    // An implicit rest selects its measure and voice without selecting a stored event.
    ei.value = v === vi.value ? Math.min(e, eventCount) : eventCount
}
const editVoice = (next: Arrangement) =>
    next.tracks[ti.value]!.staves[si.value]!.measures[bi.value]!.voices[vi.value]!
function newNote(): ScoreNote | undefined {
    const n: ScoreNote = {
        id: uid(),
        pitch: 60,
        spelling: accidental.value > 0 ? 'sharp' : accidental.value < 0 ? 'flat' : 'auto',
        tie: tie.value,
    }
    const t = track.value
    if (!t) return
    if (t.instrument === 'drums') {
        n.pitch = drum.value
        n.tie = false
    } else {
        n.pitch = (octave.value + 1) * 12 + noteName.value + accidental.value
        if (t.instrument === 'guitar' || t.instrument === 'bass') {
            const tuning = tunings[t.instrument]
            if (inputMode.value === 'tab') {
                n.string = string.value
                n.fret = fret.value
                n.pitch = tuning[string.value - 1]! + fret.value
            } else {
                const position = frettedPitch(t.instrument, n.pitch)
                if (!position) {
                    localError.value = s.pitchRange
                    return
                }
                Object.assign(n, position)
            }
        }
    }
    if (!Number.isInteger(n.pitch) || n.pitch < 0 || n.pitch > 127) {
        localError.value = s.pitchRange
        return
    }
    return n
}
function insert(rest = false, chord = false, after = false) {
    if (!voice.value || (chord && !event.value)) return
    const n = rest ? undefined : newNote()
    if (!rest && !n) return
    const index = chord ? ei.value : after ? ei.value + 1 : voice.value.events.length
    commit((next) => {
        const v = editVoice(next)
        if (chord) v.events[ei.value]!.notes.push(n!)
        else
            v.events.splice(index, 0, {
                id: uid(),
                duration: duration.value,
                dots: dots.value,
                triplet: triplet.value,
                notes: n ? [n] : [],
            })
    })
    ei.value = index
}
function rhythm() {
    if (event.value)
        commit((next) =>
            Object.assign(editVoice(next).events[ei.value]!, {
                duration: duration.value,
                dots: dots.value,
                triplet: triplet.value,
            }),
        )
}
function fillRests() {
    if (!voice.value) return
    const rests = remainingRests(voice.value.events, barTicks(a.value))
    if (!rests) {
        localError.value = s.fillRestsError
        return
    }
    if (rests.length)
        commit((next) => {
            editVoice(next).events.push(...rests.map((rest) => ({ ...rest, id: uid(), notes: [] })))
        })
}
function addVoice() {
    const index = measure.value?.voices.length
    if (index === undefined || index >= 4) return
    if (
        commit((next) => {
            for (const m of next.tracks[ti.value]!.staves[si.value]!.measures)
                while (m.voices.length <= index) m.voices.push({ id: uid(), events: [] })
        })
    ) {
        vi.value = index
        ei.value = 0
    }
}
function removeBar() {
    if (a.value.bars.length === 1 || !confirm(s.deleteMeasureConfirm)) return
    commit((next) => {
        next.bars.splice(bi.value, 1)
        for (const t of next.tracks) for (const st of t.staves) st.measures.splice(bi.value, 1)
    })
    reset()
}
function duplicatePassage() {
    const start = Math.floor(copyStart.value) - 1,
        end = Math.floor(copyEnd.value) - 1
    if (start < 0 || end < start || end >= a.value.bars.length) {
        localError.value = s.rangeError
        return
    }
    commit((next) => copyBars(next, start, end))
}
function addTrack() {
    commit((next) => {
        next.tracks.push(newTrack(instrument.value, next.bars.length))
    })
    ti.value = a.value.tracks.length - 1
    selectTrack()
}
function chooseTrack(event: Event) {
    ti.value = Number((event.target as HTMLSelectElement).value)
    selectTrack()
}
function chooseStaff(event: Event) {
    si.value = Number((event.target as HTMLSelectElement).value)
    selectMeasure()
}
function chooseMeasure(event: Event) {
    bi.value = Number((event.target as HTMLSelectElement).value)
    selectMeasure()
}
function chooseVoice(event: Event) {
    vi.value = Number((event.target as HTMLSelectElement).value)
    ei.value = 0
}
function selectTrack() {
    si.value = 0
    string.value = 1
    selectMeasure()
}
function selectMeasure() {
    vi.value = 0
    ei.value = 0
}
function removeVoice() {
    commit((next) => {
        for (const m of next.tracks[ti.value]!.staves[si.value]!.measures)
            m.voices.splice(vi.value, 1)
    })
    selectMeasure()
}
function removeEvent() {
    commit((next) => {
        editVoice(next).events.splice(ei.value, 1)
    })
    ei.value = Math.max(0, ei.value - 1)
}
function appendMeasure() {
    commit(addBar)
    bi.value = a.value.bars.length - 1
    selectMeasure()
}
function removeTrack() {
    if (!track.value || !confirm(s.deleteTrackConfirm)) return
    commit((next) => {
        next.tracks.splice(ti.value, 1)
    })
    reset()
}
function pitchLabel(n: ScoreNote) {
    if (track.value?.instrument === 'drums')
        return s.drums[n.pitch as keyof typeof s.drums] ?? n.pitch
    return pitchName(n.pitch) + (n.string ? ` · ${n.string}:${n.fret}` : '') + (n.tie ? ' ⌒' : '')
}
function togglePanel(next: ScorePanel) {
    panel.value = panel.value === next ? undefined : next
    if (panel.value) layout.value?.scrollTo(0, 0)
}
function chooseTool(value: NoteTool | null) {
    tool.value = value
    if (!value) restMode.value = false
    localError.value = ''
}
function toggleRest() {
    restMode.value = !restMode.value
    localError.value = ''
}
function applyPointerEdit(edit: PointerEdit) {
    const { track: t, staff: st, bar, voice: v } = edit.location
    const events = a.value.tracks[t]?.staves[st]?.measures[bar]?.voices[v]?.events
    if (!events) return
    if ('tool' in edit) {
        const entry = noteEntry(events, edit.tick, edit.tool, barTicks(a.value))
        if (!entry) return
        if (edit.tool.rest && entry.existing) {
            localError.value = ''
            selected(t, st, bar, v, entry.index)
            return
        }
        if (
            commit((next) => {
                const target = next.tracks[t]!.staves[st]!.measures[bar]!.voices[v]!
                writeNoteEntry(target.events, entry, edit.tool, edit.pitch)
            })
        )
            selected(t, st, bar, v, entry.index)
        return
    }

    if (
        commit((next) => {
            const measures = next.tracks[t]!.staves[st]!.measures
            const destination = measures[bar]!.voices[v]!.events
            const note = destination[edit.event]!.notes[edit.note]!
            const earlier = measures[bar - 1]?.voices[v]?.events
            const previous =
                edit.event > 0
                    ? destination[edit.event - 1]
                    : earlier && voiceTicks(earlier) === barTicks(next)
                      ? earlier.at(-1)
                      : undefined
            const origin = previous?.notes.find(
                (candidate) =>
                    candidate.tie &&
                    candidate.pitch === note.pitch &&
                    candidate.string === note.string,
            )
            if (origin) origin.tie = false
            Object.assign(note, edit.pitch, { tie: false })
        })
    )
        selected(t, st, bar, v, edit.event)
}
watch(
    event,
    (e) => {
        if (e) {
            duration.value = e.duration
            dots.value = e.dots
            triplet.value = e.triplet
        }
    },
    { immediate: true },
)
</script>
<template>
    <ModalDialog
        class="score-workspace"
        :label="s.workspace"
        :return-focus="returnFocus"
        fullscreen
        @dismiss="emit('close')"
    >
        <header class="score-toolbar">
            <div class="score-heading">
                <div class="score-heading-text">
                    <h1 :title="a.name || s.untitled">{{ a.name || s.untitled }}</h1>
                    <p v-if="status" role="status" class="score-save-status" :title="status">
                        {{ status }}
                    </p>
                </div>
                <div class="score-heading-actions">
                    <div ref="transport" class="score-transport-target" />
                    <button
                        class="score-icon-button"
                        :aria-label="s.back"
                        :title="s.back"
                        @click="emit('close')"
                    >
                        <span aria-hidden="true">←</span>
                        <span class="score-button-label">{{ s.back }}</span>
                    </button>
                </div>
            </div>
            <div v-if="!readonly" class="score-entry">
                <div class="score-entry-buttons">
                    <div
                        v-for="isTriplet in [false, true]"
                        :key="String(isTriplet)"
                        role="group"
                        :aria-label="isTriplet ? s.tripletNotes : s.noteDurations"
                        class="score-palette"
                    >
                        <button
                            v-for="{ duration: d, glyph } in palette"
                            :key="d"
                            :aria-pressed="tool?.duration === d && tool.triplet === isTriplet"
                            :aria-label="
                                isTriplet
                                    ? s.tripletDuration(s.durationNames[d])
                                    : s.durationNames[d]
                            "
                            :title="
                                isTriplet
                                    ? s.tripletDuration(s.durationNames[d])
                                    : s.durationNames[d]
                            "
                            @click="chooseTool({ duration: d, triplet: isTriplet })"
                        >
                            <span class="score-note-glyph" aria-hidden="true">{{ glyph }}</span>
                            <span v-if="isTriplet" class="score-tuplet" aria-hidden="true">3</span>
                        </button>
                    </div>
                </div>
                <div class="score-entry-actions">
                    <button
                        class="score-icon-button"
                        :aria-pressed="!tool && !restMode"
                        :aria-label="s.selectNotes"
                        :title="s.selectNotes"
                        @click="chooseTool(null)"
                    >
                        <span aria-hidden="true">↖</span>
                        <span class="score-button-label">{{ s.selectNotes }}</span>
                    </button>
                    <button :aria-pressed="restMode" @click="toggleRest">{{ s.rest }}</button>
                    <button
                        class="score-icon-button"
                        :aria-label="s.undo"
                        :title="s.undo"
                        :disabled="!past.length"
                        @click="history()"
                    >
                        <span aria-hidden="true">↶</span>
                    </button>
                    <button
                        class="score-icon-button"
                        :aria-label="s.redo"
                        :title="s.redo"
                        :disabled="!future.length"
                        @click="history(true)"
                    >
                        <span aria-hidden="true">↷</span>
                    </button>
                    <button
                        class="score-icon-button"
                        :aria-label="s.addMeasure"
                        :title="s.addMeasure"
                        @click="appendMeasure"
                    >
                        <span aria-hidden="true">+</span>
                        <span class="score-button-label">{{ s.addMeasure }}</span>
                    </button>
                    <button
                        :aria-expanded="panel === 'editing'"
                        :aria-controls="toolsId"
                        @click="togglePanel('editing')"
                    >
                        {{ s.tools }}
                    </button>
                </div>
            </div>
        </header>
        <div
            ref="layout"
            class="score-layout"
            :class="{ 'score-layout-with-tools': panel === 'editing' }"
        >
            <section
                v-if="!readonly"
                v-show="panel === 'editing'"
                :id="toolsId"
                :aria-label="s.editTools"
                class="score-tools"
            >
                <h2>{{ s.arrangementSettings }}</h2>
                <div class="field-grid">
                    <label
                        >{{ s.name
                        }}<input
                            :value="a.name"
                            maxlength="200"
                            @input="
                                commit((next) => {
                                    next.name = ($event.target as HTMLInputElement).value
                                })
                            "
                    /></label>
                    <label
                        >{{ s.tempo
                        }}<input
                            :value="a.tempo"
                            type="number"
                            min="20"
                            max="300"
                            @input="
                                commit((next) => {
                                    next.tempo = Number(($event.target as HTMLInputElement).value)
                                })
                            "
                    /></label>
                    <label
                        >{{ s.beats
                        }}<input
                            :value="a.numerator"
                            type="number"
                            min="1"
                            max="32"
                            @change="
                                commit((next) => {
                                    next.numerator = Number(
                                        ($event.target as HTMLInputElement).value,
                                    )
                                })
                            "
                    /></label>
                    <label
                        >{{ s.beatUnit
                        }}<select
                            :value="a.denominator"
                            @change="
                                commit((next) => {
                                    next.denominator = Number(
                                        ($event.target as HTMLSelectElement).value,
                                    ) as Arrangement['denominator']
                                })
                            "
                        >
                            <option v-for="d in [2, 4, 8, 16]" :key="d">{{ d }}</option>
                        </select></label
                    >
                    <label
                        >{{ s.key
                        }}<select
                            :value="a.key"
                            @change="
                                commit((next) => {
                                    next.key = Number(($event.target as HTMLSelectElement).value)
                                })
                            "
                        >
                            <option
                                v-for="(key, i) in a.mode === 'minor' ? s.minorKeys : s.keys"
                                :key="key"
                                :value="i - 7"
                            >
                                {{ key }}
                            </option>
                        </select></label
                    >
                    <label
                        >{{ s.keyMode
                        }}<select
                            :value="a.mode ?? 'major'"
                            @change="
                                commit((next) => {
                                    next.mode = ($event.target as HTMLSelectElement).value as
                                        'major' | 'minor'
                                })
                            "
                        >
                            <option value="major">{{ s.major }}</option>
                            <option value="minor">{{ s.minor }}</option>
                        </select></label
                    >
                </div>
                <h2>{{ s.trackSettings }}</h2>
                <div class="score-controls">
                    <label
                        >{{ s.instrument
                        }}<select v-model="instrument">
                            <option v-for="i in instruments" :key="i" :value="i">
                                {{ s.instruments[i] }}
                            </option>
                        </select></label
                    ><button @click="addTrack">
                        {{ s.addTrack }}
                    </button>
                    <label v-if="track"
                        >{{ s.track
                        }}<select :value="ti" @change="chooseTrack">
                            <option v-for="(t, i) in a.tracks" :key="t.id" :value="i">
                                {{ t.name }}
                            </option>
                        </select></label
                    >
                    <label v-if="track"
                        >{{ s.trackName
                        }}<input
                            :value="track.name"
                            maxlength="200"
                            @input="
                                commit((next) => {
                                    next.tracks[ti]!.name = (
                                        $event.target as HTMLInputElement
                                    ).value
                                })
                            " /></label
                    ><button v-if="track" @click="removeTrack">{{ s.deleteTrack }}</button>
                    <label v-if="staff"
                        >{{ s.staff
                        }}<select :value="si" @change="chooseStaff">
                            <option v-for="(st, i) in track!.staves" :key="st.id" :value="i">
                                {{ st.clef }}
                            </option>
                        </select></label
                    >
                    <label
                        >{{ s.measure
                        }}<select :value="bi" @change="chooseMeasure">
                            <option v-for="(_, i) in a.bars" :key="i" :value="i">
                                {{ i + 1 }}
                            </option>
                        </select></label
                    >
                    <label v-if="measure"
                        >{{ s.voice
                        }}<select :value="vi" @change="chooseVoice">
                            <option v-for="(_, i) in measure.voices" :key="i" :value="i">
                                {{ i + 1 }}
                            </option>
                        </select></label
                    ><button :disabled="!measure || measure.voices.length >= 4" @click="addVoice">
                        {{ s.addVoice }}
                    </button>
                    <button v-if="vi > 0" @click="removeVoice">
                        {{ s.deleteVoice }}
                    </button>
                </div>
                <h2 v-if="voice">{{ s.noteSettings }}</h2>
                <div v-if="voice" class="score-events" :aria-label="s.events">
                    <button
                        v-for="(e, i) in voice.events"
                        :key="e.id"
                        :aria-pressed="ei === i"
                        @click="ei = i"
                    >
                        {{ i + 1 }} ·
                        {{ e.notes.length ? e.notes.map(pitchLabel).join(' + ') : s.rest }} · 1/{{
                            e.duration
                        }}{{ '.'.repeat(e.dots) }}{{ e.triplet ? ' ③' : '' }}
                    </button>
                    <p v-if="!voice.events.length">{{ s.emptyMeasure }}</p>
                </div>
                <div v-if="voice" class="score-controls">
                    <label
                        >{{ s.duration
                        }}<select v-model.number="duration">
                            <option v-for="d in durations" :key="d" :value="d">1/{{ d }}</option>
                        </select></label
                    >
                    <label
                        >{{ s.dots
                        }}<select v-model.number="dots">
                            <option v-for="d in [0, 1, 2]" :key="d" :value="d">{{ d }}</option>
                        </select></label
                    >
                    <label class="check-row"
                        ><input v-model="triplet" type="checkbox" />{{ s.triplet }}</label
                    ><button :disabled="!event" @click="rhythm">{{ s.applyRhythm }}</button>
                    <template v-if="track?.instrument !== 'drums'">
                        <label v-if="track?.instrument !== 'piano'"
                            >{{ s.input
                            }}<select v-model="inputMode">
                                <option value="tab">{{ s.tab }}</option>
                                <option value="pitch">{{ s.pitch }}</option>
                            </select></label
                        >
                        <template v-if="inputMode === 'tab' && track?.instrument !== 'piano'"
                            ><label
                                >{{ s.string
                                }}<select v-model.number="string">
                                    <option
                                        v-for="(_, i) in tunings[
                                            track!.instrument as 'guitar' | 'bass'
                                        ]"
                                        :key="i"
                                        :value="i + 1"
                                    >
                                        {{ i + 1 }}
                                    </option>
                                </select></label
                            ><label
                                >{{ s.fret
                                }}<input
                                    v-model.number="fret"
                                    type="number"
                                    min="0"
                                    max="24" /></label
                        ></template>
                        <template v-else
                            ><label
                                >{{ s.pitch
                                }}<select v-model.number="noteName">
                                    <option
                                        v-for="(n, i) in ['C', 'D', 'E', 'F', 'G', 'A', 'B']"
                                        :key="n"
                                        :value="[0, 2, 4, 5, 7, 9, 11][i]"
                                    >
                                        {{ n }}
                                    </option>
                                </select></label
                            ><label
                                >{{ s.octave
                                }}<input
                                    v-model.number="octave"
                                    type="number"
                                    min="-1"
                                    max="9" /></label
                            ><label
                                >{{ s.accidental
                                }}<select v-model.number="accidental">
                                    <option :value="-1">♭</option>
                                    <option :value="0">♮</option>
                                    <option :value="1">♯</option>
                                </select></label
                            ></template
                        >
                        <label class="check-row"
                            ><input v-model="tie" type="checkbox" />{{ s.tie }}</label
                        >
                    </template>
                    <label v-else
                        >{{ s.drum
                        }}<select v-model.number="drum">
                            <option
                                v-for="(name, pitch) in s.drums"
                                :key="pitch"
                                :value="Number(pitch)"
                            >
                                {{ name }}
                            </option>
                        </select></label
                    >
                    <button @click="insert()">{{ s.appendNote }}</button
                    ><button :disabled="!event" @click="insert(false, true)">
                        {{ s.addChord }}</button
                    ><button :disabled="!event" @click="insert(false, false, true)">
                        {{ s.insertNote }}</button
                    ><button :disabled="!event" @click="insert(true, false, true)">
                        {{ s.insertRest }}</button
                    ><button @click="insert(true)">{{ s.appendRest }}</button>
                    <button @click="fillRests">{{ s.fillRests }}</button>
                    <button :disabled="!event" @click="removeEvent">
                        {{ s.deleteEvent }}
                    </button>
                </div>
                <ul v-if="event?.notes.length" class="plain-list">
                    <li v-for="(n, ni) in event.notes" :key="n.id">
                        <span>{{ pitchLabel(n) }}</span
                        ><label v-if="track?.instrument !== 'drums'" class="check-row"
                            ><input
                                :checked="n.tie"
                                type="checkbox"
                                @change="
                                    commit((next) => {
                                        editVoice(next).events[ei]!.notes[ni]!.tie = (
                                            $event.target as HTMLInputElement
                                        ).checked
                                    })
                                "
                            />{{ s.tie }}</label
                        ><button
                            @click="
                                commit((next) => {
                                    editVoice(next).events[ei]!.notes.splice(ni, 1)
                                })
                            "
                        >
                            {{ s.deleteNote }}
                        </button>
                    </li>
                </ul>
                <h2>{{ s.measureSettings }}</h2>
                <div class="score-controls">
                    <button :disabled="a.bars.length < 2" @click="removeBar">
                        {{ s.deleteMeasure }}</button
                    ><label
                        >{{ s.copyFrom
                        }}<input
                            v-model.number="copyStart"
                            type="number"
                            min="1"
                            :max="a.bars.length" /></label
                    ><label
                        >{{ s.to
                        }}<input
                            v-model.number="copyEnd"
                            type="number"
                            min="1"
                            :max="a.bars.length" /></label
                    ><button @click="duplicatePassage">{{ s.copyPassage }}</button>
                </div>
            </section>
            <div class="score-main">
                <p v-if="localError" class="notice error" role="alert">{{ localError }}</p>
                <p v-if="!readonly" class="score-entry-hint">
                    {{ entryHint }}
                </p>
                <details v-if="errors.length" class="score-errors notice error">
                    <summary>{{ s.errors }} ({{ errors.length }})</summary>
                    <ul>
                        <li v-for="e in errors.slice(0, 100)" :key="e">{{ e }}</li>
                    </ul>
                </details>
                <ScoreView
                    :arrangement="a"
                    :editable="!readonly"
                    :editing-disabled="busy"
                    :tool="pointerTool"
                    :selection="{ track: ti, staff: si, voice: vi }"
                    :fret="fret"
                    :drum="drum"
                    :transport-target="transport"
                    :show-options="panel === 'playback'"
                    @select="selected"
                    @edit="applyPointerEdit"
                    @entry-error="localError = $event"
                    @toggle-options="togglePanel('playback')"
                />
            </div>
        </div>
    </ModalDialog>
</template>
