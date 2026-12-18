# ADR: Scanned-PDF OCR via the existing vision provider chain

Date: 2026-11-27
Status: proposed
Scope: `server/document-intelligence/extract.ts`

## Context

`extractPdf` skips pages with no text layer and throws when the whole PDF is image-only. Course material is often scanned, so the Tutor cannot see it. The app already has an image-capable OCR path (`canvasOCR` → OpenCode Go `qwen3.8-flash`, with OpenRouter/Gemini fallbacks) and the local rendering tools (`pdfjs-dist`, `sharp`) are pinned dependencies. No new dependency is needed.

Binding constraint: **never call Groq on StudyAI**. The live provider chain is `opencode-go,openrouter,gemini` for inference/vision and `gemini,openrouter` for math/diagram OCR; no Groq key is configured. This ADR adds no Groq path.

## Decision

- When a PDF page yields no text layer, render that page to a PNG at a bounded resolution (max 1600 px on the long edge) with `pdfjs` + `sharp` and send it to `canvasOCR({ base64, mimeType: "image/png", profile: "general" })`.
- Use the OCR text only when it is non-empty; otherwise keep the current honest failure for a fully unreadable PDF.
- Bound the work: at most `SCANNED_PDF_MAX_PAGES` pages (default 20) and `SCANNED_PDF_MAX_BYTES` of rendered images (default 40 MB). Larger or over-budget PDFs fail with a clear message; no silent truncation.
- Page numbers, unit types, citations, chunking, and storage are unchanged: OCR text becomes the same `type: "page"` unit the text layer would have produced.
- OCR output is marked uncertain by the provider contract; it is evidence to review, not proof. No claim of exactness.
- Provider selection remains entirely inside the existing chain. No new model, key, or service; no Groq.

## Alternatives rejected

- **Tesseract / local OCR engine.** New dependency with maintenance/license cost; `AGENTS.md` forbids adding one without a demonstrated gap, and the existing vision chain already reads images.
- **Groq vision.** Explicitly forbidden by project policy.
- **Embedding OCR into `DocumentLibrary` uploads.** Would split one authority into two; extraction stays the single owner.

## Verification

- Unit: a synthetic image-only PDF fixture extracts page text through a stubbed OCR function; empty OCR still throws.
- Guard: a test asserts the rendered PNG path never calls Groq (stub throws if a Groq model/base URL is used).
- Full gate: `npm run verify` quoted after implementation.
