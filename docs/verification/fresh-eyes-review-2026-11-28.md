# Fresh-eyes review — 2026-11-28 (chief + one Kiro ACP reviewer)

Scope: uncommitted working tree (59 files), focused on the action-ownership refactor
(`server/application-service.ts`) and the misconception-to-mastery loop. Independent
evidence: my code read + repro script, Kiro's read-only ACP review, two unit suites and the
new e2e journey run locally. No source file was modified by this review.

## What is genuinely good

- The product direction in `docs/decisions/ADR-2026-11-27-why-students-would-choose-studyai.md`
  is sound: the canvas check is the only capability no competitor has, and the new
  first-use showcase (`CanvasStudio.tsx:1418`, `tests/e2e/canvas-check-journey.spec.ts:84`)
  puts it one click away. The ADR's honesty ("verification requires observed student
  behavior") is right.
- The e2e journey actually passes: `npx playwright test tests/e2e/canvas-check-journey.spec.ts
  --retries=0` → 2 passed (33 s). The showcase really places a wrong normal force, checks it,
  and produces the recommendation.
- Unit suites for the new services pass: `npx vitest run tests/application-service.test.ts
  tests/canvas-misconception.test.ts` → 2 files / 8 tests passed.
- `Engineering reuse policy` in AGENTS.md is being followed in spirit: the loop reuses
  physics analysis, LearningService and the recommender rather than creating new authorities.

## Verified defects (reproduce before changing code)

### 1. Caller-supplied `actionId` replays a *different* action as success — Major
`server/application-service.ts:88-99`. The replay check compares board/course/lesson/intent/
source but ignores the document and name. Reproduced with a standalone script: first call
saved name `Original`; second call with the SAME `actionId` but name `DIFFERENT NAME`
returned `{status: 200, replayed: true}` while the persisted name stayed `Original`.
The derived-ID path hashes the document, so caller-supplied IDs bypass that guarantee.
Fix: store a payload hash in `canvas_actions` and return `action_id_conflict` on mismatch.
`tests/application-service.test.ts:62` only checks a different board, not a different payload.

### 2. Canvas write is not atomic with the ledger insert — Major
`server/application-service.ts:106-111`: `saveCanvasDocument` commits in its own transaction,
then `INSERT INTO canvas_actions` runs separately. A crash or failed insert between them
leaves the board advanced with no ledger row; the client's retry then gets `409
stale_revision` — idempotency fails exactly when it matters. Fix: one
`database.transaction(...).immediate()` around check/save/insert.

### 3. "One owner" claim is not yet true — Major
- `server/canvas-persistence/http.ts:32` still calls `saveCanvasDocument` directly when the
  optional `application` argument is omitted. In production `server/api.ts:84` supplies it,
  but the fallback is live and untested (`tests/canvas-persistence.test.ts:23` uses it).
- `server/learning/activities/service.ts:136` and `:293` write canvases directly. These are
  activity-owned boards with their own validator, so the cleanest resolution is to label
  them as a deliberate second authority in the audit doc rather than force them through the
  action ledger. `docs/ideas/action-ownership-audit.md:13` currently says "Removed;
  unreachable duplicate" only about the inline `/api/canvases` handler, which is accurate.
- CORS edge: `createCanvasActionHandler` answers `OPTIONS` for **every** path
  (`http.ts:54`) and returns a 204 with an `allow-origin` echo before the main OPTIONS
  branch in `api.ts:105`. Same-origin Vite proxy means the browser is unaffected today;
  still restrict it to `/api/canvas-actions`.

### 4. Misconception penalty is deduped by board revision, not by the error — Major
`server/learning/service.ts:150-168`: evidence ID includes `/r${revision}`. Editing an
unrelated label bumps the revision and drops mastery again for the same unfixed normal
force. `corrected:false` is hardcoded and no code ever records a fix, so mastery can only
go down. Additionally the only `sourceRef` is a synthetic `studyai://canvas/...` URI whose
excerpt is the analyzer's message — that is not retrieved course evidence under the
course-grounding rule (`AGENTS.md:40-45`) and is not labelled `Generated · not verified`.
Fix: dedupe on (board, issue code, offending object IDs/geometry) within a window, and add
a corrected/path state; label analyzer text as generated evidence, not course evidence.

### 5. Tests that prove less than their names claim — Minor
- `tests/canvas-misconception.test.ts` asserts `kind` is one of three values, never asserts
  the FSRS card exists or is due, and only checks mastery `< 0.5`.
- `tests/application-service.test.ts:68` calls an identical-document save a "no-op" but
  only asserts the source list; a real write would also pass.
- The test named "keeps a rejected action id from being reused" (`:62`) actually reuses an
  ID from a *successful* action.
- No HTTP-level replay test, and no test of the `application`-omitted persistence fallback.

## Limits of this review

I did not run the full `npm run verify` gate (known machine-level flake under load; see
`docs/verification/2026-11-26-chief-full-verification.md`). I ran the focused new unit suites
and the full new e2e journey only. Kiro could not run shell tools, so its findings on callers
were checked against the code and a local repro rather than its own execution.

## Recommendation

Fix items 1 and 2 before treating this refactor as complete — both are correctness bugs in
the new authority boundary and each needs a red-then-green test. Item 4 is a product/ethics
issue: a wrong drawing can permanently penalize mastery without a recovery path. Item 3 and
5 can follow. Do not change the UI or pinned DOM contracts on the strength of this review:
the showcase journey passes and the first-open fixes were already made in earlier wakeups.
