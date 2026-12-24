<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Core;

use App\Admin\WebPConverter;
use App\Exceptions\ImageRefusedException;
use App\Support\Uploads\PictureSize;

/**
 * Image upload handler with resizing, cropping, and WebP conversion.
 * Direct implementation replacing Nexus\Core\ImageUploader delegation.
 */
class ImageUploader
{
    private static $allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    /** Name endings other programs give an ordinary photo, and no ending at all. */
    private const ALTERNATIVE_EXTENSIONS = ['', 'jfif', 'jif', 'jpe', 'pjpeg', 'pjp'];
    private const EXTENSION_FOR_TYPE = [
        'image/jpeg' => 'jpg',
        'image/png'  => 'png',
        'image/webp' => 'webp',
        'image/gif'  => 'gif',
    ];
    private static $maxSize = 8 * 1024 * 1024; // 8MB
    private static $autoConvertWebP = true;
    private static $maxDimension = 1920;

    /** Decompression-bomb limit: a 10000x10000 RGBA image is 400 MB in memory. */
    public const MAX_PIXELS = 25_000_000; // e.g. 5000x5000

    /**
     * Upload an image with optional resizing/cropping.
     *
     * @param array  $file      $_FILES['input'] array
     * @param string $directory Subfolder under uploads (e.g. 'listings', 'profiles')
     * @param array  $options   ['crop' => true, 'width' => 200, 'height' => 200]
     * @return string|null Public path to the uploaded file, or null on empty input
     * @throws ImageRefusedException When the picture itself is not acceptable
     * @throws \Exception On upload error or a failure to store it
     */
    public static function upload($file, $directory = 'listings', $options = []): ?string
    {
        if (empty($file['name'])) return null;

        if ($file['error'] !== UPLOAD_ERR_OK) {
            throw new \Exception("Upload Error Code: " . $file['error']);
        }

        if ($file['size'] > self::$maxSize) {
            throw new ImageRefusedException(ImageRefusedException::SIZE, "File too large. Max 8MB.");
        }

        // Validation - Extension whitelist
        $allowedExtensions = ['jpg', 'jpeg', 'png', 'gif', 'webp'];
        $extension = \strtolower(\pathinfo($file['name'], PATHINFO_EXTENSION));
        $useDetectedType = \in_array($extension, self::ALTERNATIVE_EXTENSIONS, true);
        if (!$useDetectedType && !\in_array($extension, $allowedExtensions, true)) {
            throw new ImageRefusedException(ImageRefusedException::TYPE, "Invalid file extension. Only JPG, PNG, GIF, WEBP allowed.");
        }

        // Validation - MIME type check using file content
        $finfo = new \finfo(FILEINFO_MIME_TYPE);
        $detectedMime = $finfo->file($file['tmp_name']);
        if (!in_array($detectedMime, self::$allowedTypes)) {
            throw new ImageRefusedException(ImageRefusedException::TYPE, "Invalid file type. File content does not match allowed image types.");
        }
        // Stored under the usual ending for its content, never the one it came with.
        if ($useDetectedType) {
            $extension = self::EXTENSION_FOR_TYPE[$detectedMime];
        }

        // GD opens only the first image of an animated GIF, and no animated WebP at
        // all. Before the checks below, so that they look at the picture that is kept.
        if ($detectedMime === 'image/webp') {
            self::keepFirstImage($file['tmp_name']);
        }

        // Validation - Verify it's actually an image
        $imageInfo = PictureSize::of($file['tmp_name']);
        if ($imageInfo === false) {
            throw new ImageRefusedException(ImageRefusedException::TYPE, "File is not a valid image.");
        }

        // Decompression bomb protection — reject images with extreme pixel counts
        $pixelCount = ($imageInfo[0] ?? 0) * ($imageInfo[1] ?? 0);
        if ($pixelCount > self::MAX_PIXELS) {
            throw new ImageRefusedException(ImageRefusedException::DIMENSIONS, "Image dimensions too large ({$imageInfo[0]}x{$imageInfo[1]}). Maximum 25 megapixels allowed.");
        }

        // Generate secure filename
        $filename = \bin2hex(\random_bytes(16)) . '.' . $extension;

        // Tenant Scoping
        $tenant = TenantContext::get();
        $slug = $tenant['slug'] ?? 'default';
        if ($tenant['id'] == 1 && empty($tenant['slug'])) {
            $slug = 'master';
        }

        // Tenant-scoped directory
        $tenantDir = 'tenants/' . $slug . '/' . $directory;

        // Physical Path
        $targetDir = __DIR__ . '/../../httpdocs/uploads/' . $tenantDir;

        // Create the tenant-scoped directory if missing. Suppress the native
        // warning and re-check is_dir() (race-safe: a concurrent request may have
        // created it) so a genuine failure — e.g. the tenant folder is owned by
        // root and the web user can't write into it — surfaces as a clear,
        // actionable error instead of silently falling through to a doomed
        // move_uploaded_file() that reports a misleading "Failed to save file".
        if (!\is_dir($targetDir) && !@\mkdir($targetDir, 0755, true) && !\is_dir($targetDir)) {
            throw new \Exception("Could not create upload directory ({$targetDir}). The web server user likely lacks write permission on the tenant uploads folder.");
        }

        $targetPath = $targetDir . '/' . $filename;
        $publicPath = '/uploads/' . $tenantDir . '/' . $filename;

        // Move file. Genuine HTTP uploads go through move_uploaded_file() for its
        // is_uploaded_file() safety check. Files the framework injects in the test
        // harness (and other non-SAPI callers) are not registered uploads, so fall
        // back to rename() for those — production behaviour is unchanged because
        // real uploads always satisfy is_uploaded_file().
        $moved = \is_uploaded_file($file['tmp_name'])
            ? \move_uploaded_file($file['tmp_name'], $targetPath)
            : \rename($file['tmp_name'], $targetPath);
        if (!$moved) {
            throw new \Exception("Failed to save file.");
        }

        try {
            // Auto-resize oversized images (unless explicit dimensions provided)
            $reencoded = false;
            if (empty($options['width']) && empty($options['crop'])) {
                $reencoded = self::autoResizeIfNeeded($targetPath);
            }

            // Process Image (Resize/Crop) - explicit options from caller
            if (!empty($options['crop']) || !empty($options['width'])) {
                self::processOrRefuse($targetPath, $options);
                $reencoded = true;
            }

            // Strip metadata from every JPEG/PNG/WebP (F-192). Only a resize used to
            // re-encode, so a photo of 1920px or less kept its EXIF block — GPS
            // position included — and was served publicly as uploaded. Re-encoding
            // through GD writes pixels only; the orientation flag is applied to the
            // pixels first so portrait photos stay upright.
            if (!$reencoded && \in_array($imageInfo['mime'] ?? '', ['image/jpeg', 'image/png', 'image/webp'], true)) {
                self::processOrRefuse($targetPath, []);
            }
        } catch (\Throwable $e) {
            // It is in the public folder already, with its metadata.
            @\unlink($targetPath);
            throw $e;
        }

        // Auto-convert to WebP for performance (JPG/PNG only)
        if (self::$autoConvertWebP && in_array($extension, ['jpg', 'jpeg', 'png'])) {
            self::convertToWebP($targetPath);
        }

        return $publicPath;
    }

    /**
     * Remove EXIF (GPS position included) and other metadata from an image file
     * in place, turning the pixels upright first. For uploads that are stored
     * somewhere other than the public uploads tree (F-684).
     *
     * GIF is left alone: it has no EXIF block and a re-encode would destroy an
     * animation. So is an animated WebP, which GD cannot read, unless it does
     * carry an EXIF block. Any other kind (HEIC, SVG) cannot be cleaned here.
     *
     * @return bool False when the image could not be cleaned: do not store it.
     */
    public static function stripMetadata(string $path): bool
    {
        $mime = PictureSize::of($path)['mime'] ?? '';
        if (!\in_array($mime, ['image/jpeg', 'image/png', 'image/webp'], true)) {
            return $mime === 'image/gif';
        }

        if ($mime === 'image/webp') {
            $bytes = (string) \file_get_contents($path);
            if (self::isAnimatedWebp($bytes)) {
                return !\str_contains($bytes, 'EXIF');
            }
        }

        // Silenced: the framework throws on any GD warning, and GD also warns about
        // good pictures (a PNG with an odd colour profile). A picture it really
        // cannot read makes processImage() answer false.
        $cleaned = @self::processImage($path, []);
        \clearstatcache(true, $path);

        return $cleaned;
    }

    /**
     * Remove a tenant-scoped upload created by this service.
     *
     * The directory and tenant prefix are both enforced before resolving the
     * path, so a failed domain mutation can clean up its file without exposing
     * a general-purpose arbitrary-file delete primitive.
     */
    public static function deleteTenantUpload(?string $publicPath, string $directory): bool
    {
        if ($publicPath === null || $publicPath === '') {
            return true;
        }

        $directory = trim(str_replace('\\', '/', $directory), '/');
        if ($directory === '' || str_contains($directory, '..')) {
            return false;
        }

        $tenant = TenantContext::get();
        $slug = $tenant['slug'] ?? 'default';
        if (($tenant['id'] ?? null) == 1 && empty($tenant['slug'])) {
            $slug = 'master';
        }

        $tenantDirectory = 'tenants/' . $slug . '/' . $directory;
        $expectedPrefix = '/uploads/' . $tenantDirectory . '/';
        if (!str_starts_with($publicPath, $expectedPrefix)) {
            return false;
        }

        $basePath = realpath(__DIR__ . '/../../httpdocs/uploads/' . $tenantDirectory);
        $targetPath = realpath(__DIR__ . '/../../httpdocs' . $publicPath);
        if ($basePath === false || $targetPath === false || !is_file($targetPath)) {
            return false;
        }

        $basePrefix = rtrim($basePath, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR;
        if (!str_starts_with($targetPath, $basePrefix)) {
            return false;
        }

        return @unlink($targetPath);
    }

    /**
     * Enable or disable automatic WebP conversion.
     */
    public static function setAutoConvertWebP(bool $enabled): void
    {
        self::$autoConvertWebP = $enabled;
    }

    /**
     * Set maximum dimension for auto-resize.
     *
     * @param int $maxDimension Maximum width or height in pixels
     */
    public static function setMaxDimension(int $maxDimension): void
    {
        self::$maxDimension = $maxDimension;
    }

    /**
     * Convert uploaded image to WebP format.
     */
    private static function convertToWebP(string $imagePath): ?array
    {
        try {
            if (!class_exists(WebPConverter::class)) { return null; }
            $converter = new WebPConverter();

            if (!$converter->isCwebpAvailable()) {
                return null;
            }

            $result = $converter->convertOnUpload($imagePath);

            if ($result['success']) {
                \Log::warning("WebP auto-converted: {$imagePath} (saved {$result['savings']}%)");
            }

            return $result;
        } catch (\Exception $e) {
            \Log::warning("WebP conversion failed: " . $e->getMessage());
            return null;
        }
    }

    /**
     * Auto-resize image if it exceeds maximum dimensions.
     */
    /**
     * @return bool True when the image was re-encoded (resized).
     */
    private static function autoResizeIfNeeded(string $path): bool
    {
        if (!\function_exists('imagecreatefromjpeg')) {
            return false;
        }

        $info = PictureSize::of($path);
        if (!$info) {
            return false;
        }

        $srcWidth = $info[0];
        $srcHeight = $info[1];
        $maxDim = self::$maxDimension;

        if ($srcWidth <= $maxDim && $srcHeight <= $maxDim) {
            return false;
        }

        if ($srcWidth > $srcHeight) {
            $newWidth = $maxDim;
            $newHeight = (int)($srcHeight * ($maxDim / $srcWidth));
        } else {
            $newHeight = $maxDim;
            $newWidth = (int)($srcWidth * ($maxDim / $srcHeight));
        }

        self::processOrRefuse($path, [
            'width' => $newWidth,
            'height' => $newHeight
        ]);

        \Illuminate\Support\Facades\Log::warning("Auto-resized image: {$srcWidth}x{$srcHeight} -> {$newWidth}x{$newHeight}");

        return true;
    }

    /**
     * Replace an animated WebP by a still one that holds only its first image.
     * Every other file stays as it is.
     */
    private static function keepFirstImage(string $path): void
    {
        $bytes = (string) \file_get_contents($path);
        if (!self::isAnimatedWebp($bytes)) {
            return;
        }

        // After the file's own header (12 bytes) come blocks: a name (4), a length (4)
        // and that many bytes, rounded up to an even number.
        $length = 0;
        for ($at = 12; \strlen($header = \substr($bytes, $at, 8)) === 8; $at += 8 + $length + $length % 2) {
            $length = \unpack('V', $header, 4)[1];
            if (!\str_starts_with($header, 'ANMF')) {
                continue;
            }

            // Place (6), size (6), duration and flags (4), then the image's own blocks.
            $image = \substr($bytes, $at + 24, $length - 16);
            if (\str_starts_with($image, 'ALPH')) {
                // Transparency in a block of its own needs the extended header.
                $image = "VP8X\x0A\0\0\0\x10\0\0\0" . \substr($bytes, $at + 14, 6) . $image;
            }
            \file_put_contents($path, 'RIFF' . \pack('V', 4 + \strlen($image)) . 'WEBP' . $image);

            return;
        }
    }

    /** The extended WebP header has a byte of flags; its second bit says "animated". */
    private static function isAnimatedWebp(string $bytes): bool
    {
        return \substr($bytes, 12, 4) === 'VP8X' && (\ord($bytes[20] ?? "\0") & 0x02) !== 0;
    }

    /** @throws ImageRefusedException When the picture cannot be opened */
    private static function processOrRefuse(string $path, array $options): void
    {
        if (!self::processImage($path, $options)) {
            throw new ImageRefusedException(ImageRefusedException::UNREADABLE, 'The picture could not be opened.');
        }
    }

    /** @return bool True when the image was re-encoded and written back. */
    private static function processImage($path, $options): bool
    {
        if (!\function_exists('imagecreatefromjpeg')) {
            \Illuminate\Support\Facades\Log::warning('Warning: GD library not available. Image not processed.');
            return false;
        }

        $info = PictureSize::of($path);
        if (!$info) return false;

        $mime = $info['mime'];
        $srcWidth = $info[0];
        $srcHeight = $info[1];

        // Silenced for the reason given in stripMetadata(): false means that GD really
        // cannot open it.
        switch ($mime) {
            case 'image/jpeg':
                $image = @\imagecreatefromjpeg($path);
                break;
            case 'image/png':
                $image = @\imagecreatefrompng($path);
                break;
            case 'image/webp':
                $image = @\imagecreatefromwebp($path);
                break;
            case 'image/gif':
                $image = @\imagecreatefromgif($path);
                break;
            default:
                return false;
        }

        if ($image === false) {
            return false;
        }

        // Fix EXIF orientation — phones store rotation as metadata, not pixels.
        // Without this, photos taken in portrait appear sideways.
        if ($mime === 'image/jpeg' && \function_exists('exif_read_data')) {
            $exif = @\exif_read_data($path);
            if ($exif && !empty($exif['Orientation'])) {
                // The re-encode below drops the orientation tag, so every
                // variant — mirrored ones included — must go into the pixels.
                switch ((int) $exif['Orientation']) {
                    case 2: // mirrored horizontally
                        \imageflip($image, IMG_FLIP_HORIZONTAL);
                        break;
                    case 3: // 180°
                        $image = \imagerotate($image, 180, 0);
                        break;
                    case 4: // mirrored vertically
                        \imageflip($image, IMG_FLIP_VERTICAL);
                        break;
                    case 5: // mirrored, then 90° CCW
                        \imageflip($image, IMG_FLIP_HORIZONTAL);
                        $image = \imagerotate($image, 90, 0);
                        break;
                    case 6: // 90° CW (phone held upright)
                        $image = \imagerotate($image, -90, 0);
                        break;
                    case 7: // mirrored, then 90° CW
                        \imageflip($image, IMG_FLIP_HORIZONTAL);
                        $image = \imagerotate($image, -90, 0);
                        break;
                    case 8: // 90° CCW
                        $image = \imagerotate($image, 90, 0);
                        break;
                }
                // Update dimensions after rotation
                $srcWidth = \imagesx($image);
                $srcHeight = \imagesy($image);
            }
        }

        $targetWidth = $options['width'] ?? $srcWidth;
        $targetHeight = $options['height'] ?? (!empty($options['crop']) ? $targetWidth : $srcHeight);

        // Plain re-encode (no resize/crop): keep PNG/WebP transparency, which
        // GD otherwise drops when writing the image it loaded.
        if (empty($options['crop']) && !isset($options['width']) && ($mime === 'image/png' || $mime === 'image/webp')) {
            \imagealphablending($image, false);
            \imagesavealpha($image, true);
        }

        if (!empty($options['crop'])) {
            $thumbRatio = $targetWidth / $targetHeight;
            $srcRatio = $srcWidth / $srcHeight;

            if ($srcRatio > $thumbRatio) {
                $newHeight = $srcHeight;
                $newWidth = (int)($srcHeight * $thumbRatio);
            } else {
                $newWidth = $srcWidth;
                $newHeight = (int)($srcWidth / $thumbRatio);
            }

            $xOffset = (int) (($srcWidth - $newWidth) / 2);
            $yOffset = (int) (($srcHeight - $newHeight) / 2);

            $thumb = \imagecreatetruecolor((int) $targetWidth, (int) $targetHeight);

            if ($mime == 'image/png' || $mime == 'image/webp') {
                \imagealphablending($thumb, false);
                \imagesavealpha($thumb, true);
            }

            \imagecopyresampled($thumb, $image, 0, 0, $xOffset, $yOffset, (int) $targetWidth, (int) $targetHeight, $newWidth, $newHeight);
            $image = $thumb;
        } elseif (isset($options['width'])) {
            $ratio = $srcWidth / $srcHeight;
            if ($targetWidth / $targetHeight > $ratio) {
                $targetWidth = (int) ($targetHeight * $ratio);
            } else {
                $targetHeight = (int) ($targetWidth / $ratio);
            }

            $thumb = \imagecreatetruecolor((int) $targetWidth, (int) $targetHeight);
            if ($mime == 'image/png' || $mime == 'image/webp') {
                \imagealphablending($thumb, false);
                \imagesavealpha($thumb, true);
            }
            \imagecopyresampled($thumb, $image, 0, 0, 0, 0, (int) $targetWidth, (int) $targetHeight, $srcWidth, $srcHeight);
            $image = $thumb;
        }

        $written = match ($mime) {
            'image/jpeg' => \imagejpeg($image, $path, 90),
            'image/png' => \imagepng($image, $path),
            'image/webp' => \imagewebp($image, $path),
            'image/gif' => \imagegif($image, $path),
        };

        return $written;
    }
}
