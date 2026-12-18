<?php

namespace App\Services;

use Illuminate\Http\Client\HttpClientException;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;

class RecordingTempo
{
    /** Tempos by LRCLIB index, or null when a provider was unavailable. */
    public function lookup(string $title, string $artist, array $versions): ?array
    {
        if (! $versions) {
            return [];
        }

        $client = Http::acceptJson()->withoutRedirecting()->connectTimeout(2)->timeout(3)
            ->withUserAgent('LyricFlow/1.0 (https://github.com/Rayman223/lyricflow)');

        try {
            $search = $client->get('https://api.deezer.com/search', ['q' => $artist.' '.$title]);
            $tracks = $search->json('data');
            if (! $search->ok() || ! is_array($tracks)) {
                return null;
            }

            $codes = [];
            foreach ($versions as $index => $version) {
                $code = $this->recording($tracks, $title, $artist, $version);
                if ($code !== null) {
                    $codes[$index] = $code;
                }
            }
            if (! $codes) {
                return [];
            }

            // One batch for all editions. Match by ISRC, never by response order.
            $features = $client->get('https://api.reccobeats.com/v1/audio-features', [
                'ids' => implode(',', array_unique($codes)),
            ]);
            $rows = $features->json('content');
            if (! $features->ok() || ! is_array($rows)) {
                return null;
            }
        } catch (HttpClientException) {
            return null;
        }

        $tempos = [];
        foreach ($rows as $row) {
            $code = $row['isrc'] ?? null;
            $tempo = $row['tempo'] ?? null;
            if (is_string($code) && is_numeric($tempo) && $tempo >= 1 && $tempo <= 1000) {
                $tempos[$code][] = (float) $tempo;
            }
        }
        $result = [];
        foreach ($codes as $index => $code) {
            $values = $tempos[$code] ?? [];
            // Compare raw estimates first, including across rounding boundaries.
            if (! $values || max($values) - min($values) > 1) {
                continue;
            }
            sort($values, SORT_NUMERIC);
            $n = count($values);
            $median = ($values[intdiv($n - 1, 2)] + $values[intdiv($n, 2)]) / 2;
            $result[$index] = (int) round($median);
        }

        return $result;
    }

    private function recording(array $tracks, string $title, string $artist, array $version): ?string
    {
        $matches = [];
        $albums = [];
        $nearby = [];
        $album = Str::lower(trim($version['album']));
        $liveTitle = preg_match('/[\[(–—-]\s*live\b/iu', $title);
        $liveAlbum = preg_match('/\blive\b/u', $album);
        foreach ($tracks as $track) {
            $code = $track['isrc'] ?? null;
            if (! is_string($code) || ! preg_match('/^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/D', $code)
                || ! is_string($track['title'] ?? null) || Str::lower(trim($track['title'])) !== Str::lower($title)
                || ! is_string($track['artist']['name'] ?? null) || Str::lower(trim($track['artist']['name'])) !== Str::lower($artist)
                || ! is_numeric($track['duration'] ?? null)) {
                continue;
            }

            $difference = abs($track['duration'] - $version['duration']);
            if ($difference > 2) {
                continue;
            }
            $trackAlbum = $track['album']['title'] ?? null;
            $trackAlbum = is_string($trackAlbum) ? Str::lower(trim($trackAlbum)) : '';
            // Some concert recordings carry the live label only on the album.
            if (! $liveTitle && $liveAlbum !== preg_match('/\blive\b/u', $trackAlbum)) {
                continue;
            }
            if ($difference > 1) {
                $nearby[$code] ??= [];
                if ($trackAlbum !== '') {
                    $nearby[$code][$trackAlbum] = true;
                }

                continue;
            }

            $matches[$code] = true;
            if ($album !== '' && $trackAlbum === $album) {
                $albums[$code] = true;
            }
        }

        // A compilation can use a different album name for the same recording.
        if (! $matches && count($nearby) === 1) {
            $code = array_key_first($nearby);
            $releases = $nearby[$code];

            return isset($releases[$album]) || count($releases) >= 2 ? $code : null;
        }

        $candidates = $albums ?: $matches;

        return count($candidates) === 1 ? array_key_first($candidates) : null;
    }
}
