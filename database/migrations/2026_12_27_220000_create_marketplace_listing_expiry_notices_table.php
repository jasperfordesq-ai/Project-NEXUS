<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * What a seller has already been told about an item coming to its end date, so
 * nothing is said twice. One row per item, message and end date: a renewed item
 * has a new end date, so its seller is told again when that one comes round.
 *
 * Holds no personal data, and goes with the item.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('marketplace_listing_expiry_notices')) {
            return;
        }
        Schema::create('marketplace_listing_expiry_notices', function (Blueprint $table): void {
            $table->id();
            $table->unsignedBigInteger('tenant_id');
            $table->unsignedBigInteger('marketplace_listing_id');
            $table->string('event', 20);
            $table->timestamp('item_expires_at')->useCurrent();
            $table->timestamp('bell_at')->nullable();
            $table->timestamp('email_at')->nullable();
            $table->unsignedTinyInteger('email_attempts')->default(0);
            $table->timestamps();

            $table->unique(['marketplace_listing_id', 'event', 'item_expires_at'], 'uk_mpl_expiry_notice');
            $table->index('tenant_id', 'idx_mpl_expiry_notice_tenant');
            $table->foreign('marketplace_listing_id', 'fk_mpl_expiry_notice_listing')
                ->references('id')->on('marketplace_listings')->cascadeOnDelete();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('marketplace_listing_expiry_notices');
    }
};
