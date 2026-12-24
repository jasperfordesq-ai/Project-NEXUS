<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Unit\Providers;

use App\Providers\AppServiceProvider;
use Illuminate\Filesystem\Filesystem;
use Illuminate\Translation\Translator;
use ReflectionMethod;
use Tests\Laravel\TestCase;

/** Every request loads the wording of all languages, so loading it must cost next to nothing. */
final class StoredWordingTest extends TestCase
{
    private string $folder;

    protected function setUp(): void
    {
        parent::setUp();
        $this->folder = sys_get_temp_dir() . '/stored-wording-' . bin2hex(random_bytes(6));
        mkdir($this->folder . '/bootstrap/cache', 0777, true);
        config(['app.test_translation_locales' => '*']);
    }

    protected function tearDown(): void
    {
        (new Filesystem())->deleteDirectory($this->folder);
        parent::tearDown();
    }

    public function test_every_phrase_in_every_language_reads_as_it_did_one_by_one(): void
    {
        $lines = (new ReflectionMethod(AppServiceProvider::class, 'buildJsonTranslationLines'))
            ->invoke($this->app->getProvider(AppServiceProvider::class), lang_path());
        $this->assertGreaterThan(90_000, array_sum(array_map('count', $lines)));
        $oneByOne = $this->translator();
        foreach ($lines as $locale => $phrases) {
            $oneByOne->addLines($phrases, $locale);
        }

        $real = lang_path();
        $first = $this->load($real);
        $second = $this->load($real);

        $this->assertSame($oneByOne->loaded(), $first->loaded(), 'when the stored copy is made');
        $this->assertSame($oneByOne->loaded(), $second->loaded(), 'when the stored copy is read');
        $this->assertSame(0, $first->linesAdded + $second->linesAdded, 'A request must not unpack the phrases one by one.');
    }

    public function test_a_changed_language_file_is_picked_up_outside_the_tests(): void
    {
        $this->write('en/emails.json', '{"hello": "Hello {{name}}", "nested": {"bye": "Bye"}}');
        $this->write('en/emails.php', "<?php return ['hello' => 'old', 'only_php' => 'From PHP'];");
        $this->app['env'] = 'production';

        $before = $this->load($this->folder . '/lang');
        $this->assertSame('Hello Ann', $before->get('emails.hello', ['name' => 'Ann']));
        $this->assertSame('Bye', $before->get('emails.nested.bye'));
        $this->assertSame('From PHP', $before->get('emails.only_php'));

        $this->write('en/emails.json', '{"hello": "Hi {{name}}"}', time() + 10);
        $this->assertSame('Hi Ann', $this->load($this->folder . '/lang')->get('emails.hello', ['name' => 'Ann']));

        $this->write('en/emails.json', '{"hello": "Hi {{name}}"}'); // No longer newer than the stored copy.
        $this->write('en/emails.php', "<?php return ['only_php' => 'Changed'];", time() + 20);
        $this->assertSame('Changed', $this->load($this->folder . '/lang')->get('emails.only_php'));
    }

    private function write(string $file, string $content, ?int $changedAt = null): void
    {
        $path = "{$this->folder}/lang/{$file}";
        @mkdir(dirname($path), 0777, true);
        file_put_contents($path, $content);
        touch($path, $changedAt ?? time() - 60);
    }

    /** What a new request's translator holds after the platform has started. */
    private function load(string $languages): object
    {
        $translator = $this->translator();
        $this->app->instance('translator', $translator);
        $this->app->setBasePath($this->folder);
        $this->app->useLangPath($languages);
        (new ReflectionMethod(AppServiceProvider::class, 'loadJsonTranslations'))
            ->invoke($this->app->getProvider(AppServiceProvider::class));

        return $translator;
    }

    private function translator(): object
    {
        return new class (app('translation.loader'), 'en') extends Translator {
            public int $linesAdded = 0;

            public function addLines(array $lines, $locale, $namespace = '*')
            {
                $this->linesAdded += count($lines);
                parent::addLines($lines, $locale, $namespace);
            }

            /** @return array<string, mixed> */
            public function loaded(): array
            {
                return $this->loaded;
            }
        };
    }
}
