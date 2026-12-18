<?php

namespace App\Services;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;

class RecordingTempo
{
    /** Return optional reference tempos keyed by the LRCLIB version index. */
    public function lookup(string $title, string $artist, array $versions): array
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
                return [];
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
                return [];
            }
        } catch (ConnectionException) {
            return [];
        }

        $tempos = [];
        foreach ($rows as $row) {
            $code = $row['isrc'] ?? null;
            $tempo = $row['tempo'] ?? null;
            if (is_string($code) && is_numeric($tempo) && $tempo >= 1 && $tempo <= 1000) {
                $tempos[$code][(int) round($tempo)] = true;
            }
        }
        $result = [];
        foreach ($codes as $index => $code) {
            if (isset($tempos[$code]) && count($tempos[$code]) === 1) {
                $result[$index] = array_key_first($tempos[$code]);
            }
        }

        return $result;
    }

    private function recording(array $tracks, string $title, string $artist, array $version): ?string
    {
        $matches = [];
        $albums = [];
        foreach ($tracks as $track) {
            $code = $track['isrc'] ?? null;
            if (! is_string($code) || ! preg_match('/^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/D', $code)
                || ! is_string($track['title'] ?? null) || Str::lower(trim($track['title'])) !== Str::lower($title)
                || ! is_string($track['artist']['name'] ?? null) || Str::lower(trim($track['artist']['name'])) !== Str::lower($artist)
                || ! is_numeric($track['duration'] ?? null) || abs($track['duration'] - $version['duration']) > 1) {
                continue;
            }

            $matches[$code] = true;
            $album = $track['album']['title'] ?? null;
            if (is_string($album) && $version['album'] !== '' && Str::lower(trim($album)) === Str::lower(trim($version['album']))) {
                $albums[$code] = true;
            }
        }

        $candidates = $albums ?: $matches;

        return count($candidates) === 1 ? array_key_first($candidates) : null;
    }
}
