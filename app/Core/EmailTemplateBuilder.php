<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Core;

use App\Support\Uploads\PictureSize;

/**
 * EmailTemplateBuilder — Fluent builder for beautiful, themed HTML emails.
 *
 * Produces responsive, dark-mode-aware, cross-client HTML emails with
 * structured content blocks: greetings, paragraphs, info cards, stat boxes,
 * lists, blockquotes, highlights, badges, dividers, and CTA buttons.
 *
 * Usage:
 *   $html = EmailTemplateBuilder::make()
 *       ->theme('success')
 *       ->title('You received time credits!')
 *       ->greeting('Hi John,')
 *       ->infoCard(['From' => 'Jane Doe', 'Amount' => '2 hours'])
 *       ->button('View Wallet', $url)
 *       ->render();
 */
class EmailTemplateBuilder
{
    // =========================================================================
    // THEME DEFINITIONS
    // =========================================================================

    /**
     * Themes whose colour carries a meaning, each as ONE colour. App\Core\EmailPalette
     * derives every shade from it, so white text on the header band and the
     * button reads at 4.5:1 (until Nov 2026 only `danger` did: success green
     * was 2.5:1, warning amber 2.1:1).
     *
     * `brand` — and any name not listed here, such as the `info` some callers
     * pass — is the community's own colour (tenants.configuration.primary_color),
     * or the standard colour when it has none. Pinned by CommunityColourEmailTest.
     */
    private const THEME_COLOURS = [
        'success'     => '#10b981',
        'warning'     => '#f59e0b',
        'danger'      => '#dc2626',
        'federation'  => '#3b82f6',
        'achievement' => '#8b5cf6',
    ];

    // =========================================================================
    // STATE
    // =========================================================================

    private string $themeName = 'brand';
    private string $titleText = '';
    private string $previewText = '';
    private ?string $tenantName = null;
    private ?string $footerNotice = null;
    private array $blocks = [];

    // =========================================================================
    // FACTORY
    // =========================================================================

    public static function make(): self
    {
        return new self();
    }

    // =========================================================================
    // CONFIGURATION
    // =========================================================================

    /**
     * Set the colour theme: brand (the community's own colour), success,
     * warning, danger, federation, achievement.
     */
    public function theme(string $name): self
    {
        $this->themeName = $name;
        return $this;
    }

    /** Set the header title (displayed in gradient banner) */
    public function title(string $title): self
    {
        $this->titleText = $title;
        return $this;
    }

    /** Set the hidden preview text (shown in inbox list before opening) */
    public function previewText(string $text): self
    {
        $this->previewText = $text;
        return $this;
    }

    /**
     * Replace the footer's "you are a member of this community" line, for mail
     * sent to an address rather than a member (an already-escaped string).
     */
    public function footerNotice(string $notice): self
    {
        $this->footerNotice = $notice;
        return $this;
    }

    /** Override the tenant name (auto-detected from TenantContext if not set) */
    public function tenantName(string $name): self
    {
        $this->tenantName = $name;
        return $this;
    }

    // =========================================================================
    // CONTENT BLOCKS (order matters — rendered top to bottom)
    // =========================================================================

    /**
     * Add a greeting line for a NAME: greeting('John') renders the translated
     * "Hi John,". For a whole greeting sentence ("Great news, John!") use
     * salutation() — passing one here renders "Hi Great news, John!,".
     */
    public function greeting(string $name): self
    {
        $this->blocks[] = ['type' => 'greeting', 'name' => $name];
        return $this;
    }

    /**
     * Add a complete greeting line, printed as written (e.g. a translated
     * "Welcome back, :name!"). Same text rules as paragraph(): a name the
     * caller already escaped stays readable, and stray markup shows as text.
     */
    public function salutation(string $text): self
    {
        $this->blocks[] = ['type' => 'greeting', 'line' => $text];
        return $this;
    }

    /**
     * Add a paragraph of text. Simple formatting markup is kept (bold, italics,
     * line breaks, styled spans, links back to the community's own site);
     * anything else is shown as text — see sanitizeFormattedText().
     */
    public function paragraph(string $text): self
    {
        $this->blocks[] = ['type' => 'paragraph', 'text' => $text];
        return $this;
    }

    /**
     * Add an info card with key-value rows.
     * @param array<string,string> $rows  e.g. ['From' => 'Jane Doe', 'Amount' => '2 hours']
     * @param string|null $heading  Optional card heading
     */
    public function infoCard(array $rows, ?string $heading = null): self
    {
        $this->blocks[] = ['type' => 'infoCard', 'rows' => $rows, 'heading' => $heading];
        return $this;
    }

    /**
     * Add side-by-side stat boxes.
     * @param array<array{value:string,label:string}> $stats  e.g. [['value'=>'42','label'=>'XP Earned'],...]
     */
    public function statCards(array $stats): self
    {
        $this->blocks[] = ['type' => 'statCards', 'stats' => $stats];
        return $this;
    }

    /**
     * Add a bulleted list.
     * @param string[] $items  List items (formatting markup only — see sanitizeFormattedText())
     * @param string|null $heading  Optional heading above the list
     */
    public function bulletList(array $items, ?string $heading = null): self
    {
        $this->blocks[] = ['type' => 'bulletList', 'items' => $items, 'heading' => $heading];
        return $this;
    }

    /** Add a blockquote (e.g. message preview, review comment) */
    public function blockquote(string $text, ?string $attribution = null): self
    {
        $this->blocks[] = ['type' => 'blockquote', 'text' => $text, 'attribution' => $attribution];
        return $this;
    }

    /** Add a highlighted callout box (info/warning/tip); formatting markup only */
    public function highlight(string $text, string $icon = ''): self
    {
        $this->blocks[] = ['type' => 'highlight', 'text' => $text, 'icon' => $icon];
        return $this;
    }

    /** Add a CTA button */
    public function button(string $text, string $url): self
    {
        $this->blocks[] = ['type' => 'button', 'text' => $text, 'url' => $url];
        return $this;
    }

    /** Add a horizontal divider */
    public function divider(): self
    {
        $this->blocks[] = ['type' => 'divider'];
        return $this;
    }

    /**
     * Add a badge row (inline colored labels).
     * @param array<array{text:string,color:string}> $badges
     */
    public function badges(array $badges): self
    {
        $this->blocks[] = ['type' => 'badges', 'badges' => $badges];
        return $this;
    }

    // =========================================================================
    // RENDER
    // =========================================================================

    /** Render the complete HTML email */
    public function render(): string
    {
        $theme = isset(self::THEME_COLOURS[$this->themeName])
            ? EmailPalette::fromColour(self::THEME_COLOURS[$this->themeName])
            : EmailPalette::forCommunity();

        // Resolve tenant name
        $tenantName = $this->tenantName;
        if ($tenantName === null) {
            try {
                $tenant = TenantContext::get();
                $tenantName = $tenant['name'] ?? 'Project NEXUS';
            } catch (\Throwable $e) {
                $tenantName = 'Project NEXUS';
            }
        }
        $safeTenantName = self::esc($tenantName);

        // Resolve settings URL
        $settingsUrl = '#';
        try {
            $frontendUrl = TenantContext::getFrontendUrl();
            $basePath = TenantContext::getSlugPrefix();
            $settingsUrl = $frontendUrl . $basePath . '/notifications';
        } catch (\Throwable $e) {
            // Fallback — link won't work but email still sends
        }

        $safeTitle = self::esc($this->titleText);
        $previewText = self::esc($this->previewText ?: $this->titleText);
        $year = date('Y');

        // Build content blocks
        $contentHtml = '';
        foreach ($this->blocks as $block) {
            $contentHtml .= $this->renderBlock($block, $theme);
        }

        $logoRow = self::renderLogoRow(self::communityLogo(), $safeTenantName, $theme);

        // Assemble the full email
        return $this->renderWrapper($safeTitle, $previewText, $safeTenantName, $theme, $contentHtml, $settingsUrl, $year, $logoRow);
    }

    // =========================================================================
    // THE COMMUNITY'S LOGO
    // =========================================================================

    /** Formats every common mail app shows. SVG (blocked by Gmail) and WebP (not shown by desktop Outlook) are left out. */
    private const LOGO_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif'];

    private const LOGO_MAX_HEIGHT = 56;
    private const LOGO_MAX_WIDTH = 240;

    /**
     * The logo of the community currently in context, ready for an email
     * header, or null when there is nothing safe to show — in which case the
     * header keeps the community's name as text, as it always has.
     *
     * Only the community's own header logo (tenants.configuration.logo_url,
     * Admin → Settings) is used: never the parent community's, never the
     * platform's. The platform master (id 1) gets none, so platform emails
     * (super-admin, system alerts) look exactly as before.
     *
     * The file must be a raster upload on this server, so its real width and
     * height can be written into the tag (mail apps that block images then keep
     * the space, and Outlook does not stretch it). The address is the
     * community's own web address, as the offers & requests round-up email
     * does (ListingsDigestService::assetUrl).
     *
     * @return array{src: string, width: int, height: int, light: bool}|null
     */
    public static function communityLogo(): ?array
    {
        try {
            if ((int) TenantContext::getId() <= 1) {
                return null;
            }
            $path = trim((string) TenantContext::getSetting('logo_url', ''));
            $base = rtrim((string) TenantContext::getFrontendUrl(), '/');
        } catch (\Throwable) {
            return null;
        }

        if (preg_match('#^/uploads/[A-Za-z0-9._/\-]+$#', $path) !== 1 || str_contains($path, '..')) {
            return null;
        }
        if (!in_array(strtolower(pathinfo($path, PATHINFO_EXTENSION)), self::LOGO_EXTENSIONS, true)) {
            return null;
        }
        if (preg_match('#^https://[^/?\#]+$#i', $base) !== 1) {
            return null;
        }

        $file = base_path('httpdocs' . $path);
        $size = is_file($file) ? PictureSize::of($file) : false;
        if ($size === false || (int) $size[0] <= 0 || (int) $size[1] <= 0) {
            return null;
        }

        $ratio = $size[0] / $size[1];
        $height = self::LOGO_MAX_HEIGHT;
        $width = (int) round($height * $ratio);
        if ($width > self::LOGO_MAX_WIDTH) {
            $width = self::LOGO_MAX_WIDTH;
            $height = max(1, (int) round($width / $ratio));
        }
        $width = max(1, $width);

        return [
            'src' => $base . $path,
            'width' => $width,
            'height' => $height,
            'light' => \App\Support\LogoShape::tone($path) === 'light',
        ];
    }

    /**
     * A strip above the coloured header holding the logo. White, so a logo
     * drawn for a light background reads as it does on the website; a mostly
     * white logo sits on the community's colour instead. With images blocked
     * the mail app shows the alt text — the community's name — in the same
     * strip, and the name stays under the title either way.
     *
     * @param array{src: string, width: int, height: int, light: bool}|null $logo
     */
    private static function renderLogoRow(?array $logo, string $safeTenantName, array $theme): string
    {
        if ($logo === null) {
            return '';
        }

        $src = self::esc($logo['src']);
        $width = (int) $logo['width'];
        $height = (int) $logo['height'];
        $stripBg = $logo['light'] ? (string) $theme['button'] : '#ffffff';
        $altColour = $logo['light'] ? '#ffffff' : '#111827';

        return <<<HTML
                    <!-- Community logo -->
                    <tr>
                        <td bgcolor="{$stripBg}" style="padding: 24px 40px 20px; text-align: center; background-color: {$stripBg};" class="email-logo">
                            <img src="{$src}" width="{$width}" height="{$height}" alt="{$safeTenantName}" style="display: inline-block; width: {$width}px; height: {$height}px; max-width: 100%; border: 0; outline: none; text-decoration: none; font-size: 18px; font-weight: 700; color: {$altColour};">
                        </td>
                    </tr>

HTML;
    }

    // =========================================================================
    // BLOCK RENDERERS
    // =========================================================================

    private function renderBlock(array $block, array $theme): string
    {
        return match ($block['type']) {
            'greeting'   => $this->renderGreeting($block),
            'paragraph'  => $this->renderParagraph($block),
            'infoCard'   => $this->renderInfoCard($block, $theme),
            'statCards'  => $this->renderStatCards($block, $theme),
            'bulletList' => $this->renderBulletList($block, $theme),
            'blockquote' => $this->renderBlockquote($block, $theme),
            'highlight'  => $this->renderHighlight($block, $theme),
            'button'     => $this->renderButton($block, $theme),
            'divider'    => $this->renderDivider(),
            'badges'     => $this->renderBadges($block),
            default      => '',
        };
    }

    private function renderGreeting(array $block): string
    {
        $greeting = isset($block['line'])
            ? self::sanitizeFormattedText((string) $block['line'])
            : __('emails.common.greeting', ['name' => self::esc($block['name'])]);
        return <<<HTML
                            <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
                                <tr>
                                    <td style="padding: 32px 40px 8px;" class="mobile-padding">
                                        <p style="margin: 0; font-size: 18px; font-weight: 600; color: #111827; line-height: 1.5;" class="text-dark">{$greeting}</p>
                                    </td>
                                </tr>
                            </table>
HTML;
    }

    private function renderParagraph(array $block): string
    {
        $text = self::sanitizeFormattedText($block['text']);
        return <<<HTML
                            <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
                                <tr>
                                    <td style="padding: 8px 40px;" class="mobile-padding">
                                        <p style="margin: 0; font-size: 16px; color: #374151; line-height: 1.7;" class="text-dark">{$text}</p>
                                    </td>
                                </tr>
                            </table>
HTML;
    }

    private function renderInfoCard(array $block, array $theme): string
    {
        $rows = $block['rows'];
        $heading = $block['heading'] ?? null;

        $headingHtml = '';
        if ($heading) {
            $safeHeading = self::esc($heading);
            $headingHtml = '<p style="margin: 0 0 12px; font-size: 13px; font-weight: 700; color: ' . $theme['primaryDark'] . '; text-transform: uppercase; letter-spacing: 0.8px;">' . $safeHeading . '</p>';
        }

        $rowsHtml = '';
        $isFirst = true;
        foreach ($rows as $label => $value) {
            $safeLabel = self::esc($label);
            $safeValue = self::esc($value);
            $borderTop = $isFirst ? '' : 'border-top: 1px solid ' . $theme['accentBorder'] . ';';
            // No dark-mode classes here: the card keeps its pale tint in dark
            // mode, so its text must stay dark (DarkModeEmailReadabilityTest).
            $rowsHtml .= <<<ROW
                                                    <tr>
                                                        <td style="padding: 10px 16px; {$borderTop} font-size: 13px; font-weight: 600; color: #4b5563; white-space: nowrap; vertical-align: top;">{$safeLabel}</td>
                                                        <td style="padding: 10px 16px; {$borderTop} font-size: 15px; font-weight: 600; color: #111827;">{$safeValue}</td>
                                                    </tr>
ROW;
            $isFirst = false;
        }

        return <<<HTML
                            <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
                                <tr>
                                    <td style="padding: 12px 40px;" class="mobile-padding">
                                        <div style="background: {$theme['accentBg']}; border: 1px solid {$theme['accentBorder']}; border-radius: 12px; padding: 20px; border-left: 4px solid {$theme['primary']};">
                                            {$headingHtml}
                                            <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="border-collapse: collapse;">
                                                {$rowsHtml}
                                            </table>
                                        </div>
                                    </td>
                                </tr>
                            </table>
HTML;
    }

    private function renderStatCards(array $block, array $theme): string
    {
        $stats = $block['stats'];
        $count = count($stats);
        if ($count === 0) {
            return '';
        }

        // Calculate widths — up to 4 columns side by side
        $colCount = min($count, 4);
        $widthPct = intval(100 / $colCount);

        $cardsHtml = '';
        foreach ($stats as $stat) {
            $value = self::esc($stat['value'] ?? '0');
            $label = self::esc($stat['label'] ?? '');
            // Escaped like value/label beside it (F-322): callers pass an emoji,
            // which esc() leaves unchanged.
            $icon = self::esc((string) ($stat['icon'] ?? ''));
            $iconHtml = $icon !== '' ? '<div style="font-size: 24px; margin-bottom: 4px;">' . $icon . '</div>' : '';

            $cardsHtml .= <<<CARD
                                            <td width="{$widthPct}%" style="padding: 4px; vertical-align: top;" class="stack-column">
                                                <div style="background: {$theme['accentBg']}; border: 1px solid {$theme['accentBorder']}; border-radius: 12px; padding: 16px; text-align: center;">
                                                    {$iconHtml}
                                                    <div style="font-size: 28px; font-weight: 800; color: {$theme['primary']}; line-height: 1.2;">{$value}</div>
                                                    <div style="font-size: 12px; font-weight: 600; color: #4b5563; margin-top: 4px; text-transform: uppercase; letter-spacing: 0.5px;">{$label}</div>
                                                </div>
                                            </td>
CARD;
        }

        return <<<HTML
                            <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
                                <tr>
                                    <td style="padding: 12px 36px;" class="mobile-padding">
                                        <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
                                            <tr>
                                                {$cardsHtml}
                                            </tr>
                                        </table>
                                    </td>
                                </tr>
                            </table>
HTML;
    }

    private function renderBulletList(array $block, array $theme): string
    {
        $items = $block['items'];
        $heading = $block['heading'] ?? null;

        $headingHtml = '';
        if ($heading) {
            $safeHeading = self::esc($heading);
            $headingHtml = '<p style="margin: 0 0 10px; font-size: 15px; font-weight: 700; color: #111827;" class="text-dark">' . $safeHeading . '</p>';
        }

        $listHtml = '';
        foreach ($items as $item) {
            $safeItem = self::sanitizeFormattedText((string) $item);
            $listHtml .= <<<LI
                                                <tr>
                                                    <td style="padding: 4px 0; vertical-align: top; width: 24px;">
                                                        <div style="width: 8px; height: 8px; background: {$theme['primary']}; border-radius: 50%; margin-top: 7px;"></div>
                                                    </td>
                                                    <td style="padding: 4px 0; font-size: 15px; color: #374151; line-height: 1.6;" class="text-dark">{$safeItem}</td>
                                                </tr>
LI;
        }

        return <<<HTML
                            <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
                                <tr>
                                    <td style="padding: 8px 40px;" class="mobile-padding">
                                        {$headingHtml}
                                        <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
                                            {$listHtml}
                                        </table>
                                    </td>
                                </tr>
                            </table>
HTML;
    }

    private function renderBlockquote(array $block, array $theme): string
    {
        $text = self::esc($block['text']);
        $attribution = $block['attribution'] ?? null;

        $attrHtml = '';
        if ($attribution) {
            $safeAttr = self::esc($attribution);
            $attrHtml = '<p style="margin: 8px 0 0; font-size: 13px; color: #6b7280; text-align: right;">— ' . $safeAttr . '</p>';
        }

        return <<<HTML
                            <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
                                <tr>
                                    <td style="padding: 8px 40px;" class="mobile-padding">
                                        <div style="background: #f9fafb; border-left: 4px solid {$theme['primary']}; border-radius: 0 8px 8px 0; padding: 16px 20px;">
                                            <p style="margin: 0; font-size: 15px; color: #374151; font-style: italic; line-height: 1.7;">&ldquo;{$text}&rdquo;</p>
                                            {$attrHtml}
                                        </div>
                                    </td>
                                </tr>
                            </table>
HTML;
    }

    private function renderHighlight(array $block, array $theme): string
    {
        $text = self::sanitizeFormattedText($block['text']);
        $icon = self::sanitizeFormattedText((string) ($block['icon'] ?? ''));
        $iconHtml = $icon ? '<span style="font-size: 20px; margin-right: 8px; vertical-align: middle;">' . $icon . '</span>' : '';

        return <<<HTML
                            <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
                                <tr>
                                    <td style="padding: 12px 40px;" class="mobile-padding">
                                        <div style="background: {$theme['accentBg']}; border: 1px solid {$theme['accentBorder']}; border-radius: 12px; padding: 16px 20px;">
                                            <p style="margin: 0; font-size: 15px; color: {$theme['primaryDark']}; font-weight: 600; line-height: 1.6;">{$iconHtml}{$text}</p>
                                        </div>
                                    </td>
                                </tr>
                            </table>
HTML;
    }

    private function renderButton(array $block, array $theme): string
    {
        $text = self::esc($block['text']);
        $url = self::sanitizeButtonUrl((string) ($block['url'] ?? ''));
        $fallbackText = __('emails.common.button_fallback_short');
        // Solid colour first: clients that strip the gradient must still paint a
        // background behind the white label. See App\Core\EmailBackground.
        $buttonBg = EmailBackground::gradient((string) $theme['gradient']);
        $buttonBgColor = $theme['button'];

        // The plain link under the button is not small print: some mail apps hide
        // or disable the styled button, and then it is the only way through.
        // Members reported message emails "with no link" while every one sent had
        // the button — the link beneath was 11px light grey. Pinned by
        // EmailTemplateBuilderTest::testButtonFallbackLinkIsReadable.
        return <<<HTML
                            <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
                                <tr>
                                    <td style="padding: 24px 40px 8px; text-align: center;" class="mobile-padding">
                                        <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin: 0 auto;">
                                            <tr>
                                                <td bgcolor="{$buttonBgColor}" style="border-radius: 10px; {$buttonBg}" class="button-primary">
                                                    <a href="{$url}" style="display: inline-block; padding: 16px 36px; font-size: 16px; font-weight: 700; color: #ffffff; text-decoration: none; border-radius: 10px; letter-spacing: 0.3px;">{$text}</a>
                                                </td>
                                            </tr>
                                        </table>
                                    </td>
                                </tr>
                            </table>
                            <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
                                <tr>
                                    <td style="padding: 8px 40px 16px; text-align: center;" class="mobile-padding">
                                        <p style="margin: 0; font-size: 14px; color: #4b5563; line-height: 1.6;" class="text-dark">
                                            {$fallbackText}<br>
                                            <a href="{$url}" style="color: {$theme['primary']}; word-break: break-all; font-size: 14px; font-weight: 600; text-decoration: underline;">{$url}</a>
                                        </p>
                                    </td>
                                </tr>
                            </table>
HTML;
    }

    private function renderDivider(): string
    {
        return <<<HTML
                            <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
                                <tr>
                                    <td style="padding: 8px 40px;" class="mobile-padding">
                                        <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 0;">
                                    </td>
                                </tr>
                            </table>
HTML;
    }

    private function renderBadges(array $block): string
    {
        $badgesHtml = '';
        foreach ($block['badges'] as $badge) {
            $text = self::esc($badge['text']);
            // The colour lands inside a style attribute, so only a six-digit hex
            // value is accepted (F-322).
            $color = strtolower((string) ($badge['color'] ?? ''));
            if (preg_match('/^#[0-9a-f]{6}$/', $color) !== 1) {
                $color = '#6366f1';
            }
            // A solid pale pill with the colour deepened until it reads at
            // 4.5:1 on it. It was a see-through tint (`#rrggbb1a`), so in dark
            // mode the dark card showed through and dark badge colours vanished;
            // some mail apps also ignore eight-digit hex.
            $pillBg = EmailPalette::mix($color, '#ffffff', 0.88);
            $pillBorder = EmailPalette::mix($color, '#ffffff', 0.6);
            $pillText = EmailPalette::ensureContrast($color, $pillBg, 4.5, '#000000');
            $badgesHtml .= '<span style="display: inline-block; padding: 5px 14px; margin: 3px 4px; background-color: ' . $pillBg . '; color: ' . $pillText . '; font-size: 13px; font-weight: 700; border-radius: 20px; border: 1px solid ' . $pillBorder . ';">' . $text . '</span>';
        }

        return <<<HTML
                            <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
                                <tr>
                                    <td style="padding: 8px 40px; text-align: center;" class="mobile-padding">
                                        {$badgesHtml}
                                    </td>
                                </tr>
                            </table>
HTML;
    }

    // =========================================================================
    // FULL EMAIL WRAPPER
    // =========================================================================

    private function renderWrapper(string $title, string $previewText, string $tenantName, array $theme, string $contentHtml, string $settingsUrl, string $year, string $logoRow = ''): string
    {
        $bgColor = '#f3f4f6';
        $mutedColor = '#6b7280';

        // Solid colour first: the header title is white, so a client that strips
        // the gradient must still get a background. See App\Core\EmailBackground.
        $headerBg = EmailBackground::gradient((string) $theme['gradient']);
        $headerBgColor = $theme['button'];

        // Links in running text sit on the content card, which dark mode turns
        // #374151: lighten the link colour just enough to read there.
        $darkCard = '#374151';
        $linkOnDark = EmailPalette::ensureContrast((string) $theme['primary'], $darkCard, 4.5, '#ffffff');

        // Translated footer strings
        $allRightsReserved = __('emails.footer.all_rights_reserved');
        $memberNotice = $this->footerNotice ?? __('emails.footer.member_notice', ['community' => $tenantName]);
        $managePreferences = __('emails.footer.manage_preferences');

        return <<<HTML
<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="X-UA-Compatible" content="IE=edge">
    <meta name="x-apple-disable-message-reformatting">
    <meta name="format-detection" content="telephone=no,address=no,email=no,date=no,url=no">
    <title>{$title}</title>
    <!--[if mso]>
    <noscript>
        <xml>
            <o:OfficeDocumentSettings>
                <o:PixelsPerInch>96</o:PixelsPerInch>
            </o:OfficeDocumentSettings>
        </xml>
    </noscript>
    <![endif]-->
    <style type="text/css">
        /* Reset */
        body, table, td, p, a, li, blockquote { -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
        table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
        img { -ms-interpolation-mode: bicubic; border: 0; height: auto; line-height: 100%; outline: none; text-decoration: none; }
        body { height: 100% !important; margin: 0 !important; padding: 0 !important; width: 100% !important; background-color: {$bgColor}; }

        /* Typography */
        body, table, td, a { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; }

        /* Links */
        a { color: {$theme['primary']}; text-decoration: underline; }
        a:hover { color: {$theme['primaryDark']}; }

        /* Button hover */
        .button-primary:hover { opacity: 0.9 !important; }

        /* Responsive */
        @media screen and (max-width: 620px) {
            .email-container { width: 100% !important; max-width: 100% !important; }
            .fluid { width: 100% !important; max-width: 100% !important; height: auto !important; }
            .stack-column { display: block !important; width: 100% !important; max-width: 100% !important; }
            .center-on-narrow { text-align: center !important; display: block !important; margin-left: auto !important; margin-right: auto !important; float: none !important; }
            table.center-on-narrow { display: inline-block !important; }
            .hide-mobile { display: none !important; }
            .mobile-padding { padding-left: 20px !important; padding-right: 20px !important; }
        }

        /* Dark mode. Only text sitting straight on the content card carries
           .text-dark; the pale panels (cards, quotes, highlights, badges) keep
           their light look and dark text. Pinned by DarkModeEmailReadabilityTest. */
        @media (prefers-color-scheme: dark) {
            .email-bg { background-color: #1f2937 !important; }
            .email-container-inner { background-color: {$darkCard} !important; }
            .text-dark { color: #f3f4f6 !important; }
            .text-dark a { color: {$linkOnDark} !important; }
        }
    </style>
</head>
<body style="margin: 0; padding: 0; background-color: {$bgColor};">

    <!-- Preview text -->
    <div style="display: none; max-height: 0; overflow: hidden; mso-hide: all;">
        {$previewText}
        &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847; &#847;
    </div>

    <!-- Wrapper -->
    <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="background-color: {$bgColor};" class="email-bg">
        <tr>
            <td style="padding: 40px 10px;">

                <!-- Container -->
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="600" align="center" class="email-container" style="margin: auto; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -2px rgba(0, 0, 0, 0.1);">

{$logoRow}                    <!-- Header -->
                    <tr>
                        <td bgcolor="{$headerBgColor}" style="padding: 32px 40px; text-align: center; {$headerBg}">
                            <h1 style="margin: 0; font-size: 26px; font-weight: 800; color: #ffffff; letter-spacing: -0.5px; line-height: 1.3;">{$title}</h1>
                            <p style="margin: 8px 0 0; font-size: 14px; font-weight: 500; color: #ffffff;">{$tenantName}</p>
                        </td>
                    </tr>

                    <!-- Content -->
                    <tr>
                        <td style="background-color: #ffffff; padding: 0;" class="email-container-inner">
{$contentHtml}
                        </td>
                    </tr>

                    <!-- Footer -->
                    <tr>
                        <td style="background-color: #f9fafb; padding: 28px 40px; border-top: 1px solid #e5e7eb;">
                            <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
                                <tr>
                                    <td style="text-align: center; padding-bottom: 12px;">
                                        <p style="margin: 0; font-size: 14px; color: {$mutedColor};">
                                            &copy; {$year} {$tenantName}. {$allRightsReserved}
                                        </p>
                                    </td>
                                </tr>
                                <tr>
                                    <td style="text-align: center; padding-bottom: 12px;">
                                        <p style="margin: 0; font-size: 13px; color: {$mutedColor}; line-height: 1.6;">
                                            {$memberNotice}
                                        </p>
                                    </td>
                                </tr>
                                <tr>
                                    <td style="text-align: center;">
                                        <a href="{$settingsUrl}" style="color: {$mutedColor}; text-decoration: underline; font-size: 13px;">{$managePreferences}</a>
                                    </td>
                                </tr>
                            </table>
                        </td>
                    </tr>

                </table>

            </td>
        </tr>
    </table>

</body>
</html>
HTML;
    }

    // =========================================================================
    // HELPERS
    // =========================================================================

    /** HTML-escape a string for safe output */
    private static function esc(string $text): string
    {
        return htmlspecialchars($text, ENT_QUOTES, 'UTF-8');
    }

    /** Tags kept in paragraph, highlight and bullet-list text. */
    private const FORMATTING_TAGS = ['strong', 'b', 'em', 'i', 'u', 'br', 'p', 'span', 'small', 'code', 'a'];

    /** One well-formed start or end tag, anchored at the offset being examined. */
    private const TAG_PATTERN = '/\G<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[a-zA-Z_:][-a-zA-Z0-9_:.]*(?:\s*=\s*(?:"[^"<>]*"|\'[^\'<>]*\'|[^\s"\'=<>`]+))?)*)\s*\/?>/';

    /**
     * Keep simple formatting markup and turn everything else into text.
     *
     * F-038 (E-024): paragraph(), highlight() and bulletList() used to emit
     * their text verbatim and left escaping to each caller. Several callers
     * passed member-chosen text — display names above all — straight in, so any
     * member could put a working link to any site into an email the platform
     * itself sent to another member (a like was enough). Rather than trust
     * 275+ call sites, the builder now enforces the rule itself:
     *
     *  - only FORMATTING_TAGS survive, rebuilt with no attributes except a
     *    parenthesis-free `style` and, on <a>, an href that points back to the
     *    community's own site (the one link our own copy uses);
     *  - every other `<` becomes `&lt;`, so a rejected tag shows as harmless
     *    text and no markup can appear that this method did not write;
     *  - text between tags is passed through, so callers that already escape
     *    user data are unaffected (entities are never double-encoded).
     *
     * EmailTemplateBuilderFormattingTest pins both directions.
     */
    private static function sanitizeFormattedText(string $html): string
    {
        if (strpos($html, '<') === false) {
            return $html;
        }

        $out = '';
        $pos = 0;
        $openLinks = 0;
        while (($lt = strpos($html, '<', $pos)) !== false) {
            $out .= substr($html, $pos, $lt - $pos);
            $rebuilt = null;
            if (preg_match(self::TAG_PATTERN, $html, $m, 0, $lt) === 1) {
                $rebuilt = self::rebuildFormattingTag(strtolower($m[2]), $m[1] === '/', $m[3], $openLinks);
            }
            if ($rebuilt === null) {
                $out .= '&lt;';
                $pos = $lt + 1;
                continue;
            }
            $out .= $rebuilt;
            $pos = $lt + strlen($m[0]);
        }

        return $out . substr($html, $pos);
    }

    /** Rebuild an allowed tag from scratch, or return null to show it as text. */
    private static function rebuildFormattingTag(string $tag, bool $closing, string $attributes, int &$openLinks): ?string
    {
        if (!in_array($tag, self::FORMATTING_TAGS, true)) {
            return null;
        }
        if ($closing) {
            if ($tag === 'br') {
                return null;
            }
            if ($tag === 'a') {
                if ($openLinks === 0) {
                    return null;
                }
                $openLinks--;
            }
            return '</' . $tag . '>';
        }
        if ($tag === 'br') {
            return '<br>';
        }

        $kept = [];
        preg_match_all('/([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\s"\'=<>`]+)))?/', $attributes, $pairs, PREG_SET_ORDER);
        foreach ($pairs as $pair) {
            $name = strtolower($pair[1]);
            $value = html_entity_decode(($pair[2] ?? '') . ($pair[3] ?? '') . ($pair[4] ?? ''), ENT_QUOTES | ENT_HTML5, 'UTF-8');
            if ($name === 'style' && self::isPlainInlineStyle($value)) {
                $kept['style'] = $value;
            } elseif ($name === 'href' && $tag === 'a' && self::isOwnCommunityUrl($value)) {
                $kept['href'] = $value;
            }
        }

        if ($tag === 'a') {
            if (!isset($kept['href'])) {
                return null;
            }
            $openLinks++;
        }

        $html = '<' . $tag;
        foreach ($kept as $name => $value) {
            $html .= ' ' . $name . '="' . self::esc($value) . '"';
        }
        return $html . '>';
    }

    /** `prop: value; prop: value` with no parentheses, so no url() or expression(). */
    private static function isPlainInlineStyle(string $style): bool
    {
        return (bool) preg_match('/^\s*[a-zA-Z-]+\s*:\s*[#a-zA-Z0-9 .,%\-]+(?:\s*;\s*[a-zA-Z-]+\s*:\s*[#a-zA-Z0-9 .,%\-]+)*\s*;?\s*$/', $style);
    }

    /** True for an absolute http(s) link into the current community's own site. */
    private static function isOwnCommunityUrl(string $url): bool
    {
        try {
            $base = rtrim((string) TenantContext::getFrontendUrl(), '/');
        } catch (\Throwable $e) {
            return false;
        }
        if ($base === '' || !preg_match('#^https?://[^/?\#]+$#i', $base)) {
            return false;
        }
        $url = trim($url);
        if (strcasecmp($url, $base) === 0) {
            return true;
        }
        return strncasecmp($url, $base, strlen($base)) === 0
            && in_array(substr($url, strlen($base), 1), ['/', '?', '#'], true);
    }

    /**
     * Sanitize a button URL — allows http/https/mailto and relative paths only.
     * Prevents javascript:/data:/vbscript: injection via href attributes.
     */
    private static function sanitizeButtonUrl(string $url): string
    {
        $url = trim($url);
        if ($url === '') {
            return '';
        }
        if ($url[0] === '/' || $url[0] === '#') {
            return htmlspecialchars($url, ENT_QUOTES, 'UTF-8');
        }
        $scheme = strtolower((string) parse_url($url, PHP_URL_SCHEME));
        if (!in_array($scheme, ['http', 'https', 'mailto'], true)) {
            return '';
        }
        return htmlspecialchars($url, ENT_QUOTES, 'UTF-8');
    }

    /**
     * Build a full tenant-scoped frontend URL.
     *
     * @param string $path  Relative path, e.g. '/wallet' or '/events/42'
     * @return string       Full URL, e.g. 'https://app.project-nexus.ie/hour-timebank/wallet'
     */
    public static function tenantUrl(string $path): string
    {
        try {
            $frontendUrl = TenantContext::getFrontendUrl();
            $basePath = TenantContext::getSlugPrefix();
            return $frontendUrl . $basePath . $path;
        } catch (\Throwable $e) {
            return '#';
        }
    }
}
