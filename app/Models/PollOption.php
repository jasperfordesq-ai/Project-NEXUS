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

class PollOption extends Model
{
    use HasFactory;
    use HasTenantScope;

    protected $table = 'poll_options';

    protected $fillable = ['tenant_id', 'poll_id', 'label'];

    public function poll(): BelongsTo
    {
        return $this->belongsTo(Poll::class);
    }
}
