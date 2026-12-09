import { inflateRawSync } from "node:zlib";
import { posix as pathPosix } from "node:path";
import type { ExtractedAsset } from "./types.js";

const MAX_ZIP_ENTRIES = 2000;
const MAX_UNCOMPRESSED_BYTES = 80 * 1024 * 1024;
const MAX_DOCX_IMAGES = 20;
const MAX_DOCX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_DOCX_TOTAL_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_ALT_TEXT_CHARS = 500;

const ALLOWED_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

function magicMime(b: Buffer): string | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
  return null;
}

function isNeededEntry(name: string): boolean {
  return name === "word/document.xml" || name === "word/_rels/document.xml.rels" || name.startsWith("word/media/");
}

function readZipRaw(bytes: Uint8Array): Map<string, Buffer> {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEocd(buffer);
  const entryCount = buffer.readUInt16LE(eocd + 10);
  const directorySize = buffer.readUInt32LE(eocd + 12);
  const cdOffsetStart = buffer.readUInt32LE(eocd + 16);
  const centralDirectoryEnd = cdOffsetStart + directorySize;
  if (entryCount > MAX_ZIP_ENTRIES) throw new Error("Invalid or oversized Office document package.");
  if (cdOffsetStart + directorySize > buffer.length) throw new Error("Invalid Office document ZIP directory.");
  let cdOffset = cdOffsetStart;
  const result = new Map<string, Buffer>();
  let totalUncompressed = 0;
  for (let i = 0; i < entryCount; i++) {
    if (cdOffset + 46 > centralDirectoryEnd) throw new Error("Invalid Office document ZIP directory.");
    if (buffer.readUInt32LE(cdOffset) !== 0x02014b50) throw new Error("Invalid Office document ZIP directory.");
    const centralFlags = buffer.readUInt16LE(cdOffset + 8);
    const method = buffer.readUInt16LE(cdOffset + 10);
    const compressedSize = buffer.readUInt32LE(cdOffset + 20);
    const uncompressedSize = buffer.readUInt32LE(cdOffset + 24);
    const nameLength = buffer.readUInt16LE(cdOffset + 28);
    const extraLength = buffer.readUInt16LE(cdOffset + 30);
    const commentLength = buffer.readUInt16LE(cdOffset + 32);
    const localOffset = buffer.readUInt32LE(cdOffset + 42);
    if (cdOffset + 46 + nameLength + extraLength + commentLength > centralDirectoryEnd) throw new Error("Invalid Office document ZIP directory.");
    const name = buffer.toString("utf8", cdOffset + 46, cdOffset + 46 + nameLength);
    if (name.includes("\u0000")) throw new Error("Invalid Office document ZIP entry name.");
    cdOffset += 46 + nameLength + extraLength + commentLength;

    if (method !== 0 && method !== 8) throw new Error("Unsupported compression in Office document.");
    if (uncompressedSize > MAX_UNCOMPRESSED_BYTES) throw new Error("Office document expands beyond the 80 MB limit.");
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) throw new Error("Office document expands beyond the 80 MB limit.");

    const normalized = pathPosix.normalize(name.replace(/\\/g, "/"));
    if (normalized === "" || normalized.startsWith("/") || normalized.includes("..") || normalized.includes("\u0000")) continue;
    if (!isNeededEntry(normalized)) continue;

    if (localOffset + 30 > buffer.length) throw new Error("Invalid Office document ZIP entry.");
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error("Invalid Office document ZIP entry.");
    const localFlags = buffer.readUInt16LE(localOffset + 6);
    const hasDataDescriptor = (localFlags & 0x8) !== 0;
    if (centralFlags !== localFlags) throw new Error("Office document ZIP entry mismatch.");
    const localMethod = buffer.readUInt16LE(localOffset + 8);
    const localCompressedSize = buffer.readUInt32LE(localOffset + 18);
    const localUncompressedSize = buffer.readUInt32LE(localOffset + 22);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    if (localOffset + 30 + localNameLength + localExtraLength > buffer.length) throw new Error("Invalid Office document ZIP entry.");
    if (localMethod !== method) throw new Error("Office document ZIP entry mismatch.");
    if (localNameLength !== nameLength) throw new Error("Office document ZIP entry mismatch.");
    if (hasDataDescriptor) {
      if (localCompressedSize !== 0 && localCompressedSize !== compressedSize) throw new Error("Office document ZIP entry mismatch.");
      if (localUncompressedSize !== 0 && localUncompressedSize !== uncompressedSize) throw new Error("Office document ZIP entry mismatch.");
    } else {
      if (localCompressedSize !== compressedSize || localUncompressedSize !== uncompressedSize) throw new Error("Office document ZIP entry mismatch.");
    }
    const localName = buffer.toString("utf8", localOffset + 30, localOffset + 30 + localNameLength);
    if (localName !== name) throw new Error("Office document ZIP filename mismatch.");
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    if (dataOffset + compressedSize > buffer.length) throw new Error("Truncated Office document ZIP entry.");

    const payload = buffer.subarray(dataOffset, dataOffset + compressedSize);
    let decoded: Buffer;
    if (method === 0) {
      if (compressedSize !== uncompressedSize) throw new Error("Invalid stored ZIP entry size.");
      decoded = Buffer.from(payload);
    } else {
      decoded = Buffer.from(inflateRawSync(payload, { maxOutputLength: uncompressedSize }));
    }
    if (decoded.byteLength !== uncompressedSize) throw new Error("Office document ZIP entry size mismatch.");
    result.set(normalized, decoded);
  }
  return result;
}

function findEocd(buffer: Buffer): number {
  const min = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= min; i--) {
    if (i + 22 > buffer.length) continue;
    if (buffer.readUInt32LE(i) !== 0x06054b50) continue;
    const commentLength = buffer.readUInt16LE(i + 20);
    if (i + 22 + commentLength !== buffer.length) continue;
    return i;
  }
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

export async function extractDocxAssets(bytes: Uint8Array): Promise<ExtractedAsset[]> {
  const raw = readZipRaw(bytes);
  const docXml = raw.get("word/document.xml")?.toString("utf8") ?? "";
  const relsXml = raw.get("word/_rels/document.xml.rels")?.toString("utf8") ?? "";

  // Map r:id -> target path (skip external relationships)
  const relMap = new Map<string, string>();
  for (const rel of [...relsXml.matchAll(/<Relationship\b([^>]*)\/?>/g)]) {
    const attrs = rel[1];
    const id = attrs.match(/\bId=["']([^"']+)["']/)?.[1];
    const type = attrs.match(/\bType=["']([^"']+)["']/)?.[1] ?? "";
    const target = attrs.match(/\bTarget=["']([^"']+)["']/)?.[1];
    const mode = attrs.match(/\bTargetMode=["']([^"']+)["']/)?.[1];
    if (!id || !target || !type.includes("/image")) continue;
    if (mode === "External") continue;
    const clean = pathPosix.normalize(target.startsWith("/") ? target.slice(1) : pathPosix.join("word", target));
    if (!clean.startsWith("word/media/") || clean.includes("..") || clean.includes("\u0000")) continue;
    if (!/^word\/media\/[^/]+$/.test(clean)) continue;
    relMap.set(id, clean);
  }

  // Alt text by r:embed id from document.xml drawing elements
  const altById = new Map<string, string>();
  for (const m of [...docXml.matchAll(/<w:drawing\b[\s\S]*?<\/w:drawing>/g)]) {
    const block = m[0];
    const embed = block.match(/r:embed=["']([^"']+)["']/)?.[1];
    if (!embed) continue;
    const descr = block.match(/\bdescr=["']([^"']*)["']/)?.[1];
    const name = block.match(/\bname=["']([^"']*)["']/)?.[1];
    const alt = decodeXml(descr || name || "");
    altById.set(embed, alt.slice(0, MAX_ALT_TEXT_CHARS));
  }

  const out: ExtractedAsset[] = [];
  let total = 0;
  for (const [id, clean] of relMap) {
    if (out.length >= MAX_DOCX_IMAGES) break;
    const data = raw.get(clean);
    if (!data) continue;
    if (data.byteLength > MAX_DOCX_IMAGE_BYTES) continue;
    if (total + data.byteLength > MAX_DOCX_TOTAL_IMAGE_BYTES) continue;
    const mime = magicMime(data);
    if (!mime || !ALLOWED_MIMES.has(mime)) continue;
    total += data.byteLength;
    const alt = altById.get(id) ?? "";
    const assetId = `docx-${clean.replace(/^word\/media\//, "")}`;
    out.push({
      assetId,
      unitType: "text",
      unitNumber: 1,
      mimeType: mime,
      bytes: new Uint8Array(data),
      altText: alt,
      caption: alt,
      status: "caption_only",
    });
  }
  return out;
}