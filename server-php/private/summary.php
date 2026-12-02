<?php
declare(strict_types=1);

namespace Khabarbin;

/** Groups related headlines and selects one attributed sentence from each publisher. */
final class Summary
{
    private const STOP = [
        'a','about','across','after','all','also','an','and','another','are','as','at','back','be','been','before',
        'being','between','both','but','by','can','could','day','did','do','does','down','during','each','first',
        'for','four','from','get','good','had','has','have','he','her','here','his','how','in','into','is','it',
        'its','latest','last','make','may','more','most','must','near','new','news','next','not','now','of','off',
        'on','one','only','or','other','our','out','over','people','report','reports','said','say','says','second',
        'she','should','some','take','the','their','them','then','there','these','they','three','this','those','time',
        'to','two','under','up','us','very','was','way','we','were','what','when','where','which','while','who','why',
        'will','with','would','year','years','you','your','world','live','updates','today','yesterday','afterward',
    ];

    /** Accepts a source id, title, excerpt, publisher domain, and publication timestamp for each report. */
    public function groups(array $reports, Translator $translator): array
    {
        $topics = $terms = [];
        foreach ($reports as $id => $report) {
            $topics[$id] = $this->terms($report['title']);
            $terms[$id] = $this->terms($report['excerpt']);
        }
        $frequency = [];
        foreach ($topics as $words) {
            foreach ($words as $term => $_) {
                $frequency[$term] = ($frequency[$term] ?? 0) + 1;
            }
        }
        $weights = [];
        foreach ($frequency as $term => $occurrences) {
            $weights[$term] = 1 + log((1 + count($reports)) / (1 + $occurrences));
        }
        $ids = array_keys($reports);
        $pairs = [];
        foreach ($ids as $i => $first) {
            for ($j = $i + 1; $j < count($ids); $j++) {
                $second = $ids[$j];
                $one = $reports[$first];
                $two = $reports[$second];
                if ($one['domain'] === $two['domain'] || $this->tooFarApart($one, $two) ||
                    $this->duplicate($one['excerpt'], $two['excerpt'])) {
                    continue;
                }
                $common = array_intersect_key($topics[$first], $topics[$second]);
                if (count($common) < 2) {
                    continue;
                }
                $combined = array_intersect_key($terms[$first], $terms[$second]);
                $overlap = $this->weighted($common, $weights) /
                    max(1.0, min($this->weighted($topics[$first], $weights), $this->weighted($topics[$second], $weights)));
                if ($overlap < 0.60 || (count($common) < 3 && count($combined) < 4)) {
                    continue;
                }
                $pairs[] = ['ids' => [$first, $second], 'common' => $common,
                    'score' => $overlap + min(6, count($common)) * 0.09 + min(10, count($combined)) * 0.01];
            }
        }
        usort($pairs, static fn(array $a, array $b): int => $b['score'] <=> $a['score']);
        $used = [];
        $out = [];
        foreach ($pairs as $pair) {
            [$first, $second] = $pair['ids'];
            if (isset($used[$first]) || isset($used[$second])) {
                continue;
            }
            $left = $reports[$first];
            $right = $reports[$second];
            $title = $translator->translate($left['title']);
            $selected = [];
            foreach ([$left, $right] as $report) {
                $sentence = $this->pickSentence($report['excerpt'], $report['title'], $pair['common']);
                $passage = $translator->passage($sentence);
                if ($passage['translated'] < 2 || !persian($passage['text'])) {
                    continue;
                }
                $selected[] = $report['source'] . ' | ' . $passage['text'];
            }
            if (count($selected) !== 2 || !persian($title)) {
                continue;
            }
            $used[$first] = $used[$second] = true;
            $out[] = ['ids' => $pair['ids'], 'title' => $title, 'body' => $selected];
            if (count($out) >= 4) {
                break;
            }
        }
        return $out;
    }

    private function terms(string $text): array
    {
        preg_match_all('/[a-z][a-z0-9-]{2,}|[0-9]{2,}/i', strtolower($text), $matches);
        $words = [];
        foreach ($matches[0] as $term) {
            if (in_array($term, self::STOP, true)) {
                continue;
            }
            if (strlen($term) >= 6 && str_ends_with($term, 'ies')) {
                $term = substr($term, 0, -3) . 'y';
            } elseif (strlen($term) >= 5 && str_ends_with($term, 's') && !str_ends_with($term, 'ss')) {
                $term = substr($term, 0, -1);
            }
            $words[$term] = true;
        }
        return $words;
    }

    private function weighted(array $terms, array $weights): float
    {
        $sum = 0.0;
        foreach ($terms as $term => $_) {
            $sum += $weights[$term] ?? 1.0;
        }
        return $sum;
    }

    private function tooFarApart(array $one, array $two): bool
    {
        $first = strtotime($one['published']);
        $second = strtotime($two['published']);
        return $first !== false && $second !== false && abs($first - $second) > 259200;
    }

    private function duplicate(string $one, string $two): bool
    {
        $one = normalizeText(strtolower($one));
        $two = normalizeText(strtolower($two));
        if ($one === $two) {
            return true;
        }
        $a = $this->terms($one);
        $b = $this->terms($two);
        // Similarity alone can be high for genuinely separate short reports.
        // Require near-identical character ordering to filter likely wire copies.
        if (min(strlen($one), strlen($two)) < 100 || count(array_intersect_key($a, $b)) < max(count($a), count($b)) * .9) {
            return false;
        }
        return levenshtein(substr($one, 0, 360), substr($two, 0, 360)) < min(strlen($one), strlen($two), 360) * .10;
    }

    private function pickSentence(string $text, string $title, array $common): string
    {
        $sentences = preg_split('/(?<=[.!?])\s+(?=[A-Z0-9“"])|\R/u', $text) ?: [];
        $best = $title;
        $maximum = -1;
        foreach (array_slice($sentences, 0, 12) as $sentence) {
            $sentence = normalizeText($sentence);
            $length = mb_strlen($sentence);
            if ($length < 30 || $length > 450 || preg_match('/^(Read more|Continue reading|Sign up|Subscribe)/i', $sentence)) {
                continue;
            }
            $matches = count(array_intersect_key($common, $this->terms($sentence)));
            if ($matches > $maximum && $matches > 0) {
                $best = $sentence;
                $maximum = $matches;
            }
        }
        return $best;
    }
}
