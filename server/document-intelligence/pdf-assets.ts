import type { ExtractedAsset } from "./types.js";

const MAX_PAGES = 100;
const MAX_IMAGES = 20;
const MAX_DIMENSION = 4096;
const MAX_PIXELS = 16_000_000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;

type PdfImageObject = { width?: number; height?: number; data?: Uint8Array | Uint8ClampedArray };
type PdfObjectStore = { get: (id: string, callback?: (value: unknown) => void) => unknown };

function getObject(store: PdfObjectStore, id: string): Promise<unknown> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value: unknown) => { if (!settled) { settled = true; resolve(value); } };
    try {
      const value = store.get(id, done);
      if (value !== undefined) done(value);
    } catch { done(undefined); }
  });
}

export async function extractPdfAssets(input: Uint8Array): Promise<ExtractedAsset[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const sharpModule = await import("sharp");
  const sharp = sharpModule.default;
  const loading = pdfjs.getDocument({ data: new Uint8Array(input), useSystemFonts: true, isEvalSupported: false });
  const pdf = await loading.promise;
  const assets: ExtractedAsset[] = [];
  let totalBytes = 0;
  let imageCount = 0;
  try {
    const pageCount = Math.min(pdf.numPages, MAX_PAGES);
    for (let pageNumber = 1; pageNumber <= pageCount && imageCount < MAX_IMAGES && totalBytes < MAX_TOTAL_BYTES; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const operators = await page.getOperatorList();
      const ids = new Set<string>();
      for (let index = 0; index < operators.fnArray.length; index++) {
        if (operators.fnArray[index] !== pdfjs.OPS.paintImageXObject) continue;
        const id = operators.argsArray[index]?.[0];
        if (typeof id === "string" && id.length <= 200) ids.add(id);
      }
      for (const id of ids) {
        if (imageCount >= MAX_IMAGES || totalBytes >= MAX_TOTAL_BYTES) break;
        const image = await getObject(page.objs as PdfObjectStore, id) ?? await getObject(page.commonObjs as PdfObjectStore, id) as PdfImageObject | undefined;
        if (!image || typeof image !== "object") continue;
        const { width, height, data } = image as PdfImageObject;
        if (!Number.isInteger(width) || !Number.isInteger(height) || !data) continue;
        if (width! <= 0 || height! <= 0 || width! > MAX_DIMENSION || height! > MAX_DIMENSION || width! * height! > MAX_PIXELS) continue;
        const pixels = width! * height!;
        const channels = Math.round(data.length / pixels);
        if (![1, 3, 4].includes(channels) || data.length !== pixels * channels || data.byteLength > MAX_IMAGE_BYTES) continue;
        try {
          const png = await sharp(Buffer.from(data), { raw: { width: width!, height: height!, channels: channels as 1 | 3 | 4 } }).png().toBuffer();
          if (png.byteLength > MAX_IMAGE_BYTES || totalBytes + png.byteLength > MAX_TOTAL_BYTES) continue;
          const ordinal = imageCount + 1;
          imageCount++;
          totalBytes += png.byteLength;
          assets.push({
            assetId: `pdf-page${pageNumber}-image${ordinal}`,
            unitType: "page",
            unitNumber: pageNumber,
            mimeType: "image/png",
            bytes: new Uint8Array(png),
            altText: "",
            caption: "",
            status: "caption_only",
          });
        } catch { /* unsupported PDF image encodings are skipped safely */ }
      }
      page.cleanup();
    }
    return assets;
  } finally {
    await pdf.destroy();
  }
}
