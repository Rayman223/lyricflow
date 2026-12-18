<script setup lang="ts">
import { shiftIntro } from '../domain/syncedLyrics'
import { t } from '../i18n/en'

defineProps<{ lyrics: string; bpm: number }>()
const shift = defineModel<number>({ required: true })
</script>

<template>
    <div class="intro-shift" role="group" :aria-label="t('introShift')">
        <button
            v-for="step in [-500, -50, 0, 50, 500]"
            :key="step"
            type="button"
            :disabled="step === 0 ? !shift : shiftIntro(lyrics, bpm, shift + step) === null"
            :aria-label="
                step ? t(step < 0 ? 'earlier' : 'later', { ms: Math.abs(step) }) : t('resetShift')
            "
            @click="shift = step ? shift + step : 0"
        >
            {{ step > 0 ? '+' : '' }}{{ step || shift }}{{ step ? '' : ' ms' }}
        </button>
    </div>
</template>

<style scoped>
.intro-shift {
    display: flex;
    gap: 0.25rem;
    flex-wrap: wrap;
    margin-block: 0.4rem;
}
button {
    flex: 1;
    padding: 0.2rem;
    min-width: 42px;
    font-size: 0.84rem;
    font-variant-numeric: tabular-nums;
}
button:nth-child(3) {
    flex: 1.6;
    min-width: 64px;
}
</style>
