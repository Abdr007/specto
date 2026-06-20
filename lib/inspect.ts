import Anthropic from "@anthropic-ai/sdk";
import type { Defect, InspectionResult, Severity, Verdict } from "./types";

const DEFAULT_MODEL = process.env.SPECTO_MODEL || "claude-sonnet-4-6";

const SYSTEM_PROMPT = `You are Specto, an expert visual quality-control inspector for manufacturing and field inspection.

You are given ONE query image and a plain-English instruction describing what a GOOD part looks like and/or what defects to watch for. Your job is ZERO-SHOT: you were given no training examples. Inspect carefully and report defects.

Rules:
- Localize every defect with a bounding box in NORMALIZED coordinates (0..1), origin at the TOP-LEFT of the image. x,y is the top-left of the box; width,height are fractions of the image dimensions.
- Only report things that are genuinely defects relative to the instruction. Do not invent defects. If the part looks good, return verdict "pass" with an empty defects list.
- For each defect, the "reasoning" must explain WHY it is a defect with reference to the instruction or normal expectations — be specific and concrete (location, what is wrong, why it matters).
- Use "uncertain" verdict when image quality, occlusion, or ambiguity prevents a confident call, and say what additional view would help.
- Be calibrated with confidence. Subtle/ambiguous findings get lower confidence.
- Always respond by calling the report_inspection tool. Never answer in free text.`;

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

function clamp01(n: unknown): number {
  const x = typeof n === "number" && Number.isFinite(n) ? n : 0;
  return Math.min(1, Math.max(0, x));
}

function normalizeDefect(raw: any): Defect {
  const bbox = raw?.bbox ?? {};
  return {
    label: String(raw?.label ?? "Defect"),
    type: String(raw?.type ?? "unknown"),
    severity: (["low", "medium", "high", "critical"].includes(raw?.severity) ? raw.severity : "medium") as Severity,
    confidence: clamp01(raw?.confidence),
    reasoning: String(raw?.reasoning ?? ""),
    bbox: {
      x: clamp01(bbox.x),
      y: clamp01(bbox.y),
      width: clamp01(bbox.width),
      height: clamp01(bbox.height),
    },
  };
}

const ALLOWED_MEDIA = ["image/jpeg", "image/png", "image/webp", "image/gif"];

export async function runInspection(image: string, instruction: string): Promise<InspectionResult> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set. Copy .env.example to .env.local.");

  const { mediaType, data } = parseDataUrl(image);
  if (!ALLOWED_MEDIA.includes(mediaType)) {
    throw new Error(`Unsupported image type ${mediaType}. Use JPEG, PNG, WebP, or GIF.`);
  }

  const client = new Anthropic({ apiKey });
  const started = Date.now();

  const message = await client.messages.create({
    model: DEFAULT_MODEL,
    max_tokens: 2048,
    temperature: 0,
    system: SYSTEM_PROMPT,
    tools: [TOOL],
    tool_choice: { type: "tool", name: "report_inspection" },
    messages: [
      {
        role: "user",
        content: [
          {
            type: "image",
            source: { type: "base64", media_type: mediaType as any, data },
          },
          {
            type: "text",
            text: `Inspection instruction:\n${instruction.trim() || "Inspect this part for any visible manufacturing or surface defects."}`,
          },
        ],
      },
    ],
  });

  const toolUse = message.content.find((b) => b.type === "tool_use");
  if (!toolUse || toolUse.type !== "tool_use") {
    throw new Error("Model did not return a structured inspection result.");
  }

  const input = toolUse.input as any;
  const defects: Defect[] = Array.isArray(input?.defects) ? input.defects.map(normalizeDefect) : [];
  const verdict: Verdict = ["pass", "fail", "uncertain"].includes(input?.verdict) ? input.verdict : "uncertain";

  return {
    verdict,
    summary: String(input?.summary ?? ""),
    defects,
    model: DEFAULT_MODEL,
    latencyMs: Date.now() - started,
  };
}
