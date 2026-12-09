import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { getStudyAIConfig } from "../config.js";

const TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const SAFE_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type GeneratedImageProvenance = {
  provider: "omniroute";
  model: string;
  prompt: string;
  generatedAt: string;
  egressPolicy: "omniroute-images-generations";
  verified: false;
};

export type GeneratedImageRecord = {
  id: string;
  imageUrl: string;
  mimeType: string;
  bytes: Buffer;
  provenance: GeneratedImageProvenance;
};

export function getGeneratedImageModel(env: NodeJS.ProcessEnv = process.env): string {
  return env.OMNIROUTE_IMAGE_MODEL?.trim() || "dall-e-3";
}

export async function generateImage(
  prompt: string,
  options?: { env?: NodeJS.ProcessEnv; allowedOrigin?: string },
): Promise<GeneratedImageRecord> {
  const env = options?.env ?? process.env;
  const cleanPrompt = prompt.trim();
  if (!cleanPrompt) throw new Error("prompt is required.");
  if (cleanPrompt.length > 2000) throw new Error("prompt is too long.");

  const config = getStudyAIConfig(env);
  const base = config.omnirouteBaseUrl.replace(/\/$/, "");
  const apiKey = config.omnirouteApiKey || "studyai-local-gateway";
  const model = getGeneratedImageModel(env);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let bytes: Buffer | undefined;
  let mimeType = "image/png";
  try {
    const response = await fetch(`${base}/images/generations`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ model, prompt: cleanPrompt, n: 1, response_format: "b64_json" }),
      signal: controller.signal,
      redirect: "error",
    });
    if (!response.ok) throw new Error(`Image generation failed (${response.status}).`);
    const length = Number(response.headers.get("content-length"));
    if (Number.isFinite(length) && length > MAX_RESPONSE_BYTES) throw new Error("Image generation response is too large.");
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Image generation body is missing.");
    const chunks: Buffer[] = [];
    let total = 0;
    while (true) {
      const item = await reader.read();
      if (item.done) break;
      total += item.value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        void reader.cancel().catch(() => undefined);
        throw new Error("Image generation response is too large.");
      }
      chunks.push(Buffer.from(item.value));
    }
    const text = Buffer.concat(chunks).toString("utf8");
    let payload: any;
    try { payload = JSON.parse(text); } catch { throw new Error("Image generation response is invalid JSON."); }
    const b64 = payload?.data?.[0]?.b64_json;
    const dataUrl = payload?.data?.[0]?.url;
    if (typeof b64 === "string" && b64.length > 0) {
      bytes = Buffer.from(b64, "base64");
      if (payload?.data?.[0]?.revised_prompt) { /* ignore */ }
    } else if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/")) {
      const m = dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/i);
      if (!m) throw new Error("Unsupported image data URL.");
      mimeType = m[1].toLowerCase();
      bytes = Buffer.from(m[2], "base64");
    } else {
      throw new Error("Image provider did not return base64 image data.");
    }
  } finally {
    clearTimeout(timeout);
  }

  if (!bytes) throw new Error("No image bytes returned.");
  // detect mime from magic bytes
  const detected = detectMime(bytes);
  if (!detected || !SAFE_IMAGE_TYPES.has(detected)) throw new Error("Generated image format is not supported.");
  mimeType = detected;
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error("Generated image exceeds size cap.");

  const id = randomUUID();
  const storageDir = path.join(process.cwd(), "data", "generated-images");
  await mkdir(storageDir, { recursive: true });
  await writeFile(path.join(storageDir, `${id}.bin`), bytes);
  const provenance: GeneratedImageProvenance = {
    provider: "omniroute",
    model,
    prompt: cleanPrompt,
    generatedAt: new Date().toISOString(),
    egressPolicy: "omniroute-images-generations",
    verified: false,
  };
  await writeFile(path.join(storageDir, `${id}.meta.json`), JSON.stringify({ mimeType, provenance }, null, 2));

  return {
    id,
    imageUrl: `/api/generated-images/assets/${id}/file`,
    mimeType,
    bytes,
    provenance,
  };
}

function detectMime(bytes: Buffer): string | undefined {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
  return undefined;
}

export async function getGeneratedImageFile(id: string): Promise<{ bytes: Buffer; mimeType: string; provenance: GeneratedImageProvenance } | undefined> {
  if (!UUID_RE.test(id)) return undefined;
  const storageDir = path.join(process.cwd(), "data", "generated-images");
  try {
    const bytes = await readFile(path.join(storageDir, `${id}.bin`));
    const meta = JSON.parse(await readFile(path.join(storageDir, `${id}.meta.json`), "utf8")) as { mimeType: string; provenance: GeneratedImageProvenance };
    if (!SAFE_IMAGE_TYPES.has(meta.mimeType) || bytes.byteLength > MAX_IMAGE_BYTES) return undefined;
    return { bytes, mimeType: meta.mimeType, provenance: meta.provenance };
  } catch {
    return undefined;
  }
}
