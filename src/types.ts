export type YearSummary = {
  year: number;
  start: string | null;
  end: string | null;
  trackPointCount: number;
};

export type TrackPoint = {
  t: string;
  lat: number;
  lng: number;
};

export type ImportSummary = {
  id: number;
  filename: string;
  importedAt: string;
  recordCount: number;
  visitCount: number;
  activityCount: number;
  timelinePathCount: number;
  trackPointCount: number;
  start: string | null;
  end: string | null;
  status: string;
};

export type ImportResponse = {
  status: string;
  duplicate: boolean;
  import: ImportSummary;
  inserted?: {
    activities: number;
    visits: number;
    trackPoints: number;
  };
};

