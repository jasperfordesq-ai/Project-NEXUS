<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Hearts on offers and requests (`user_saved_listings`) and the Saved page
 * (`bookmarks`) were two separate lists. New saves write to both; this copies
 * what each was missing. It only adds rows, and can be run again safely.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('user_saved_listings') || ! Schema::hasTable('bookmarks')) {
            return;
        }

        DB::statement("
            INSERT IGNORE INTO bookmarks (tenant_id, user_id, bookmarkable_type, bookmarkable_id, created_at)
            SELECT s.tenant_id, s.user_id, 'listing', s.listing_id, s.created_at
            FROM user_saved_listings s
            JOIN listings l ON l.id = s.listing_id AND l.tenant_id = s.tenant_id
        ");

        DB::statement("
            INSERT IGNORE INTO user_saved_listings (tenant_id, user_id, listing_id, created_at)
            SELECT b.tenant_id, b.user_id, b.bookmarkable_id, b.created_at
            FROM bookmarks b
            JOIN listings l ON l.id = b.bookmarkable_id AND l.tenant_id = b.tenant_id
            WHERE b.bookmarkable_type = 'listing'
        ");
    }

    public function down(): void
    {
        // Nothing to undo: copied rows cannot be told apart from later saves.
    }
};
