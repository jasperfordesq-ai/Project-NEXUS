<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpFoundation\Response;

/**
 * Stops a number that no whole number can hold before any code reads it.
 *
 * PHP 8.5 warns when such a number is cast to int, and Laravel makes the warning
 * a server error. Several hundred places cast a number from the request, so the
 * check is here, once. Only a broken or hostile request holds one.
 */
final class RefuseImpossibleNumbers
{
    /** Past the end of any list, and page x page size still fits a whole number. */
    private const LAST_PAGE = 1_000_000;

    public function handle(Request $request, Closure $next): Response
    {
        if ($request->isJson()) {
            self::check($request->json()->all());
        } elseif ($request->getContentTypeFormat() !== 'form' && preg_match('/^\s*[\[{]/', $request->getContent()) === 1) {
            // JSON under another name, such as a browser's security report.
            self::check((array) json_decode($request->getContent(), true));
        }

        // An absurd page is an empty page. A cast also reads the number in "1e30x".
        foreach ([$request->query, $request->request] as $input) {
            $page = $input->all()['page'] ?? null;
            $number = is_string($page) ? (int) $page : $page;
            if (is_numeric($number) && abs((float) $number) > self::LAST_PAGE) {
                $input->set('page', $number > 0 ? self::LAST_PAGE : 1);
            }
        }

        return $next($request);
    }

    /** Not array_walk_recursive(): it copies the whole body first. */
    private static function check(array $values): void
    {
        foreach ($values as $key => $value) {
            if (is_array($value)) {
                self::check($value);
            } elseif (is_float($value) && abs($value) >= PHP_INT_MAX) {
                throw ValidationException::withMessages([(string) $key => __('api.validation_failed')]);
            }
        }
    }
}
