<?php

declare(strict_types=1);

require_once __DIR__ . '/database.php';
require_once __DIR__ . '/parser.php';

function import_timeline(string $filename, string $json): array
{
    $hash = hash('sha256', $json);
    $pdo = database();
    $existing = $pdo->prepare('SELECT * FROM imports WHERE file_hash = :file_hash LIMIT 1');
    $existing->execute(['file_hash' => $hash]);
    $existingImport = $existing->fetch();
    if ($existingImport !== false) {
        return [
            'status' => 'already_imported',
            'duplicate' => true,
            'import' => format_import($existingImport),
        ];
    }

    $parsed = parse_timeline_file($json);
    $now = (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.v\Z');

    $pdo->beginTransaction();
    try {
        $insertImport = $pdo->prepare(<<<'SQL'
INSERT INTO imports (filename, file_hash, imported_at, record_count, visit_count, activity_count, path_count, track_point_count, start_time, end_time, status)
VALUES (:filename, :file_hash, :imported_at, :record_count, :visit_count, :activity_count, :path_count, :track_point_count, :start_time, :end_time, 'completed')
SQL);
        $insertImport->execute([
            'filename' => basename($filename) ?: 'timeline.json',
            'file_hash' => $hash,
            'imported_at' => $now,
            'record_count' => $parsed['counts']['records'],
            'visit_count' => $parsed['counts']['visits'],
            'activity_count' => $parsed['counts']['activities'],
            'path_count' => $parsed['counts']['timelinePaths'],
            'track_point_count' => $parsed['counts']['trackPoints'],
            'start_time' => $parsed['start_time'],
            'end_time' => $parsed['end_time'],
        ]);
        $importId = (int) $pdo->lastInsertId();

        $insertActivity = $pdo->prepare(<<<'SQL'
INSERT OR IGNORE INTO activities (import_id, source_fingerprint, start_time, end_time, start_latitude, start_longitude, end_latitude, end_longitude, distance_meters, activity_type, probability)
VALUES (:import_id, :source_fingerprint, :start_time, :end_time, :start_latitude, :start_longitude, :end_latitude, :end_longitude, :distance_meters, :activity_type, :probability)
SQL);
        $insertVisit = $pdo->prepare(<<<'SQL'
INSERT OR IGNORE INTO visits (import_id, source_fingerprint, start_time, end_time, latitude, longitude, place_id, semantic_type, hierarchy_level, probability)
VALUES (:import_id, :source_fingerprint, :start_time, :end_time, :latitude, :longitude, :place_id, :semantic_type, :hierarchy_level, :probability)
SQL);
        $insertPoint = $pdo->prepare(<<<'SQL'
INSERT OR IGNORE INTO track_points (import_id, track_group_id, source_fingerprint, timestamp, latitude, longitude, sequence)
VALUES (:import_id, :track_group_id, :source_fingerprint, :timestamp, :latitude, :longitude, :sequence)
SQL);

        $inserted = ['activities' => 0, 'visits' => 0, 'trackPoints' => 0];
        foreach ($parsed['records'] as $record) {
            if ($record['kind'] === 'activity') {
                $insertActivity->execute([
                    'import_id' => $importId,
                    'source_fingerprint' => $record['fingerprint'],
                    'start_time' => $record['start_time'],
                    'end_time' => $record['end_time'],
                    ...$record['activity'],
                ]);
                $inserted['activities'] += $insertActivity->rowCount();
            } elseif ($record['kind'] === 'visit') {
                $insertVisit->execute([
                    'import_id' => $importId,
                    'source_fingerprint' => $record['fingerprint'],
                    'start_time' => $record['start_time'],
                    'end_time' => $record['end_time'],
                    ...$record['visit'],
                ]);
                $inserted['visits'] += $insertVisit->rowCount();
            } else {
                foreach ($record['points'] as $point) {
                    $insertPoint->execute([
                        'import_id' => $importId,
                        'track_group_id' => $record['fingerprint'],
                        'source_fingerprint' => $point['fingerprint'],
                        'timestamp' => $point['timestamp'],
                        'latitude' => $point['latitude'],
                        'longitude' => $point['longitude'],
                        'sequence' => $point['sequence'],
                    ]);
                    $inserted['trackPoints'] += $insertPoint->rowCount();
                }
            }
        }

        $rawDirectory = dirname(__DIR__) . '/storage/imports';
        if (!is_dir($rawDirectory)) {
            mkdir($rawDirectory, 0770, true);
        }
        file_put_contents($rawDirectory . '/' . $hash . '.json', $json, LOCK_EX);
        $pdo->commit();
    } catch (Throwable $exception) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $exception;
    }

    $import = $pdo->prepare('SELECT * FROM imports WHERE id = :id');
    $import->execute(['id' => $importId]);
    $row = $import->fetch();

    return [
        'status' => 'imported',
        'duplicate' => false,
        'import' => format_import($row),
        'inserted' => $inserted,
    ];
}

function format_import(array $import): array
{
    return [
        'id' => (int) $import['id'],
        'filename' => $import['filename'],
        'importedAt' => $import['imported_at'],
        'recordCount' => (int) $import['record_count'],
        'visitCount' => (int) $import['visit_count'],
        'activityCount' => (int) $import['activity_count'],
        'timelinePathCount' => (int) $import['path_count'],
        'trackPointCount' => (int) $import['track_point_count'],
        'start' => $import['start_time'],
        'end' => $import['end_time'],
        'status' => $import['status'],
    ];
}
