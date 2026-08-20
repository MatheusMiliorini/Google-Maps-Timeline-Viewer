<?php

declare(strict_types=1);

if ($argc < 2) {
    fwrite(STDERR, "Usage: php scripts/import.php /path/to/location-history.json\n");
    exit(2);
}

$filename = $argv[1];
$json = file_get_contents($filename);
if ($json === false) {
    fwrite(STDERR, "Could not read {$filename}.\n");
    exit(1);
}

require_once dirname(__DIR__) . '/backend/importer.php';

try {
    echo json_encode(import_timeline($filename, $json), JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES), PHP_EOL;
} catch (Throwable $exception) {
    fwrite(STDERR, $exception->getMessage() . "\n");
    exit(1);
}

