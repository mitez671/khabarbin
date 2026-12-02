<?php
declare(strict_types=1);

// Copy this file to config.php. Keep this directory outside the web document root.
return [
    'openai_api_key' => '',
    'access_token' => '',
    'model' => 'gpt-4.1-mini',
    // Empty: consider the publicly readable content from all configured publishers.
    // To restrict complete translations, enter permitted domains from server/sources.txt.
    'licensed_fulltext_hosts' => [],
];
