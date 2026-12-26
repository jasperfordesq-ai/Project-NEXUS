<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Who said they cannot take part in a group exchange. Declining takes a person
 * out of the exchange, so without this the organiser would find it a draft again
 * with somebody missing and nothing to say why. No reason is asked for or kept.
 *
 * The column types match group_exchanges.id, users.id and tenants.id.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('group_exchange_declines')) {
            return;
        }
        Schema::create('group_exchange_declines', function (Blueprint $table): void {
            $table->integer('id', true);
            $table->integer('tenant_id');
            $table->integer('group_exchange_id');
            $table->integer('user_id');
            $table->timestamp('declined_at')->useCurrent();

            $table->unique(['group_exchange_id', 'user_id'], 'uk_exchange_declines_person');
            $table->index(['tenant_id', 'group_exchange_id'], 'idx_exchange_declines_tenant');
            $table->index('user_id', 'idx_exchange_declines_user');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('group_exchange_declines');
    }
};
