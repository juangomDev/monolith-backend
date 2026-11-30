export type ReportPeriodType = 'month' | 'year';
export type BreakdownUniverse = 'received' | 'resolved';
export type BreakdownSource = 'entry' | 'resolution' | 'array_entry_item' | 'array_resolution_item';
export type BreakdownKind = 'origin' | 'boolean' | 'options' | 'categorical';
export type SlaBucketKey = '<24h' | '1-3d' | '3-7d' | '>7d';

export interface ParsedReportPeriod {
  type: ReportPeriodType;
  value: string;
  label: string;
  start: Date;
  end: Date;
  asOf: Date;
  isClosed: boolean;
  previousValue: string;
  previousLabel: string;
  prevStart: Date;
  prevEnd: Date;
}

export interface ReportPeriodMeta {
  type: ReportPeriodType;
  value: string;
  label: string;
  start: string;
  end: string;
  asOf: string;
  isClosed: boolean;
  previousValue: string;
  previousLabel: string;
}

export interface StatusCountItem {
  status: string;
  count: number;
  pct: number;
}

export interface TimelineBucket {
  key: string;
  label: string;
  received: number;
  resolved: number;
}

export interface AnalystMetric {
  userId: string | null;
  username: string;
  resolvedCount: number;
  sharePct: number;
  byStatus: Record<string, number>;
  approvalRatePct: number | null;
  avgResponseHours: number | null;
  medianResponseHours: number | null;
}

export interface SlaBucketMetric {
  bucket: SlaBucketKey;
  label: string;
  count: number;
  pct: number;
}

export interface StalePendingItem {
  id: string;
  createdAt: string;
  ageHours: number;
  summary: string;
  fromPriorPeriod: boolean;
}

export interface FieldBreakdownItem {
  value: string;
  count: number;
  pct: number;
}

export interface FieldBreakdownSection {
  fieldName: string;
  label: string;
  universe: BreakdownUniverse;
  source: BreakdownSource;
  parentArrayName?: string;
  kind: BreakdownKind;
  totalCounted: number;
  missingCount: number;
  distinctValues: number;
  items: FieldBreakdownItem[];
}

export interface NumericFieldSummary {
  fieldName: string;
  label: string;
  universe: BreakdownUniverse;
  source: BreakdownSource;
  parentArrayName?: string;
  count: number;
  min: number;
  max: number;
  avg: number;
  median: number;
  sum: number;
}

export interface ArrayFieldStat {
  fieldName: string;
  label: string;
  entriesWithItems: number;
  totalItems: number;
  avgItemsPerEntry: number;
  maxItemsInEntry: number;
}

export interface NarrativeHighlight {
  tone: 'info' | 'ok' | 'warn';
  text: string;
}

export interface FormAnalyticalReportResponse {
  schemaVersion: 1;
  generatedAt: string;
  form: {
    id: string;
    slug: string;
    title: string;
    folderId: string;
    folderName: string | null;
    allowedResolutionStates: string[];
    totalHistoricalEntries: number;
  };
  period: ReportPeriodMeta;
  kpis: {
    received: number;
    receivedPrevious: number;
    receivedDeltaPct: number | null;
    resolved: number;
    resolvedPrevious: number;
    resolvedDeltaPct: number | null;
    cohortResolved: number;
    cohortPending: number;
    pendingBacklogTotal: number;
    pendingBacklogPrior: number;
    resolutionRatePct: number | null;
    approvalRatePct: number | null;
    byResolutionStatus: StatusCountItem[];
    byCohortStatus: StatusCountItem[];
    avgResponseHours: number | null;
    medianResponseHours: number | null;
    p90ResponseHours: number | null;
    maxResponseHours: number | null;
    avgResponseHoursPrevious: number | null;
    activeAnalystsCount: number;
  };
  narrative: {
    headline: string;
    paragraphs: string[];
    highlights: NarrativeHighlight[];
  };
  timeline: {
    granularity: 'day' | 'month';
    buckets: TimelineBucket[];
    peakReceivedBucket: { key: string; label: string; count: number } | null;
    peakResolvedBucket: { key: string; label: string; count: number } | null;
  };
  analysts: AnalystMetric[];
  slaDistribution: SlaBucketMetric[];
  stalePending: {
    totalPending: number;
    oldestAgeHours: number | null;
    items: StalePendingItem[];
  };
  originBreakdown: FieldBreakdownSection | null;
  fieldBreakdowns: FieldBreakdownSection[];
  numericSummaries: NumericFieldSummary[];
  arrayStats: ArrayFieldStat[];
}

export interface FormOverviewSummaryItem {
  id: string;
  slug: string;
  title: string;
  folderId: string;
  folderName: string | null;
  received: number;
  receivedDeltaPct: number | null;
  resolved: number;
  pendingBacklog: number;
  approvalRatePct: number | null;
  medianResponseHours: number | null;
  byResolutionStatus: Record<string, number>;
  topAnalyst: { username: string; count: number } | null;
  topOrigin: { fieldLabel: string; value: string; count: number } | null;
}

export interface GlobalAnalystSummary {
  userId: string | null;
  username: string;
  resolvedCount: number;
  formsWorked: number;
  sharePct: number;
  medianResponseHours: number | null;
}

export interface FormsReportsOverviewResponse {
  generatedAt: string;
  period: ReportPeriodMeta;
  totals: {
    formsCount: number;
    activeFormsCount: number;
    received: number;
    receivedPrevious: number;
    receivedDeltaPct: number | null;
    resolved: number;
    resolvedPrevious: number;
    resolvedDeltaPct: number | null;
    pendingBacklog: number;
    resolutionRatePct: number | null;
    medianResponseHours: number | null;
  };
  forms: FormOverviewSummaryItem[];
  analystsGlobal: GlobalAnalystSummary[];
}
