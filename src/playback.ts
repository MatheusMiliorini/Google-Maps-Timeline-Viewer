import type { TrackPoint } from './types';

export type InterpolatedPosition = {
  lat: number;
  lng: number;
  beforeIndex: number;
  afterIndex: number;
};

export function yearStart(year: number): number {
  return Date.UTC(year, 0, 1);
}

export function yearEnd(year: number): number {
  return Date.UTC(year + 1, 0, 1) - 1;
}

export function pointTime(point: TrackPoint): number {
  return Date.parse(point.t);
}

export function lowerBound(points: TrackPoint[], time: number): number {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (pointTime(points[middle]) < time) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function interpolatePosition(points: TrackPoint[], time: number): InterpolatedPosition | null {
  if (points.length === 0) return null;

  const afterIndex = lowerBound(points, time);
  if (afterIndex === 0) return null;
  if (afterIndex >= points.length) {
    const lastIndex = points.length - 1;
    return { lat: points[lastIndex].lat, lng: points[lastIndex].lng, beforeIndex: lastIndex, afterIndex: lastIndex };
  }

  const beforeIndex = afterIndex - 1;
  const before = points[beforeIndex];
  const after = points[afterIndex];
  const beforeTime = pointTime(before);
  const afterTime = pointTime(after);
  const ratio = afterTime === beforeTime ? 0 : Math.min(1, Math.max(0, (time - beforeTime) / (afterTime - beforeTime)));
  return {
    lat: before.lat + (after.lat - before.lat) * ratio,
    lng: before.lng + (after.lng - before.lng) * ratio,
    beforeIndex,
    afterIndex,
  };
}

export function trailSegments(points: TrackPoint[], time: number, trailDuration: number): Array<{
  coordinates: [[number, number], [number, number]];
  opacity: number;
}> {
  if (points.length < 2 || trailDuration <= 0) return [];

  const trailStart = time - trailDuration;
  const firstVisible = Math.max(0, lowerBound(points, trailStart) - 1);
  const lastVisible = Math.min(points.length - 1, lowerBound(points, time));
  const segments = [];

  for (let index = firstVisible; index < lastVisible; index += 1) {
    const from = points[index];
    const to = points[index + 1];
    const fromTime = pointTime(from);
    const toTime = pointTime(to);
    if (fromTime > time) continue;
    const effectiveToTime = Math.min(toTime, time);
    const ratio = toTime === fromTime ? 0 : Math.min(1, Math.max(0, (effectiveToTime - fromTime) / (toTime - fromTime)));
    const effectiveTo = toTime > time
      ? { lat: from.lat + (to.lat - from.lat) * ratio, lng: from.lng + (to.lng - from.lng) * ratio }
      : to;
    const midpoint = (fromTime + effectiveToTime) / 2;
    if (midpoint < trailStart) continue;
    const ageRatio = Math.min(1, Math.max(0, (time - midpoint) / trailDuration));
    const opacity = Math.pow(1 - ageRatio, 2);
    segments.push({
      coordinates: [[from.lng, from.lat], [effectiveTo.lng, effectiveTo.lat]] as [[number, number], [number, number]],
      opacity,
    });
  }

  return segments;
}

export function formatDateTime(time: number): string {
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(time));
}

export function formatDuration(days: number): string {
  if (days >= 365) return 'All';
  return `${days}d`;
}
