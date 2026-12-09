# Spec: Artifact Visual Assets

Date: 2026-12-08
Status: shared contract integrated; opt-in CLIP multimodal retrieval and course-image rendering in slide decks are wired; stock and generated providers remain incomplete
Source: repo audit + docs/VISION.md (§3 Scientific Canvas, §4 connection, §5 long-term vision)

## Intent

Define a typed, additive visual-asset contract for Artifact Intelligence so that artifacts can carry imagery without violating course-grounding, provenance, or canvas-mutation invariants. Visual assets are part of the NotebookLM-style retrieval/RAG system, not a separate lane: text chunks, source-document images/figures/charts, and stable source refs form one multimodal retrieval corpus, and artifacts consume retrieved assets with source provenance. Stock-image search, AI generation, and curated local icons/images are candidate providers inside that retrieval/asset-selection pipeline. Additive only: no new scientific-object kind, no version bump unless a migration is proven necessary.

## Scope: one multimodal retrieval corpus

Visual assets are not a separate lane; they are part of the NotebookLM-style retrieval/RAG system alongside text. Text chunks, source-document images/figures/charts, and stable source refs form one multimodal retrieval corpus. Artifacts consume retrieved assets with source provenance. Provider candidates below all feed the same retrieval/asset-selection pipeline:

1. **Course materials retrieved by semantic/visual embeddings.** Current branch keeps lexical retrieval over text chunks and PPTX image captions, with opt-in local CLIP embeddings over text and extracted PPTX images. Notebook and lesson scopes filter retrieval, including the active notebook passed from the workspace into slide generation. Slide decks can carry retrieved course images with source links and a clear unverified-meaning label. OCR, pixel-level evidence analysis, PDF/DOCX figure extraction, durable indexing jobs, and visual reranking remain open.
2. **Licensed stock images via provider adapter.** Candidate provider inside the retrieval/asset-selection pipeline; BYOK-style adapter, consistent with existing provider abstraction; no new dependency without demonstrated capability gap (AGENTS.md reuse policy).
3. **AI-generated images with egress controls and prompt/model provenance.** Candidate provider inside the retrieval/asset-selection pipeline; prompts, model id, and generation params recorded as provenance; egress gated.
4. **Curated reusable stock icons/images with license/attribution metadata.** Candidate provider inside the retrieval/asset-selection pipeline; local library first (Stage 1).

Only course-source assets can ground course claims. Stock, generated, and curated assets are illustrative (`role: "illustrative"`) and are labelled `General label` / `Generated · not verified` per the course-grounding rule; they never count as claim evidence.

## Additive typed asset contract

A new optional `visualAssets?: ArtifactVisualAsset[]` field on the artifact brief / package, each asset:

- `assetId` (stable, local)
- `source`: `"course" | "stock" | "generated" | "curated"`
- `provenance`: source-specific record
  - course: `sourceRef`, page/slide, retrieval method (FTS5 today; embeddings in Stage 2), confidence
  - stock: provider, license id, attribution text, fetch URL, license verification date
  - generated: provider/model, prompt (verbatim), negative prompt, seed/params, egress policy id, generatedAt
  - curated: library id, license id, attribution text, version
- `altText` (required, non-empty)
- `caption` (optional)
- `rights`: license id, usage scope, attribution required flag, redistribution allowed flag
- `role`: `"illustrative" | "evidence"` — explicit distinction; illustrative imagery never counts as claim evidence
- `loadState`: `"pending" | "loaded" | "error"` with `fallback` asset id or placeholder kind
- `courseGrounding`: for `role: "evidence"`, requires non-empty `sourceRef` and page/slide; otherwise asset is downgraded to illustrative and labelled `General label` / `Generated · not verified` per course-grounding rule.

No `CanvasDocument.version` change unless a migration is proven necessary; asset refs attach to artifact metadata, not canvas document.

## Staged implementation

1. Local curated library + renderer. The shared asset contract, fallback/load-state fields, a 12-icon searchable Lucide catalog, and in-site slide-deck rendering are integrated. Catalog selection is illustrative; broader image catalog and rights/attribution UI remain open. No stock provider is integrated yet.
2. Course image extraction/indexing/embeddings behind caps/ADR. Current implementation extracts capped PPTX image sidecars and provides opt-in local CLIP embeddings for text and those images; PDF/DOCX figures, OCR, pixel-level evidence, background jobs/progress, and calibrated retrieval quality remain open. Requires ADR in `docs/decisions/` before lowering OCR caps or provider budgets (canvas invariants).
3. Stock and AI provider adapters. Adapter pattern mirroring existing recognition/provider adapters; egress controls; provenance mandatory. Candidate providers feeding the same retrieval/asset-selection pipeline; all outputs illustrative only.

## Threats / limits

- Course-grounding: visual assets participate in the same retrieval/RAG corpus as text; only course-source assets can ground course claims. Illustrative imagery (stock/generated/curated) must not be presented as course evidence; missing evidence stated as `No course evidence`.
- Egress: AI generation and stock fetch only through gated adapters that are candidate providers in the retrieval/asset-selection pipeline; no silent network calls.
- Licensing: no asset rendered without rights metadata; attribution displayed where required.
- Caps: image extraction and semantic indexing are bounded; no lowering of OCR region caps or provider budgets. Lexical FTS5 stays available if local semantic indexing is disabled or fails.
- No third board-interpretation path; assets are artifact metadata consumed by existing renderers.
- Determinism: calculations remain authoritative in tools; model proposes only.

## Acceptance outcomes

- Typed contract compiles (`tsc -b`), no `any`/suppressions.
- Unit tests for contract validation and fallback behaviour.
- Browser-level (Playwright) test asserting asset renders with alt text and fallback on error.
- No canvas benchmark regression; no version bump without migration test.
- `npm run verify` green before done claim.
- Retrieval/RAG test asserting course-source assets carry stable source refs and provenance; illustrative assets carry `General label` / `Generated · not verified` labels and never satisfy course-evidence assertions.
