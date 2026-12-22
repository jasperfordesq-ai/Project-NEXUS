<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Models;

use App\Models\Concerns\HasTenantScope;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Poll extends Model
{
    use HasFactory, HasTenantScope;

    protected $table = 'polls';

    const UPDATED_AT = null;

    protected $fillable = [
        'tenant_id', 'user_id', 'event_id', 'question', 'description',
        'end_date', 'is_active', 'category', 'poll_type', 'is_anonymous',
        'group_id', 'closed_at', 'closed_by', 'results_notified_at', 'closing_reminder_sent_at',
        'is_hidden',
    ];

    /**
     * Attributes hidden from JSON serialization to prevent data leakage.
     */
    protected $hidden = ['tenant_id', 'closed_by', 'results_notified_at', 'closing_reminder_sent_at'];

    protected $casts = [
        'user_id'   => 'integer',
        'event_id'  => 'integer',
        'end_date'  => 'datetime',
        'is_active' => 'boolean',
        'is_anonymous' => 'boolean',
        'group_id'  => 'integer',
        'closed_at' => 'datetime',
        'closed_by' => 'integer',
        'results_notified_at' => 'datetime',
        'closing_reminder_sent_at' => 'datetime',
        'is_hidden' => 'boolean',
    ];

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function event(): BelongsTo
    {
        return $this->belongsTo(Event::class);
    }

    public function options(): HasMany
    {
        return $this->hasMany(PollOption::class);
    }
}
