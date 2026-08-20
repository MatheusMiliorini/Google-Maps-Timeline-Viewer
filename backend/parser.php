<?php

declare(strict_types=1);

final class TimelineImportException extends RuntimeException
{
}

function canonical_value(mixed $value): mixed
{
    if (!is_array($value)) {
        return $value;
    }

    if (array_is_list($value)) {
        return array_map('canonical_value', $value);
    }

    ksort($value);
    foreach ($value as $key => $item) {
        $value[$key] = canonical_value($item);
    }

    return $value;
}

function source_fingerprint(array $record): string
{
    $canonical = json_encode(canonical_value($record), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    return hash('sha256', $canonical);
}

function parse_timestamp(string $value, string $field, int $recordIndex): string
{
    try {
        $date = new DateTimeImmutable($value);
    } catch (Throwable) {
        throw new TimelineImportException("Record {$recordIndex}: {$field} must be a valid ISO-8601 timestamp.");
    }

    return $date->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.v\Z');
}

function parse_number(mixed $value, string $field, int $recordIndex, bool $allowNull = false): ?float
{
    if ($allowNull && ($value === null || $value === '')) {
        return null;
    }

    if (!is_int($value) && !is_float($value) && !is_string($value)) {
        throw new TimelineImportException("Record {$recordIndex}: {$field} must be numeric.");
    }

    $number = filter_var((string) $value, FILTER_VALIDATE_FLOAT);
    if ($number === false || !is_finite((float) $number)) {
        throw new TimelineImportException("Record {$recordIndex}: {$field} must be numeric.");
    }

    return (float) $number;
}

function parse_coordinate(mixed $value, string $field, int $recordIndex): array
{
    if (!is_string($value) || !preg_match('/^geo:\s*([-+]?(?:\d+\.?\d*|\.\d+))\s*,\s*([-+]?(?:\d+\.?\d*|\.\d+))$/', $value, $matches)) {
        throw new TimelineImportException("Record {$recordIndex}: {$field} must use the geo:<latitude>,<longitude> format.");
    }

    $latitude = (float) $matches[1];
    $longitude = (float) $matches[2];
    if ($latitude < -90 || $latitude > 90 || $longitude < -180 || $longitude > 180) {
        throw new TimelineImportException("Record {$recordIndex}: {$field} contains an out-of-range coordinate.");
    }

    return [$latitude, $longitude];
}

function parse_probability(mixed $value, string $field, int $recordIndex): ?float
{
    $probability = parse_number($value, $field, $recordIndex, true);
    if ($probability !== null && ($probability < 0 || $probability > 1)) {
        throw new TimelineImportException("Record {$recordIndex}: {$field} must be between 0 and 1.");
    }

    return $probability;
}

function validate_record(array $record, int $recordIndex): array
{
    if (!isset($record['startTime'], $record['endTime'])) {
        throw new TimelineImportException("Record {$recordIndex}: startTime and endTime are required.");
    }

    $startTime = parse_timestamp((string) $record['startTime'], 'startTime', $recordIndex);
    $endTime = parse_timestamp((string) $record['endTime'], 'endTime', $recordIndex);
    $kindKeys = array_values(array_filter(['visit', 'activity', 'timelinePath'], static fn (string $key): bool => array_key_exists($key, $record)));
    if (count($kindKeys) !== 1) {
        throw new TimelineImportException("Record {$recordIndex}: exactly one of visit, activity, or timelinePath is required.");
    }

    $kind = $kindKeys[0];
    $fingerprint = source_fingerprint($record);
    $normalized = [
        'kind' => $kind,
        'fingerprint' => $fingerprint,
        'start_time' => $startTime,
        'end_time' => $endTime,
    ];

    if ($kind === 'timelinePath') {
        if (!is_array($record[$kind])) {
            throw new TimelineImportException("Record {$recordIndex}: timelinePath must be an array.");
        }

        $normalized['points'] = [];
        foreach ($record[$kind] as $sequence => $point) {
            if (!is_array($point) || !array_key_exists('point', $point) || !array_key_exists('durationMinutesOffsetFromStartTime', $point)) {
                throw new TimelineImportException("Record {$recordIndex}, path point {$sequence}: point and durationMinutesOffsetFromStartTime are required.");
            }
            [$latitude, $longitude] = parse_coordinate($point['point'], 'timelinePath.point', $recordIndex);
            $offsetMinutes = parse_number($point['durationMinutesOffsetFromStartTime'], 'durationMinutesOffsetFromStartTime', $recordIndex);
            if ($offsetMinutes < 0) {
                throw new TimelineImportException("Record {$recordIndex}: durationMinutesOffsetFromStartTime cannot be negative.");
            }

            $base = new DateTimeImmutable($startTime);
            $absoluteSeconds = (float) $base->format('U.u') + ($offsetMinutes * 60);
            $timestamp = DateTimeImmutable::createFromFormat(
                'U.u',
                number_format($absoluteSeconds, 6, '.', ''),
                new DateTimeZone('UTC'),
            );
            if ($timestamp === false) {
                throw new TimelineImportException("Record {$recordIndex}: could not construct a timeline path timestamp.");
            }

            $normalized['points'][] = [
                'timestamp' => $timestamp->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.v\Z'),
                'latitude' => $latitude,
                'longitude' => $longitude,
                'sequence' => (int) $sequence,
                'fingerprint' => hash('sha256', $fingerprint . ':' . $sequence . ':' . $timestamp->format('U.u') . ':' . $latitude . ':' . $longitude),
            ];
        }
    } elseif ($kind === 'activity') {
        $activity = $record[$kind];
        if (!is_array($activity)) {
            throw new TimelineImportException("Record {$recordIndex}: activity must be an object.");
        }
        [$startLatitude, $startLongitude] = parse_coordinate($activity['start'] ?? null, 'activity.start', $recordIndex);
        [$endLatitude, $endLongitude] = parse_coordinate($activity['end'] ?? null, 'activity.end', $recordIndex);
        $normalized['activity'] = [
            'start_latitude' => $startLatitude,
            'start_longitude' => $startLongitude,
            'end_latitude' => $endLatitude,
            'end_longitude' => $endLongitude,
            'distance_meters' => parse_number($activity['distanceMeters'] ?? null, 'distanceMeters', $recordIndex, true),
            'activity_type' => isset($activity['topCandidate']['type']) ? (string) $activity['topCandidate']['type'] : null,
            'probability' => parse_probability($activity['probability'] ?? null, 'activity.probability', $recordIndex),
        ];
    } else {
        $visit = $record[$kind];
        if (!is_array($visit)) {
            throw new TimelineImportException("Record {$recordIndex}: visit must be an object.");
        }
        $candidate = is_array($visit['topCandidate'] ?? null) ? $visit['topCandidate'] : [];
        [$latitude, $longitude] = parse_coordinate($candidate['placeLocation'] ?? null, 'visit.topCandidate.placeLocation', $recordIndex);
        $normalized['visit'] = [
            'latitude' => $latitude,
            'longitude' => $longitude,
            'place_id' => isset($candidate['placeID']) ? (string) $candidate['placeID'] : null,
            'semantic_type' => isset($candidate['semanticType']) ? (string) $candidate['semanticType'] : null,
            'hierarchy_level' => isset($visit['hierarchyLevel']) ? (int) parse_number($visit['hierarchyLevel'], 'visit.hierarchyLevel', $recordIndex) : null,
            'probability' => parse_probability($visit['probability'] ?? null, 'visit.probability', $recordIndex),
        ];
    }

    return $normalized;
}

function parse_timeline_file(string $json): array
{
    try {
        $records = json_decode($json, true, 512, JSON_THROW_ON_ERROR);
    } catch (JsonException $exception) {
        throw new TimelineImportException('The uploaded file is not valid JSON: ' . $exception->getMessage());
    }

    if (!is_array($records) || !array_is_list($records)) {
        throw new TimelineImportException('The Timeline export must be a top-level JSON array.');
    }
    if ($records === []) {
        throw new TimelineImportException('The Timeline export contains no records.');
    }

    $normalized = [];
    $minTime = null;
    $maxTime = null;
    $counts = ['records' => count($records), 'visits' => 0, 'activities' => 0, 'timelinePaths' => 0, 'trackPoints' => 0];

    foreach ($records as $index => $record) {
        if (!is_array($record)) {
            throw new TimelineImportException("Record {$index}: each record must be an object.");
        }
        $item = validate_record($record, $index);
        $normalized[] = $item;
        $counts[
            $item['kind'] === 'visit' ? 'visits' : ($item['kind'] === 'activity' ? 'activities' : 'timelinePaths')
        ]++;
        $counts['trackPoints'] += count($item['points'] ?? []);
        $minTime = $minTime === null || $item['start_time'] < $minTime ? $item['start_time'] : $minTime;
        $maxTime = $maxTime === null || $item['end_time'] > $maxTime ? $item['end_time'] : $maxTime;
    }

    return ['records' => $normalized, 'counts' => $counts, 'start_time' => $minTime, 'end_time' => $maxTime];
}
