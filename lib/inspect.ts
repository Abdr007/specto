import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI, Type } from "@google/genai";
import type { InspectionResult } from "./types";
import { postProcessDefects, reconcileVerdict } from "./postprocess";
import { predictWithModel, type SidecarPrediction } from "./trainer-client";
import { resolveImageBase64 } from "./store/blob";

// Below this trained-model confidence (distance from the decision boundary) we fall
// back to the VLM for an explained second opinion instead of trusting a borderline call.
const TRAINED_TRUST = Number(process.env.SPECTO_TRAINED_TRUST || 0.15);

const DEFAULT_MODEL = process.env.SPECTO_MODEL || "claude-sonnet-4-6";
const GEMINI_MODEL = process.env.SPECTO_GEMINI_MODEL || "gemini-2.5-flash-lite";

// Reliability knobs. SDKs retry transient HTTP errors; we add an outer retry for the
// rare case where the model returns no structured result.
const SDK_MAX_RETRIES = 3;
const REQUEST_TIMEOUT_MS = 55_000; // under the API route's 60s maxDuration
const TOOL_RETRIES = 2;
const MAX_TOKENS = 4096;

// Per-image guard. Images should be downscaled client-side; this is the backstop.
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
- Be calibrated with confidence. Subtle/ambiguous findings get lower confidence.`;

function buildSystemPrompt(hasReferences: boolean): string {
  return (hasReferences ? SYSTEM_PROMPT_FEW_SHOT : SYSTEM_PROMPT_ZERO_SHOT) + SYSTEM_RULES;
}

// Anthropic forced tool. The Gemini path uses an equivalent responseSchema below.
const ANTHROPIC_TOOL = {
  name: "report_inspection",
  description: "Report the structured result of a visual inspection.",
  input_schema: {
    type: "object" as const,
    properties: {
      verdict: { type: "string", enum: ["pass", "fail", "uncertain"], description: "Overall pass/fail/uncertain call." },
      summary: { type: "string", description: "One-line overall summary." },
      defects: {
        type: "array",
        items: {
          type: "object",
          properties: {
            label: { type: "string" },
            type: { type: "string" },
            severity: { type: "string", enum: ["low", "medium", "high", "critical"] },
            confidence: { type: "number" },
            reasoning: { type: "string" },
            bbox: {
              type: "object",
              properties: { x: { type: "number" }, y: { type: "number" }, width: { type: "number" }, height: { type: "number" } },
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

const GEMINI_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    verdict: { type: Type.STRING, enum: ["pass", "fail", "uncertain"] },
    summary: { type: Type.STRING },
    defects: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          label: { type: Type.STRING },
          type: { type: Type.STRING },
          severity: { type: Type.STRING, enum: ["low", "medium", "high", "critical"] },
          confidence: { type: Type.NUMBER },
          reasoning: { type: Type.STRING },
          bbox: {
            type: Type.OBJECT,
            properties: { x: { type: Type.NUMBER }, y: { type: Type.NUMBER }, width: { type: Type.NUMBER }, height: { type: Type.NUMBER } },
            required: ["x", "y", "width", "height"],
          },
        },
        required: ["label", "type", "severity", "confidence", "reasoning", "bbox"],
      },
    },
  },
  required: ["verdict", "summary", "defects"],
};

/** Parse a data URL into the media type + base64 payload. */
function parseDataUrl(dataUrl: string): { mediaType: string; data: string } {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(dataUrl);
  if (!match) throw new Error("Image must be a base64 data URL (data:image/...;base64,...).");
  return { mediaType: match[1], data: match[2] };
}

const ALLOWED_MEDIA = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const MAX_REFERENCES = 3;

/** Validate a data URL into a provider-neutral { mediaType, data } pair, or null. */
function toNeutralImage(dataUrl: string): { mediaType: string; data: string } | null {
  try {
    if (typeof dataUrl !== "string" || dataUrl.length > MAX_IMAGE_B64_CHARS) return null;
    const { mediaType, data } = parseDataUrl(dataUrl);
    if (!ALLOWED_MEDIA.includes(mediaType)) return null;
    return { mediaType, data };
  } catch {
    return null;
  }
}

type NeutralImage = { mediaType: string; data: string };
type RawResult = { input: any; truncated: boolean };

/** Choose the VLM provider: explicit env override, else Gemini if its key is present, else Anthropic. */
function pickProvider(): "gemini" | "anthropic" {
  const p = (process.env.SPECTO_VLM_PROVIDER || "").toLowerCase();
  if (p === "gemini") return "gemini";
  if (p === "anthropic") return "anthropic";
  if (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) return "gemini";
  return "anthropic";
}

// ── Anthropic provider ────────────────────────────────────────────────────────

async function callAnthropic(query: NeutralImage, refs: NeutralImage[], instruction: string): Promise<RawResult> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set. Copy .env.example to .env.local.");
  const client = new Anthropic({ apiKey, maxRetries: SDK_MAX_RETRIES, timeout: REQUEST_TIMEOUT_MS });
  const img = (n: NeutralImage) => ({ type: "image" as const, source: { type: "base64" as const, media_type: n.mediaType as any, data: n.data } });

  const content: any[] = [];
  refs.forEach((r, i) => {
    content.push({ type: "text", text: `KNOWN-GOOD reference #${i + 1} (a part that passed inspection):` });
    content.push(img(r));
  });
  content.push({ type: "text", text: refs.length > 0 ? "QUERY image to inspect (judge this one against the references above):" : "QUERY image to inspect:" });
  content.push(img(query));
  content.push({ type: "text", text: `Inspection instruction:\n${instruction.trim() || "Inspect this image for any visible defects, damage, or anomalies."}` });

  let lastErr: unknown = null;
  for (let attempt = 0; attempt < TOOL_RETRIES; attempt++) {
    try {
      const message = await client.messages.create({
        model: DEFAULT_MODEL,
        max_tokens: MAX_TOKENS,
        temperature: 0,
        system: buildSystemPrompt(refs.length > 0) + "\n- Always respond by calling the report_inspection tool. Never answer in free text.",
        tools: [ANTHROPIC_TOOL],
        tool_choice: { type: "tool", name: "report_inspection" },
        messages: [{ role: "user", content }],
      });
      const toolUse = message.content.find((b) => b.type === "tool_use");
      if (toolUse && toolUse.type === "tool_use") {
        return { input: toolUse.input, truncated: message.stop_reason === "max_tokens" };
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(lastErr instanceof Error ? `Inspection failed: ${lastErr.message}` : "Model did not return a structured inspection result after retries.");
}

// ── Gemini provider (free tier) ───────────────────────────────────────────────

async function callGemini(query: NeutralImage, refs: NeutralImage[], instruction: string): Promise<RawResult> {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not set. Copy .env.example to .env.local.");
  const ai = new GoogleGenAI({ apiKey });

  const parts: any[] = [];
  refs.forEach((r, i) => {
    parts.push({ text: `KNOWN-GOOD reference #${i + 1} (a part that passed inspection):` });
    parts.push({ inlineData: { mimeType: r.mediaType, data: r.data } });
  });
  parts.push({ text: refs.length > 0 ? "QUERY image to inspect (judge this one against the references above):" : "QUERY image to inspect:" });
  parts.push({ inlineData: { mimeType: query.mediaType, data: query.data } });
  parts.push({ text: `Inspection instruction:\n${instruction.trim() || "Inspect this image for any visible defects, damage, or anomalies."}` });

  let lastErr: unknown = null;
  for (let attempt = 0; attempt < TOOL_RETRIES; attempt++) {
    try {
      const res = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: [{ role: "user", parts }],
        config: {
          systemInstruction: buildSystemPrompt(refs.length > 0),
          temperature: 0,
          maxOutputTokens: MAX_TOKENS,
          responseMimeType: "application/json",
          responseSchema: GEMINI_SCHEMA as any,
        },
      });
      const text = res.text;
      if (text) {
        const truncated = res.candidates?.[0]?.finishReason === "MAX_TOKENS";
        return { input: JSON.parse(text), truncated };
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(lastErr instanceof Error ? `Inspection failed: ${lastErr.message}` : "Model did not return a structured inspection result after retries.");
}

export async function runInspection(
  image: string,
  instruction: string,
  references: string[] = []
): Promise<InspectionResult> {
  const query = toNeutralImage(image);
  if (!query) throw new Error("Query image must be a base64 data URL of type JPEG, PNG, WebP, or GIF.");
  const refs = (Array.isArray(references) ? references : [])
    .slice(0, MAX_REFERENCES)
    .map(toNeutralImage)
    .filter((b): b is NeutralImage => b !== null);

  const provider = pickProvider();
  const started = Date.now();
  const { input, truncated } = provider === "gemini" ? await callGemini(query, refs, instruction) : await callAnthropic(query, refs, instruction);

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
    model: provider === "gemini" ? GEMINI_MODEL : DEFAULT_MODEL,
    latencyMs: Date.now() - started,
    referenceCount: refs.length,
  };
}

/** Map a trained-model prediction onto the shared InspectionResult contract. */
export function trainedToResult(pred: SidecarPrediction, family: string, latencyMs: number): InspectionResult {
  const verdict = reconcileVerdict(pred.verdict, pred.defects);
  const summary =
    verdict === "fail"
      ? `${pred.defects.length} anomaly region${pred.defects.length === 1 ? "" : "s"} flagged by the trained model.`
      : "No anomalies — consistent with the learned-good model.";
  return { verdict, summary, defects: pred.defects, model: `trained:${family}`, latencyMs, referenceCount: 0 };
}

/**
 * Route an inspection to the right detector. If the profile has a ready model we try
 * it first; a confident trained call is returned directly (fast, ~$0, no API key). On
 * a borderline call (confidence < TRAINED_TRUST) or any sidecar error we fall back to
 * the VLM. With no model, this is exactly the VLM path.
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
    } catch {
      // Sidecar unreachable / predict error → VLM fallback keeps inspection working.
    }
  }

  const result = await runInspection(image, instruction, references);
  return { result, backend: "vlm" };
}

// Re-exported so the API route and tests can validate without duplicating the regex.
export { parseDataUrl };
