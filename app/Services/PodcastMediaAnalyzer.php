<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Process;

use function Illuminate\Support\php_binary;

/**
 * Pure-PHP audio metadata analysis for podcast uploads, backed by getID3.
 *
 * The upload path only trusts the client-supplied MIME type; this analyzer
 * inspects the actual bytes, so a renamed non-audio file (or a corrupted
 * upload) is caught during media processing instead of being served forever.
 *
 * getID3 also reads whatever came with the sound, a cover picture for example,
 * and a small hostile cover can cost minutes and gigabytes that no PHP limit
 * stops (see PictureSize). So it reads the file in a process that is stopped at
 * a limit. A genuine 250 MB recording takes a tenth of a second.
 */
class PodcastMediaAnalyzer
{
    /**
     * getID3 file formats that count as genuine audio for podcast purposes.
     * WebM/Matroska appears as 'matroska' with an audio stream.
     */
    private const AUDIO_FORMATS = ['mp3', 'mp2', 'mp1', 'aac', 'mp4', 'quicktime', 'ogg', 'vorbis', 'opus', 'flac', 'wav', 'riff', 'matroska', 'webm'];

    private const MOST_MEMORY_IN_KB = 524288;

    /**
     * @return array{is_audio: bool, duration_seconds: ?int, format: ?string, mime: ?string}
     * @throws \RuntimeException when the file could not be read within the limits
     */
    public static function analyze(string $absolutePath, int $seconds = 20): array
    {
        $nothing = ['is_audio' => false, 'duration_seconds' => null, 'format' => null, 'mime' => null];

        if (!is_file($absolutePath)) {
            return $nothing;
        }

        $process = Process::timeout($seconds)->run([
            'sh', '-c', 'ulimit -v ' . self::MOST_MEMORY_IN_KB . ' && exec "$@"', 'sh',
            php_binary(), '-d', 'opcache.enable_cli=0', '-d', 'display_errors=stderr',
            '-r', 'require $argv[1]; echo json_encode(' . self::class . '::read($argv[2]), JSON_INVALID_UTF8_SUBSTITUTE);',
            base_path('vendor/autoload.php'), $absolutePath,
        ]);
        $result = $process->successful() ? json_decode($process->output(), true) : null;
        if (!is_array($result)) {
            throw new \RuntimeException('Reading the audio file stopped with exit code ' . $process->exitCode());
        }
        if (isset($result['error'])) {
            Log::warning('PodcastMediaAnalyzer: getID3 analysis failed', $result);

            return $nothing;
        }

        return $result;
    }

    /**
     * The part that runs in its own process, without the framework.
     *
     * @internal
     * @return array{error: string}|array{is_audio: bool, duration_seconds: ?int, format: ?string, mime: ?string}
     */
    public static function read(string $absolutePath): array
    {
        try {
            $info = (new \getID3())->analyze($absolutePath);
        } catch (\Throwable $e) {
            return ['error' => $e->getMessage()];
        }

        $result = ['is_audio' => false, 'duration_seconds' => null, 'format' => null, 'mime' => null];
        $format = strtolower((string) ($info['fileformat'] ?? ''));
        $result['format'] = $format !== '' ? $format : null;
        $result['mime'] = isset($info['mime_type']) ? (string) $info['mime_type'] : null;

        // Genuine audio = a recognised container with a decoded audio stream.
        $hasAudioStream = isset($info['audio']) && is_array($info['audio']) && !empty($info['audio']);
        $result['is_audio'] = $hasAudioStream && in_array($format, self::AUDIO_FORMATS, true);

        $playtime = $info['playtime_seconds'] ?? null;
        // A damaged file can claim any length; past the end of the column it is not one.
        if (is_numeric($playtime) && (float) $playtime > 0 && (float) $playtime <= 2147483647) {
            $result['duration_seconds'] = (int) round((float) $playtime);
        }

        return $result;
    }
}
