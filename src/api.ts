import type { ImportResponse, TrackPoint, YearSummary } from './types';

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const payload = (await response.json().catch(() => null)) as T & { error?: string } | null;
  if (!response.ok) {
    throw new Error(payload && typeof payload.error === 'string' ? payload.error : `Request failed (${response.status})`);
  }
  return payload as T;
}

export function fetchYears(): Promise<YearSummary[]> {
  return request<YearSummary[]>('/api/years');
}

export async function fetchTrack(year: number): Promise<TrackPoint[]> {
  const payload = await request<{ year: number; points: TrackPoint[] }>(`/api/years/${year}/track`);
  return payload.points;
}

export function importTimeline(file: File): Promise<ImportResponse> {
  const form = new FormData();
  form.append('file', file);
  return request<ImportResponse>('/api/imports', { method: 'POST', body: form });
}

