<?php
declare(strict_types=1);

namespace Khabarbin;

use DOMDocument;
use DOMElement;
use DOMNode;
use DOMXPath;
use SimpleXMLElement;

function normalizeText(string $text): string
{
    return trim(preg_replace('/\s+/u', ' ', $text) ?? '');
}

function persian(string $text): bool
{
    return preg_match('/[آپچژگکی]/u', $text) === 1 ||
        preg_match_all('/[\x{0600}-\x{06FF}]/u', $text) > preg_match_all('/[A-Za-z]/', $text);
}

function httpsUrl(string $value, string $base = ''): string
{
    $value = trim($value);
    if ($value === '' || $value[0] === '#' || preg_match('/[\x00-\x20\\\\]/', $value)) {
        return '';
    }
    if (!preg_match('/\A[a-z][a-z0-9+.-]*:/i', $value) && $base !== '') {
        $parts = parse_url($base);
        if (!$parts || empty($parts['host'])) {
            return '';
        }
        $origin = 'https://' . $parts['host'];
        if (str_starts_with($value, '//')) {
            $value = 'https:' . $value;
        } elseif ($value[0] === '/') {
            $value = $origin . $value;
        } elseif ($value[0] === '?') {
            $value = $origin . ($parts['path'] ?? '/') . $value;
        } else {
            $directory = preg_replace('~/[^/]*$~', '/', $parts['path'] ?? '/');
            $value = $origin . $directory . $value;
        }
    }
    $parts = parse_url($value);
    return $parts && ($parts['scheme'] ?? '') === 'https' && isset($parts['host'])
        && preg_match('/\A[a-z0-9.-]+\z/i', $parts['host'])
        && !array_key_exists('user', $parts) && !array_key_exists('pass', $parts)
        && ($parts['port'] ?? 443) === 443 ? $value : '';
}

function onPublisher(string $url, array $domains): bool
{
    if (httpsUrl($url) === '') {
        return false;
    }
    $host = strtolower((string) parse_url($url, PHP_URL_HOST));
    foreach ($domains as $domain) {
        if ($host === $domain || str_ends_with($host, '.' . $domain)) {
            return true;
        }
    }
    return false;
}

function publisherDomains(string $domain): array
{
    return match ($domain) {
        'bbc.com' => ['bbc.com', 'bbc.co.uk'],
        'espncricinfo.com' => ['espncricinfo.com', 'cricinfo.com'],
        default => [$domain],
    };
}

function photoUrls(array $urls): array
{
    $seen = [];
    $result = [];
    foreach ($urls as $candidate) {
        $url = httpsUrl((string) $candidate);
        if (!$url) {
            continue;
        }
        $parts = parse_url($url);
        $path = $parts['path'] ?? '';
        if (preg_match('~(?:[/_.-])(logo|icon|avatar|placeholder|pixel|sprite)(?:[/_.-]|$)|\.(svg|ico)$~i', $path)) {
            continue;
        }
        parse_str($parts['query'] ?? '', $query);
        $identity = $parts['host'] . $path;
        if ($parts['host'] === 'dims.apnews.com' && is_string($query['url'] ?? null)) {
            $identity = $query['url'];
            $query = [];
        }
        foreach (['w','h','width','height','q','quality','fit','auto','format','dpr','resize','itok'] as $name) {
            unset($query[$name]);
        }
        ksort($query);
        $identity .= '?' . http_build_query($query);
        if (!isset($seen[$identity])) {
            $seen[$identity] = true;
            $result[] = preg_replace('/#.*$/', '', $url);
        }
    }
    return $result;
}

final class Fetcher
{
    public function __construct(private int $maxBytes = 3_000_000) {}

    /** @param array<string,array{url:string,domains:array}> $requests */
    public function fetch(array $requests): array
    {
        $results = [];
        $deadline = microtime(true) + 32;
        for ($hop = 0; $hop < 4 && $requests && microtime(true) < $deadline; $hop++) {
            $redirects = [];
            foreach (array_chunk($requests, 12, true) as $batch) {
                if (microtime(true) >= $deadline) {
                    break;
                }
                foreach ($this->round($batch, $deadline) as $id => $response) {
                    if ($response['status'] >= 200 && $response['status'] < 300 && $response['body'] !== '') {
                        $results[$id] = $response;
                    } elseif (in_array($response['status'], [301,302,303,307,308], true) && $response['location']) {
                        $request = $batch[$id];
                        $target = httpsUrl($response['location'], $request['url']);
                        if (onPublisher($target, $request['domains'])) {
                            $redirects[$id] = ['url' => $target, 'domains' => $request['domains']];
                        }
                    }
                }
            }
            $requests = $redirects;
        }
        return $results;
    }

    private function round(array $batch, float $deadline): array
    {
        $multi = curl_multi_init();
        $handles = [];
        $content = [];
        $locations = [];
        $oversized = [];
        $seconds = min(9, max(1, (int) ceil($deadline - microtime(true))));
        foreach ($batch as $id => $request) {
            if (!onPublisher($request['url'], $request['domains'])) {
                continue;
            }
            $content[$id] = '';
            $locations[$id] = '';
            $handle = curl_init($request['url']);
            curl_setopt_array($handle, [
                CURLOPT_CONNECTTIMEOUT => min(5, $seconds),
                CURLOPT_TIMEOUT => $seconds,
                CURLOPT_USERAGENT => 'Khabarbin/0.2 (news reader)',
                CURLOPT_ACCEPT_ENCODING => '',
                CURLOPT_FOLLOWLOCATION => false,
                CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
                CURLOPT_WRITEFUNCTION => function ($curl, string $chunk) use (&$content, &$oversized, $id): int {
                    if (strlen($content[$id]) + strlen($chunk) > $this->maxBytes) {
                        $oversized[$id] = true;
                        $content[$id] = '';
                        return 0;
                    }
                    $content[$id] .= $chunk;
                    return strlen($chunk);
                },
                CURLOPT_HEADERFUNCTION => static function ($curl, string $line) use (&$locations, $id): int {
                    if (stripos($line, 'Location:') === 0) {
                        $locations[$id] = trim(substr($line, 9));
                    }
                    return strlen($line);
                },
            ]);
            $handles[$id] = $handle;
            curl_multi_add_handle($multi, $handle);
        }
        do {
            $status = curl_multi_exec($multi, $active);
            if ($active && $status === CURLM_OK && curl_multi_select($multi, 0.5) === -1) {
                usleep(10000);
            }
        } while ($active && $status === CURLM_OK && microtime(true) < $deadline);
        $finished = [];
        while ($message = curl_multi_info_read($multi)) {
            $finished[spl_object_id($message['handle'])] = $message['result'];
        }
        $results = [];
        foreach ($handles as $id => $handle) {
            if (($finished[spl_object_id($handle)] ?? null) === CURLE_OK && !isset($oversized[$id])) {
                $results[$id] = [
                    'status' => (int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE),
                    'type' => (string) curl_getinfo($handle, CURLINFO_CONTENT_TYPE),
                    'body' => $content[$id],
                    'location' => $locations[$id],
                    'url' => $batch[$id]['url'],
                ];
            }
            curl_multi_remove_handle($multi, $handle);
            curl_close($handle);
        }
        curl_multi_close($multi);
        return $results;
    }
}

final class Publishers
{
    public static function catalog(string $directory): array
    {
        $feeds = [];
        foreach (file($directory . '/feeds.txt', FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [] as $line) {
            [$category, $name, $domain, $feed] = explode('|', $line, 4);
            $feeds[$category][$domain] = ['name' => $name, 'domain' => $domain, 'feed' => $feed];
        }
        $catalog = [];
        $rows = file($directory . '/sources.txt', FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [];
        for ($i = 0; $i + 1 < count($rows); $i += 2) {
            [$id, $label] = explode('|', $rows[$i], 2);
            $sources = [];
            foreach (preg_split('/\s+/', trim($rows[$i + 1])) as $domain) {
                $sources[] = $feeds[$id][$domain] ?? ['name' => $domain, 'domain' => $domain, 'feed' => ''];
            }
            $catalog[$id] = ['label' => $label, 'sources' => $sources];
        }
        if (!$catalog) {
            throw new \RuntimeException('Publisher catalog is missing');
        }
        return $catalog;
    }

    public static function feed(string $xml, array $source, string $base): array
    {
        if (preg_match('/<!\s*(DOCTYPE|ENTITY)/i', $xml)) {
            return [];
        }
        $old = libxml_use_internal_errors(true);
        try {
            $root = simplexml_load_string($xml, SimpleXMLElement::class, LIBXML_NONET | LIBXML_NOCDATA);
        } finally {
            libxml_clear_errors();
            libxml_use_internal_errors($old);
        }
        if (!$root || !in_array(strtolower($root->getName()), ['rss', 'rdf', 'feed'], true)) {
            return [];
        }
        $language = (string) ($root->attributes('xml', true)['lang'] ?? '');
        $language = $language ?: self::xmlText($root, './*/*[local-name()="language"]');
        if (preg_match('/^(fa|per|prs)/i', $language)) {
            return [];
        }
        $articles = [];
        $entries = $root->xpath('./*[local-name()="entry" or local-name()="item"]|./*/*[local-name()="item"]') ?: [];
        foreach (array_slice($entries, 0, 10) as $item) {
            $url = '';
            foreach ($item->xpath('./*[local-name()="link"]') ?: [] as $link) {
                $rel = (string) $link['rel'];
                if ($rel === '' || $rel === 'alternate') {
                    $url = httpsUrl((string) $link['href'] ?: (string) $link, $base);
                    if ($url) {
                        break;
                    }
                }
            }
            $title = normalizeText(html_entity_decode(self::xmlText($item, './*[local-name()="title"]'), ENT_QUOTES | ENT_HTML5, 'UTF-8'));
            [$excerpt, $excerptPhotos] = self::fragment(self::xmlText($item, './*[local-name()="description" or local-name()="summary"]'), $url);
            [$full, $bodyPhotos] = self::fragment(self::xmlText($item, './*[local-name()="encoded" or local-name()="content"]'), $url);
            if (!$title || !$url || persian($title) || persian($excerpt)) {
                continue;
            }
            $photos = [];
            foreach ($item->xpath('.//*[local-name()="thumbnail" or local-name()="content" or local-name()="enclosure" or local-name()="link"]') ?: [] as $media) {
                $mime = (string) $media['type'];
                if ((string) $media['medium'] === 'image' || str_starts_with($mime, 'image/') || $media->getName() === 'thumbnail') {
                    $photos[] = httpsUrl((string) $media['url'] ?: (string) $media['href'], $url);
                }
            }
            $date = strtotime(self::xmlText($item, './*[local-name()="pubDate" or local-name()="published" or local-name()="updated" or local-name()="date"]'));
            $articles[] = [
                'id' => substr(hash('sha256', $url), 0, 20),
                'url' => $url, 'source' => $source['name'], 'domain' => $source['domain'],
                'title' => $title, 'excerpt' => mb_substr($excerpt, 0, 2200), 'full' => $full,
                'photos' => photoUrls([...$photos, ...$excerptPhotos, ...$bodyPhotos]),
                'published' => $date === false ? '' : gmdate('Y-m-d\TH:i:s\Z', $date),
            ];
        }
        return $articles;
    }

    private static function xmlText(SimpleXMLElement $node, string $path): string
    {
        $matches = $node->xpath($path) ?: [];
        return isset($matches[0]) ? trim((string) $matches[0]) : '';
    }

    private static function html(string $raw): ?DOMXPath
    {
        if ($raw === '') {
            return null;
        }
        $old = libxml_use_internal_errors(true);
        try {
            $doc = new DOMDocument('1.0', 'UTF-8');
            return $doc->loadHTML('<?xml encoding="UTF-8">' . $raw, LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING)
                ? new DOMXPath($doc) : null;
        } finally {
            libxml_clear_errors();
            libxml_use_internal_errors($old);
        }
    }

    private static function fragment(string $raw, string $url): array
    {
        $doc = self::html($raw);
        if (!$doc) {
            return ['', []];
        }
        $blocks = self::paragraphs($doc, $doc->document->documentElement);
        $plain = $blocks ? implode("\n", $blocks) : normalizeText((string) $doc->evaluate('string(//body)'));
        return [$plain, self::inlinePhotos($doc, $doc->document->documentElement, $url)];
    }

    private static function paragraphs(DOMXPath $doc, DOMNode $scope): array
    {
        $paragraphs = [];
        foreach ($doc->query('.//p|.//h2|.//h3|.//blockquote', $scope) ?: [] as $item) {
            $text = normalizeText($item->textContent);
            if (mb_strlen($text) >= 15) {
                $paragraphs[$text] = $text;
            }
        }
        return array_values($paragraphs);
    }

    private static function inlinePhotos(DOMXPath $doc, DOMNode $scope, string $base): array
    {
        $photos = [];
        foreach ($doc->query('.//img', $scope) ?: [] as $img) {
            if (!$img instanceof DOMElement || preg_match('/\b(logo|avatar|icon)\b/i', $img->getAttribute('alt'))) {
                continue;
            }
            $width = $img->getAttribute('width');
            if (preg_match('/\A[0-9]+\z/D', $width) && (int) $width < 100) {
                continue;
            }
            $sources = [$img];
            $picture = ($doc->query('ancestor::picture[1]', $img) ?: null)?->item(0);
            if ($picture instanceof DOMElement) {
                foreach ($doc->query('.//source', $picture) ?: [] as $source) {
                    $sources[] = $source;
                }
            }
            $options = [];
            foreach ($sources as $node) {
                $srcset = $node->getAttribute('data-srcset') ?: $node->getAttribute('srcset');
                foreach (explode(',', $srcset) as $candidate) {
                    $parts = preg_split('/\s+/', trim($candidate));
                    $score = 0;
                    if (isset($parts[1]) && preg_match('/^(\d+)(w|x)$/', $parts[1], $match)) {
                        $score = (int) $match[1] * ($match[2] === 'x' ? 10000 : 1);
                    }
                    $address = httpsUrl($parts[0], $base);
                    if ($address) {
                        $options[$address] = $score;
                    }
                }
            }
            arsort($options);
            $fallback = $img->getAttribute('data-original') ?: $img->getAttribute('data-src') ?: $img->getAttribute('src');
            $photos[] = array_key_first($options) ?? httpsUrl($fallback, $base);
        }
        return $photos;
    }

    public static function page(string $raw, string $base): array
    {
        $doc = self::html($raw);
        $result = ['body' => '', 'photos' => [], 'blocked' => false];
        if (!$doc || preg_match('/^(fa|per|prs)/i', (string) $doc->evaluate('string(//html/@lang)'))) {
            return $result;
        }
        $images = [];
        foreach ($doc->query('//meta[@property="og:image" or @property="og:image:secure_url" or @name="twitter:image"]') ?: [] as $meta) {
            $images[] = httpsUrl($meta->getAttribute('content'), $base);
        }
        $structured = '';
        foreach ($doc->query('//script[@type="application/ld+json"]') ?: [] as $script) {
            $pending = [json_decode($script->textContent, true)];
            while ($pending) {
                $data = array_pop($pending);
                if (!is_array($data)) {
                    continue;
                }
                if (array_is_list($data)) {
                    array_push($pending, ...$data);
                    continue;
                }
                if (isset($data['@graph'])) {
                    $pending[] = $data['@graph'];
                }
                $types = $data['@type'] ?? [];
                $types = is_string($types) ? [$types] : $types;
                if (!is_array($types) || !array_filter($types, static fn($type): bool =>
                    is_string($type) && preg_match('/(Article|BlogPosting)$/', $type) === 1)) {
                    continue;
                }
                $access = $data['isAccessibleForFree'] ?? true;
                $result['blocked'] = $result['blocked'] || $access === false || $access === 0 || $access === '0' ||
                    (is_string($access) && strtolower($access) === 'false');
                $body = $data['articleBody'] ?? '';
                if (is_string($body)) {
                    $body = preg_match('/<(p|br|div)\b/i', $body) ? self::fragment($body, $base)[0] : trim($body);
                    if (mb_strlen($body) > mb_strlen($structured)) {
                        $structured = $body;
                    }
                }
                array_push($images, ...self::structuredPhotos($data['image'] ?? [], $base));
            }
        }
        foreach ($doc->query('//script|//nav|//footer|//header|//aside|//form|//style|//*[@hidden or contains(@class,"related") or contains(@class,"recirc") or contains(@class,"newsletter") or contains(@class,"paywall")]') ?: [] as $noise) {
            $noise->parentNode?->removeChild($noise);
        }
        $scopes = $doc->query('//*[@itemprop="articleBody" or contains(@class,"article-body") or contains(@class,"story-body") or contains(@class,"entry-content") or @data-testid="article-body"]');
        if (!$scopes || !$scopes->length) {
            $scopes = $doc->query('//article|//main|//*[@role="main"]');
        }
        $visible = '';
        $chosen = null;
        foreach ($scopes ?: [] as $scope) {
            $text = implode("\n", self::paragraphs($doc, $scope));
            if (mb_strlen($text) > mb_strlen($visible)) {
                $visible = $text;
                $chosen = $scope;
            }
        }
        if ($chosen) {
            array_push($images, ...self::inlinePhotos($doc, $chosen, $base));
        }
        $best = mb_strlen($visible) >= 0.8 * mb_strlen($structured) ? $visible : $structured;
        if (!$result['blocked'] && !persian($best)) {
            $result['body'] = $best;
        }
        $result['photos'] = photoUrls($images);
        return $result;
    }

    private static function structuredPhotos(mixed $value, string $base): array
    {
        if (is_array($value) && array_is_list($value)) {
            $photos = [];
            foreach ($value as $item) {
                array_push($photos, ...self::structuredPhotos($item, $base));
            }
            return $photos;
        }
        if (is_array($value)) {
            $value = $value['contentUrl'] ?? $value['url'] ?? null;
        }
        return is_string($value) ? [httpsUrl($value, $base)] : [];
    }
}
