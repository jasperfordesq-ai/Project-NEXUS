<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Console\Commands;

use App\Services\MarketplaceExpiryNoticeService;
use Illuminate\Console\Command;

/** Tell sellers about marketplace items that are about to end or have ended. */
final class SendMarketplaceExpiryNotices extends Command
{
    protected $signature = 'marketplace:send-expiry-notices';

    protected $description = 'Tell sellers about marketplace items that are about to end or have just ended.';

    public function handle(): int
    {
        $result = MarketplaceExpiryNoticeService::sendDue();
        $this->info(sprintf('Marketplace expiry notices: sellers=%d errors=%d', $result['sellers'], $result['errors']));

        return $result['errors'] === 0 ? self::SUCCESS : self::FAILURE;
    }
}
