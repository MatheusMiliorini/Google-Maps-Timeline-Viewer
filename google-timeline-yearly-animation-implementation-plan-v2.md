# Yearly Google Timeline Movement Visualizer — Implementation Plan

## 1. Goal

Build a self-hosted web application that imports Google Maps Timeline export JSON and visualizes a user's movement over an entire calendar year as an animated map.

The primary experience is a yearly playback:

- Select a year.
- The map shows the user's movement chronologically.
- Press Play to animate movement through the year.
- A scrubber behaves like a video/music timeline and can jump to any point in the year.
- The current location is shown with a moving marker.
- Previously travelled movement remains as a fading "ghost trail".
- Trail duration is configurable.
- The application is private/self-hosted and intended for the owner and possibly a few friends.

Do **not** depend on a Google Maps Timeline API. Google Timeline data should be imported from an exported JSON file.

---

## 2. Product Scope

### MVP

The first implementation should support:

1. Import a Google Timeline JSON export.
2. Parse the current Timeline JSON structure described below.
3. Normalize the data into a database model.
4. Select a year containing imported data.
5. Display a world map.
6. Replay movement through the selected year.
7. Pause/resume playback.
8. Scrub to arbitrary dates/times in the year.
9. Configure playback speed.
10. Configure ghost-trail duration.
11. Show the current animated position.
12. Render the trail with age-based fading.
13. Avoid accumulating the entire year's path on screen.
14. Preserve imported historical data so it does not need to be re-imported for every viewing session.

### Explicitly out of scope for MVP

Do not initially build:

- Automatic Google account synchronization.
- Reverse geocoding of every coordinate.
- Route reconstruction using road networks.
- Social features.
- Public sharing.
- User accounts/authentication beyond whatever basic private-app protection the deployment needs.
- Advanced analytics/dashboarding.
- Full visit/place UI.
- Transport-mode visualization beyond preserving the imported activity data.
- Mobile native application.

Keep the architecture extensible so those features can be added later.

---

## 3. Current Google Timeline JSON Schema

The observed export is a top-level JSON array containing 1,072 records.

Every record has:

- `startTime`
- `endTime`
- exactly one of:
  - `visit`
  - `activity`
  - `timelinePath`

Observed counts:

- `visit`: 362
- `activity`: 305
- `timelinePath`: 405

Example schema:

```json
[
  {
    "startTime": "ISO-8601 string",
    "endTime": "ISO-8601 string",

    "visit": {
      "hierarchyLevel": "string",
      "topCandidate": {
        "probability": "string",
        "semanticType": "string",
        "placeID": "string",
        "placeLocation": "geo:<latitude>,<longitude>"
      },
      "probability": "string"
    },

    "activity": {
      "probability": "string",
      "start": "geo:<latitude>,<longitude>",
      "end": "geo:<latitude>,<longitude>",
      "distanceMeters": "string",
      "topCandidate": {
        "type": "string",
        "probability": "string"
      }
    },

    "timelinePath": [
      {
        "point": "geo:<latitude>,<longitude>",
        "durationMinutesOffsetFromStartTime": "string"
      }
    ]
  }
]
```

Important:

- Numeric-looking values are represented as strings in the export.
- Coordinates use `geo:<latitude>,<longitude>`.
- A `timelinePath` point's timestamp is derived from:
  - `record.startTime`
  - plus `durationMinutesOffsetFromStartTime`.

Example:

```text
record.startTime = 2026-08-20T10:00:00Z

point A -> offset 0
point B -> offset 2
point C -> offset 5

=> A at 10:00
=> B at 10:02
=> C at 10:05
```

The `timelinePath` data is the primary source for the animated movement track.

---

## 4. Recommended Technology Stack

The application is self-hosted.

Suggested stack:

### Backend

- PHP 8.x
- Laravel or Symfony
- SQLite

SQLite is the only database required for this application.
Do not add another database unless a future requirement genuinely makes SQLite insufficient.

Either Laravel or Symfony is acceptable. Prefer the framework already used by the project/agent unless there is a strong reason to choose otherwise.

Backend responsibilities:

- Timeline JSON import
- Validation
- Parsing
- Normalization
- Deduplication/upsert
- Year/date-range API
- Serving normalized movement data
- Optional import statistics

### Frontend

- React
- TypeScript
- Vite (or existing project-standard build tool)

### Map

Preferred:

- MapLibre GL JS
- An appropriate OpenStreetMap-compatible tile provider

Reason:

- The application does not need Google Maps APIs for the core visualization.
- Historical coordinates are already known.
- Avoid introducing Google Maps Platform billing/quotas unnecessarily.

The exact map tile provider should be selectable via configuration.

### Database

SQLite.

A relational schema is sufficient for this personal/self-hosted application.

SQLite is preferred here because:

- The app is primarily single-user or very low concurrency.
- The dataset is small enough that SQLite is more than capable.
- It removes the need to run a separate database service.
- Backups are simple: the database is a single file.
- Deployment becomes substantially simpler.
- Spatial extensions are not required for the MVP.

Do not introduce spatial extensions or another spatial database unless a later feature genuinely requires it.

---

## 5. High-Level Architecture

```text
Google Timeline export
        |
        v
   Import endpoint/UI
        |
        v
     Parser
        |
        +--------------------+
        |                    |
        v                    v
   track_points          activities
        |                    |
        +---------+----------+
                  |
                  v
               SQLite
                  |
                  v
          Year API endpoint
                  |
                  v
        React / TypeScript UI
                  |
                  v
             MapLibre
                  |
                  v
       Animated yearly replay
```

The raw uploaded JSON should also optionally be retained for reproducibility/debugging, but the normalized database should be the primary data source for the visualization.

---

## 6. Data Model

Keep raw imported records logically separate from normalized visualization data.

Use SQLite migrations/schema management provided by the chosen PHP framework.

### `imports`

Tracks uploaded files/import batches.

Suggested fields:

```text
id
filename
file_hash
imported_at
record_count
status
error_message
```

Use a file hash to identify repeated imports.

### `activities`

Represents Timeline `activity` records.

Suggested fields:

```text
id
import_id
start_time
end_time
start_latitude
start_longitude
end_latitude
end_longitude
distance_meters
activity_type
probability
```

Preserve the source record where useful.

### `track_points`

This is the core animation dataset.

Suggested fields:

```text
id
activity_id nullable
import_id
timestamp
latitude
longitude
sequence
```

Recommended indexes:

```text
(timestamp)
(timestamp, latitude, longitude)
```

If the application treats a `timelinePath` as a journey/segment, it may be useful to add:

```text
track_group_id
```

or a dedicated `journeys` table.

### `visits`

Represents Timeline `visit` records.

Suggested fields:

```text
id
import_id
start_time
end_time
latitude
longitude
place_id
semantic_type
hierarchy_level
probability
```

Visits are not required for MVP rendering but should be preserved because they are useful later.

---

## 7. Coordinate Parsing

Create one reusable coordinate parser for strings of the form:

```text
geo:<latitude>,<longitude>
```

Requirements:

- Validate the `geo:` prefix.
- Parse latitude and longitude as floating point numbers.
- Validate latitude is between -90 and 90.
- Validate longitude is between -180 and 180.
- Reject malformed coordinates with a useful import error.
- Do not silently accept invalid coordinates.

Do not rely on stringly-typed values after import. Convert probabilities, offsets, and distances to appropriate numeric/database types.

---

## 8. Timeline Path Timestamp Construction

For each `timelinePath` record:

```text
base_time = record.startTime

for each path point:
    timestamp =
        base_time
        + durationMinutesOffsetFromStartTime minutes
```

Store the resulting absolute timestamp in `track_points`.

Do not calculate offsets again on every animation frame.

Normalize them once during import.

Preserve `sequence` so the original point ordering remains explicit.

---

## 9. Handling `activity` Records

Activity records contain:

- start coordinate
- end coordinate
- distance
- transport/activity type

For MVP:

- Store all activity metadata.
- Do not fabricate intermediate GPS points from the activity start/end.
- Prefer actual `timelinePath` points for continuous rendering.

If there is no corresponding `timelinePath`, the UI may optionally represent the activity as a lower-fidelity segment between start/end, but this should be a deliberate fallback and visually distinguishable if implemented.

Do not pretend a straight line is the actual path.

---

## 10. Handling `visit` Records

Visits are primarily semantic/place data.

For MVP:

- Store them.
- They do not need to be rendered by default.

Possible future feature:

- Show visited places.
- Show labels/tooltips.
- Show place categories.
- Highlight long stays.

---

## 11. Import Pipeline

Create a user-facing import flow.

Example UI:

```text
Import Google Timeline

[ Drag Timeline.json here ]

or

[ Choose file ]

[ Import ]
```

After import, show:

```text
Import complete

Records: 1,072
Visits: 362
Activities: 305
Timeline paths: 405
Track points: N
Date range: YYYY-MM-DD → YYYY-MM-DD
```

### Import behavior

The importer must be idempotent.

Uploading the same export multiple times must not create duplicate track points or duplicate semantic records.

Recommended approach:

- Calculate file hash.
- Store import metadata.
- Use stable source/record fingerprints where needed.
- Upsert normalized data.
- Ensure database constraints/indexes prevent duplicate data.

If the complete file contains overlapping historical data, merge it safely rather than replacing the entire database blindly.

---

## 12. API

Keep the API small.

### `POST /api/imports`

Upload a Timeline JSON file.

Response should include:

- import status
- counts
- date range
- validation errors/warnings

### `GET /api/years`

Return years with available data.

Example:

```json
[
  {
    "year": 2024,
    "start": "2024-01-03T08:00:00Z",
    "end": "2024-12-29T21:30:00Z",
    "trackPointCount": 12345
  },
  {
    "year": 2025,
    "start": "2025-01-01T09:20:00Z",
    "end": "2025-12-31T22:10:00Z",
    "trackPointCount": 15678
  }
]
```

### `GET /api/years/{year}/track`

Return the movement data required for the selected year's replay.

Initially it is acceptable to return all points for the year if the dataset is small.

Use a compact JSON format.

Example:

```json
{
  "year": 2026,
  "points": [
    {
      "t": "2026-01-01T10:00:00Z",
      "lat": 52.66,
      "lng": -8.63
    }
  ]
}
```

Consider returning timestamps as Unix milliseconds in the production format if that significantly reduces payload size.

### Future optimization

If datasets become large, add:

- date-range querying
- viewport filtering
- server-side simplification
- streaming
- precomputed yearly/weekly summaries

Do not prematurely implement those optimizations.

---

## 13. Year Playback Model

The central frontend state should include:

```text
selectedYear
playbackTime
isPlaying
playbackSpeed
trailDuration
```

The playback timeline represents:

```text
January 1 00:00:00
        →
December 31 23:59:59
```

The actual available data may begin later or end earlier. Preserve calendar-year semantics for the main scrubber.

Map state should be derived from `playbackTime`.

---

## 14. Playback Engine

Implement playback using `requestAnimationFrame` or an equivalent browser animation loop.

Do not use one `setInterval` per GPS point.

Conceptually:

```ts
while (playing) {
    const elapsedRealTime = now - previousFrameTime;

    playbackTime += elapsedRealTime * playbackRate;

    render(playbackTime);
}
```

Use a consistent internal representation such as Unix milliseconds.

Playback speed should be configurable.

Example options:

```text
0.25x
0.5x
1x
2x
5x
10x
20x
50x
100x
```

The interpretation of speed is up to the UI implementation, but it should make the full-year animation finish in a practical amount of time.

---

## 15. Scrubbing

The year timeline should act like a video editor/player.

Requirements:

- Click anywhere on the timeline.
- Drag the playhead.
- Immediately update `playbackTime`.
- Pause playback while dragging.
- Resume only if that behavior is explicitly desired.
- Do not reload data from the server while scrubbing.

Once the year's point dataset is loaded, scrubbing should be instant.

---

## 16. Finding the Current Position

Do not search the entire point array on every animation frame.

Because `track_points` are sorted chronologically:

- Maintain the current point index.
- Advance it as `playbackTime` increases.
- When scrubbing backwards, use binary search to locate the relevant index.
- Use interpolation between neighboring points when appropriate.

For example, if:

```text
P1 at 10:00
P2 at 10:05
```

and playback time is 10:02:30, interpolate between P1 and P2.

This produces a smooth marker even when Timeline samples are sparse.

---

## 17. Ghost Trail Rendering

The visible trail should be based on a configurable lookback window.

Example:

```text
trailDuration = 14 days
```

Visible points satisfy:

```text
point.timestamp <= playbackTime
AND
point.timestamp >= playbackTime - trailDuration
```

Do not delete historical data from the database.

The renderer simply changes which points are visible.

### Fade function

A simple linear fade is acceptable:

```ts
ageRatio = age / trailDuration
opacity = 1 - ageRatio
```

A non-linear fade is preferred for a more polished result:

```ts
opacity = Math.pow(1 - ageRatio, 2)
```

Clamp to `[0, 1]`.

The newest trail should be visually strong; older portions should become increasingly transparent.

---

## 18. Important Rendering Detail

A single polyline cannot express a smooth per-segment opacity gradient in all rendering stacks.

Do not force the entire trail into one opaque line if this prevents the fade effect.

Possible implementations:

### Option A — line segments

Render short segments:

```text
P0 -> P1
P1 -> P2
P2 -> P3
...
```

with each segment assigned an opacity based on age.

### Option B — layered line buckets

Bucket segments by age:

```text
0-20% old
20-40%
40-60%
60-80%
80-100% recent
```

and render each bucket with different opacity.

### Option C — custom WebGL layer

Use only if necessary for performance.

Start with the simplest implementation that visually satisfies the effect.

---

## 19. Data Reduction / Performance

Do not assume the raw data must always be rendered one-to-one.

Start with raw points.

Then measure.

If necessary, add preprocessing such as:

- temporal resampling
- point decimation
- Douglas-Peucker simplification
- fixed-time-interval interpolation

Do not simplify away meaningful movement.

The first goal is correctness and visual quality, not theoretical maximum optimization.

---

## 20. Map Behavior

At year load:

- Fit the map to the year's overall bounds.
- Do not constantly re-center the map while playing unless the user explicitly enables follow mode.

Suggested controls:

```text
[ Follow marker ]
[ Reset view ]
```

Default should be a stable map position so the yearly movement pattern is visible.

For very large geographic coverage, a global/world view is reasonable.

---

## 21. UI Layout

Suggested initial layout:

```text
┌──────────────────────────────────────────────┐
│ Year: [ 2026 ▼ ]                             │
├──────────────────────────────────────────────┤
│                                              │
│                                              │
│                    MAP                       │
│                                              │
│                        ●                     │
│                       ╱                      │
│                  ▓▓▓▓╱                       │
│               ▒▒▒▒▒                         │
│                                              │
├──────────────────────────────────────────────┤
│ 00:00  Jan ───────●────────────── Dec  23:59 │
│             [▶] [1x]                         │
├──────────────────────────────────────────────┤
│ Trail: [7d] [14d] [30d] [90d] [All]         │
└──────────────────────────────────────────────┘
```

Do not overbuild the UI before the playback engine works.

---

## 22. Recommended First Milestone

Build a vertical slice before implementing all features.

### Milestone 1

Hardcode a small subset of normalized track points and prove:

- map renders
- points render
- playhead advances
- marker moves
- trail appears
- trail fades
- scrubber works

This validates the hardest UX/visual concept early.

### Milestone 2

Implement real Timeline JSON import and normalization.

### Milestone 3

Connect real database/API data to the frontend.

### Milestone 4

Add year selection, speeds, trail settings, import UI, and polish.

### Milestone 5

Test with a full real-world year.

---

## 23. Testing Strategy

### Parser tests

Test:

- valid ISO timestamps
- malformed timestamps
- valid `geo:` coordinates
- malformed coordinates
- missing optional fields
- numeric strings
- negative/decimal coordinates
- offsets of `0`
- large offsets
- multiple timeline path points
- empty timeline paths
- duplicate imports

### Data normalization tests

Test:

- correct absolute timestamps
- correct point ordering
- correct date/year assignment
- activity metadata preservation
- visit metadata preservation

### Playback tests

Test:

- initial state
- play
- pause
- seek forward
- seek backward
- year boundary
- end of year
- interpolation
- trail expiration
- trail duration changes

### Visual/manual QA

Test at least:

- a day with many points
- a sparse day
- a long gap between journeys
- international travel
- crossing midnight
- crossing time zones
- January 1
- December 31
- a year with little/no movement
- a year with large geographic spread

---

## 24. Time Zones

Be deliberate about timestamps.

Timeline records may contain timezone offsets or UTC timestamps.

Store normalized timestamps in UTC.

For UI display:

- Convert to the user's configured/local timezone.
- Make the chosen display timezone explicit in code.
- Avoid mixing local date calculations with UTC calculations accidentally.

The definition of "year" must be consistent.

For the initial personal app, the user's local timezone is an acceptable default.

---

## 25. Security

Even though this is a personal app:

- Treat Timeline data as highly private location history.
- Never log raw coordinates unnecessarily.
- Never expose uploaded files publicly.
- Validate upload sizes.
- Validate JSON structure.
- Do not trust MIME type alone.
- Store uploads outside the public web root.
- Avoid exposing raw import files through the API.
- If friends will eventually access it, add proper authentication before exposing it outside the trusted network.

If deployed only on a private LAN/Tailscale/VPN, keep the application network-restricted.

---

## 26. Deployment

The app should be container-friendly.

Suggested services:

```text
app
frontend (or static assets served by app/reverse proxy)
SQLite database file
```

There is no separate database container or database server.

Optional:

```text
nginx
```

If the existing infrastructure already provides a reverse proxy, integrate with that rather than introducing another one.

Environment/configuration should include:

```text
DATABASE_PATH
APP_URL
MAP_TILE_URL
MAP_STYLE_URL
```

Do not hardcode external tile provider credentials.

---

## 27. Importing Multiple Years

The application should not assume one file equals one year.

A single import may contain:

```text
2023
2024
2025
2026
```

The importer should discover the date range automatically.

The UI should show only years for which data exists.

---

## 28. Preserve Source Fidelity

Do not modify or simplify the source data during ingestion beyond type normalization.

Recommended approach:

1. Preserve original import file metadata.
2. Normalize into relational tables.
3. Preserve original sequence ordering.
4. Keep raw semantic values where useful.
5. Generate derived timestamps once.
6. Generate visualization-friendly data from normalized data.

This makes later improvements possible without requiring another Google export.

---

## 29. Future Features (Do Not Implement in MVP)

Potential future directions:

### Year comparison

Compare 2024 and 2025.

### Multi-year replay

```text
2019 → 2020 → 2021 → ... → 2026
```

### Transport visualization

Different styles/icons for:

```text
walking
driving
cycling
train
flight
```

### Statistics

During playback:

```text
distance travelled
countries visited
cities visited
number of journeys
number of visits
```

### Visit layer

Show important places.

### Heatmap mode

Show frequently visited regions.

### Full-year accumulated mode

Disable fading and intentionally show the entire accumulated year.

### Playback presets

```text
Entire year in 30 seconds
Entire year in 2 minutes
Entire year in 10 minutes
```

### Sharing

Generate a read-only playback URL.

---

## 30. Definition of Done for MVP

The MVP is complete when:

- A Timeline JSON file can be imported successfully.
- Imported records are persisted in SQLite.
- Duplicate imports do not create duplicate normalized data.
- The application can list available years.
- A year can be selected.
- The map loads the selected year's track data.
- The user can press Play.
- The marker moves chronologically through the year.
- The map trail follows the movement.
- The trail fades with age.
- Trail duration can be changed without reloading the source data.
- Playback can be paused.
- Playback can be scrubbed forwards/backwards.
- Playback speed can be changed.
- Scrubbing is responsive.
- The year can reach its end cleanly.
- The application works using real imported Timeline data.
- No Google Maps Platform API is required for the core visualization.
- The application can run on the user's own server.

---

## 31. Implementation Order

Recommended order for the coding agent:

1. Inspect the existing project/repository and determine the framework/build conventions.
2. Create database migrations/models for imports, activities, visits, and track points.
3. Implement robust `geo:` parsing.
4. Implement Timeline JSON validation and parsing.
5. Implement deterministic/idempotent import logic.
6. Add import endpoint and basic import UI.
7. Add `/api/years`.
8. Add `/api/years/{year}/track`.
9. Build the map screen with MapLibre.
10. Implement normalized point loading for one selected year.
11. Implement a basic moving marker.
12. Implement the yearly playback clock.
13. Implement the year scrubber.
14. Implement binary search/current-point lookup and interpolation.
15. Implement configurable ghost-trail windows.
16. Implement trail fading.
17. Add playback speed controls.
18. Add year selection.
19. Add import statistics/status UI.
20. Test with the full real Timeline export.
21. Profile and optimize only after correctness is established.
22. Package for self-hosted deployment.

---

## 32. Engineering Principles

- Prefer simple, explicit code over clever abstractions.
- Keep import/parsing code isolated from rendering code.
- Normalize timestamps and coordinates once.
- Keep playback state in the frontend.
- Do not recompute all historical data every animation frame.
- Use sorted time-series data and binary search where appropriate.
- Keep raw source data separate from derived visualization data.
- Do not call a routing API to recreate a historical path that already exists.
- Measure performance with real data before optimizing.
- Treat historical location data as sensitive.
- Avoid vendor lock-in where practical.

The core product is the **year-long animated replay with a configurable fading trail**. Everything else should support that experience rather than distract from it.
