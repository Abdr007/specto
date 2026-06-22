import Anthropic from "@anthropic-ai/sdk";
import type { InspectionResult } from "./types";
import { postProcessDefects, reconcileVerdict } from "./postprocess";
import { predictWithModel, type SidecarPrediction } from "./trainer-client";
import { resolveImageBase64 } from "./store/blob";

// Below this trained-model confidence (distance from the decision boundary) we fall
// back to the VLM for an explained second opinion instead of trusting a borderline call.
const TRAINED_TRUST = Number(process.env.SPECTO_TRAINED_TRUST || 0.15);

const DEFAULT_MODEL = process.env.SPECTO_MODEL || "claude-sonnet-4-6";

// Reliability knobs. The SDK retries transient HTTP errors (429/5xx) on its own;
// we add an outer retry for the rare case where the model returns no tool call.
const SDK_MAX_RETRIES = 3;
const REQUEST_TIMEOUT_MS = 55_000; // under the API route's 60s maxDuration
const TOOL_RETRIES = 2;
const MAX_TOKENS = 4096;

// Per-image guard. Images should be downscaled client-side; this is the backstop
// that keeps a malformed/huge payload from hitting the model API. ~6MB decoded.
const MAX_IMAGE_B64_CHARS = 8_200_000;

const SYSTEM_PROMPT_ZERO_SHOT = `You are Specto, an expert visual quality-control inspector for manufacturing and field inspection.

You are given ONE query image and a plain-English instruction describing what a GOOD part looks like and/or what defects to watch for. Your job is ZERO-SHOT: you were given no training examples. Inspect carefully and report defects.

Rules:`;

const SYSTEM_PROMPT_FEW_SHOT = `You are Specto, an expert visual quality-control inspector for manufacturing and field inspection.

You are given one or more KNOWN-GOOD reference images (parts that PASSED inspection), then ONE query image to judge, plus a plain-English instruction. Your job is FEW-SHOT comparison: treat the reference images as the definition of "normal".

Few-shot rules (in addition to the general rules):
- Anything in the query image that is consistent with the reference images is NORMAL — do NOT flag it, even if it looks unusual on its own. This includes expected texture, color, branding, shape, and lighting variation visible across the references.
- Only flag deviations from the references that a quality inspector would care about: new damage, missing/extra material, misalignment, contamination, discoloration, or wrong dimensions not present in the good samples.
- Lower your false-alarm rate aggressively. If a feature appears in any reference, it is acceptable by definition.

General rules:`;

const SYSTEM_RULES = `
- Localize every defect with a bounding box in NORMALIZED coordinates (0..1), origin at the TOP-LEFT of the QUERY image. x,y is the top-left of the box; width,height are fractions of the image dimensions. Boxes always refer to the query image, never the references.
- Only report things that are genuinely defects relative to the instruction. Do not invent defects. If the part looks good, return verdict "pass" with an empty defects list.
- For each defect, the "reasoning" must explain WHY it is a defect with reference to the instruction or normal expectations — be specific and concrete (location, what is wrong, why it matters).
- Use "uncertain" verdict when image quality, occlusion, or ambiguity prevents a confident call, and say what additional view would help.
- Be calibrated with confidence. Subtle/ambiguous findings get lower confidence.
- Always respond by calling the report_inspection tool. Never answer in free text.`;

function buildSystemPrompt(hasReferences: boolean): string {
  return (hasReferences ? SYSTEM_PROMPT_FEW_SHOT : SYSTEM_PROMPT_ZERO_SHOT) + SYSTEM_RULES;
}

const TOOL = {
  name: "report_inspection",
  description: "Report the structured result of a visual inspection.",
  input_schema: {
    type: "object" as const,
    properties: {
      verdict: {
        type: "string",
        enum: ["pass", "fail", "uncertain"],
        description: "Overall pass/fail/uncertain call for the part.",
      },
      summary: {
        type: "string",
        description: "One-line overall summary of the inspection.",
      },
      defects: {
        type: "array",
        items: {
          type: "object",
          properties: {
            label: { type: "string", description: "Short human label, e.g. 'Cracked corner'." },
            type: { type: "string", description: "Defect category, e.g. crack, scratch, contamination, misalignment, missing-part, discoloration." },
            severity: { type: "string", enum: ["low", "medium", "high", "critical"] },
            confidence: { type: "number", description: "0..1 confidence." },
            reasoning: { type: "string", description: "Why this is a defect relative to the instruction." },
            bbox: {
              type: "object",
              properties: {
                x: { type: "number" },
                y: { type: "number" },
                width: { type: "number" },
                height: { type: "number" },
              },
              required: ["x", "y", "width", "height"],
            },
          },
          required: ["label", "type", "severity", "confidence", "reasoning", "bbox"],
        },
      },
    },
    required: ["verdict", "summary", "defects"],
  },
};

/** Parse a data URL into the media type + base64 payload the Anthropic API expects. */
function parseDataUrl(dataUrl: string): { mediaType: string; data: string } {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(dataUrl);
  if (!match) {
    throw new Error("Image must be a base64 data URL (data:image/...;base64,...).");
  }
  return { mediaType: match[1], data: match[2] };
}

const ALLOWED_MEDIA = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const MAX_REFERENCES = 3;

/** Validate a data URL and return an Anthropic image content block, or null if unusable. */
function toImageBlock(dataUrl: string) {
  try {
    if (typeof dataUrl !== "string" || dataUrl.length > MAX_IMAGE_B64_CHARS) return null;
    const { mediaType, data } = parseDataUrl(dataUrl);
    if (!ALLOWED_MEDIA.includes(mediaType)) return null;
    return { type: "image" as const, source: { type: "base64" as const, media_type: mediaType as any, data } };
  } catch {
    return null;
  }
}

export async function runInspection(
  image: string,
  instruction: string,
  references: string[] = []
): Promise<InspectionResult> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set. Copy .env.example to .env.local.");

  const queryBlock = toImageBlock(image);
  if (!queryBlock) {
    throw new Error("Query image must be a base64 data URL of type JPEG, PNG, WebP, or GIF.");
  }

  // Build few-shot reference blocks (skip any malformed ones; cap the count).
  const refBlocks = (Array.isArray(references) ? references : [])
    .slice(0, MAX_REFERENCES)
    .map(toImageBlock)
    .filter((b): b is NonNullable<typeof b> => b !== null);

  const client = new Anthropic({ apiKey, maxRetries: SDK_MAX_RETRIES, timeout: REQUEST_TIMEOUT_MS });
  const started = Date.now();

  // Compose: [ref 1 label, ref 1] ... then query label + query + instruction.
  const content: any[] = [];
  refBlocks.forEach((block, i) => {
    content.push({ type: "text", text: `KNOWN-GOOD reference #${i + 1} (a part that passed inspection):` });
    content.push(block);
  });
  content.push({
    type: "text",
    text: refBlocks.length > 0 ? "QUERY image to inspect (judge this one against the references above):" : "QUERY image to inspect:",
  });
  content.push(queryBlock);
  content.push({
    type: "text",
    text: `Inspection instruction:\n${instruction.trim() || "Inspect this image for any visible defects, damage, or anomalies."}`,
  });

  // Outer retry: the SDK already retries transient HTTP failures, but a response
  // that omits the forced tool call (rare) needs a fresh request, not an HTTP retry.
  let input: any = null;
  let truncated = false;
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < TOOL_RETRIES; attempt++) {
    try {
      const message = await client.messages.create({
        model: DEFAULT_MODEL,
        max_tokens: MAX_TOKENS,
        temperature: 0,
        system: buildSystemPrompt(refBlocks.length > 0),
        tools: [TOOL],
        tool_choice: { type: "tool", name: "report_inspection" },
        messages: [{ role: "user", content }],
      });
      truncated = message.stop_reason === "max_tokens";
      const toolUse = message.content.find((b) => b.type === "tool_use");
      if (toolUse && toolUse.type === "tool_use") {
        input = toolUse.input;
        break;
      }
    } catch (err) {
      lastErr = err;
    }
  }

  if (input == null) {
    throw new Error(
      lastErr instanceof Error
        ? `Inspection failed: ${lastErr.message}`
        : "Model did not return a structured inspection result after retries."
    );
  }

  // Clean the raw output: clamp boxes in-frame, drop zero-area boxes, dedupe
  // overlapping detections, and force the verdict to agree with the defect list.
  const defects = postProcessDefects(input?.defects);
  const verdict = reconcileVerdict(input?.verdict, defects);
  let summary = String(input?.summary ?? "");
  if (truncated) summary += " (note: result may be truncated — re-run for the full list)";

  return {
    verdict,
    summary,
    defects,
    model: DEFAULT_MODEL,
    latencyMs: Date.now() - started,
    referenceCount: refBlocks.length,
  };
}

/** Map a trained-model prediction onto the shared InspectionResult contract. */
export function trainedToResult(
  pred: SidecarPrediction,
  family: string,
  latencyMs: number
): InspectionResult {
  const verdict = reconcileVerdict(pred.verdict, pred.defects);
  const summary =
    verdict === "fail"
      ? `${pred.defects.length} anomaly region${pred.defects.length === 1 ? "" : "s"} flagged by the trained model.`
      : "No anomalies — consistent with the learned-good model.";
  return {
    verdict,
    summary,
    defects: pred.defects,
    model: `trained:${family}`,
    latencyMs,
    referenceCount: 0,
  };
}

/**
 * Route an inspection to the right detector. If the profile has a ready model we
 * try it first; a confident trained call is returned directly (fast, ~$0, no API
 * key). On a borderline call (confidence < TRAINED_TRUST) or any sidecar error we
 * fall back to the VLM, which also supplies the richer explanation the trained
 * model can't. With no model, this is exactly today's VLM path.
 */
export async function inspectRouted(args: {
  image: string;
  instruction: string;
  references?: string[];
  modelId?: string | null;
  family?: string;
}): Promise<{ result: InspectionResult; backend: "vlm" | "trained" }> {
  const { image, instruction, references = [], modelId, family = "auto" } = args;

  if (modelId) {
    try {
      const { base64 } = await resolveImageBase64(image);
      const started = Date.now();
      const pred = await predictWithModel(modelId, base64, family);
      if (pred.confidence >= TRAINED_TRUST) {
        return { result: trainedToResult(pred, family, Date.now() - started), backend: "trained" };
      }
      // Borderline → fall through to the VLM for an explained second opinion.
    } catch {
      // Sidecar unreachable / predict error → VLM fallback keeps inspection working.
    }
  }

  const result = await runInspection(image, instruction, references);
  return { result, backend: "vlm" };
}

// Re-exported so the API route and tests can validate without duplicating the regex.
export { parseDataUrl };
