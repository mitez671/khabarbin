<?php
declare(strict_types=1);

namespace Khabarbin;

final class NewsError extends \RuntimeException {}

final class Translator
{
    /** @var array<string,array<string,string>> */
    private array $words = [];

    private const CONTRACTIONS = [
        "don't" => 'do not', "doesn't" => 'does not', "didn't" => 'did not',
        "isn't" => 'is not', "aren't" => 'are not', "wasn't" => 'was not', "weren't" => 'were not',
        "hasn't" => 'has not', "haven't" => 'have not', "hadn't" => 'had not',
        "won't" => 'will not', "wouldn't" => 'would not', "can't" => 'cannot',
        "couldn't" => 'could not', "shouldn't" => 'should not', "mustn't" => 'must not',
        "they're" => 'they are', "it's" => 'it is', "he's" => 'he is', "she's" => 'she is',
        "we're" => 'we are', "they've" => 'they have', "we've" => 'we have',
    ];
    private const BASE_FORMS = [
        'announce' => ['اعلام کرد','اعلام می‌کند'], 'approve' => ['تصویب کرد','تصویب می‌کند'],
        'confirm' => ['تأیید کرد','تأیید می‌کند'], 'deny' => ['تکذیب کرد','تکذیب می‌کند'],
        'find' => ['یافت','می‌یابد'], 'launch' => ['راه‌اندازی کرد','راه‌اندازی می‌کند'],
        'release' => ['منتشر کرد','منتشر می‌کند'], 'report' => ['گزارش داد','گزارش می‌دهد'],
        'say' => ['گفت','می‌گوید'], 'support' => ['حمایت کرد','حمایت می‌کند'],
        'vote' => ['رأی داد','رأی می‌دهد'], 'win' => ['برد','می‌برد'],
        'sign' => ['امضا کرد','امضا می‌کند'], 'reject' => ['رد کرد','رد می‌کند'],
        'increase' => ['افزایش یافت','افزایش می‌یابد'], 'stop' => ['متوقف شد','متوقف می‌شود'],
    ];

    private const PLURAL_ACTORS = [
        'they','we','researchers','scientists','officials','authorities','reports','investors','voters','governments',
        'companies','leaders','people','players','workers','experts','police','teams','users','children','men','women',
        'negotiators','analysts','markets','shares','prices','rates','temperatures',
    ];

    public function __construct(string $directory)
    {
        $overrides = [];
        foreach (['wiktionary.tsv', 'news.tsv'] as $name) {
            $input = @fopen($directory . '/' . $name, 'r');
            if (!$input) {
                throw new NewsError('واژه‌نامهٔ فارسی روی سرور پیدا نشد.');
            }
            while (($line = fgets($input)) !== false) {
                if ($line[0] === '#') {
                    continue;
                }
                $entry = explode('|', rtrim($line, "\r\n"), 3);
                if (count($entry) !== 3 || $entry[0] === '') {
                    continue;
                }
                [$phrase, $translation, $kind] = $entry;
                if ($name === 'news.tsv' && !isset($overrides[$phrase])) {
                    $this->words[$phrase] = [];
                    $overrides[$phrase] = true;
                }
                $this->words[$phrase][$kind] = $translation;
            }
            fclose($input);
        }
    }

    public function translate(string $text): string
    {
        return $this->passage($text)['text'];
    }

    /** @return array{text:string,unknown:int,translated:int} */
    public function passage(string $text): array
    {
        $text = str_replace(['’','‘'], "'", $text);
        $text = preg_replace_callback("/\b[A-Za-z]+(?:'[A-Za-z]+)?\b/", static fn (array $m): string =>
            self::CONTRACTIONS[strtolower($m[0])] ?? $m[0], $text) ?? $text;
        $matches = [];
        preg_match_all('~https?://[^\s<>]+|[A-Za-z]+(?:[\x27-][A-Za-z]+)*|[0-9]+(?:[.,][0-9]+)*|[^\s\p{L}\p{N}]|[\p{L}\p{N}]+~u', $text, $matches);
        $tokens = $matches[0];
        $lower = array_map('strtolower', $tokens);
        $parts = [];
        $unknown = 0;
        $translated = 0;
        $openingQuote = true;
        for ($i = 0, $max = count($tokens); $i < $max;) {
            $word = $tokens[$i];
            $previous = $lower[$i - 1] ?? '';
            $next = $lower[$i + 1] ?? '';
            if ($lower[$i] === 'by' && preg_match('/^[0-9]/', $next)) {
                $parts[] = ['p', 'به میزان'];
                $translated++;
                $i++;
                continue;
            }
            $verb = $this->auxiliary($lower, $i);
            if ($verb !== null) {
                [$used, $meaning] = $verb;
                $parts[] = ['v', $meaning];
                $translated += $used;
                $i += $used;
                continue;
            }
            if ($word === 'May' && (preg_match('/\A[0-9]+\z/', $tokens[$i + 1] ?? '') || in_array($previous, ['in','of','during','since','last'], true))) {
                $parts[] = ['n', 'مه'];
                $translated++;
                $i++;
                continue;
            }
            if (preg_match('/\A[0-9]/', $word)) {
                $parts[] = ['num', strtr($word, [
                    '0'=>'۰','1'=>'۱','2'=>'۲','3'=>'۳','4'=>'۴','5'=>'۵','6'=>'۶','7'=>'۷','8'=>'۸','9'=>'۹','.'=>'٫',','=>'٬',
                ])];
                $i++;
                continue;
            }
            for ($count = min(5, $max - $i); $count > 0; $count--) {
                $phrase = implode(' ', array_slice($lower, $i, $count));
                if (!isset($this->words[$phrase])) {
                    continue;
                }
                $entry = $this->words[$phrase];
                $kind = $this->kind($entry, $previous, $next);
                $parts[] = [$kind, $entry[$kind], $kind === 'n' && in_array($phrase, self::PLURAL_ACTORS, true)];
                $translated += $count;
                $i += $count;
                continue 2;
            }
            if (preg_match('/\A[A-Za-z]/', $word) && !str_contains($word, '://')) {
                $fallback = $this->plural($lower[$i]);
                if ($fallback !== null) {
                    $parts[] = ['n', $fallback, true];
                    $translated++;
                } else {
                    $parts[] = ['u', $word];
                    $unknown++;
                }
            } else {
                $map = [','=>'،',';'=>'؛','?'=>'؟','%'=>'درصد','&'=>'و','"'=>$openingQuote ? '«' : '»'];
                if ($word === '"') {
                    $openingQuote = !$openingQuote;
                }
                $kind = preg_match('/\A[^\p{L}\p{N}]\z/u', $word) ? 'mark' : 'u';
                $parts[] = [$kind, $map[$word] ?? $word];
                if ($kind === 'u' && !preg_match('/[\x{0600}-\x{06FF}]/u', $word)) {
                    $unknown++;
                }
            }
            $i++;
        }
        $parts = array_values(array_filter($parts, static fn (array $p): bool => $p[1] !== ''));
        $parts = $this->order($parts);
        $text = implode(' ', array_column($parts, 1));
        $text = preg_replace('/\s+([،؛؟.!:])/u', '$1', $text) ?? $text;
        $text = preg_replace('/([«(\[])\s+|\s+([»)\]])/u', '$1$2', $text) ?? $text;
        return ['text' => trim($text), 'unknown' => $unknown, 'translated' => $translated];
    }

    private function kind(array $entry, string $previous, string $next): string
    {
        if (isset($entry['v']) || isset($entry['i'])) {
            if (isset($entry['n']) && (in_array($previous, ['a','an','the','many','some','several'], true) ||
                $next === '' || in_array($next, [',',';','.'], true))) {
                return 'n';
            }
            return isset($entry['v']) ? 'v' : 'i';
        }
        if (isset($entry['a']) && isset($entry['n']) && ($this->words[$next]['n'] ?? '') !== '') {
            return 'a';
        }
        return array_key_first($entry);
    }

    private function auxiliary(array $words, int $i): ?array
    {
        $helper = $words[$i];
        $negative = ($words[$i + 1] ?? '') === 'not';
        $base = $words[$i + ($negative ? 2 : 1)] ?? '';
        $forms = self::BASE_FORMS[$base] ?? null;
        if ($forms === null) {
            return null;
        }
        if (in_array($helper, ['did','does','do'], true)) {
            $value = $forms[$helper === 'did' ? 0 : 1];
            if ($negative) {
                $value = preg_replace_callback('/(?:^| )([^ ]+)$/u', static fn (array $m): string =>
                    str_starts_with($m[0], ' ') ? ' ن' . $m[1] : 'ن' . $m[1], $value) ?? $value;
            }
            return [$negative ? 3 : 2, $value];
        }
        if ($helper === 'will') {
            $bits = explode(' ', $forms[0]);
            $past = array_pop($bits);
            $future = ($negative ? 'نخواهد ' : 'خواهد ') . $past;
            return [$negative ? 3 : 2, implode(' ', [...$bits, $future])];
        }
        return null;
    }

    private function plural(string $word): ?string
    {
        if (strlen($word) < 4 || !preg_match('/\A[a-z]+s\z/', $word)) {
            return null;
        }
        $forms = [substr($word, 0, -1)];
        if (str_ends_with($word, 'ies')) {
            $forms[] = substr($word, 0, -3) . 'y';
        }
        if (str_ends_with($word, 'es')) {
            $forms[] = substr($word, 0, -2);
        }
        foreach ($forms as $form) {
            if (isset($this->words[$form]['n'])) {
                return $this->words[$form]['n'] . '‌ها';
            }
        }
        return null;
    }

    private function order(array $parts): array
    {
        for ($i = 0; $i + 1 < count($parts); $i++) {
            if ($parts[$i][0] !== 'a') {
                continue;
            }
            $end = $i + 1;
            while (($parts[$end][0] ?? '') === 'a') {
                $end++;
            }
            if (($parts[$end][0] ?? '') === 'n') {
                $noun = $parts[$end];
                $adjectives = array_reverse(array_column(array_slice($parts, $i, $end - $i), 1));
                $noun[1] .= (str_ends_with($noun[1], 'ه') ? 'ٔ ' : ' ') . implode(' ', $adjectives);
                array_splice($parts, $i, $end - $i + 1, [$noun]);
            }
        }
        $groups = [];
        $segment = [];
        foreach ($parts as $part) {
            if ($part[0] === 'c' || ($part[0] === 'mark' && in_array($part[1], ['،','؛','؟','.','!',':'], true))) {
                array_push($groups, ...$this->clause($segment));
                $groups[] = $part;
                $segment = [];
            } else {
                $segment[] = $part;
            }
        }
        return [...$groups, ...$this->clause($segment)];
    }

    private function clause(array $parts): array
    {
        $verbs = array_keys(array_filter($parts, static fn (array $p): bool => $p[0] === 'v' || $p[0] === 'i'));
        if (count($verbs) !== 1 || $verbs[0] < 1 || $verbs[0] >= count($parts) - 1) {
            return $parts;
        }
        $position = $verbs[0];
        $verb = $parts[$position];
        $after = array_slice($parts, $position + 1);
        $before = array_slice($parts, 0, $position);
        if (!array_filter($before, static fn(array $p): bool => in_array($p[0], ['n','u'], true)) ||
            array_filter($parts, static fn(array $p): bool => $p[0] === 'mark')) {
            return $parts;
        }
        foreach ($before as $part) {
            if ($part[2] ?? false) {
                $verb[1] = $this->pluralVerb($verb[1]);
                break;
            }
        }
        $first = $after[0][0];
        if ($verb[0] === 'v' && $first !== 'p' && $first !== 'num' &&
            array_filter($after, static fn(array $p): bool => $p[0] === 'n')) {
            $marker = count($after);
            foreach ($after as $index => $part) {
                if ($part[0] === 'p' && in_array($part[1], ['در','در طول','پس از','پیش از','به میزان'], true)) {
                    $marker = $index;
                    break;
                }
            }
            array_splice($after, $marker, 0, [['x', 'را']]);
        }
        return [...$before, ...$after, $verb];
    }

    private function pluralVerb(string $verb): string
    {
        $parts = explode(' ', $verb);
        $last = array_pop($parts);
        if ($last === 'است' && $parts && str_ends_with($parts[count($parts) - 1], 'ه')) {
            return implode(' ', $parts) . '‌اند';
        }
        $map = [
            'کرد'=>'کردند','داد'=>'دادند','گفت'=>'گفتند','دید'=>'دیدند','یافت'=>'یافتند','برد'=>'بردند',
            'شد'=>'شدند','شده'=>'شده‌اند','بود'=>'بودند','داشت'=>'داشتند','است'=>'هستند',
            'نکرد'=>'نکردند','نداد'=>'ندادند','نگفت'=>'نگفتند','نبود'=>'نبودند','نشد'=>'نشدند',
            'می‌کند'=>'می‌کنند','می‌گوید'=>'می‌گویند','می‌یابد'=>'می‌یابند','می‌دهد'=>'می‌دهند',
        ];
        return implode(' ', [...$parts, $map[$last] ?? $last]);
    }
}
