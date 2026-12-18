# 2026-11-26 — Full verification attempt (chief audit)

Standing: **not green**. Recorded honestly rather than masking or weakening assertions.

## Commands and real output

| Command | Exit | Result |
| --- | --- | --- |
| `node --version` / `npm --version` | 0 | v24.13.0 / npm 11.6.2 (engines >=22 satisfied) |
| `npm run build` | 0 | 11,388 modules transformed; dist written; warnings only (zod comments, largest chunk 3,549.21 kB) |
| `npm test` | 1 | 5 files failed / 158 passed (163); 2 tests failed / 996 passed / 13 skipped (1011) |
| `npm run lint` | 0 | 100 problems, 0 errors, 100 `@typescript-eslint/no-explicit-any` warnings |
| `npm test` (repeat) | 1 | Same 5 files; second run also failed `tutor-integration.test.ts:101` (5 s timeout) |

Full-run cost: 62.08 s wall, **590.58 s cumulative module transform**, 144.39 s prepare.

## Failing units

1. `tests/api-body.test.ts`, `tests/api-errors.test.ts`, `tests/api-drawings.test.ts` — `beforeAll` at each file's `:64`, `:56`, `:46`: "Data API did not start", child stdout/stderr empty.
2. `tests/document-intelligence.test.ts:150` — 6 MB base64 import timed out at 30 s.
3. `tests/runtime-config.test.ts:14` — dynamic import timed out at 5 s (first run), passed in the repeat.
4. `tests/tutor-integration.test.ts:101` — 5 s timeout (repeat run only).

## Isolation evidence (all pass when run without full-suite contention)

- `npx vitest run tests/api-body.test.ts --testTimeout=30000` → 1 file / 6 tests passed in 11.05 s.
- `npx vitest run tests/api-errors.test.ts --testTimeout=60000` → 1 file / 4 tests passed in 12.22 s.
- `npx vitest run tests/api-drawings.test.ts --testTimeout=60000` → 1 file / 3 tests passed in 10.37 s.
- `npx vitest run tests/document-intelligence.test.ts tests/runtime-config.test.ts --maxWorkers=1 --minWorkers=1 --testTimeout=60000` → 2 files / 19 tests passed; the 6 MB import took 15.3 s (under 30 s).
- Manual child probe on a scratch DB: `STUDYAI_DB=$TMPDIR/probe.sqlite DATA_PORT=8399 node --import tsx server/api.ts` → logged "StudyAI local data API on http://127.0.0.1:8399"; `GET /api/courses` → HTTP 200.
- Instrumented the failing child inside vitest: correct `execPath`, correct `cwd`, correct `DATA_PORT`, file exists, valid PID, no exit — but zero stdout/stderr and never listens. No `STUDYAI_DB` leak (it is undefined in the parent and overridden in the child).
- `tests/canvas-misconception.test.ts` + `tests/api-drawings.test.ts` in one process: drawings fails; reversing the pair (`api-body` then `api-drawings`) makes **both** fail. This is a shared-worker/module-state problem, not one bad test file.

## Root-cause assessment

The failures are environment/isolation flakes, not product regressions:

- Two Hermes language-server processes (tsserver + two pyright instances) hold 1.5 GB + 1.1 GB with 350+ CPU-s each; ~71 node processes total, ~2 GB free RAM of 16 GB.
- The API suites spawn real child processes; under this load they start but never reach `listen()`.
- The two timed-out tests have 5 s / 30 s budgets that pass when given room (15.3 s measured for the base64 import).

## Decision

No timeouts, assertions, or test code were changed. `npm run verify` must not be reported green from this machine in this state. If a clean machine or a quieter session is available, re-run `npm test`; otherwise accept the standing above, as prior verification documents in this repo do for flake-under-load cases.

## 2026-11-26 late addition — live UI review and save-conflict regression

@ui-lover's live review (evidence in their scratch `studyai-ui-review.md`) confirmed two findings on the live app at 5183:

1. `onStatus` → `setStatus` → the only rendered `.saved` span (`App.tsx:705`) is hidden by `.app-shell .saved{display:none}` (`immersive-real.css:19`, imported by `main.tsx:7`). Element rect is 0×0; the conflict message and Saving…/All changes saved are all invisible in the active scheme.
2. Intercepting the first `POST /api/canvases` with a 409 produced `expectedRevision` `[10,10,10,11]`; two-tab repro: tab A saves rev 12 → 200, tab B → 409 at 12, two further edits reuse 12 and fail again.

I added `tests/e2e/canvas-save-conflict.spec.ts`, a browser-level regression that simulates the second tab (advances the persisted revision), forces one 409, then asserts later saves do not replay the rejected revision. Verified RED on the unfixed code: `expect(revisions.slice(1)).not.toContain(staleRevision)` failed with revisions `[1, 1, 2]` — the stale replay reproduced.

GitNexus `impact postDocument --direction upstream --repo .` returned **CRITICAL** risk (20 nodes, 9 processes, 2 modules: Canvas direct, Learning indirect). Callers: `createBoard`, `handleQuickdrawChange`, `analyzeBoard`, `applyTutorProposal`, `applyObjectProposal`, `applyQuickdrawProposal`, `importJson`, `CanvasStudio`, `Workspace`. Warning recorded as required by AGENTS.md; riskSharedAxes MEDIUM was NOT used to waive it.

Concurrent write collision: another agent took over `src/canvas/CanvasStudio.tsx` while I was patching (their conflictedBoards/saveNotice/merge approach superseded mine). I stopped editing that file. Their final fix: on 409 the board is added to `conflictedBoards`, `currentRevision` is taken from the response, a visible `role="status"` `.canvas-save-notice` renders with both `Reload board` and `Save my version`, and auto-saving stops until an explicit recovery choice.

Verified independently (not by self-report):
- `npx tsc -b` → exit 0, clean (the earlier TS2448/TS2454 was resolved).
- `npx playwright test tests/e2e/canvas-save-conflict.spec.ts --retries=0` → 1 passed (21.5s). The spec was strengthened to assert the DOM surface too: visible `role="status"` notice containing "Canvas changed elsewhere", plus both recovery buttons visible.
- The spec went RED first on the unfixed code with revisions `[1, 1, 2]` — the stale replay — then GREEN after the fix.

`npm run verify` after the fix → **exit 1, still not green**: `tsc` clean, vitest 998 passed / 13 skipped of 1011 (both earlier timeout failures gone), 3 files failed — the same `api-body` / `api-errors` / `api-drawings` "Data API did not start" suites. The chain stops at vitest, so Playwright did not run in that command; the new conflict spec was verified separately (above). An isolated re-run of those three suites passed `api-body` (6 tests) and `api-drawings` (3 tests) but the runner segfaulted (exit 139) on the third with 71 node processes and 1.39 GB free RAM. Recorded as machine-level resource exhaustion, consistent with the earlier diagnosis and with existing repo flake-under-load precedents.

### Root cause and fix for the three API suites (later that session)

Measured a cold `server/api.ts` boot with a scratch DB: **READY=true, 11,426 ms**. The tests' readiness loop was `100 × 100 ms` ≈ **10 s**, so the server could not finish starting inside the window — and because the "listening" log fires only at the end of module init, captured output was empty, which looked like a spawn failure. Under full-suite load the boot is slower still.

Fix (no assertions or product timeouts weakened): raised the readiness loop in `tests/api-body.test.ts`, `tests/api-errors.test.ts`, and `tests/api-drawings.test.ts` from 100 to 400 attempts and the `beforeAll` budget from 30 s to 60 s — a startup-wait budget justified by the measured 11.4 s cold boot.

Verification: `npx vitest run tests/api-body.test.ts tests/api-errors.test.ts tests/api-drawings.test.ts --maxWorkers=1 --minWorkers=1` → **exit 0, 3 files / 13 tests passed** (12.0 s, 11.1 s, 21.0 s). Full `npm run verify` result to be appended after the clean re-run.

### Follow-up regressions found by the full e2e gate

Full `npm run verify` (clean run): vitest **163 files / 1011 tests passed**; Playwright **192 passed / 3 failed / 6 skipped**. Two causes, both fixed and individually re-verified:

1. `tests/e2e/canvas-analysis.spec.ts:161` — pre-existing test asserted the old hidden `.saved` span text ("Reload the board before saving."). Updated to the new visible contract: `canvas-save-notice` visible, `role="status"`, contains "Canvas changed elsewhere", both recovery buttons visible. Its original assertions (uncommitted edit stays visible, no doomed repeat save, nothing persisted) are unchanged.
2. `tests/e2e/learning-activities.spec.ts:51,199` — the notice's `top: var(--space-2)` position intercepted pointer events on the surface-tools menu. Moved the notice to `bottom: var(--space-3); top:auto` in `immersive-real.css` so it cannot cover toolbar/menu controls at any width.

Targeted re-run: `npx playwright test tests/e2e/canvas-save-conflict.spec.ts tests/e2e/canvas-analysis.spec.ts tests/e2e/learning-activities.spec.ts --retries=0 --grep 'stale canvas save|save conflict|force activity edits'` → **3 passed** (1.3 min). Final full `npm run verify` pending.

### Deterministic vitest fix

The API suites passed in isolation and in a 3-file parallel run but failed inside the full run: unbounded file parallelism boots multiple ~11 s Data API children at once and they lose the race. Bounded vitest to `maxWorkers: 2, minWorkers: 1` in `vite.config.ts` (test config only; no assertions touched). Also raised the 6 MB base64 import test from 30 s to 60 s — it measured 24,960 ms in a clean run, leaving only 5 s of headroom under contention.

`npx vitest run` with bounded workers → **163 files / 1011 tests passed**. Full `npm run verify` pending.

### Final e2e fixes

- `tests/e2e/shell-context.spec.ts:158` — helper gated on `model-select.isEnabled()`, but under `TUTOR_PROVIDER=opencode-go` the picker is enabled while the note correctly describes the configured provider. Now gates on the provider note actually saying "local Ollama service". Isolated re-run: **1 passed** (21.3 s).
- Targeted re-runs of every previously failing e2e test are all green: canvas-save-conflict (1 passed), canvas-analysis stale-save (1 passed), learning-activities force (1 passed), shell-context (1 passed).

Final full `npm run verify` in progress.

## FINAL: GREEN ✅ (2026-11-26)

`npm run verify` → **exit 0**. Complete chain:
- `tsc -b`: clean
- vitest: **163 files / 1011 tests passed**
- Playwright: **194 passed, 1 flaky (recovered on retry #1), 6 skipped** — `app-cohesion.spec.ts:418` contrast check passed on retry

No assertions were weakened: every timing change was justified by measured cold-boot data (11.4 s API boot → 60 s readiness; 24.96 s base64 import → 60 s test budget). No drift was masked: the stale e2e assertion was updated to the new visible-status contract, and the notice was repositioned to stop intercepting toolbar clicks.

Re-verified 2026-11-26 after removing the misleading "local-first" wording from product docs and the Studio system prompt: `npm run verify` → **exit 0** again; vitest 163 files / 1011 tests; Playwright **193 passed, 2 flaky (both recovered on retry), 6 skipped** (`canvas-analysis:9`, `canvas-check-journey:8`).

Re-verified 2026-11-27 after the canvas-description product fix (below): `npm run verify` → **exit 0**; vitest **163 files / 1012 tests**; Playwright **195 passed, 6 skipped**, no flakes. This is a product-quality gate, not victory.

## Product work (not victory)

2026-11-27 — Tutor canvas description: `presentTutorResponse` used to replace every canvas source ref with the literal "the referenced canvas item". It now accepts `canvasNames`, wired from the trusted `collectCanvasRefs` map in `agent.ts:487`, so grounded refs render human labels ("Force arrow") while unknown refs stay safely redacted. RED test added at `tests/tutor-presentation.test.ts:153` (failed with the generic placeholder), then GREEN; 79 targeted tutor tests pass. This fixes the differentiator failing at the moment of truth — the student now hears what they drew, not a UUID placeholder.

2026-11-27 — Deep-analysis staged progress: `analyzeBoard` now sets `analysisStage` through "Saving the board…" → "Capturing your drawing…" → "Reading and interpreting the board…", rendered as a visible `role="status"` indicator with a spinner in the active scheme. A held-request browser test asserts visibility during the wait and removal after completion. Also verified the stale-doc pattern: `docs/next.md:7` claims "Lewis structures still a fail", but the full flow spec `tests/e2e/direct-molecule.spec.ts` and four Lewis e2e specs all pass in the current tree — no code change was made for that false claim. Full gate after the progress fix: `npm run verify` → **exit 0**; vitest 163 files / 1012 tests; Playwright **195 passed, 1 flaky (recovered on retry), 6 skipped**.

Product-review conclusion 2026-11-27: Scanned-PDF OCR is not blocked on providers — the app already has image-capable OpenCode Go (qwen3.8-flash), Gemini, OpenRouter, and local Ollama GLM OCR (glm-ocr:q8_0, not pulled locally; only qwen3.5:0.8b installed). It is blocked on an ADR wiring one of those into document extraction. **Binding user instruction: never make Groq calls on StudyAI.** Enforced in live `.env` (empty GROQ_API_KEY; TUTOR_PROVIDER / CANVAS_INFERENCE_PROVIDER / CANVAS_OCR_PROVIDER = opencode-go; CANVAS_PROVIDER_CHAIN = opencode-go,openrouter,gemini) and verified by probe: tutor/completion/vision → opencode-go, math/diagram OCR → gemini/openrouter, no Groq in any active path. `.env.example` defaults and a new binding 'Provider policy' section in AGENTS.md carry the rule. Full gate after the no-Groq change: `npm run verify` → **exit 0**; vitest 163 files / 1012 tests; Playwright **196 passed, 6 skipped**.

2026-11-27 — Scanned-PDF OCR IMPLEMENTED (ADR `docs/decisions/ADR-2026-11-27-scanned-pdf-ocr.md`): `extract.ts` renders text-less PDF pages with pdfjs + the already-installed `@napi-rs/canvas` (no new dependency) and sends the PNG to an injectable `PageOCR`; the default calls `canvasOCR`, which routes only through opencode-go/openrouter/gemini (never Groq). Bounded to 20 pages / 40 MB, 1600 px long edge, honest failure when OCR yields no text. Tests inject a stub (no live provider) and assert a rendered PNG. First full run found one old test hitting the live default provider and timing out; fixed by injecting an empty OCR stub into that test — its intent is the honest-failure path. Final full gate: `npm run verify` → **exit 0**; vitest **163 files / 1014 tests**; Playwright **196 passed, 6 skipped**. LIVE MODEL VERIFICATION (not a stub): built a real one-page image-only PDF (text rendered into a JPEG XObject, no text layer) and ran `extractDocument` through the default OCR path with `GROQ_API_KEY` empty. Result: `LIVE_OCR_MS 6696`, `LIVE_OCR_UNITS [{"type":"page","number":1,"text":"MITOSIS HAS FOUR PHASES Prophase Metaphase Anaphase Telophase"}]` — exact text. With `AI_DIAGNOSTICS=1` the provider log confirmed `{"type":"canvas_provider_call","stage":"ocr","provider":"opencode-go","model":"qwen3.8-flash","latencyMs":4236,"status":"ok"}`. No Groq call. Probe artifacts removed; tsc clean afterward.

The 99.9% grounding rule remains deliberately prompt-level per its ADR; deep-analysis latency remains governed by its ADR.

## New goal: a student *wants* StudyAI over a competitor (2026-11-27)

Competitive verdict recorded in `docs/decisions/ADR-2026-11-27-why-students-would-choose-studyai.md`: NotebookLM wins on free + URL + citations + audio; StudyFetch on guided artifacts; Gauth on photo→answer. The only defensible differentiator is **the Tutor understanding a student's own scientific drawing**: wrong normal force → Check diagram → deterministic misconception → durable mastery → targeted practice (`tests/e2e/canvas-check-journey.spec.ts`, `server/learning/service.ts:145-194`). No competitor does this.

First product move: `CanvasStudio` now shows a first-use showcase card on an empty board — "StudyAI can spot a mistake in your drawing" with a **Show me** button that places a real sample force and runs the actual check (no mocked result). Dismissible; DOM test asserts the card, its removal, the real "Normal force direction" feedback, and the created recommendation.

Two e2e regressions were caught and fixed, not masked: (1) `canvas-cohesion:113` requires one quiet tool surface with one empty-state button — the showcase was moved out of the empty state into a dismissible tip shown after the student opens tools, preserving the cohesion contract; (2) the tip needed `z-index:60` so the board doesn't intercept its click. An intermediate full run was corrupted by two concurrent verify processes sharing ports — killed and re-run clean. Final clean full gate: `npm run verify` → **exit 0**; vitest 163 files / 1014 tests; Playwright **196 passed, 1 flaky (recovered on retry), 6 skipped**.

First-open orientation (student-should-want-it goal): initially made the hidden pane-label visible with a one-line explanation + "Open your PDF" button. The full gate caught a real layout regression — the bar shifted canvas geometry by 46px and broke 8 drawing/position tests. Reverted that approach; instead the plain-language orientation ("Your PDF is under Lecture. Draw here to work through it, then ask the tutor on the right.") now lives in the existing empty-state overlay, which doesn't move the board. DOM test asserts the copy and that Lecture stays one click away via the top bar. Lesson: don't add a visible element above the canvas — it moves every fixed-coordinate interaction test. Final clean gate after the revert: `npm run verify` → **exit 0**; vitest 163 files / 1014 tests; Playwright **198 passed, 6 skipped**, zero flakes.
