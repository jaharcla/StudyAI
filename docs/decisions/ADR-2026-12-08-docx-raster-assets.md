# ADR: Extract embedded DOCX raster assets for retrieval

- Status: accepted
- Date: 2026-12-08

## Context

StudyAI's notebook retrieval should find figures embedded in course documents, including DOCX files. The existing extraction pipeline already stores and retrieves typed visual source assets for PDFs and PPTX files. DOCX assets are inside a ZIP package and must be handled as untrusted uploads.

## Decision

Reuse the existing `ExtractedAsset` contract and image indexing path. Read only the DOCX document XML, its relationships, and entries under `word/media/` using Node.js built-ins (`node:zlib` and `node:path`); do not add a ZIP dependency. Ignore external relationships and reject unsafe or mismatched package paths. Validate raster media by file signature before storage.

Enforce the existing import limit of 20 MB per upload, 2,000 ZIP entries, 80 MB aggregate uncompressed size, at most 20 extracted images, 5 MB per image, and 20 MB total image bytes. Image-only DOCX files may import when at least one supported raster asset is extracted. Extracted visuals use the existing course-source indexing and citation path.

## Consequences

Figures become available to semantic visual retrieval and artifact generation without changing retrieval storage or adding a dependency. The extraction records DOCX alt text where available; it does not perform OCR or pixel-level image understanding. Those capabilities remain separate retrieval roadmap work.
