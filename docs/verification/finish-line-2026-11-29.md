# Finish-line verification — 2026-11-29 (chief)

## Scope
Fresh-eyes review (`fresh-eyes-review-2026-11-28.md`) defects fixed via strict red→green TDD.

## Changes

### Action-authority boundary (`server/application-service.ts`)
1. **Caller-supplied `actionId` replay** — added `payload_hash` to `canvas_actions`
   (with migration for existing databases). A replay with the same id but a different
   document or board name now returns `409 action_id_conflict` instead of falsely
   reporting success while silently ignoring the change.
2. **Non-atomic write** — the canvas save and the ledger insert now run inside one
   `database.transaction(...).immediate()`. A failing ledger insert rolls the board
   back, so a client retry does not hit `stale_revision`.
3. **CORS scope** (`server/canvas-persistence/http.ts`) — `OPTIONS` is answered only
   for `/api/canvas-actions`; other paths now fall through.
4. **Documented deliberate second authority** in `docs/ideas/action-ownership-audit.md`:
   activity-owned boards are scoped by attempt and validated separately.

### Misconception loop (`server/learning/service.ts`)
5. **Dedupe by error, not revision** — evidence id is a hash of
   (course, lesson, board, issue code, offending object ids). Editing an unrelated
   label no longer re-penalises mastery for the same unfixed error.
6. **Recovery path** — `corrected?: true` records a separate `correct` evidence row,
   so the same BKT/FSRS authority can restore mastery after a fix.
7. **Grounding label** — analyzer prose is titled
   `Canvas check · Generated · not verified against course evidence` because it is
   not retrieved course evidence.
8. **Bounded id** — hashing keeps the evidence id under the schema's 200-char limit
   for long UUID course/lesson/object ids.

### Showcase regressions from the earlier uncommitted wakeup #8 change
9. `CanvasStudio.tsx` showcase tip no longer uses `role="status"` (it made
   `getByRole('status')` ambiguous in unrelated specs).
10. `runShowcase` now awaits `saveNow()` before `checkDiagram()` instead of a fixed
    700 ms timeout — the check schema requires a positive saved revision.

## Tests added (each watched fail first)
- `tests/application-service.test.ts`: payload-conflict replay; ledger-failure rollback
  (real SQLite trigger, not a stub).
- `tests/canvas-persistence.test.ts`: CORS OPTIONS scope.
- `tests/canvas-misconception.test.ts`: same error across revisions is deduped;
  correction recovers; different issue is not deduped; long ids stay bounded.

## Verification
- `npx tsc -b` → exit 0.
- `npx vitest run` → 163 files / 1021 tests passed (baseline was 163 / 1014).
- Final `npm run verify`: **exit 1** solely from the 6 pre-existing e2e failures
  listed below; **192 passed, 6 skipped, 0 flaky**, vitest 163 files / 1021 tests,
  `tsc -b` clean. The two showcase-induced failures from the earlier run
  (`canvas-check-journey:84`, `question-authoring:75`) are gone. Full log:
  `/tmp/verify-final2.log`.

## Known failures reproduced at clean HEAD (not regressions)
Ran the same specs in a detached worktree at `015613d` to separate pre-existing
failures from regressions:
- `tests/e2e/canvas-mindmap.spec.ts` → fails at clean HEAD.
- `tests/e2e/progressive-surfaces.spec.ts:12` → fails at clean HEAD.
- `tests/e2e/app-cohesion.spec.ts:189,455` → stall on the "Study this lesson"
  intro screen; documented in `next-loop.md` wakeup #8 and reproduced in isolation.
- `tests/e2e/frontier-direction.spec.ts:94,119` → same intro-screen stall.

These were present before this work. The showcase-caused failures
(`canvas-check-journey`, `question-authoring`) were reproduced and fixed here.

## Standing rules honoured
- No Groq calls; no billing/paywall changes.
- No pinned DOM contracts changed except removing an inflated ARIA role that was
  breaking other specs; canvas geometry untouched.
