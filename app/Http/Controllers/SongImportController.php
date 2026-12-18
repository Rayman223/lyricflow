<?php

namespace App\Http\Controllers;

use App\Services\RecordingTempo;
use Illuminate\Contracts\Encryption\DecryptException;
use Illuminate\Http\Client\HttpClientException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;

class SongImportController extends Controller
{
    /** Look up public metadata only. The editor decides which version to keep. */
    public function __invoke(Request $request, RecordingTempo $tempo): JsonResponse
    {
        $video = $request->validate(['videoId' => ['required', 'string', 'regex:/^[a-zA-Z0-9_-]{11}$/D']])['videoId'];
        $client = Http::acceptJson()->withoutRedirecting()->connectTimeout(3)->timeout(6)
            ->withUserAgent('LyricFlow/1.0 (https://github.com/Rayman223/lyricflow)');

        try {
            $youtube = $client->get('https://www.youtube.com/oembed', [
                'url' => 'https://www.youtube.com/watch?v='.$video,
                'format' => 'json',
            ]);
            if (in_array($youtube->status(), [400, 401, 403, 404], true)) {
                return response()->json(['error' => 'video_unavailable'], 404);
            }
            $title = $youtube->json('title');
            $artist = $youtube->json('author_name');
            if (! $youtube->ok() || ! is_string($title) || ! is_string($artist)) {
                return response()->json(['error' => 'provider_unavailable'], 502);
            }
            // Topic channels use a bare track title. Music videos often include the artist.
            $artist = trim(preg_replace('/\s+-\s+Topic$/i', '', $artist));
            $title = trim(preg_replace('/\s*[\[(]official (?:music |lyric )?(?:video|audio)[\])]$/i', '', $title));
            if (preg_match('/^(.+?)\s+[-–—]\s+(.+)$/u', $title, $parts)
                && Str::lower($parts[1]) === Str::lower(preg_replace('/VEVO$/i', '', $artist))) {
                [, $artist, $title] = $parts;
            }
            foreach ([$title, $artist] as $field) {
                if ($field === '' || mb_strlen($field) > 200 || preg_match('/[\r\n]/', $field)) {
                    return response()->json(['error' => 'video_unavailable'], 404);
                }
            }

            $search = $client->get('https://lrclib.net/api/search', ['track_name' => $title, 'artist_name' => $artist]);
            $results = $search->json();
            if (! $search->ok() || ! is_array($results) || ! array_is_list($results)) {
                return response()->json(['error' => 'provider_unavailable'], 502);
            }
        } catch (HttpClientException) {
            return response()->json(['error' => 'provider_unavailable'], 502);
        }

        $versions = [];
        foreach ($results as $track) {
            $lyrics = $track['syncedLyrics'] ?? null;
            $duration = $track['duration'] ?? null;
            if (! is_string($lyrics) || trim($lyrics) === '' || strlen($lyrics) > 400000
                || ! is_numeric($duration) || $duration <= 0 || $duration > 86400
                || ! is_string($track['trackName'] ?? null) || ! is_string($track['artistName'] ?? null)
                || Str::lower(trim($track['trackName'])) !== Str::lower($title)
                || Str::lower(trim($track['artistName'])) !== Str::lower($artist)) {
                continue;
            }
            $versions[] = [
                'album' => is_string($track['albumName'] ?? null) ? mb_substr($track['albumName'], 0, 200) : '',
                'duration' => (float) $duration,
                'lyrics' => $lyrics,
            ];
            if (count($versions) === 10) {
                break;
            }
        }

        // Older PWA clients still expect a single response with tempo suggestions.
        if ($versions && $request->boolean('deferTempo')) {
            $recordings = array_map(fn ($v) => ['album' => $v['album'], 'duration' => $v['duration']], $versions);
            $tempoToken = Crypt::encryptString(json_encode([
                'purpose' => 'import-tempo', 'expires' => now()->addMinutes(30)->timestamp,
                'title' => $title, 'artist' => $artist, 'versions' => $recordings,
            ], JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE));

            return response()->json(compact('title', 'artist', 'versions', 'tempoToken'));
        }

        $tempos = $tempo->lookup($title, $artist, $versions);
        if ($tempos === null) {
            return response()->json(compact('title', 'artist', 'versions') + ['tempoUnavailable' => true]);
        }
        foreach ($tempos as $index => $bpm) {
            $versions[$index]['bpm'] = $bpm;
        }

        return response()->json(compact('title', 'artist', 'versions'));
    }

    /** Only query the providers for public metadata issued by this importer. */
    public function tempo(Request $request, RecordingTempo $tempo): JsonResponse
    {
        $token = $request->validate(['token' => ['required', 'string', 'max:65536']])['token'];
        try {
            $data = json_decode(Crypt::decryptString($token), true);
        } catch (DecryptException) {
            $data = null;
        }
        abort_unless(($data['purpose'] ?? null) === 'import-tempo' && $data['expires'] > now()->timestamp, 422);

        return response()->json(['tempos' => $tempo->lookup($data['title'], $data['artist'], $data['versions'])]);
    }
}
