import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

const ALLOWED_HOSTS = new Set(["commons.wikimedia.org", "upload.wikimedia.org"]);
const TIMEOUT_MS = 8_000;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const SAFE_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
function supportedLicense(value: string): boolean {
  const normalized = value.replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim().toLowerCase();
  return normalized === "cc0 1.0" || normalized === "cc0" || normalized === "public domain" || normalized === "pd"
    || /^cc by [0-9.]+$/.test(normalized) || /^cc by-sa [0-9.]+$/.test(normalized)
    || /^cc by [0-9.]+ unported$/.test(normalized) || /^cc by-sa [0-9.]+ unported$/.test(normalized);
}

export type StockImageResult = {
  id: string;
  title: string;
  descriptionUrl: string;
  imageUrl: string;
  licenseId: string;
  attributionText: string;
  mimeType: string;
  bytes: Buffer;
};

function isAllowedUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && ALLOWED_HOSTS.has(url.hostname) && !url.username && !url.password && (url.port === "" || url.port === "443");
  } catch {
    return false;
  }
}

async function fetchJsonLimited(url: string): Promise<any> {
  if (!isAllowedUrl(url)) throw new Error("Stock image host is not allowlisted.");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal, redirect: "error", cache: "no-store" });
    if (!response.ok) throw new Error(`Stock image search failed (${response.status}).`);
    const contentType = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
    if (contentType !== "application/json") throw new Error("Stock search response is not JSON.");
    const length = Number(response.headers.get("content-length"));
    if (Number.isFinite(length) && length > MAX_RESPONSE_BYTES) throw new Error("Stock search response is too large.");
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Stock search body is missing.");
    const chunks: Buffer[] = [];
    let total = 0;
    while (true) {
      const item = await reader.read();
      if (item.done) break;
      total += item.value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        void reader.cancel().catch(() => undefined);
        throw new Error("Stock search response is too large.");
      }
      chunks.push(Buffer.from(item.value));
    }
    const text = Buffer.concat(chunks).toString("utf8");
    try { return JSON.parse(text); } catch { throw new Error("Stock search response is invalid JSON."); }
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchLimited(url: string): Promise<{ bytes: Buffer; contentType: string }> {
  if (!isAllowedUrl(url)) throw new Error("Stock image host is not allowlisted.");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal, redirect: "error", cache: "no-store" });
    if (!response.ok) throw new Error(`Stock image fetch failed (${response.status}).`);
    const contentType = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
    if (!SAFE_IMAGE_TYPES.has(contentType)) throw new Error("Stock image format is not supported.");
    const length = Number(response.headers.get("content-length"));
    if (Number.isFinite(length) && length > MAX_RESPONSE_BYTES) throw new Error("Stock image is too large.");
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Stock image body is missing.");
    const chunks: Buffer[] = [];
    let total = 0;
    while (true) {
      const item = await reader.read();
      if (item.done) break;
      total += item.value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        void reader.cancel().catch(() => undefined);
        throw new Error("Stock image is too large.");
      }
      chunks.push(Buffer.from(item.value));
    }
    const bytes = Buffer.concat(chunks);
    if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error("Stock image exceeds size cap.");
    return { bytes, contentType };
  } finally {
    clearTimeout(timeout);
  }
}

export async function searchWikimediaCommons(query: string, limit = 3): Promise<StockImageResult[]> {
  const cleanQuery = query.trim().slice(0, 120);
  if (!cleanQuery) return [];
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    generator: "search",
    gsrsearch: cleanQuery,
    gsrnamespace: "6",
    gsrlimit: String(Math.max(1, Math.min(10, limit * 3))),
    prop: "imageinfo",
    iiprop: "url|mime|extmetadata",
    iiurlwidth: "640",
  });
  const apiUrl = `https://commons.wikimedia.org/w/api.php?${params.toString()}`;
  const payload = await fetchJsonLimited(apiUrl);
  const pages = Object.values(payload?.query?.pages ?? {}) as any[];
  const results: StockImageResult[] = [];
  for (const page of pages) {
    const info = page?.imageinfo?.[0];
    if (!info?.url) continue;
    const mime = String(info.mime ?? "").toLowerCase();
    if (!mime.startsWith("image/")) continue;
    const meta = info.extmetadata ?? {};
    const licenseRaw = String(meta.LicenseShortName?.value ?? meta.License?.value ?? "").trim();
    if (!supportedLicense(licenseRaw)) continue;
    const attribution = String(meta.Artist?.value ?? meta.Credit?.value ?? "Wikimedia Commons contributor").replace(/<[^>]+>/g, "").replace(/&nbsp;/gi, " ").trim().slice(0, 500);
    const title = String(page.title ?? "").replace(/^File:/, "").trim().slice(0, 240);
    const canonicalDescriptionUrl = `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title ?? "")}`;
    const returnedDescriptionUrl = String(info.descriptionurl ?? "");
    let descriptionUrl = canonicalDescriptionUrl;
    try {
      const pageUrl = new URL(returnedDescriptionUrl);
      if (pageUrl.protocol === "https:" && pageUrl.hostname === "commons.wikimedia.org" && (pageUrl.port === "" || pageUrl.port === "443")) descriptionUrl = pageUrl.toString();
    } catch { /* use the canonical Commons file page */ }
    try {
      const fetched = await fetchLimited(String(info.url));
      const id = randomUUID();
      const storageDir = path.join(process.cwd(), "data", "stock-images");
      await mkdir(storageDir, { recursive: true });
      await writeFile(path.join(storageDir, `${id}.bin`), fetched.bytes);
      await writeFile(path.join(storageDir, `${id}.meta.json`), JSON.stringify({ mimeType: fetched.contentType, licenseId: licenseRaw || "CC BY-SA 4.0", attributionText: attribution || `“${title}” by Wikimedia Commons contributor, licensed ${licenseRaw || "CC BY-SA 4.0"}` }, null, 2));
      results.push({
        id,
        title: title || cleanQuery,
        descriptionUrl,
        imageUrl: `/api/stock-images/assets/${id}/file`,
        licenseId: licenseRaw || "CC BY-SA 4.0",
        attributionText: attribution || `“${title}” by Wikimedia Commons contributor, licensed ${licenseRaw || "CC BY-SA 4.0"}`,
        mimeType: fetched.contentType,
        bytes: fetched.bytes,
      });
      if (results.length >= limit) break;
    } catch {
      continue;
    }
  }
  return results;
}

export async function getStockImageFile(id: string): Promise<{ bytes: Buffer; mimeType: string } | undefined> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return undefined;
  const storageDir = path.join(process.cwd(), "data", "stock-images");
  try {
    const bytes = await readFile(path.join(storageDir, `${id}.bin`));
    const meta = JSON.parse(await readFile(path.join(storageDir, `${id}.meta.json`), "utf8")) as { mimeType: string };
    if (!SAFE_IMAGE_TYPES.has(meta.mimeType) || bytes.byteLength > MAX_IMAGE_BYTES) return undefined;
    return { bytes, mimeType: meta.mimeType };
  } catch {
    return undefined;
  }
}
