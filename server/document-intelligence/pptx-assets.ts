import { inflateRawSync } from "node:zlib";
import { posix as pathPosix } from "node:path";

const MAX_ZIP_ENTRIES = 2000;
const MAX_UNCOMPRESSED_BYTES = 80 * 1024 * 1024;
const MAX_PPTX_IMAGES = 25;
const MAX_PPTX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_PPTX_TOTAL_IMAGE_BYTES = 40 * 1024 * 1024;

export type RawAsset = { slideNumber: number; path: string; mime: string; bytes: Uint8Array; alt: string };

export function extractPptxAssets(bytes: Uint8Array, slideNames: string[]): Array<{ assetId: string; unitType: "slide"; unitNumber: number; mimeType: string; bytes: Uint8Array; altText: string; caption: string; status: "caption_only" }> {
  const raw = readZipRaw(bytes);
  const out: Array<{ assetId: string; unitType: "slide"; unitNumber: number; mimeType: string; bytes: Uint8Array; altText: string; caption: string; status: "caption_only" }> = [];
  let total = 0;
  const mimeByExt: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".bmp": "image/bmp", ".webp": "image/webp", ".svg": "image/svg+xml" };
  for (let si = 0; si < slideNames.length; si++) {
    if (out.length >= MAX_PPTX_IMAGES) break;
    const slideName = slideNames[si];
    const slideNumber = si + 1;
    const relsName = slideName.replace(/^ppt\/slides\//, "ppt/slides/_rels/").replace(/\.xml$/, ".xml.rels");
    const relsXml = raw.get(relsName)?.toString("utf8");
    if (!relsXml) continue;
    const slideXml = raw.get(slideName)?.toString("utf8") ?? "";
    for (const rel of [...relsXml.matchAll(/<Relationship\b([^>]*)\/?>/g)]) {
      if (out.length >= MAX_PPTX_IMAGES) break;
      const attrs = rel[1];
      const id = attrs.match(/\bId=["']([^"']+)["']/)?.[1];
      const type = attrs.match(/\bType=["']([^"']+)["']/)?.[1] ?? "";
      const target = attrs.match(/\bTarget=["']([^"']+)["']/)?.[1];
      if (!id || !target || !type.includes("/image")) continue;
      const clean = pathPosix.normalize(target.startsWith("/") ? target.slice(1) : pathPosix.join("ppt", "slides", "..", target));
      if (!clean.startsWith("ppt/media/") || clean.includes("..")) continue;
      const data = raw.get(clean);
      if (!data) continue;
      if (data.byteLength > MAX_PPTX_IMAGE_BYTES) continue;
      if (total + data.byteLength > MAX_PPTX_TOTAL_IMAGE_BYTES) continue;
      const ext = clean.slice(clean.lastIndexOf(".")).toLowerCase();
      const mime = mimeByExt[ext];
      if (!mime) continue;
      total += data.byteLength;
      let alt = "";
      const blip = slideXml.match(new RegExp(`<a:blip[^>]*r:embed=["']${id}["'][^>]*>`));
      if (blip) {
        const idx = slideXml.indexOf(blip[0]);
        const prefix = slideXml.slice(0, idx);
        const cnv = [...prefix.matchAll(/<p:cNvPr\b[^>]*>/g)].pop();
        if (cnv) {
          const descr = cnv[0].match(/\bdescr=["']([^"']*)["']/)?.[1];
          const name = cnv[0].match(/\bname=["']([^"']*)["']/)?.[1];
          alt = decodeXml(descr || name || "");
        }
      }
      const assetId = `slide${slideNumber}-${clean.replace(/^ppt\/media\//, "")}`;
      out.push({ assetId, unitType: "slide", unitNumber: slideNumber, mimeType: mime, bytes: new Uint8Array(data), altText: alt, caption: alt, status: "caption_only" });
    }
  }
  return out;
}

function readZipRaw(bytes: Uint8Array): Map<string, Buffer> {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // reuse findEocd via local
  const eocd = findEocd(buffer);
  const entryCount = buffer.readUInt16LE(eocd + 10);
  const directorySize = buffer.readUInt32LE(eocd + 12);
  let offset = buffer.readUInt32LE(eocd + 16);
  if (entryCount > MAX_ZIP_ENTRIES || offset + directorySize > buffer.length) throw new Error("Invalid or oversized Office document package.");
  const result = new Map<string, Buffer>();
  let total = 0;
  for (let i = 0; i < entryCount; i++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error("Invalid Office document ZIP directory.");
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString("utf8", offset + 46, offset + 46 + nameLength);
    offset += 46 + nameLength + extraLength + commentLength;
    total += uncompressedSize;
    if (total > MAX_UNCOMPRESSED_BYTES || localOffset + 30 > buffer.length) throw new Error("Office document expands beyond the 80 MB limit.");
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error("Invalid Office document ZIP entry.");
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    if (dataOffset + compressedSize > buffer.length) throw new Error("Truncated Office document ZIP entry.");
    const payload = buffer.subarray(dataOffset, dataOffset + compressedSize);
    const decoded = method === 0 ? payload : method === 8 ? inflateRawSync(payload, { maxOutputLength: MAX_UNCOMPRESSED_BYTES }) : null;
    if (!decoded) throw new Error("Unsupported compression in Office document.");
    const normalized = pathPosix.normalize(name);
    if (normalized.startsWith("/") || normalized.includes("..")) continue;
    result.set(normalized, Buffer.from(decoded));
  }
  return result;
}

function findEocd(buffer: Buffer): number {
  const min = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= min; i--) if (buffer.readUInt32LE(i) === 0x06054b50) return i;
  throw new Error("Invalid Office document ZIP package.");
}
function decodeXml(value: string): string {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_match, entity: string) => {
    if (entity[0] === "#") {
      const codePoint = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return Number.isFinite(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : "";
    }
    return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[entity.toLowerCase()] ?? "";
  });
}
