// Shared types for the Specto inspection pipeline.

export type Severity = "low" | "medium" | "high" | "critical";
export type Verdict = "pass" | "fail" | "uncertain";

/** A bounding box in NORMALIZED coordinates (0..1), top-left origin. */
export interface BBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Defect {
  /** Short human label, e.g. "Cracked corner". */
  label: string;
  /** Defect category, e.g. "crack", "scratch", "contamination", "misalignment". */
  type: string;
  severity: Severity;
  /** 0..1 model confidence. */
  confidence: number;
  /** Plain-English explanation of WHY this is a defect relative to the instruction. */
  reasoning: string;
  bbox: BBox;
}

export interface InspectionResult {
  verdict: Verdict;
  /** One-line overall summary shown at the top of the result. */
  summary: string;
  defects: Defect[];
  /** Model id used, surfaced for transparency. */
  model: string;
  /** Milliseconds the inspection pass took. */
  latencyMs: number;
  /** Number of known-good reference images used (0 = pure zero-shot). */
  referenceCount: number;
}

export interface InspectRequest {
  /** Data URL (data:image/...;base64,...) of the query image. */
  image: string;
  /** Plain-English description of what a good part looks like / what to check. */
  instruction: string;
  /** Optional 1–3 "known-good" reference images (data URLs) for few-shot comparison. */
  references?: string[];
}

/** One row of the learning-loop capture log (the seed of the self-improvement flywheel). */
export interface FeedbackRecord {
  ts: string;
  instruction: string;
  /** Operator verdict on a specific defect or the whole inspection. */
  decision: "confirm" | "reject";
  defectLabel?: string;
  defectType?: string;
  bbox?: BBox;
  note?: string;
  /** Part-type profile this correction belongs to — the unit a future fine-tune groups by. */
  profileId?: string;
  profileName?: string;
}

/** Aggregated learning-loop stats for one profile (or the "unassigned" bucket). */
export interface ProfileStats {
  profileId: string | null;
  profileName: string | null;
  /** Operator "✓ real defect" confirmations. */
  confirmed: number;
  /** Operator "✕ false alarm" rejections. */
  rejected: number;
  total: number;
  /** Distinct defect types seen in confirmations — fine-tune signal diversity. */
  defectTypes: string[];
  /** Whether enough confirmed corrections have accrued to graduate to a tuned model. */
  trainReady: boolean;
  /** Confirmed corrections still needed before this profile is train-ready. */
  remainingToReady: number;
}

export interface FeedbackStatsResponse {
  /** Confirmed corrections per profile required before a fine-tune is worthwhile. */
  threshold: number;
  profiles: ProfileStats[];
}
