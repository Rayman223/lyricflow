<?php

use Illuminate\Database\Migrations\Migration;

return new class extends Migration
{
    public function up(): void
    {
        // Optional importSource in the private song and draft JSON only.
        // No backfill: preserve existing records, revisions and retry hashes.
    }

    public function down(): void
    {
        // Keep private timestamps intact when rolling back.
    }
};
