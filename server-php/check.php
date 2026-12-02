<?php
declare(strict_types=1);

require __DIR__ . '/private/backend.php';

use Khabarbin\Summary;
use Khabarbin\Translator;

function check(bool $valid, string $test): void
{
    if (!$valid) {
        throw new RuntimeException($test);
    }
}

$translator = new Translator(__DIR__ . '/private/lexicon');
$examples = [
    'NASA released the first image from the James Webb Space Telescope.' =>
        'ناسا نخستین تصویر از تلسکوپ فضایی جیمز وب را منتشر کرد.',
    'The European Union did not approve the trade agreement.' =>
        'اتحادیهٔ اروپا توافق تجاری را تصویب نکرد.',
    'The central bank raised interest rates by 0.5 percent.' =>
        'بانک مرکزی نرخ‌های بهره را به میزان ۰٫۵ درصد افزایش داد.',
    'The president told reporters that the war had not ended.' =>
        'رئیس‌جمهور به خبرنگاران گفت که جنگ پایان نیافته بود.',
    'Researchers discovered a new planet.' => 'پژوهشگران سیارهٔ جدید را کشف کردند.',
    'France will not sign the peace agreement.' => 'فرانسه توافق صلح را امضا نخواهد کرد.',
    'Argentina beat France in the World Cup final.' => 'آرژانتین فرانسه را در فینال جام جهانی شکست داد.',
];
foreach ($examples as $source => $expected) {
    $actual = $translator->translate($source);
    check($actual === $expected, $source . ' => ' . $actual);
}
check($translator->passage('Xqzkcode released images.')['unknown'] === 1 &&
    str_contains($translator->translate('Xqzkcode released images.'), 'Xqzkcode'), 'Unknown term preservation');

$reports = [
    'one' => ['title' => 'NASA released James Webb telescope images',
        'excerpt'=>'NASA released the first images from the James Webb Space Telescope. Scientists reported new results.',
        'domain'=>'nasa.gov','source'=>'NASA','published'=>'2022-07-12T10:00:00Z'],
    'two' => ['title' => 'James Webb telescope images revealed by NASA',
        'excerpt'=>'The James Webb telescope images showed distant galaxies. Researchers discovered planets.',
        'domain'=>'theguardian.com','source'=>'The Guardian','published'=>'2022-07-12T14:00:00Z'],
];
$reports['wire-copy'] = array_replace($reports['one'], ['domain'=>'example.org','source'=>'Example']);
$summary = new Summary();
check($summary->groups(['one'=>$reports['one'],'wire-copy'=>$reports['wire-copy']], $translator) === [], 'Syndicated copies');
$result = $summary->groups($reports, $translator);
check(count($result) === 1 && count($result[0]['body']) === 2 && in_array('two', $result[0]['ids'], true), 'Related reports');
check(str_contains($result[0]['body'][0], ' | ') && str_contains($result[0]['body'][1], ' | '), 'Source attribution');
echo "Translation, negation, numeric values and source grouping passed.\n";
