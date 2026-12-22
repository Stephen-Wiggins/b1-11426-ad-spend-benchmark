export interface SeriesPoint { t: string; val: number; }
export interface RecordRow {
  id: string;
  channel: string;
  bidModel: string;
  cpaUsd: number;
  spendUsd: number;
  roas: number;
  ageDays: number;
  weekBucket: string;
  reviewStatus: string;
  series: SeriesPoint[];
}
export function isRowAlert(r: RecordRow, threshold: number): boolean { return r.cpaUsd > threshold; }
export function buildExportCsv(rows: RecordRow[], threshold: number): string {
  const header = ["record_id","channel","bidModel","cpaUsd","spendUsd","roas","is_alert","age_days","week_bucket","review_status"].join(",");
  const sorted = [...rows].sort((a, b) => a.id.localeCompare(b.id));
  const body = sorted.map((r) => [r.id, r.channel, r.bidModel, r.cpaUsd, r.spendUsd, r.roas, isRowAlert(r, threshold) ? "CPA_HIGH" : "ON_TARGET", r.ageDays, r.weekBucket, r.reviewStatus].join(","));
  return `\uFEFF${[header, ...body].join("\n")}\n`;
}
