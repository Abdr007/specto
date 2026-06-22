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
  /** Which detector produced this result — surfaced so the UI can show the source. */
  backend?: "vlm" | "trained";
  /**
   * Server-assigned id of the persisted InspectionRecord this result came from.
   * The client echoes it back on each correction so feedback links to the exact
   * pixels that were judged. Absent if pixel capture failed (best-effort).
   */
  inspectionId?: string;
}

/**
 * A persisted inspection: the query pixels plus the result they produced. This is
 * the missing half of the learning loop — corrections are worthless for training
 * without the image they judged. The image itself is stored in the blob store and
 * referenced by key (never inlined here).
 */
export interface InspectionRecord {
  id: string;
  /** Profile this inspection ran under, or null for the unassigned bucket. */
  profileId: string | null;
  profileName?: string | null;
  /** Blob-store key for the query image (see lib/store/blob.ts). */
  imageRef: string;
  instruction: string;
  /** The result that was returned to the operator. */
  result: InspectionResult;
  /** Which detector produced this — VLM today; "trained" once a profile graduates. */
  backend: "vlm" | "trained";
  createdAt: string;
}

export interface InspectRequest {
  /** Data URL (data:image/...;base64,...) of the query image. */
  image: string;
  /** Plain-English description of what a good part looks like / what to check. */
  instruction: string;
  /** Optional 1–3 "known-good" reference images (data URLs) for few-shot comparison. */
  references?: string[];
  /** Active inspection profile, so the persisted record buckets correctly (learning loop). */
  profileId?: string | null;
  profileName?: string | null;
}

/**
 * A trained, per-profile detector in the model registry. Populated once a profile
 * graduates from VLM zero/few-shot to its own fitted model (Phases 3/4).
 */
export interface ModelRecord {
  id: string;
  profileId: string;
  /** Which trainer produced it — production memory-bank, supervised head, or the
   *  numpy fallback tier (when torch/anomalib aren't installed). */
  family: "patchcore" | "dinov2" | "fallback";
  status: "fitting" | "ready" | "failed";
  /**
   * Trainer-reported metrics. A flexible bag because the fallback tier reports
   * in-sample separation while a supervised tier reports held-out AUROC / AUPR /
   * recall@99%precision (precision-first — the domain's #1 constraint). The `holdout`
   * flag inside tells consumers whether these are production-validated.
   */
  metrics?: Record<string, unknown>;
  trainedAt: string;
  trainingSetSize: number;
}

/** One image in an assembled training dataset (the join Phase 1 made possible). */
export interface TrainingImage {
  /** Blob key (img_…) or inline data URL (data:…) — resolve via resolveImageBase64. */
  ref: string;
  kind: "normal" | "anomaly";
  /** Provenance: a known-good reference, a rejected false alarm, or a confirmed defect. */
  source: "reference" | "false-alarm" | "confirmed-defect";
  bbox?: BBox;
  defectType?: string;
}

/**
 * A per-profile dataset of actual images, ready to POST to the trainer sidecar.
 * Normal class = profile references + rejected false alarms (hard negatives, which
 * the domain's false-positive problem makes especially valuable). Anomaly class =
 * confirmed defects with their boxes.
 */
export interface TrainingDataset {
  profileId: string | null;
  profileName: string | null;
  normal: TrainingImage[];
  anomaly: TrainingImage[];
  counts: {
    references: number;
    falseAlarms: number;
    confirmedDefects: number;
    /** Corrections whose inspected pixels couldn't be resolved (e.g. pre-capture records). */
    unresolved: number;
  };
  readiness: {
    /** Hard minimum to fit at all (≥1 normal image). */
    trainable: boolean;
    /** Confirmed-defect count recommended before a fit is worthwhile. */
    threshold: number;
    warnings: string[];
  };
}

/** One row of the learning-loop capture log (the seed of the self-improvement flywheel). */
export interface FeedbackRecord {
  ts: string;
  instruction: string;
  /** Operator verdict on a specific defect or the whole inspection. */
  decision: "confirm" | "reject";
  /** Links this correction back to the persisted InspectionRecord (and its pixels). */
  inspectionId?: string;
  /** Index of the corrected defect within the inspection's result.defects[]. */
  defectIndex?: number;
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

/** One labeled sample in an exported training set. */
export interface TrainingSample {
  /** "positive" = confirmed real defect; "negative" = rejected false alarm (hard negative). */
  kind: "positive" | "negative";
  label: string;
  type: string;
  bbox?: BBox;
  ts: string;
}

/**
 * A per-profile labeled dataset, ready to hand to a training job. Reference "good"
 * images are supplied by the client (they live in localStorage), so the export route
 * accepts them and folds them in as the normal/OK class.
 */
export interface TrainingSet {
  profileId: string | null;
  profileName: string | null;
  exportedAt: string;
  /** Per-defect-type counts of confirmed positives. */
  labelCounts: Record<string, number>;
  positives: TrainingSample[];
  negatives: TrainingSample[];
  /** Count of known-good reference images folded in as the normal class (from the profile). */
  referenceCount: number;
  /** A human/agent-readable note on whether this set is ready to train and what it lacks. */
  readiness: {
    trainReady: boolean;
    threshold: number;
    positives: number;
    distinctTypes: number;
    warnings: string[];
  };
}
