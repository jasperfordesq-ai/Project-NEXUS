<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Console\Commands;

use App\Services\GeocodingService;
use Illuminate\Console\Command;

/**
 * One-off repair, run by a person: until 25 December 2026 a member who changed
 * town kept the map position of the old one. Reports by default; --apply forgets
 * the positions it reports and members:geocode-pending then finds the new ones.
 *
 * Look over the report first: the map may not know a small place that a member
 * picked from Google's list. Leave such members out with --except. Keep the output
 * of a run with --details: the old positions in it are the only way back.
 *
 * At most one request a second, so allow about a second for each different town.
 * That limit is per process, so do not run this while many new members or listings
 * are waiting for their own lookup.
 */
final class RepairMemberPositions extends Command
{
    protected $signature = 'members:repair-positions
        {--apply : Forget the positions that are wrong. Without this, nothing is changed}
        {--tenant= : Only this community (its id)}
        {--margin=10 : Kilometres outside the town that still count as being there (1-500)}
        {--except= : Member ids to leave as they are, separated by commas}
        {--details : Also print each town and old position. This is personal data: do not paste it anywhere}';

    protected $description = 'Find members whose map position belongs to a town they have left; with --apply, have their town looked up again.';

    public function handle(): int
    {
        $margin = filter_var($this->option('margin'), FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => 500]]);
        $tenant = $this->option('tenant');
        $tenantId = $tenant === null ? null : filter_var($tenant, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
        $except = array_filter(array_map('trim', explode(',', (string) $this->option('except'))), static fn (string $id): bool => $id !== '');
        if ($margin === false || $tenantId === false || array_filter($except, static fn (string $id): bool => !ctype_digit($id)) !== []) {
            $this->error('--margin must be a whole number from 1 to 500, --tenant a community id, and --except member ids separated by commas.');
            return self::INVALID;
        }

        $found = GeocodingService::findMisplacedMembers((float) $margin, $tenantId);
        $found['wrong'] = array_values(array_filter(
            $found['wrong'],
            static fn (array $member): bool => !in_array($member['id'], array_map('intval', $except), true)
        ));

        $details = (bool) $this->option('details');
        if ($found['wrong'] !== []) {
            $this->table(
                ['Member', 'Community', 'Km from town', 'Places of that name', ...($details ? ['Town', 'Old position'] : [])],
                array_map(static fn (array $member): array => [
                    $member['id'],
                    $member['tenant_id'],
                    $member['km'] === null ? 'no town given' : (int) round($member['km']),
                    $member['places'],
                    ...($details ? [$member['location'], $member['latitude'] . ', ' . $member['longitude']] : []),
                ], $found['wrong'])
            );
        }

        $forgotten = 0;
        if ($this->option('apply')) {
            foreach ($found['wrong'] as $member) {
                $forgotten += GeocodingService::forgetPosition($member) ? 1 : 0;
            }
        }

        $this->line(sprintf(
            'checked=%d agree=%d unsure=%d wrong=%d forgotten=%d not_checked=%d',
            $found['checked'], $found['agree'], $found['unsure'], count($found['wrong']), $forgotten, $found['not_checked']
        ));
        if (!$this->option('apply') && $found['wrong'] !== []) {
            $this->line('Nothing was changed. Run it again with --apply to have these towns looked up.');
        }
        if ($found['not_checked'] > 0) {
            $this->warn('The map service failed for some members. Run this again later to check them.');
            return self::FAILURE;
        }

        return self::SUCCESS;
    }
}
