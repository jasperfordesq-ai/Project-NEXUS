<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Unit\I18n;

use App\Models\ActivityLog;
use FilesystemIterator;
use PhpParser\Node;
use PhpParser\Node\Expr;
use PhpParser\NodeFinder;
use PhpParser\NodeTraverser;
use PhpParser\NodeVisitor\NameResolver;
use PhpParser\NodeVisitor\ParentConnectingVisitor;
use PhpParser\ParserFactory;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use RecursiveDirectoryIterator;
use RecursiveIteratorIterator;
use ReflectionClassConstant;
use ReflectionException;

/**
 * Every action the server writes to `activity_log` has an English label on the
 * admin activity log page.
 *
 * ActivityLog.tsx looks an action up under `system.action` in admin_system.json
 * and shows "Unknown action" when there is nothing there. Nothing joined the
 * two, so by 24 December 2026 sixty-five actions had no label, among them
 * closing a poll and changing a member's email address.
 *
 * The code is read, not run. Each write to the table is found, and its action is
 * followed back to the text it can be. A write whose action cannot be followed
 * fails too, because it could be recording anything. Not seen: a write through a
 * model relation, and one in a file that names neither the table nor the model.
 *
 * Only English is checked here: `npm run check:i18n:drift` holds the other ten
 * languages to the same keys.
 */
final class ActivityLogActionLabelsTest extends TestCase
{
    /**
     * Shown as "Unknown action" on purpose. They belong to the caring community,
     * an unfinished feature that no screen may name yet.
     *
     * @var list<string>
     */
    private const DELIBERATELY_WITHOUT_A_LABEL = [
        'caring_caregiver_link_approved',
        'caring_caregiver_link_rejected',
        'caring_paper_onboarding_confirmed',
        'caring_paper_onboarding_uploaded',
        'caring_pilot_launched',
        'coordinator_assisted_onboarding',
    ];

    /** Calls that always store an action. */
    private const WRITES = [
        'create', 'createMany', 'createQuietly', 'firstOrCreate', 'forceCreate', 'insert', 'insertGetId',
        'insertOrIgnore', 'insertUsing', 'updateOrCreate', 'updateOrInsert', 'upsert',
    ];

    /** Used by the samples below. */
    private const SAMPLE_ACTION = 'sample_action';
    private const SAMPLE_TABLE = 'activity_log';

    public function test_every_recorded_action_has_an_english_label(): void
    {
        $file = self::root() . '/react-frontend/public/locales/en/admin_system.json';
        $labels = json_decode((string) file_get_contents($file), true, flags: JSON_THROW_ON_ERROR)['system']['action'];

        $missing = [];
        foreach (self::recordedByTheApp()['actions'] as $action => $place) {
            // The key ActivityLog.tsx looks up: "." and ":" are separators to i18next.
            $label = $labels[str_replace(['.', ':'], '_', $action)] ?? '';
            if ($label === '' && !in_array($action, self::DELIBERATELY_WITHOUT_A_LABEL, true)) {
                $missing[] = "$action ($place)";
            }
        }

        self::assertSame([], $missing, 'The admin activity log shows "Unknown action" for these. Add each one under '
            . 'system.action in admin_system.json, in all eleven languages, with any "." or ":" written as "_".');
    }

    public function test_every_write_to_the_log_can_be_followed(): void
    {
        $recorded = self::recordedByTheApp();

        self::assertSame([], $recorded['unreadable'], 'The action written here cannot be worked out from the code, so '
            . 'nothing can check that it has a label. Name it with text or a constant, or teach this test to follow it.');
        self::assertGreaterThan(100, count($recorded['actions']), 'The scan no longer finds the writes it is meant to read.');
    }

    public function test_the_deliberate_exceptions_are_still_recorded(): void
    {
        $gone = array_diff(self::DELIBERATELY_WITHOUT_A_LABEL, array_keys(self::recordedByTheApp()['actions']));

        self::assertSame([], array_values($gone), 'No code records these any more. Take them off the list.');
    }

    /** @param list<string> $expected */
    #[DataProvider('waysToNameAnAction')]
    public function test_an_action_is_found_however_it_is_named(string $class, array $expected): void
    {
        $found = self::recordedBy($class);

        self::assertSame($expected, array_keys($found['actions']));
        self::assertSame([], $found['unreadable']);
    }

    /** @return iterable<string, array{string, list<string>}> */
    public static function waysToNameAnAction(): iterable
    {
        yield 'log()' => [self::method("ActivityLog::log(1, 'a');"), ['a']];
        yield 'a named argument' => [self::method("ActivityLog::log(action: 'a', userId: 1);"), ['a']];
        yield 'the model' => [self::method("ActivityLog::create(['user_id' => 1, 'action' => 'a']);"), ['a']];
        yield 'the table' => [self::method("DB::table('activity_log')->insert(['action' => 'a']);"), ['a']];
        yield 'the table by a constant' => [self::method('DB::table(\\' . self::class . "::SAMPLE_TABLE)->insert(['action' => 'a']);"), ['a']];
        yield 'a query kept first' => [self::method("\$q = DB::table('activity_log'); \$q->insert(['action' => 'a']);"), ['a']];
        yield 'several rows' => [self::method("DB::table('activity_log')->insert([['action' => 'a'], ['action' => 'b']]);"), ['a', 'b']];
        yield 'one of two' => [self::method("ActivityLog::log(1, \$x ? 'a' : 'b');"), ['a', 'b']];
        yield 'a match' => [self::method("ActivityLog::log(1, match (\$x) { 1 => 'a', 2 => 'b', default => throw new \LogicException() });"), ['a', 'b']];
        yield 'a constant' => [self::method('ActivityLog::log(1, \\' . self::class . '::SAMPLE_ACTION);'), [self::SAMPLE_ACTION]];
        yield 'a variable' => [self::method("\$a = 'a'; DB::transaction(function () use (\$a) { ActivityLog::log(1, \$a); });"), ['a']];
        yield 'built from parts' => [self::method("\$k = \$x ? 'b' : 'c'; ActivityLog::log(1, \"a_{\$k}\" . '_d');"), ['a_b_d', 'a_c_d']];
        yield 'a private helper that may change it' => [
            self::method("\$this->record('a'); \$this->record('b');")
                . "private function record(string \$action) { if (\$this->late) { \$action = 'c'; } ActivityLog::log(1, \$action); }",
            ['c', 'a', 'b'],
        ];
    }

    #[DataProvider('writesThatCannotBeFollowed')]
    public function test_a_write_that_cannot_be_followed_is_reported(string $class): void
    {
        self::assertCount(1, self::recordedBy($class)['unreadable']);
    }

    /** @return iterable<string, array{string}> */
    public static function writesThatCannotBeFollowed(): iterable
    {
        yield 'a name from outside' => [self::method('ActivityLog::log(1, $x);')];
        yield 'a name added to' => [self::method("\$a = 'a'; \$a .= \$x; ActivityLog::log(1, \$a);")];
        yield 'rows built elsewhere' => [self::method("DB::table('activity_log')->insert(\$x);")];
        yield 'a model filled in later' => [self::method("\$row = new ActivityLog(); \$row->action = 'a'; \$row->save();")];
        yield 'raw SQL' => [self::method("DB::insert('INSERT INTO activity_log (action) VALUES (?)', [\$x]);")];
    }

    private static function method(string $body): string
    {
        return "public function sample(\$x) { $body }";
    }

    private static function root(): string
    {
        return dirname(__DIR__, 4);
    }

    /** @return array{actions: array<string, string>, unreadable: list<string>} each action with one place that writes it */
    private static function recordedByTheApp(): array
    {
        static $recorded = null;
        if ($recorded !== null) {
            return $recorded;
        }

        $recorded = ['actions' => [], 'unreadable' => []];
        foreach (['app', 'routes'] as $folder) {
            $files = new RecursiveIteratorIterator(new RecursiveDirectoryIterator(self::root() . "/$folder", FilesystemIterator::SKIP_DOTS));
            foreach ($files as $file) {
                $path = str_replace('\\', '/', substr($file->getPathname(), strlen(self::root()) + 1));
                // The model's own log() writes whatever it is given: its callers are read instead.
                if ($file->getExtension() !== 'php' || $path === 'app/Models/ActivityLog.php') {
                    continue;
                }
                $found = self::recordedIn((string) file_get_contents($file->getPathname()));
                foreach ($found['actions'] as $action => $line) {
                    $recorded['actions'][$action] ??= "$path:$line";
                }
                foreach ($found['unreadable'] as $line) {
                    $recorded['unreadable'][] = "$path:$line";
                }
            }
        }

        return $recorded;
    }

    /** @return array{actions: array<string, int>, unreadable: list<int>} */
    private static function recordedBy(string $class): array
    {
        return self::recordedIn('<?php namespace App\Samples; use App\Models\ActivityLog; use Illuminate\Support\Facades\DB; '
            . "class Sample { $class }");
    }

    /** @return array{actions: array<string, int>, unreadable: list<int>} line numbers */
    private static function recordedIn(string $code): array
    {
        $recorded = ['actions' => [], 'unreadable' => []];
        if (!str_contains($code, 'activity_log') && !str_contains($code, 'ActivityLog')) {
            return $recorded;
        }
        if (preg_match('/INSERT\s+(IGNORE\s+)?INTO\s+`?activity_log\b/i', $code, $match, PREG_OFFSET_CAPTURE) === 1) {
            $recorded['unreadable'][] = substr_count($code, "\n", 0, $match[0][1]) + 1;
        }

        $tree = (new ParserFactory())->createForNewestSupportedVersion()->parse($code) ?? [];
        $tree = (new NodeTraverser(new NameResolver(), new ParentConnectingVisitor()))->traverse($tree);
        foreach ((new NodeFinder())->findInstanceOf($tree, Expr\CallLike::class) as $call) {
            foreach (self::actionsWrittenBy($call) as $action) {
                $texts = self::texts($action);
                if ($texts === null) {
                    $recorded['unreadable'][] = $call->getStartLine();
                }
                foreach ($texts ?? [] as $text) {
                    $recorded['actions'][$text] ??= $call->getStartLine();
                }
            }
        }

        return $recorded;
    }

    /** @return list<Expr|null> the action of each row this call writes; null for a write that shows none */
    private static function actionsWrittenBy(Expr\CallLike $call): array
    {
        $name = $call instanceof Expr\New_ ? 'new' : ($call->name instanceof Node\Identifier ? $call->name->toString() : '');
        if ($name === 'log' && $call instanceof Expr\StaticCall && self::isTheModel($call->class)) {
            return [self::argument($call, 'action', 1)];
        }

        $rows = [];
        foreach ($call->getRawArgs() as $argument) {
            if ($argument instanceof Node\Arg && $argument->value instanceof Expr\Array_) {
                $rows[] = $argument->value;
                foreach ($argument->value->items as $item) {
                    $rows[] = $item->value;
                }
            }
        }
        $actions = [];
        foreach ($rows as $row) {
            foreach ($row instanceof Expr\Array_ ? $row->items : [] as $item) {
                if ($item->key instanceof Node\Scalar\String_ && $item->key->value === 'action') {
                    $actions[] = $item->value;
                }
            }
        }

        if ($actions === [] && ($name === 'new' || in_array($name, self::WRITES, true))) {
            $actions = [null];
        }

        return $actions !== [] && self::isAboutTheLog($call) ? $actions : [];
    }

    /** The model, or calls that name the table: `DB::table('activity_log')->…->insert()`. */
    private static function isAboutTheLog(Expr $value, int $depth = 0): bool
    {
        for ($link = $value; $link instanceof Expr\CallLike; $link = $link->var ?? null) {
            if (($link instanceof Expr\StaticCall || $link instanceof Expr\New_) && self::isTheModel($link->class)) {
                return true;
            }
            foreach ($link->getRawArgs() as $argument) {
                $table = $argument instanceof Node\Arg ? $argument->value : null;
                if (($table instanceof Node\Scalar\String_ || $table instanceof Expr\ClassConstFetch) && self::texts($table) === ['activity_log']) {
                    return true;
                }
            }
        }

        // $query->insert(…): what $query was given decides.
        foreach ($link instanceof Expr\Variable && $depth < 2 ? self::given($link) : [] as $given) {
            if ($given instanceof Expr && self::isAboutTheLog($given, $depth + 1)) {
                return true;
            }
        }

        return false;
    }

    private static function isTheModel(Node $class): bool
    {
        return $class instanceof Node\Name && $class->toString() === ActivityLog::class;
    }

    private static function argument(Expr\CallLike $call, string $name, int $position): ?Expr
    {
        foreach ($call->getRawArgs() as $index => $argument) {
            if ($argument instanceof Node\Arg && ($argument->name === null ? $index === $position : $argument->name->toString() === $name)) {
                return $argument->value;
            }
        }

        return null;
    }

    /** @return list<string>|null every text the code can give here; null when that cannot be told */
    private static function texts(?Node $node, int $depth = 0): ?array
    {
        return match (true) {
            $node === null, $depth > 6 => null,
            $node instanceof Expr\Throw_ => [],
            $node instanceof Node\Scalar\String_, $node instanceof Node\InterpolatedStringPart => [$node->value],
            $node instanceof Expr\Ternary => self::anyOf([$node->if ?? $node->cond, $node->else], $depth),
            $node instanceof Expr\BinaryOp\Coalesce => self::anyOf([$node->left, $node->right], $depth),
            $node instanceof Expr\Match_ => self::anyOf(array_column($node->arms, 'body'), $depth),
            $node instanceof Expr\BinaryOp\Concat => self::joined([$node->left, $node->right], $depth),
            $node instanceof Node\Scalar\InterpolatedString => self::joined($node->parts, $depth),
            $node instanceof Expr\ClassConstFetch => self::constant($node),
            $node instanceof Expr\Variable && is_string($node->name) => self::anyOf(self::given($node), $depth),
            default => null,
        };
    }

    /**
     * @param list<Node|null> $nodes
     * @return list<string>|null
     */
    private static function anyOf(array $nodes, int $depth): ?array
    {
        $all = [];
        foreach ($nodes as $node) {
            $texts = self::texts($node, $depth + 1);
            if ($texts === null) {
                return null;
            }
            array_push($all, ...$texts);
        }

        return $all;
    }

    /**
     * @param list<Node> $parts
     * @return list<string>|null
     */
    private static function joined(array $parts, int $depth): ?array
    {
        $all = [''];
        foreach ($parts as $part) {
            $endings = self::texts($part, $depth + 1);
            if ($endings === null) {
                return null;
            }
            $longer = [];
            foreach ($all as $start) {
                foreach ($endings as $ending) {
                    $longer[] = $start . $ending;
                }
            }
            $all = $longer;
        }

        return $all;
    }

    /** @return list<string>|null */
    private static function constant(Expr\ClassConstFetch $fetch): ?array
    {
        $class = $fetch->class instanceof Node\Name ? $fetch->class->toString() : '';
        if (in_array($class, ['self', 'static'], true)) {
            $class = (string) self::around($fetch, Node\Stmt\ClassLike::class)?->namespacedName;
        }
        try {
            $value = (new ReflectionClassConstant($class, (string) $fetch->name))->getValue();
        } catch (ReflectionException) {
            return null;
        }

        return is_string($value) ? [$value] : null;
    }

    /**
     * Everything the variable is given: what it is set to in its function and, for a
     * parameter, what the callers pass. A closure also sees what is set round it.
     *
     * @return list<Node|null> null for something that cannot be told
     */
    private static function given(Expr\Variable $variable): array
    {
        $isIt = static fn (Node $node): bool => $node instanceof Expr\Variable && $node->name === $variable->name;
        $function = $variable;
        while (($function = self::around($function, Node\FunctionLike::class)) !== null) {
            $given = [];
            $sets = static fn (Node $node): bool =>
                ($node instanceof Expr\Assign || $node instanceof Expr\AssignOp || $node instanceof Expr\AssignRef) && $isIt($node->var);
            foreach ((new NodeFinder())->find($function->getStmts() ?? [], $sets) as $set) {
                $given[] = $set instanceof Expr\Assign ? $set->expr : null;
            }
            foreach ($function->getParams() as $position => $parameter) {
                if ($isIt($parameter->var)) {
                    array_push($given, ...self::passed($function, $variable->name, $position));
                }
            }
            if ($given !== [] || !($function instanceof Expr\Closure || $function instanceof Expr\ArrowFunction)) {
                return $given === [] ? [null] : $given;
            }
        }

        return [null];
    }

    /** @return list<Expr|null> only told for a private method of a class: all its callers are in that class */
    private static function passed(Node\FunctionLike $method, string $name, int $position): array
    {
        $class = self::around($method, Node\Stmt\ClassLike::class);
        if (!$method instanceof Node\Stmt\ClassMethod || !$method->isPrivate() || $class instanceof Node\Stmt\Trait_) {
            return [null];
        }
        $calls = (new NodeFinder())->find($class->stmts, static fn (Node $node): bool =>
            ($node instanceof Expr\MethodCall || $node instanceof Expr\StaticCall)
            && $node->name instanceof Node\Identifier
            && $node->name->toLowerString() === $method->name->toLowerString());

        return $calls === [] ? [null] : array_map(static fn (Expr\CallLike $call): ?Expr => self::argument($call, $name, $position), $calls);
    }

    /**
     * @template T of Node
     * @param class-string<T> $type
     * @return T|null
     */
    private static function around(Node $node, string $type): ?Node
    {
        do {
            $node = $node->getAttribute('parent');
        } while ($node !== null && !$node instanceof $type);

        return $node;
    }
}
