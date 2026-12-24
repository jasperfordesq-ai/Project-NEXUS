<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Exceptions;

/**
 * The uploaded picture itself is not acceptable, as opposed to the server
 * failing to store it. Callers can tell the member why instead of "try again".
 */
class ImageRefusedException extends \Exception
{
    public const TYPE = 'type';
    public const SIZE = 'size';
    public const DIMENSIONS = 'dimensions';
    public const UNREADABLE = 'unreadable';

    public function __construct(public readonly string $reason, string $message)
    {
        parent::__construct($message);
    }

    /** The reason in the current locale. */
    public function userMessage(): string
    {
        return match ($this->reason) {
            self::SIZE => __('api.community_photo_too_large'),
            self::DIMENSIONS => __('api.group_file_dimensions_invalid'),
            self::UNREADABLE => __('api.image_metadata_strip_failed'),
            default => __('api.listing_image_invalid_type'),
        };
    }
}
