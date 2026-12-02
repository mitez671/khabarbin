<?php
declare(strict_types=1);

namespace Khabarbin;

require_once __DIR__ . '/model.php';
require_once __DIR__ . '/publishers.php';

final class Cache
{
    public function __construct(private string $dir)
    {
        if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) {
            throw new NewsError('پوشهٔ cache روی سرور قابل‌نوشتن نیست.');
        }
    }

    private function path(string $type, string $key): string
    {
        return $this->dir . '/' . $type . '-' . hash('sha256', $key) . '.json';
    }

    public function get(string $type, string $key, int $ttl): ?array
    {
        $path = $this->path($type, $key);
        clearstatcache(true, $path);
        $updated = @filemtime($path);
        if ($updated === false || $updated + $ttl < time()) {
            return null;
        }
        $contents = @file_get_contents($path);
        $data = is_string($contents) ? json_decode($contents, true) : null;
        return is_array($data) ? $data : null;
    }

    public function put(string $type, string $key, array $value): void
    {
        $path = $this->path($type, $key);
        $temp = tempnam($this->dir, 'news-');
        if (!$temp) {
            throw new NewsError('ذخیرهٔ کش موقت روی هاست ممکن نشد.');
        }
        try {
            $data = json_encode($value, JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR);
            if (file_put_contents($temp, $data) !== strlen($data) || !rename($temp, $path)) {
                throw new NewsError('ذخیرهٔ کش موقت روی هاست ممکن نشد.');
            }
        } finally {
            if (is_file($temp)) {
                unlink($temp);
            }
        }
        $lastClean = $this->dir . '/.pruned';
        if (!is_file($lastClean) || @filemtime($lastClean) + 3600 < time()) {
            @touch($lastClean);
            $cutoff = time() - 172800;
            foreach (new \FilesystemIterator($this->dir, \FilesystemIterator::SKIP_DOTS) as $entry) {
                if ($entry->getExtension() === 'json' && @filemtime($entry->getPathname()) < $cutoff) {
                    @unlink($entry->getPathname());
                }
            }
        }
    }

    public function memo(string $key, callable $produce): array
    {
        $saved = $this->get('translation', $key, 900);
        if ($saved !== null) {
            return $saved;
        }
        $result = $produce();
        $this->put('translation', $key, $result);
        return $result;
    }
}

final class Backend
{
    private array $catalog;
    private Cache $cache;
    private Fetcher $fetch;
    private Model $model;
    private array $allowed;
    private const PAGE_SIZE = 12;

    public function __construct(string $private, array $settings)
    {
        $catalogPath = is_file($private . '/sources.txt') ? $private : dirname($private, 2) . '/server';
        $this->catalog = Publishers::catalog($catalogPath);
        $this->cache = new Cache($private . '/cache');
        $this->fetch = new Fetcher();
        $this->model = new Model($settings['openai_api_key'], (string) ($settings['model'] ?? 'gpt-4.1-mini'));
        $this->allowed = is_array($settings['licensed_fulltext_hosts'] ?? null)
            ? array_map(static fn ($host): string => strtolower(trim((string) $host)), $settings['licensed_fulltext_hosts'])
            : [];
    }

    public function hasCategory(string $category): bool
    {
        return isset($this->catalog[$category]);
    }

    private function recent(string $category, bool $refresh = false): array
    {
        $recent = $this->cache->get('feed', $category, 480);
        if (!$refresh && $recent !== null) {
            return $recent;
        }
        $requests = [];
        $sources = [];
        foreach ($this->catalog[$category]['sources'] as $source) {
            $url = httpsUrl($source['feed']);
            if ($url) {
                $id = $source['domain'];
                $sources[$id] = $source;
                $requests[$id] = [
                    'url' => $url,
                    'domains' => [(string) parse_url($url, PHP_URL_HOST), ...publisherDomains($id)],
                ];
            }
        }
        $data = $this->fetch->fetch($requests);
        $all = [];
        foreach ($data as $id => $response) {
            array_push($all, ...Publishers::feed($response['body'], $sources[$id], $response['url']));
        }
        usort($all, static fn (array $a, array $b): int => strcmp($b['published'], $a['published']));
        $items = [];
        $seen = [];
        $counts = [];
        foreach ($all as $article) {
            $domain = $article['domain'];
            if (isset($seen[$article['id']]) || ($counts[$domain] ?? 0) >= 3) {
                continue;
            }
            $items[] = $article;
            $seen[$article['id']] = $article;
            $counts[$domain] = ($counts[$domain] ?? 0) + 1;
        }
        $previous = $this->cache->get('feed', $category, 86400);
        if (!$items && $previous) {
            return $previous;
        }
        $older = $this->cache->get('article-index', $category, 86400) ?? [];
        $this->cache->put('article-index', $category, array_slice($seen + $older, 0, 180, true));
        $this->cache->put('feed', $category, $items);
        return $items;
    }

    private function pages(array $items): array
    {
        $pages = [];
        $requests = [];
        foreach ($items as $item) {
            $id = $item['id'];
            $cached = $this->cache->get('page', $id, 900);
            if ($cached !== null) {
                $pages[$id] = $cached;
                continue;
            }
            $pages[$id] = ['body' => '', 'photos' => [], 'blocked' => false];
            $requests[$id] = ['url' => $item['url'], 'domains' => publisherDomains($item['domain'])];
        }
        foreach ($this->fetch->fetch($requests) as $id => $response) {
            if (!preg_match('~^(text/html|application/xhtml\+xml)\b~i', $response['type'])) {
                continue;
            }
            $pages[$id] = Publishers::page($response['body'], $response['url']);
            if ($pages[$id]['body'] !== '' || $pages[$id]['photos'] || $pages[$id]['blocked']) {
                $this->cache->put('page', $id, $pages[$id]);
            }
        }
        return $pages;
    }

    private function publicItem(array $item, string $title, array $photos): array
    {
        return [
            'id' => $item['id'], 'source' => $item['source'], 'title' => $title,
            'published' => $item['published'], 'photos' => $photos,
        ];
    }

    public function headlines(string $category, bool $refresh, int $offset): array
    {
        $all = $this->recent($category, $refresh);
        $articles = array_slice($all, $offset, self::PAGE_SIZE);
        if (!$articles) {
            return ['items' => [], 'next' => null, 'notice' => $offset === 0 ? 'فعلاً خبری در دسترس نیست.' : ''];
        }
        $input = array_map(static fn (array $a): array => ['id' => $a['id'], 'title' => $a['title']], $articles);
        $key = 'headlines' . json_encode($input, JSON_THROW_ON_ERROR);
        $translated = $this->cache->memo($key, function () use ($input): array {
            $answer = $this->model->ask('Translate each headline faithfully and preserve the exact input ID.', $input,
                schema(['items' => listOf(schema(['id' => Model::TEXT, 'title' => Model::TEXT]))]));
            $titles = [];
            foreach ($answer['items'] ?? [] as $result) {
                if (isset($result['title'], $result['id']) && persian($result['title'])) {
                    $titles[$result['id']] = $result['title'];
                }
            }
            if (!$titles) {
                throw new NewsError('تیتر فارسی دریافت نشد.');
            }
            return $titles;
        });
        $needPhoto = array_filter($articles, static fn (array $a): bool => !$a['photos']);
        $pages = $this->pages($needPhoto);
        $result = [];
        foreach ($articles as $item) {
            $id = $item['id'];
            if (isset($translated[$id])) {
                $images = $item['photos'] ?: ($pages[$id]['photos'] ?? []);
                $result[] = $this->publicItem($item, $translated[$id], array_slice($images, 0, 1));
            }
        }
        return [
            'items' => $result,
            'next' => count($all) > $offset + self::PAGE_SIZE ? $offset + self::PAGE_SIZE : null,
        ];
    }

    private function batches(string $body): iterable
    {
        $batch = [];
        $length = 0;
        foreach (preg_split('/\R/u', $body) ?: [] as $line) {
            $line = trim($line);
            while ($line !== '') {
                $piece = mb_substr($line, 0, 2600);
                if (mb_strlen($line) > 2600 && ($space = mb_strrpos($piece, ' ')) !== false && $space >= 1900) {
                    $piece = mb_substr($piece, 0, $space);
                }
                $size = mb_strlen($piece);
                $line = ltrim(mb_substr($line, $size));
                if ($batch && $length + $size > 4900) {
                    yield $batch;
                    $batch = [];
                    $length = 0;
                }
                $batch[] = $piece;
                $length += $size;
            }
        }
        if ($batch) {
            yield $batch;
        }
    }

    public function story(string $category, string $id): array
    {
        $lookup = $this->cache->get('article-index', $category, 86400) ?? [];
        if (!isset($lookup[$id])) {
            $this->recent($category);
            $lookup = $this->cache->get('article-index', $category, 86400) ?? [];
        }
        $item = $lookup[$id] ?? null;
        if ($item === null) {
            throw new NewsError('این خبر از فهرست خارج شده است. خوراک را تازه کنید.');
        }
        $page = $this->pages([$item])[$id];
        $original = $item['excerpt'];
        $coverage = $original !== '' ? 'excerpt' : 'headline';
        if (!$this->allowed || in_array($item['domain'], $this->allowed, true)) {
            if (!$page['blocked'] && !persian($item['full']) && mb_strlen($item['full']) >= max(350, 1.2 * mb_strlen($original))) {
                $original = $item['full'];
                $coverage = 'full';
            }
            if (mb_strlen($page['body']) > mb_strlen($original)) {
                $original = $page['body'];
                $coverage = mb_strlen($original) >= 240 ? 'full' : 'excerpt';
            }
        }
        $key = 'story' . $id . hash('sha256', $item['title'] . "\n" . $original);
        $result = $this->cache->memo($key, function () use ($item, $original): array {
            $title = '';
            $body = [];
            $batches = iterator_to_array($this->batches($original), false) ?: [[]];
            foreach ($batches as $index => $batch) {
                $fields = ['paragraphs' => listOf(Model::TEXT)];
                $input = ['paragraphs' => $batch];
                if ($index === 0) {
                    $fields['title'] = Model::TEXT;
                    $input['title'] = $item['title'];
                }
                $answer = $this->model->ask('Translate every paragraph in order without summarizing. '
                    . 'Return exactly one entry per input paragraph and translate the title when supplied.',
                    $input, schema($fields), 6400);
                if ($index === 0) {
                    $title = $answer['title'] ?? '';
                }
                $out = $answer['paragraphs'] ?? [];
                if (count($out) !== count($batch) || array_filter($out, static fn ($value): bool => !is_string($value) || trim($value) === '')) {
                    throw new NewsError('ترجمهٔ همهٔ بندها کامل نشد.');
                }
                array_push($body, ...$out);
            }
            if (!persian($title) || ($body && !persian(implode(' ', $body)))) {
                throw new NewsError('پاسخ فارسی معتبر دریافت نشد.');
            }
            return ['title' => $title, 'body' => $body];
        });
        return $this->publicItem($item, $result['title'], photoUrls([...$page['photos'], ...$item['photos']]))
            + ['body' => $result['body'], 'coverage' => $coverage];
    }

    public function summaries(string $category, bool $refresh): array
    {
        $articles = array_slice($this->recent($category, $refresh), 0, 36);
        $needExcerpt = array_filter($articles, static fn (array $a): bool => mb_strlen($a['excerpt']) < 150);
        $pages = $this->pages($needExcerpt);
        $input = [];
        $lookup = [];
        foreach ($articles as $item) {
            $id = $item['id'];
            $fromPage = mb_substr($pages[$id]['body'] ?? '', 0, 1800);
            $excerpt = mb_strlen($item['excerpt']) >= mb_strlen($fromPage) ? $item['excerpt'] : $fromPage;
            if ($excerpt !== '') {
                $input[] = ['id' => $id, 'source' => $item['source'], 'title' => $item['title'], 'excerpt' => $excerpt];
                $lookup[$id] = $item;
            }
        }
        if (count(array_unique(array_column($lookup, 'domain'))) < 2) {
            return ['items' => [], 'notice' => 'گزارش کافی از دو ناشر پیدا نشد.'];
        }
        $key = 'summary' . json_encode($input, JSON_THROW_ON_ERROR);
        $groups = $this->cache->memo($key, function () use ($input): array {
            $answer = $this->model->ask('Find up to four groups of reports of the same event, with at least two independent publishers per group. '
                . 'Skip syndicated or uncertain groups. Return a factual Persian title, summary and exact source IDs.',
                $input, schema(['items' => listOf(schema([
                    'title' => Model::TEXT, 'summary' => Model::TEXT, 'ids' => listOf(Model::TEXT),
                ]))]));
            return $answer['items'] ?? [];
        });
        $response = [];
        foreach (array_slice($groups, 0, 4) as $group) {
            $ids = array_values(array_unique($group['ids'] ?? []));
            if (array_diff($ids, array_keys($lookup)) || !persian($group['title'] ?? '') || !persian($group['summary'] ?? '')) {
                continue;
            }
            $items = array_map(static fn (string $id): array => $lookup[$id], $ids);
            if (count(array_unique(array_column($items, 'domain'))) < 2) {
                continue;
            }
            $cover = [];
            foreach ($items as $item) {
                $cover = $item['photos'] ?: ($pages[$item['id']]['photos'] ?? []);
                if ($cover) {
                    break;
                }
            }
            if (!$cover) {
                foreach ($this->pages($items) as $page) {
                    if ($page['photos']) {
                        $cover = $page['photos'];
                        break;
                    }
                }
            }
            $response[] = [
                'id' => $ids[0], 'title' => $group['title'], 'body' => [$group['summary']], 'photos' => array_slice($cover, 0, 1),
                'references' => array_map(static fn (array $a): array => ['id' => $a['id'], 'source' => $a['source']], $items),
            ];
        }
        return ['items' => $response, 'notice' => $response ? '' : 'رویدادی با گزارش چند ناشر پیدا نشد.'];
    }
}
