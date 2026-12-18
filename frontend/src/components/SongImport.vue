<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { accountRequest, AccountError } from '../accounts/client'
import { validMusicLink } from '../domain/musicLinks'
import { defaults } from '../domain/song'
import {
    clock,
    readLrc,
    type ImportTiming,
    type LyricsVersion,
    type Timeline,
    type ImportedSong,
} from '../domain/syncedLyrics'
import { t } from '../i18n/en'
import TimingPreview from './ImportTiming.vue'

interface Lookup<T = LyricsVersion> {
    tempoToken?: string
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
type Recording = Timeline & {
    providerIndex: number
    manualBpm?: number
    timing: ImportTiming
    shift: number
    selected: number[]
}
const result = ref<Lookup<Recording>>()
const index = ref(0)
const version = computed(() => result.value?.versions[index.value])
const bpm = computed({
    get: () => version.value?.manualBpm ?? version.value?.bpm ?? defaults.bpm,
    set: (value: number) => {
        if (version.value) version.value.manualBpm = value
    },
})
const searching = ref(false)
async function lookupTempo() {
    const song = result.value
    if (!song?.tempoToken || searching.value) return
    searching.value = true
    try {
        const { tempos } = await accountRequest<{ tempos: Record<number, number> | null }>(
            '/api/import/tempo',
            { token: song.tempoToken },
        )
        if (song !== result.value) return
        song.tempoUnavailable = !tempos
        if (tempos) for (const v of song.versions) v.bpm = tempos[v.providerIndex]
    } catch (error) {
        if (song !== result.value) return
        song.tempoUnavailable = true
        // An expired token needs a new lookup. Keep the current lyrics usable.
        if (error instanceof AccountError && error.status === 422) delete song.tempoToken
    } finally {
        if (song === result.value) searching.value = false
    }
}
const retry = ref(0)
const loading = ref(false)
const error = ref('')
const copyStatus = ref<'idle' | 'copied' | 'manual'>('idle')
const searchText = computed(() =>
    result.value ? result.value.artist + ' ' + result.value.title : '',
)
watch([videoId, retry], ([id], _, onCleanup) => {
    searching.value = false
    result.value = undefined
    copyStatus.value = 'idle'
    index.value = 0
    error.value = ''
    loading.value = !!id
    if (!id) return
    let current = true
    const timer = setTimeout(async () => {
        try {
            const data = await accountRequest<Lookup>('/api/import/youtube-music', {
                videoId: id,
                deferTempo: true,
            })
            if (!current) return
            const versions = data.versions.flatMap((source, providerIndex) => {
                const v = readLrc(source)
                return v
                    ? [{ ...v, providerIndex, timing: 'beats' as const, shift: 0, selected: [] }]
                    : []
            })
            result.value = { ...data, versions }
            if (!versions.length)
                error.value = t(data.versions.length ? 'importTimingError' : 'importMissing')
            else void lookupTempo()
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

async function copySearch() {
    const song = result.value
    try {
        await navigator.clipboard.writeText(searchText.value)
        if (result.value === song) copyStatus.value = 'copied'
    } catch {
        if (result.value === song) copyStatus.value = 'manual'
    }
}

function apply(lyrics: string) {
    if (!result.value || !version.value || !videoId.value) return
    emit('apply', {
        title: result.value.title,
        artist: result.value.artist,
        videoId: videoId.value,
        lyrics,
        importSource: {
            lyrics: version.value.lyrics,
            duration: version.value.duration,
            timing: version.value.timing,
            bpm: bpm.value,
        },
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
            <details v-if="result.versions.length > 1">
                <summary>{{ t('compareRecordings') }}</summary>
                <ol>
                    <li v-for="(v, i) in result.versions" :key="i">
                        <button
                            type="button"
                            class="quiet"
                            :aria-pressed="index === i"
                            @click="index = i"
                        >
                            {{ v.album || t('importUnknownAlbum') }} · {{ clock(v.end) }}<br />
                            {{
                                t('recordingDetails', {
                                    start: clock(v.vocals[0]!.ms),
                                    count: v.vocals.length,
                                    pauses: v.timeline.length - v.vocals.length,
                                })
                            }}
                            {{ v.bpm ? ' · ' + v.bpm + ' BPM' : '' }}
                        </button>
                    </li>
                </ol>
            </details>
            <blockquote>
                <div v-for="cue in version.vocals.slice(0, 3)" :key="cue.ms">{{ cue.text }}</div>
            </blockquote>
            <label
                >{{ t('importBpm') }}
                <input v-model.number="bpm" type="number" min="1" max="1000" step="any" />
            </label>
            <p aria-live="polite">
                <template v-if="searching">{{ t('lookingUpTempo') }}</template>
                <template v-else-if="version.bpm">{{
                    t('importBpmFound', { bpm: version.bpm })
                }}</template>
                <template v-else-if="result.tempoUnavailable">{{
                    t('importBpmUnavailable')
                }}</template>
                <template v-else>{{ t('importBpmMissing') }}</template>
            </p>
        </template>
        <div v-if="result" class="bpm-search">
            <button type="button" @click="copySearch">{{ t('importCopySearch') }}</button>
            <a href="https://songbpm.com/" target="_blank" rel="noopener noreferrer">
                {{ t('importBpmSearch') }} <span aria-hidden="true">↗</span>
            </a>
            <p v-if="copyStatus === 'copied'" role="status">{{ t('importSearchCopied') }}</p>
            <label v-else-if="copyStatus === 'manual'">
                {{ t('importCopyManually') }}
                <input
                    readonly
                    :value="searchText"
                    @focus="($event.target as HTMLInputElement).select()"
                />
            </label>
        </div>
        <template v-if="version && result">
            <button
                v-if="result.tempoUnavailable && !searching"
                type="button"
                @click="result.tempoToken ? lookupTempo() : retry++"
            >
                {{ t(result.tempoToken ? 'retryTempo' : 'importRetryLookup') }}
            </button>
            <TimingPreview
                :key="index"
                v-model="version.timing"
                v-model:shift="version.shift"
                v-model:selected="version.selected"
                :version="version"
                :bpm="bpm"
                :pending="searching && version.manualBpm === undefined"
                @apply="apply"
            />
        </template>
    </details>
</template>

<style scoped>
ol {
    padding-left: 1.25rem;
}
li button {
    text-align: left;
    overflow-wrap: anywhere;
    width: 100%;
}
li button[aria-pressed='true'] {
    outline: 2px solid var(--accent);
}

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
.bpm-search {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
}
.bpm-search a {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    min-height: 44px;
    color: var(--accent-ink);
    text-underline-offset: 4px;
}
.bpm-search label {
    min-width: 0;
    width: 100%;
}
</style>
