<?php

namespace Tests\Feature;

use App\Services\RecordingTempo;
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
