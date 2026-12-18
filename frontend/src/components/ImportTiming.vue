<script setup lang="ts">
import { computed } from 'vue'
import {
    clock,
    nearestBeat,
    possibleBreaks,
    prepareIntro,
    timedLyrics,
    type Timeline,
    type ImportTiming,
} from '../domain/syncedLyrics'
import { t } from '../i18n/en'
import IntroShift from './IntroShift.vue'

const props = defineProps<{
    version: Timeline
    bpm: number
    rebuild?: boolean
    pending?: boolean
}>()
const timing = defineModel<ImportTiming>({ required: true })
const emit = defineEmits<{ apply: [lyrics: string] }>()
const shift = defineModel<number>('shift', { default: 0 })
const selected = defineModel<number[]>('selected', { default: () => [] })
const suggestions = computed(() => possibleBreaks(props.version, props.bpm))
// Keep user choices when a late BPM arrives. Only split intervals still shown.
const base = computed(() => {
    const checked = new Set(selected.value)
    const breaks = new Set(
        suggestions.value.filter((cue) => checked.has(cue.ms)).map((cue) => cue.ms),
    )
    return timedLyrics(props.version, props.bpm, timing.value, breaks)
})
// Only retry without breaks when the selected pauses prevent generation.
const breaksTooLong = computed(
    () =>
        !base.value &&
        selected.value.length > 0 &&
        !!timedLyrics(props.version, props.bpm, timing.value),
)
const adjust = computed(() => (base.value ? prepareIntro(base.value, props.bpm) : null))
const lyrics = computed(() => adjust.value?.(shift.value))
const firstLineMs = computed(() => {
    const start = props.version.vocals[0]!.ms
    return (
        (timing.value === 'beats' && base.value
            ? Math.round((nearestBeat(start, props.bpm) * 60000) / props.bpm)
            : start) + shift.value
    )
})
function apply() {
    if (!lyrics.value || props.pending) return
    if (props.rebuild && !window.confirm(t('confirmRebuild'))) return
    emit('apply', lyrics.value)
}
</script>
<template>
    <label>
        {{ t('importTiming') }}
        <select v-model="timing">
            <option value="beats">{{ t('importWholeBeats') }}</option>
            <option value="exact">{{ t('importExactTiming') }}</option>
        </select>
    </label>
    <p>{{ timing === 'beats' ? t('importBeatHint') : t('importBpmHint') }}</p>
    <template v-if="adjust || breaksTooLong">
        <p v-if="breaksTooLong" role="alert">{{ t('importBreakLimit') }}</p>
        <p v-else-if="lyrics">
            {{ t('importSummary', { count: version.vocals.length, start: clock(firstLineMs) }) }}
        </p>
        <p v-else role="alert">{{ t('importShiftError') }}</p>
        <details v-if="adjust">
            <summary>{{ t('introShift') }} · {{ shift }} ms</summary>
            <IntroShift v-model="shift" :adjust="adjust" />
        </details>
        <details v-if="suggestions.length">
            <summary>{{ t('suggestBreaks', { count: suggestions.length }) }}</summary>
            <p>{{ t('suggestBreakHint') }}</p>
            <label v-for="cue in suggestions" :key="cue.ms" class="check-row">
                <input v-model="selected" type="checkbox" :value="cue.ms" />
                <span
                    >{{ clock(cue.ms) }} · {{ t('breakBeats', { beats: cue.beats }) }} ·
                    {{ cue.text }}</span
                >
            </label>
        </details>
        <details v-if="lyrics">
            <summary>{{ t('previewCodes') }}</summary>
            <pre>{{ lyrics }}</pre>
        </details>
    </template>
    <p v-else role="alert">
        {{
            timing === 'beats' && timedLyrics(version, bpm, 'exact')
                ? t('importUseExact')
                : t('importTimingError')
        }}
    </p>
    <button type="button" class="primary" :disabled="!lyrics || pending" @click="apply">
        {{ t(rebuild ? 'rebuildTiming' : 'importApply') }}
    </button>
</template>
<style scoped>
summary {
    cursor: pointer;
    color: var(--accent-ink);
    padding: 0.45rem 0;
}
pre {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    max-height: 16rem;
    overflow: auto;
    font-size: 0.85rem;
}
span {
    overflow-wrap: anywhere;
    min-width: 0;
}
</style>
