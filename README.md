# Yearly Google Timeline Visualizer

A self-hosted yearly movement replay built for the Google Timeline export format in `location-history.json`. It uses PHP 8.4+, SQLite, React, TypeScript, Vite, and MapLibre GL JS; no Google Maps Platform API is required.

## Run locally

Install the frontend dependencies once:

```sh
npm install
```

Start the PHP API in one terminal:

```sh
php -S 127.0.0.1:8080 -t public server.php
```

Start Vite in another terminal:

```sh
npm run dev
```

Open the Vite URL shown in the terminal, then import a Timeline JSON file from the UI. The SQLite database and retained raw import files are created under `storage/`, outside the public web root.

For a built self-hosted version:

```sh
npm run build
php -S 127.0.0.1:8080 -t public server.php
```

The built app is then served from the same PHP process.

## Import from the command line

The UI is the normal import path, but a CLI helper is available for initial setup or automation:

```sh
php scripts/import.php location-history.json
```

Imports are SHA-256 identified and normalized records have unique source fingerprints, so importing the same export again is safe.

## Configuration

Set `DATABASE_PATH` to use a different SQLite file. Set `VITE_MAP_STYLE_URL` before `npm run build` to use a different MapLibre-compatible style, or set `VITE_MAP_TILE_URL` to use a different raster tile template. The default basemap uses CARTO's public light tiles with OpenStreetMap attribution.

## Verification

```sh
php tests/parser_smoke.php
npm run build
```

The importer preserves visits and activity metadata, derives absolute UTC timestamps for timeline path points once, and the frontend keeps playback state in the browser. The map only renders the configurable lookback window, with each trail segment faded according to age.
