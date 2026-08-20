<?php

declare(strict_types=1);

require_once dirname(__DIR__) . '/backend/parser.php';

$parsed = parse_timeline_file(json_encode([
    [
        'startTime' => '2026-01-01T10:00:00Z',
        'endTime' => '2026-01-01T10:10:00Z',
        'timelinePath' => [
            ['point' => 'geo:52.66,-8.63', 'durationMinutesOffsetFromStartTime' => '0'],
            ['point' => 'geo:52.67,-8.64', 'durationMinutesOffsetFromStartTime' => '2.5'],
        ],
    ],
], JSON_THROW_ON_ERROR));

if ($parsed['counts']['trackPoints'] !== 2 || $parsed['records'][0]['points'][1]['timestamp'] !== '2026-01-01T10:02:30.000Z') {
    throw new RuntimeException('Timeline path timestamp normalization failed.');
}

try {
    parse_timeline_file(json_encode([[
        'startTime' => '2026-01-01T10:00:00Z',
        'endTime' => '2026-01-01T10:10:00Z',
        'timelinePath' => [['point' => 'geo:95,-8.63', 'durationMinutesOffsetFromStartTime' => '0']],
    ]], JSON_THROW_ON_ERROR));
    throw new RuntimeException('Invalid coordinate was accepted.');
} catch (TimelineImportException) {
    // Expected validation failure.
}

echo "Parser smoke tests passed.\n";

