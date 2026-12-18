<?php

namespace Tests\Feature;

use GuzzleHttp\Exception\ResponseTransferException;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class SongImportTest extends TestCase
{
    private const PATH = '/api/import/youtube-music';

    private const VIDEO = ['videoId' => 'ab_cde-fghi'];

    private const META = ['title' => 'Example', 'author_name' => 'The Test - Topic'];

    private static function interruptedResponse(Request $request): never
    {
        // The provider sent error headers but the connection broke during the body.
        throw new ResponseTransferException('Partial response', $request->toPsrRequest(), Http::psr7Response('partial', 503));
    }

    public function test_support_visits_do_not_consume_the_import_quota(): void
    {
        config(['lyricflow.accounts_enabled' => false]);
        Http::fake(['www.youtube.com/oembed*' => Http::response([], 404)]);

        $this->getJson('/api/support')->assertOk();
        for ($i = 0; $i < 12; $i++) {
            $this->postJson(self::PATH, self::VIDEO)->assertNotFound();
        }
        $this->postJson(self::PATH, self::VIDEO)->assertTooManyRequests();
        Http::assertSentCount(12);
        $this->getJson('/api/support')->assertOk()->assertHeader('X-RateLimit-Remaining', '58');
    }

    public function test_only_video_ids_are_accepted(): void
    {
        Http::preventStrayRequests();
        foreach (['https://music.youtube.com/watch?v=ab_cde-fghi', 'ab_cde-fgh?', '123', ['abc']] as $id) {
            $this->postJson(self::PATH, ['videoId' => $id])->assertUnprocessable();
        }
        Http::assertNothingSent();
    }

    public function test_lookup_without_an_account_returns_only_matching_synced_versions_and_never_redirects(): void
    {
        config(['lyricflow.accounts_enabled' => false]);
        $track = ['trackName' => 'Example', 'artistName' => 'The Test', 'albumName' => 'Album', 'duration' => 80, 'syncedLyrics' => '[00:10.20] Test', 'plainLyrics' => 'not for response'];
        Http::fake([
            'www.youtube.com/oembed*' => Http::response(self::META),
            'api.deezer.com/search*' => Http::response(['data' => [
                ['artist' => ['name' => 'The Test'], 'title' => 'Example', 'duration' => 80, 'isrc' => 'USABC2400001'],
            ]]),
            'api.reccobeats.com/v1/audio-features*' => Http::response(['content' => [
                ['isrc' => 'USABC2400001', 'tempo' => 164.213],
            ]]),
            'lrclib.net/api/search*' => Http::response([
                null, ['trackName' => 'Example (live)'] + $track, ['artistName' => 'Someone else'] + $track,
                ['duration' => -5] + $track, ['syncedLyrics' => null] + $track,
                $track, ['albumName' => 'Album B', 'duration' => 80.3] + $track,
            ]),
        ]);
        $response = $this->postJson(self::PATH, self::VIDEO + ['lyrics' => 'private', 'url' => 'https://other.invalid']);
        $response->assertOk()->assertExactJson(['title' => 'Example', 'artist' => 'The Test', 'versions' => [
            ['album' => 'Album', 'duration' => 80, 'lyrics' => '[00:10.20] Test', 'bpm' => 164],
            ['album' => 'Album B', 'duration' => 80.3, 'lyrics' => '[00:10.20] Test', 'bpm' => 164],
        ]]);
        $this->assertStringContainsString('no-store', $response->headers->get('Cache-Control'));
        Http::assertSentCount(4);
        Http::assertSent(fn (Request $r) => $r->url() === 'https://api.deezer.com/search?q=The%20Test%20Example');
        Http::assertSent(fn (Request $r) => $r->url() === 'https://api.reccobeats.com/v1/audio-features?ids=USABC2400001');
        Http::assertSent(fn (Request $r) => $r->url() === 'https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3Dab_cde-fghi&format=json');
        Http::assertSent(fn (Request $r) => $r->url() === 'https://lrclib.net/api/search?track_name=Example&artist_name=The%20Test');
    }

    public function test_deferred_tempo_accepts_only_recent_metadata_from_the_importer(): void
    {
        Http::preventStrayRequests();
        Http::fake([
            'www.youtube.com/oembed*' => Http::response(self::META),
            'lrclib.net/api/search*' => Http::response([
                ['trackName' => 'Example', 'artistName' => 'The Test', 'duration' => 80, 'syncedLyrics' => '[00:10] Opening'],
            ]),
            'api.deezer.com/*' => Http::response(['data' => [
                ['artist' => ['name' => 'The Test'], 'title' => 'Example', 'duration' => 80, 'isrc' => 'USABC2400001'],
            ]]),
            'api.reccobeats.com/*' => Http::response(['content' => [
                ['isrc' => 'USABC2400001', 'tempo' => 115.49],
                ['isrc' => 'USABC2400001', 'tempo' => 115.51],
            ]]),
        ]);
        $response = $this->postJson(self::PATH, self::VIDEO + ['deferTempo' => true]);
        $token = $response->assertOk()->assertJsonPath('versions.0.lyrics', '[00:10] Opening')
            ->assertJsonMissingPath('versions.0.bpm')->json('tempoToken');
        Http::assertSentCount(2);
        $path = '/api/import/tempo';
        $this->postJson($path, ['token' => 'invalid'])->assertUnprocessable();
        $tempo = $this->postJson($path, ['token' => $token, 'artist' => 'Other']);
        $tempo->assertOk()->assertExactJson(['tempos' => [116]]);
        $this->assertStringContainsString('no-store', $tempo->headers->get('Cache-Control'));
        $this->travel(31)->minutes();
        $this->postJson($path, ['token' => $token])->assertUnprocessable();
        Http::assertSentCount(4);
    }

    public function test_official_video_with_no_synced_match(): void
    {
        Http::fake([
            'www.youtube.com/*' => Http::response(['title' => 'Band - Song (Official Music Video)', 'author_name' => 'BandVEVO']),
            'lrclib.net/*' => Http::response([]),
        ]);
        $this->postJson(self::PATH, self::VIDEO)->assertOk()->assertExactJson(['title' => 'Song', 'artist' => 'Band', 'versions' => []]);
        Http::assertSentCount(2);
    }

    public function test_tempo_service_failure_still_returns_synced_lyrics(): void
    {
        Http::fake([
            'www.youtube.com/*' => Http::response(self::META),
            'lrclib.net/*' => Http::response([['trackName' => 'Example', 'artistName' => 'The Test', 'duration' => 80, 'syncedLyrics' => '[00:00] Test']]),
            'api.deezer.com/*' => Http::sequence()->pushFailedConnection()->pushResponse(self::interruptedResponse(...))
                ->whenEmpty(Http::response(['data' => [
                    ['artist' => ['name' => 'The Test'], 'title' => 'Example', 'duration' => 80, 'isrc' => 'USABC2400001'],
                ]])),
            'api.reccobeats.com/*' => Http::sequence()->pushStatus(429)->pushResponse(self::interruptedResponse(...)),
        ]);
        for ($i = 0; $i < 4; $i++) {
            $this->postJson(self::PATH, self::VIDEO)->assertOk()
                ->assertJsonPath('tempoUnavailable', true)
                ->assertJsonPath('versions.0.lyrics', '[00:00] Test')->assertJsonMissingPath('versions.0.bpm');
        }
    }

    public function test_unavailable_video_and_provider_errors_stay_private(): void
    {
        Http::fake([
            'www.youtube.com/*' => Http::sequence()->pushStatus(404)->push('', 302, ['Location' => 'https://other.invalid'])
                ->pushResponse(self::interruptedResponse(...))->whenEmpty(Http::response(self::META)),
            'lrclib.net/*' => Http::sequence()->push('broken')->pushFailedConnection()->pushResponse(self::interruptedResponse(...)),
        ]);
        foreach ([404, 502, 502, 502, 502, 502] as $status) {
            $response = $this->postJson(self::PATH, self::VIDEO)->assertStatus($status);
            $this->assertStringContainsString('no-store', $response->headers->get('Cache-Control'));
        }
    }
}
