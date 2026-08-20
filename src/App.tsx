import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LngLatBounds, Map as MapLibreMap, Marker, NavigationControl, type StyleSpecification } from 'maplibre-gl';
import { fetchTrack, fetchYears, importTimeline } from './api';
import { formatDateTime, formatDuration, interpolatePosition, trailSegments, yearEnd, yearStart } from './playback';
import type { ImportResponse, TrackPoint, YearSummary } from './types';

const TRAIL_OPTIONS = [7, 14, 30, 90, 365];
const SPEED_OPTIONS = [0.25, 0.5, 1, 2, 5, 10, 20, 50, 100];
const MAP_STYLE_URL = import.meta.env.VITE_MAP_STYLE_URL;
const MAP_TILE_URL = import.meta.env.VITE_MAP_TILE_URL || 'https://a.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png';
const DEFAULT_MAP_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    basemap: {
      type: 'raster',
      tiles: [MAP_TILE_URL],
      tileSize: 256,
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
    },
  },
  layers: [{ id: 'basemap', type: 'raster', source: 'basemap', paint: { 'raster-fade-duration': 0 } }],
};

type TrailSegment = ReturnType<typeof trailSegments>[number];

function renderTrailOverlay(svg: SVGSVGElement, map: MapLibreMap, segments: TrailSegment[]): void {
  const width = map.getContainer().clientWidth;
  const height = map.getContainer().clientHeight;
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.replaceChildren();

  const svgNamespace = 'http://www.w3.org/2000/svg';
  const paths: SVGPathElement[] = [];
  segments.forEach((segment) => {
    const from = map.project(segment.coordinates[0]);
    const to = map.project(segment.coordinates[1]);
    const pathData = `M ${from.x} ${from.y} L ${to.x} ${to.y}`;

    const glow = document.createElementNS(svgNamespace, 'path');
    glow.setAttribute('d', pathData);
    glow.setAttribute('fill', 'none');
    glow.setAttribute('stroke', '#69e6b1');
    glow.setAttribute('stroke-width', '16');
    glow.setAttribute('stroke-linecap', 'round');
    glow.setAttribute('opacity', String(Math.max(0.08, segment.opacity * 0.24)));
    paths.push(glow);

    const line = document.createElementNS(svgNamespace, 'path');
    line.setAttribute('d', pathData);
    line.setAttribute('fill', 'none');
    line.setAttribute('stroke', '#0b9f6b');
    line.setAttribute('stroke-width', '7');
    line.setAttribute('stroke-linecap', 'round');
    line.setAttribute('opacity', String(Math.max(0.24, segment.opacity)));
    paths.push(line);
  });

  svg.append(...paths);
}

function App() {
  const [years, setYears] = useState<YearSummary[]>([]);
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [points, setPoints] = useState<TrackPoint[]>([]);
  const [playbackTime, setPlaybackTime] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [trailDays, setTrailDays] = useState(14);
  const [followMarker, setFollowMarker] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isTrackLoading, setIsTrackLoading] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const [importSummary, setImportSummary] = useState<ImportResponse | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const trailOverlayRef = useRef<SVGSVGElement | null>(null);
  const trailSegmentsRef = useRef<TrailSegment[]>([]);
  const animationFrameRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number | null>(null);
  const mapErrorReportedRef = useRef(false);
  const playbackTimeRef = useRef<number | null>(null);
  const pointsRef = useRef<TrackPoint[]>([]);
  const selectedYearRef = useRef<number | null>(null);
  const trailDaysRef = useRef(trailDays);
  const followMarkerRef = useRef(followMarker);

  const year = selectedYear ?? years[years.length - 1]?.year ?? null;
  const start = year === null ? 0 : yearStart(year);
  const end = year === null ? 1 : yearEnd(year);
  const currentTime = playbackTime ?? start;

  useEffect(() => {
    pointsRef.current = points;
  }, [points]);

  useEffect(() => {
    playbackTimeRef.current = playbackTime;
  }, [playbackTime]);

  useEffect(() => {
    selectedYearRef.current = year;
  }, [year]);

  useEffect(() => {
    trailDaysRef.current = trailDays;
  }, [trailDays]);

  useEffect(() => {
    followMarkerRef.current = followMarker;
  }, [followMarker]);

  const loadYears = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const availableYears = await fetchYears();
      setYears(availableYears);
      setSelectedYear((current) => current && availableYears.some((item) => item.year === current) ? current : availableYears[availableYears.length - 1]?.year ?? null);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not load available years.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadYears();
  }, [loadYears]);

  useEffect(() => {
    if (year === null) {
      setPoints([]);
      setPlaybackTime(null);
      return;
    }

    const controller = new AbortController();
    setIsTrackLoading(true);
    setIsPlaying(false);
    setError(null);
    fetch(`/api/years/${year}/track`, { signal: controller.signal })
      .then(async (response) => {
        const payload = await response.json() as { points?: TrackPoint[]; error?: string };
        if (!response.ok) throw new Error(payload.error || 'Could not load the selected year.');
        return payload.points || [];
      })
      .then((loadedPoints) => {
        setPoints(loadedPoints);
        setPlaybackTime(yearStart(year));
      })
      .catch((requestError: unknown) => {
        if (requestError instanceof DOMException && requestError.name === 'AbortError') return;
        setError(requestError instanceof Error ? requestError.message : 'Could not load the selected year.');
      })
      .finally(() => setIsTrackLoading(false));

    return () => controller.abort();
  }, [year]);

  const renderMapData = useCallback((time: number) => {
    const map = mapRef.current;
    if (!map || selectedYearRef.current === null) return;
    const currentPoints = pointsRef.current;
    const trailDuration = trailDaysRef.current >= 365 && selectedYearRef.current !== null
      ? yearEnd(selectedYearRef.current) - yearStart(selectedYearRef.current)
      : trailDaysRef.current * 24 * 60 * 60 * 1000;
    const segments = trailSegments(currentPoints, time, trailDuration);
    trailSegmentsRef.current = segments;
    if (trailOverlayRef.current) renderTrailOverlay(trailOverlayRef.current, map, segments);

    const position = interpolatePosition(currentPoints, time);
    const marker = markerRef.current;
    if (position && marker) {
      marker.setLngLat([position.lng, position.lat]).getElement().style.opacity = '1';
      if (followMarkerRef.current) {
        const zoom = map.getZoom();
        map.easeTo({
          center: [position.lng, position.lat],
          zoom: Math.max(zoom, 8),
          duration: zoom < 8 ? 500 : 250,
        });
      }
    } else if (marker) {
      marker.getElement().style.opacity = '0';
    }
  }, []);

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = new MapLibreMap({ container: mapContainerRef.current, style: MAP_STYLE_URL || DEFAULT_MAP_STYLE, center: [-8.63, 52.66], zoom: 4 });
    map.addControl(new NavigationControl(), 'top-right');
    map.on('error', (event) => {
      if (mapErrorReportedRef.current) return;
      mapErrorReportedRef.current = true;
      setMapError(`Basemap tiles could not be loaded. Check VITE_MAP_TILE_URL or VITE_MAP_STYLE_URL. ${event.error?.message || ''}`.trim());
    });
    map.on('load', () => {
      const trailOverlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      trailOverlay.classList.add('trail-overlay');
      trailOverlay.setAttribute('aria-hidden', 'true');
      map.getContainer().appendChild(trailOverlay);
      trailOverlayRef.current = trailOverlay;
      const redrawTrail = () => renderTrailOverlay(trailOverlay, map, trailSegmentsRef.current);
      map.on('move', redrawTrail);
      map.on('resize', redrawTrail);
      const markerElement = document.createElement('div');
      markerElement.className = 'current-marker';
      markerElement.setAttribute('aria-label', 'Current location');
      markerElement.style.opacity = '0';
      markerRef.current = new Marker({ element: markerElement }).setLngLat([-8.63, 52.66]).addTo(map);
      renderMapData(playbackTimeRef.current ?? 0);
    });
    mapRef.current = map;

    return () => {
      markerRef.current?.remove();
      markerRef.current = null;
      trailOverlayRef.current?.remove();
      trailOverlayRef.current = null;
      trailSegmentsRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, [renderMapData]);

  useEffect(() => {
    renderMapData(currentTime);
  }, [currentTime, renderMapData, trailDays, points, followMarker]);

  useEffect(() => {
    if (!year || points.length === 0 || !mapRef.current) return;
    const bounds = new LngLatBounds();
    points.forEach((point) => bounds.extend([point.lng, point.lat]));
    if (!bounds.isEmpty()) mapRef.current.fitBounds(bounds, { padding: 70, maxZoom: 10, duration: 500 });
  }, [year, points]);

  useEffect(() => {
    if (!isPlaying || year === null) {
      lastFrameRef.current = null;
      if (animationFrameRef.current !== null) cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
      return;
    }

    const yearDuration = yearEnd(year) - yearStart(year);
    const calendarMillisecondsPerRealSecond = yearDuration / 120;
    const animate = (now: number) => {
      const previous = lastFrameRef.current ?? now;
      const elapsed = Math.min(100, now - previous);
      lastFrameRef.current = now;
      const next = Math.min(yearEnd(year), (playbackTimeRef.current ?? yearStart(year)) + (elapsed / 1000) * calendarMillisecondsPerRealSecond * playbackSpeed);
      playbackTimeRef.current = next;
      setPlaybackTime(next);
      if (next >= yearEnd(year)) {
        setIsPlaying(false);
        return;
      }
      animationFrameRef.current = requestAnimationFrame(animate);
    };
    animationFrameRef.current = requestAnimationFrame(animate);

    return () => {
      if (animationFrameRef.current !== null) cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
      lastFrameRef.current = null;
    };
  }, [isPlaying, playbackSpeed, year]);

  const handleSeek = (value: number) => {
    const next = Math.min(end, Math.max(start, value));
    playbackTimeRef.current = next;
    setPlaybackTime(next);
  };

  const handlePlayToggle = () => {
    if (year === null || points.length === 0) return;
    if (!isPlaying && currentTime >= end) handleSeek(start);
    setIsPlaying((playing) => !playing);
  };

  const handleImport = async (file: File) => {
    setIsImporting(true);
    setError(null);
    setImportSummary(null);
    try {
      const result = await importTimeline(file);
      setImportSummary(result);
      await loadYears();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'The Timeline file could not be imported.');
    } finally {
      setIsImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const selectedYearSummary = years.find((item) => item.year === year);
  const progress = year === null ? 0 : ((currentTime - start) / (end - start)) * 100;
  const loadedPosition = useMemo(() => interpolatePosition(points, currentTime), [points, currentTime]);

  return (
    <main className="app-shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">PRIVATE MOVEMENT ATLAS</p>
          <h1>Yearly Timeline</h1>
        </div>
        <label className="year-picker">
          <span>Year</span>
          <select value={year ?? ''} onChange={(event) => setSelectedYear(Number(event.target.value))} disabled={years.length === 0 || isLoading}>
            {years.length === 0 && <option value="">No imported years</option>}
            {years.map((item) => <option key={item.year} value={item.year}>{item.year}</option>)}
          </select>
        </label>
      </header>

      {error && <div className="notice error" role="alert">{error}</div>}

      <section className="map-panel">
        <div ref={mapContainerRef} className="map-container" aria-label="Animated movement map" />
        <div className="map-overlay">
          <span className="live-dot" />
          {isTrackLoading ? 'Loading track…' : points.length > 0 ? `${points.length.toLocaleString()} path points` : 'No path points in this year'}
        </div>
        {mapError && <div className="map-error" role="status">{mapError}</div>}
        <div className="map-actions">
          <button type="button" onClick={() => setFollowMarker((current) => !current)} className={followMarker ? 'active' : ''}>Follow marker</button>
          <button type="button" onClick={() => points.length > 0 && mapRef.current?.fitBounds(points.reduce((bounds, point) => bounds.extend([point.lng, point.lat]), new LngLatBounds()), { padding: 70, maxZoom: 10, duration: 500 })}>Reset view</button>
        </div>
        {year === null && !isLoading && <div className="empty-map"><strong>Start with your Timeline export</strong><span>Import the JSON file below to see movement by year.</span></div>}
      </section>

      <section className="controls-panel">
        <div className="timeline-head">
          <div><strong>{year === null ? 'No year selected' : formatDateTime(currentTime)}</strong><span>{selectedYearSummary?.trackPointCount.toLocaleString() ?? 0} stored track points</span></div>
          <span>{year === null ? '—' : `${new Date(start).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} → ${new Date(end).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`}</span>
        </div>
        <div className="scrubber-wrap">
          <input className="scrubber" type="range" min={start} max={end} step={1000} value={currentTime} onChange={(event) => { setIsPlaying(false); handleSeek(Number(event.target.value)); }} style={{ '--progress': `${progress}%` } as React.CSSProperties} disabled={year === null || isTrackLoading} aria-label="Year playback position" />
          <div className="scrubber-labels"><span>Jan 1</span><span>Dec 31</span></div>
        </div>
        <div className="transport-row">
          <button type="button" className="play-button" onClick={handlePlayToggle} disabled={year === null || points.length === 0 || isTrackLoading}>{isPlaying ? 'Pause' : 'Play'}</button>
          <label className="inline-control"><span>Speed</span><select value={playbackSpeed} onChange={(event) => setPlaybackSpeed(Number(event.target.value))}>{SPEED_OPTIONS.map((speed) => <option key={speed} value={speed}>{speed}×</option>)}</select></label>
          <div className="position-readout">{loadedPosition ? `${loadedPosition.lat.toFixed(4)}, ${loadedPosition.lng.toFixed(4)}` : 'No position yet'}</div>
        </div>
        <div className="trail-row">
          <span className="control-label">Ghost trail</span>
          <div className="segmented-control">{TRAIL_OPTIONS.map((days) => <button key={days} type="button" className={trailDays === days ? 'selected' : ''} onClick={() => setTrailDays(days)}>{formatDuration(days)}</button>)}</div>
        </div>
      </section>

      <section className="import-panel">
        <div><p className="eyebrow">DATA INGESTION</p><h2>Import Google Timeline</h2><p>Upload the exported JSON. Raw files stay outside the public web root and normalized points are stored in SQLite.</p></div>
        <div className="import-actions"><input ref={fileInputRef} type="file" accept="application/json,.json" onChange={(event) => { const file = event.target.files?.[0]; if (file) void handleImport(file); }} disabled={isImporting} /><span>{isImporting ? 'Importing and normalizing…' : 'JSON files up to 50 MB'}</span></div>
        {importSummary && <div className="notice success">{importSummary.duplicate ? 'This export was already imported.' : 'Import complete.'} {importSummary.import.recordCount.toLocaleString()} records · {importSummary.import.trackPointCount.toLocaleString()} track points · {importSummary.import.start?.slice(0, 10)} → {importSummary.import.end?.slice(0, 10)}</div>}
      </section>
    </main>
  );
}

export default App;
