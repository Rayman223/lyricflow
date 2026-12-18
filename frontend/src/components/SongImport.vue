<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { accountRequest, AccountError } from '../accounts/client'
import { validMusicLink } from '../domain/musicLinks'
import { defaults } from '../domain/song'
import {
    readLrc,
    timedLyrics,
    type LyricsVersion,
    type Timeline,
    type ImportedSong,
} from '../domain/syncedLyrics'
import { t } from '../i18n/en'

interface Lookup<T = LyricsVersion> {
    title: string
    artist: string
    versions: T[]
    tempoUnavailable?: boolean
}
const emit = defineEmits<{
    apply: [data: ImportedSong]
}>()
const link = ref('')
const videoId = computed(() =>
    validMusicLink('youtubeMusic', link.value.trim())
        ? new URL(link.value.trim()).searchParams.get('v')!
        : '',
)
const result = ref<Lookup<Timeline>>()
const index = ref(0)
const bpm = ref(defaults.bpm)
const version = computed(() => result.value?.versions[index.value])
watch(version, (recording) => {
    bpm.value = recording?.bpm ?? defaults.bpm
})
const lyrics = computed(() => version.value && timedLyrics(version.value, bpm.value))
const retry = ref(0)
const loading = ref(false)
const error = ref('')
const clock = (ms: number) => {
    const seconds = Math.floor(ms / 1000)
    return (
        Math.floor(seconds / 60) +
        ':' +
        String(seconds % 60).padStart(2, '0') +
        (ms % 1000
            ? '.' +
              String(ms % 1000)
                  .padStart(3, '0')
                  .replace(/0+$/, '')
            : '')
    )
}

watch([videoId, retry], ([id], _, onCleanup) => {
    result.value = undefined
    index.value = 0
    error.value = ''
    loading.value = !!id
    if (!id) return
    let current = true
    const timer = setTimeout(async () => {
        try {
            const data = await accountRequest<Lookup>('/api/import/youtube-music', { videoId: id })
            if (!current) return
            const versions = data.versions.map(readLrc).filter((v) => v !== null)
            result.value = { ...data, versions }
            if (!versions.length)
                error.value = t(data.versions.length ? 'importTimingError' : 'importMissing')
        } catch (e) {
            if (!current) return
            const status = e instanceof AccountError ? e.status : 0
            error.value = t(
                status === 404
                    ? 'importVideoError'
                    : status === 429
                      ? 'importLimit'
                      : 'importNetworkError',
            )
        } finally {
            if (current) loading.value = false
        }
    }, 350)
    onCleanup(() => {
        current = false
        clearTimeout(timer)
    })
})

function apply() {
    if (!result.value || !lyrics.value || !videoId.value) return
    emit('apply', {
        title: result.value.title,
        artist: result.value.artist,
        videoId: videoId.value,
        lyrics: lyrics.value,
        bpm: bpm.value,
    })
}
</script>

<template>
    <details class="notice import-panel">
        <summary>{{ t('importSong') }}</summary>
        <p>{{ t('importHint') }}</p>
        <label
            >{{ t('importLink') }}
            <input
                v-model="link"
                type="url"
                autocomplete="off"
                maxlength="2048"
                placeholder="https://music.youtube.com/watch?v=…"
                :aria-invalid="!!link.trim() && !videoId"
            />
        </label>
        <div aria-live="polite">
            <p v-if="link.trim() && !videoId">{{ t('importInvalid') }}</p>
            <p v-if="loading">{{ t('importLoading') }}</p>
            <h2 v-if="result">{{ result.title }} · {{ result.artist }}</h2>
            <p v-if="error">{{ error }}</p>
        </div>
        <button v-if="error" type="button" @click="retry++">{{ t('retry') }}</button>
        <template v-if="version && result">
            <label
                >{{ t('importVersion') }}
                <select v-model="index">
                    <option v-for="(v, i) in result.versions" :key="i" :value="i">
                        {{ i + 1 }} · {{ v.album || t('importUnknownAlbum') }} ·
                        {{ clock(Math.round(v.end / 1000) * 1000) }}
                    </option>
                </select>
            </label>
            <p>
                {{
                    t('importSummary', {
                        count: version.vocals.length,
                        start: clock(version.vocals[0]!.ms),
                    })
                }}
            </p>
            <blockquote>
                <div v-for="cue in version.vocals.slice(0, 3)" :key="cue.ms">{{ cue.text }}</div>
            </blockquote>
            <label
                >{{ t('importBpm') }}
                <input v-model.number="bpm" type="number" min="1" max="1000" step="1" />
            </label>
            <p aria-live="polite">
                <template v-if="version.bpm">{{
                    t('importBpmFound', { bpm: version.bpm })
                }}</template>
                <template v-else-if="result.tempoUnavailable">{{
                    t('importBpmUnavailable')
                }}</template>
                <template v-else>{{ t('importBpmMissing') }}</template>
                {{ t('importBpmHint') }}
            </p>
            <button v-if="result.tempoUnavailable" type="button" @click="retry++">
                {{ t('importRetryLookup') }}
            </button>
            <p v-if="!lyrics" role="alert">{{ t('importTimingError') }}</p>
            <button type="button" class="primary" :disabled="!lyrics" @click="apply">
                {{ t('importApply') }}
            </button>
        </template>
    </details>
</template>

<style scoped>
summary {
    cursor: pointer;
    font-weight: 650;
    color: var(--accent-ink);
    padding: 0.25rem 0;
}
.import-panel > * + *,
h2 {
    margin-top: 0.75rem;
}
blockquote {
    border-left: 3px solid var(--accent);
    margin: 0.75rem 0;
    padding-left: 1rem;
}
select {
    min-width: 0;
    text-overflow: ellipsis;
}
</style>
