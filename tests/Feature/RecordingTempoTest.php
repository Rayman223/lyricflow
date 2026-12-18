<?php

namespace Tests\Feature;

use App\Services\RecordingTempo;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class RecordingTempoTest extends TestCase
{
    private const TRACK = [
        'title' => 'Signal', 'artist' => ['name' => 'Band'], 'duration' => 213,
        'album' => ['title' => 'Studio'], 'isrc' => 'FRABC2200001',
    ];

    public function test_album_disambiguates_versions_and_response_order_does_not_matter(): void
    {
        Http::fake([
            'api.deezer.com/*' => Http::response(['data' => [
                self::TRACK,
                ['album' => ['title' => 'Alternate'], 'isrc' => 'FRABC2200002'] + self::TRACK,
            ]]),
            'api.reccobeats.com/*' => Http::response(['content' => [
                ['isrc' => 'FRABC2200002', 'tempo' => 97.7],
                ['isrc' => 'FRABC2200001', 'tempo' => 164.21],
            ]]),
        ]);
        $tempos = (new RecordingTempo)->lookup('Signal', 'Band', [
            ['album' => 'Studio', 'duration' => 212.7],
            ['album' => 'Alternate', 'duration' => 213],
            ['album' => 'Unknown', 'duration' => 213],
            ['album' => 'Studio', 'duration' => 211],
        ]);
        $this->assertSame([164, 98], $tempos);
        Http::assertSentCount(2);
    }

    public function test_a_closer_live_album_does_not_displace_a_studio_recording_on_multiple_releases(): void
    {
        $studio = ['duration' => 206] + self::TRACK;
        $soundtrack = ['album' => ['title' => 'Soundtrack']] + $studio;
        $live = ['album' => ['title' => 'Live Classic'], 'duration' => 207, 'isrc' => 'FRABC2200002'] + self::TRACK;
        Http::fake([
            'api.deezer.com/*' => Http::sequence()
                ->push(['data' => [$live, $studio, $soundtrack]])
                ->push(['data' => [$soundtrack, $studio, $live]]),
            'api.reccobeats.com/*' => Http::response(['content' => [
                ['isrc' => 'FRABC2200001', 'tempo' => 115.768],
                ['isrc' => 'FRABC2200001', 'tempo' => 115.715],
            ]]),
        ]);
        for ($i = 0; $i < 2; $i++) {
            $tempos = (new RecordingTempo)->lookup('Signal', 'Band', [
                ['album' => 'Compilation', 'duration' => 208],
                ['album' => 'N/A', 'duration' => 208],
                ['album' => 'Other concert', 'duration' => 220],
            ]);
            $this->assertSame([116, 116], $tempos);
        }
        Http::assertSentCount(4);
        Http::assertSent(fn (Request $request) => $request->url() === 'https://api.reccobeats.com/v1/audio-features?ids=FRABC2200001');
        Http::assertNotSent(fn (Request $request) => str_contains($request->url(), 'FRABC2200002'));
    }

    public function test_live_and_studio_versions_keep_their_own_tempos_even_with_the_same_title(): void
    {
        Http::fake([
            'api.deezer.com/*' => Http::response(['data' => [
                self::TRACK,
                ['album' => ['title' => 'Band (LIVE)'], 'isrc' => 'FRABC2200002'] + self::TRACK,
            ]]),
            'api.reccobeats.com/*' => Http::response(['content' => [
                ['isrc' => 'FRABC2200001', 'tempo' => 116],
                ['isrc' => 'FRABC2200002', 'tempo' => 123],
            ]]),
        ]);
        $this->assertSame([116, 123], (new RecordingTempo)->lookup('Signal', 'Band', [
            ['album' => 'Compilation', 'duration' => 213],
            ['album' => 'Band (Live)', 'duration' => 213],
        ]));
    }

    public function test_explicit_live_title_can_match_a_compilation(): void
    {
        Http::fake([
            'api.deezer.com/*' => Http::response(['data' => [
                ['title' => 'Signal (Live)', 'album' => ['title' => 'Live at the Arena']] + self::TRACK,
            ]]),
            'api.reccobeats.com/*' => Http::response(['content' => [
                ['isrc' => 'FRABC2200001', 'tempo' => 123],
            ]]),
        ]);
        $this->assertSame([123], (new RecordingTempo)->lookup('Signal (Live)', 'Band', [
            ['album' => 'Compilation', 'duration' => 213],
        ]));
    }

    public function test_repeated_hits_for_one_album_do_not_confirm_a_different_release(): void
    {
        Http::preventStrayRequests();
        Http::fake(['api.deezer.com/*' => Http::response(['data' => [
            self::TRACK,
            ['album' => ['title' => ' STUDIO ']] + self::TRACK,
        ]])]);
        $this->assertSame([], (new RecordingTempo)->lookup('Signal', 'Band', [
            ['album' => 'Compilation', 'duration' => 215],
            ['album' => 'Live', 'duration' => 213],
        ]));
        Http::assertSentCount(1);
    }

    public function test_small_duration_discrepancy_requires_album_evidence_and_a_unique_recording(): void
    {
        Http::fake([
            'api.deezer.com/*' => Http::response(['data' => [
                ['duration' => 333] + self::TRACK,
            ]]),
            'api.reccobeats.com/*' => Http::response(['content' => [
                ['isrc' => 'FRABC2200001', 'tempo' => 164.213],
            ]]),
        ]);

        $tempos = (new RecordingTempo)->lookup('Signal', 'Band', [
            ['album' => 'Studio', 'duration' => 333],
            ['album' => 'Studio', 'duration' => 331],
            ['album' => ' studio ', 'duration' => 335],
            ['album' => 'Live', 'duration' => 331],
            ['album' => '', 'duration' => 331],
            ['album' => 'Studio', 'duration' => 330.99],
        ]);

        $this->assertSame([164, 164, 164], $tempos);
        Http::assertSentCount(2);
    }

    public function test_no_tempo_request_for_unrelated_or_invalid_tracks(): void
    {
        Http::fake(['api.deezer.com/*' => Http::response(['data' => [
            ['artist' => ['name' => 'Other']] + self::TRACK,
            ['title' => 'Signal (Live)'] + self::TRACK,
            ['isrc' => 'invalid'] + self::TRACK,
            null,
        ]])]);
        $this->assertSame([], (new RecordingTempo)->lookup('Signal', 'Band', [['album' => 'Studio', 'duration' => 213]]));
        Http::assertSentCount(1);
    }

    public function test_wrong_invalid_or_conflicting_features_never_supply_the_tempo(): void
    {
        Http::fake([
            'api.deezer.com/*' => Http::response(['data' => [self::TRACK]]),
            'api.reccobeats.com/*' => Http::sequence()
                ->push(['content' => [
                    ['isrc' => 'FRABC2200002', 'tempo' => 80],
                    ['isrc' => 'FRABC2200001', 'tempo' => 0],
                    ['isrc' => 'FRABC2200001', 'tempo' => 1001],
                ]])
                ->push(['content' => [
                    ['isrc' => 'FRABC2200001', 'tempo' => 82],
                    ['isrc' => 'FRABC2200001', 'tempo' => 164],
                ]]),
        ]);
        for ($i = 0; $i < 2; $i++) {
            $this->assertSame([], (new RecordingTempo)->lookup('Signal', 'Band', [['album' => 'Studio', 'duration' => 213]]));
        }
    }
}
