# Baseline — Artifact Intelligence System (Phase 0 re-baseline, 2026-12-08)

Date: 2026-12-08
Plan: `docs/superpowers/plans/2026-11-23-artifact-intelligence-system.md`
Spec: `docs/superpowers/specs/2026-11-23-artifact-intelligence-system-design.md`
Scope: documentation-only Phase 0 baseline at the initial capture. The baseline facts below are historical snapshots, not the resumed worktree state. No tests, builds, or benchmarks were run.

## Worktree identity (Step 1)

| Field | Value |
|---|---|
| Worktree | `/workspaces/StudyAI-artifact-vision` |
| Branch | `work/artifact-intelligence-phase0-20261208` |
| HEAD | `a30e093d368fa471f6e5a52efcddbfa03bec9384` |
| Base referenced by docs/next.md | `main` `4961dbb` (2026-11-22) — this worktree's HEAD is `a30e093`, ahead of that cited base |
| WEB_PORT | not set in this worktree (no `.env`) |
| RUNTIME_PORT | not set in this worktree (no `.env`) |
| DATA_PORT | not set in this worktree (no `.env`) |
| AGENT_PORT | not set in this worktree (no `.env`) |
| LANGGRAPH_DEPLOYMENT_URL | unconfigured (no `.env` present in this worktree; no value recorded) |
| Provider keys | none recorded; `.env` absent |

`node_modules` is the worktree's own (no junctioning performed). No `npm install` was run.

## Source-file/line inventory for the Phase 1 gaps (acceptance ledger)

Cited from the shipped tree at HEAD `a30e093`. These are the evidence lines for the Phase 1 gaps; Phase 1 has not been implemented in this worktree.

| # | Gap | Evidence (file:line) | Closed by |
|---|---|---|---|
| 1 | `artifact.kind` does not determine output: `compileArtifactBrief` always emits `count` question objects plus an optional figure for all five kinds | `src/canvas/ai/teaching-scene.ts:244-473` (compile function); dispatch at `src/canvas/ai/teaching-scene.ts:305-320` (`compileByKind` maps `question`, `problem-set`, `worked-example`, `deck` all to question/flashcard loops; `figure` to `[]`) | Plan Task 1.1 |
| 2 | `problem-set` repeats one prompt N times | `src/canvas/ai/teaching-scene.ts:308` (`"problem-set": (ctx) => indices(...).map((index) => questionAt(ctx, index))`); `src/canvas/ai/teaching-scene.ts:283-287` (`itemAt` falls back to `ctx.input.artifact.prompt` for every index when no items) | Plan Task 1.3 |
| 3 | Figure stubs: `graph`/`vector`/`anatomy`/`equation` handling | `src/canvas/ai/teaching-scene.ts:356-406` (graph samples via `compileExpressionSync`; vector uses `spec.components` — note current tree already wires graph/vector, unlike the 2026-11-23 baseline's older claim; anatomy uses `structureId: figure.title` at `:388-394`; equation uses `expression` as LaTeX at `:395-403`) | Plan Task 1.4 (graph, vector; anatomy/equation remain out of Phase 1 scope per the prior ruling) |
| 4 | No deterministic validator wired into authoring beyond schema shape | `src/canvas/ai/teaching-scene.ts:128-207` (schema + superRefine); `src/artifacts/validate.ts` (exists per phase-2 plan interface list) — physics/expression/geometry authorities present but unwired into authoring | Plan Task 1.5 |
| 5 | `sourceRefs` filtered for containment only, not claim support | `server/agent.ts:370-378` (cited historically; not re-read in this pass) | Phase 2 / Review Focus #3 |
| 6 | Routing is regex-selected | `server/agent.ts:278-292` (cited historically; not re-read in this pass) | Phase 3 |
| 7 | Corpus measures compilation/placement/persistence, not intent fidelity | `tests/canvas-authoring-metrics.test.ts` (cited) | Phase 3 quality benchmark |

Additional Phase 1-relevant surfaces (read this pass):
- `src/canvas/ai/teaching-scene.ts:128-170` — `artifactBriefSchema` (`artifact.kind` enum at `:132`, figure kinds at `:151`).
- `src/canvas/ai/teaching-scene.ts:265-274` — layout requests (figure + `contentCount` questions).
- `src/canvas/tutor.ts:159-207` — proposal/apply path (cited by design spec; not re-read this pass).

## Verification gates (NOT RUN)

No verification command was executed in this worktree. Per the task's Phase 0 constraints, tests, builds, benchmarks, dependency installs, and product-code edits are explicitly out of scope for this documentation-only baseline.

| Gate | Status | Reason |
|---|---|---|
| `npm run verify` (`tsc -b && vitest run && playwright test`) | NOT RUN | Phase 0 is documentation-only; no build/test execution requested |
| `npm run build` / `tsc -b` | NOT RUN | same |
| `npm run lint` | NOT RUN | same |
| `npm run benchmark:canvas` | NOT RUN | same; also requires provider keys/Ollama not present in this worktree |
| `/canvas-verify` (and its four underlying commands) | NOT RUN | command absent in this worktree (per `docs/verification/2026-11-23-artifact-baseline.md`); underlying commands also not run |
| Playwright browser specs | NOT RUN | same |

## Historical results vs. current observations

Historical (cited from prior docs, not re-measured here):
- `docs/next.md` §"Verification baseline on 94820b3": tsc 0, Vitest 81 files / 543 tests, Playwright 43 passed / 2 failed / 3 skipped (two pre-existing live-tutor-citation flakes). Canvas gate: 0 hard failures, 4/6 math exact, F1 0.951, PhysAlign 0.875–1.000, $0.
- `docs/STATUS.md`: last full-gate 2026-11-22 on integrated branch — tsc pass, Vitest 79 files / 518 tests, Playwright 36/47 triaged to 13/15 targeted, benchmark 0 hard failures / 4/6 math exact / F1 0.951 / PhysAlign 0.875–1.000.
- `docs/verification/2026-11-23-artifact-baseline.md`: at base `d0b4398` — tsc exit 0, Vitest 89 files / 576 tests passed, Playwright 42 passed / 9 failed / 3 skipped (two documented pre-existing flakes + seven provider-config failures), canvas specs 12 passed / 1 skipped, benchmark failed in-environment (Ollama down, no cloud keys) with baseline untouched.

Current observations (this worktree, no execution):
- Branch/HEAD/worktree recorded above. No `.env` present, so `LANGGRAPH_DEPLOYMENT_URL` is unconfigured and no port quad is set. No node_modules junctioning was performed. The worktree is clean at baseline (`git status --porcelain` empty at capture time).

No secret values are recorded in this document.


## Resumed implementation status (2026-12-08)

The initial baseline above was captured before product edits. The same worktree now has uncommitted retrieval and visual-asset work on branch `work/artifact-intelligence-phase0-20261208`. The implementation adds notebook-membership and lesson filtering; FTS5 plus optional CLIP text/image embeddings fused by RRF; PPTX visual sidecars; a reindex endpoint; and an `ArtifactVisualAsset` contract embedded in the shared artifact package schema. Semantic indexing is opt-in with `RETRIEVAL_CLIP_SEMANTIC=1`; model loading follows the existing `CANVAS_CLIP_MODEL`, cache, and remote-download policy. CLIP has short text context and serial CPU throughput, so it is a starter semantic provider rather than the final long-context RAG solution. Sufficiency remains unknown without calibration. Studio slide decks inherit the selected notebook and lesson, render retrieved course images through the course-scoped endpoint, and link to their source; visual meaning remains unverified without OCR/pixel analysis. PDF/DOCX figure extraction, OCR/pixel-level image understanding, background indexing with progress/retries, stock/generated provider integration, broader curated image catalog, rights/attribution UI, retrieval evaluation, and full end-to-end verification remain open. A small curated icon catalog also appears in generated slide-deck artifacts as labelled illustration.

No tests, builds, or benchmarks have been run after these edits. Do not read the initial “clean at baseline” line as describing the current worktree.
