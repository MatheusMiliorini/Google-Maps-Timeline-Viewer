<?php

declare(strict_types=1);

require_once dirname(__DIR__) . '/backend/database.php';
require_once dirname(__DIR__) . '/backend/parser.php';
require_once dirname(__DIR__) . '/backend/importer.php';

header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Headers: Content-Type');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

function json_response(mixed $payload, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
    exit;
}

function request_path(): string
{
    return parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
}

try {
    $path = request_path();
    if ($path === '/api/years' && $_SERVER['REQUEST_METHOD'] === 'GET') {
        $pdo = database();
        $imports = $pdo->query('SELECT start_time, end_time FROM imports WHERE status = "completed" AND start_time IS NOT NULL AND end_time IS NOT NULL')->fetchAll();
        $years = [];
        foreach ($imports as $import) {
            $startYear = (int) (new DateTimeImmutable($import['start_time']))->format('Y');
            $endYear = (int) (new DateTimeImmutable($import['end_time']))->format('Y');
            for ($year = $startYear; $year <= $endYear; $year++) {
                $calendarStart = sprintf('%04d-01-01T00:00:00.000Z', $year);
                $calendarEnd = sprintf('%04d-01-01T00:00:00.000Z', $year + 1);
                $yearStart = max($import['start_time'], $calendarStart);
                $yearEnd = min($import['end_time'], $calendarEnd);
                $years[$year] ??= ['year' => $year, 'start' => null, 'end' => null];
                $years[$year]['start'] = $years[$year]['start'] === null || $yearStart < $years[$year]['start'] ? $yearStart : $years[$year]['start'];
                $years[$year]['end'] = $years[$year]['end'] === null || $yearEnd > $years[$year]['end'] ? $yearEnd : $years[$year]['end'];
            }
        }
        $pointCounts = $pdo->query("SELECT CAST(strftime('%Y', timestamp) AS INTEGER) AS year, COUNT(*) AS count FROM track_points GROUP BY year")->fetchAll();
        foreach ($pointCounts as $row) {
            $year = (int) $row['year'];
            $years[$year] ??= ['year' => $year, 'start' => null, 'end' => null];
            $years[$year]['trackPointCount'] = (int) $row['count'];
        }
        foreach ($years as &$year) {
            $year['trackPointCount'] ??= 0;
        }
        unset($year);
        ksort($years);
        json_response(array_values($years));
    }

    if (preg_match('#^/api/years/(\d{4})/track$#', $path, $matches) === 1 && $_SERVER['REQUEST_METHOD'] === 'GET') {
        $year = (int) $matches[1];
        $start = sprintf('%04d-01-01T00:00:00.000Z', $year);
        $end = sprintf('%04d-01-01T00:00:00.000Z', $year + 1);
        $statement = database()->prepare('SELECT timestamp AS t, latitude AS lat, longitude AS lng FROM track_points WHERE timestamp >= :start AND timestamp < :end ORDER BY timestamp ASC, sequence ASC, id ASC');
        $statement->execute(['start' => $start, 'end' => $end]);
        $points = array_map(static fn (array $point): array => [
            't' => $point['t'],
            'lat' => (float) $point['lat'],
            'lng' => (float) $point['lng'],
        ], $statement->fetchAll());
        json_response(['year' => $year, 'points' => $points]);
    }

    if ($path === '/api/imports' && $_SERVER['REQUEST_METHOD'] === 'POST') {
        if (!isset($_FILES['file']) || !is_array($_FILES['file'])) {
            json_response(['error' => 'Attach a Timeline JSON file using the file field.'], 422);
        }
        $file = $_FILES['file'];
        if ($file['error'] !== UPLOAD_ERR_OK) {
            json_response(['error' => 'The upload failed with code ' . (int) $file['error'] . '.'], 422);
        }
        if ((int) $file['size'] > 50 * 1024 * 1024) {
            json_response(['error' => 'Timeline files must be 50 MB or smaller.'], 413);
        }
        $json = file_get_contents((string) $file['tmp_name']);
        if ($json === false) {
            json_response(['error' => 'The uploaded file could not be read.'], 422);
        }
        json_response(import_timeline((string) $file['name'], $json), 201);
    }

    json_response(['error' => 'Not found.'], 404);
} catch (TimelineImportException $exception) {
    json_response(['error' => $exception->getMessage()], 422);
} catch (Throwable $exception) {
    error_log($exception->getMessage());
    json_response(['error' => 'The server could not complete that request.'], 500);
}
