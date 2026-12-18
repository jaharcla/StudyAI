# Mock student can use every part of the app — 2026-11-29

## Acceptance criterion
A single mock student, in one uninterrupted browser session, can reach and use every
app surface. Evidence: `tests/e2e/mock-student-every-surface.spec.ts`.

## What was blocking it (6 e2e failures reproduced at clean HEAD)
1. **Study return was unreachable.** The "Back to study session" chip lived inside
   the canvas "More surface tools" disclosure, so a student leaving Study for
   Activities/Course sources had no visible way back. Moved it to a top-level
   navigation chip with `data-testid="study-return"` and `data-nav-reason="resume"`,
   and gave it real fixed positioning (it had CSS for `bottom` only, so it sat in
   the flow under the breadcrumbs and could not be clicked).
2. **Palette state was implicit.** `CanvasStudio` already reported palette state via
   `onPaletteOpenChange`, but App.tsx never consumed it. Wired it to the shell's
   `palette-open` class, which the stylesheet already used to keep navigation
   chips clear of the open tool palette.
3. **Next-surface navigation was missing on an empty workspace.** The one-drop
   intake short-circuited before the shell rendered, so `surface-next` and the
   destination buttons never appeared. Added a real, explicit intake nav with the
   next action active and Study/Studio/Concepts honestly disabled until there is
   work in them.
4. **Study navigation reason was implicit.** `surface-next` now publishes
   `data-nav-reason="recommendation"`; the return chip publishes `"resume"`.
5. Showcase regressions fixed earlier in this session (role-less tip, save-before-check)
   are included: `canvas-check-journey` and `question-authoring` pass.
6. `canvas-mindmap` passes with the corrected workspace state.

## The uninterrupted mock-student run (all steps pass in one session)
1. Home surface opens from the sidebar and closes cleanly.
2. Canvas: board, persistent showcase tip, tool palette open/close via explicit shell
   state, Canvas → PDF → Split → Canvas views, all real DOM.
3. Notes: opens as a dialog and closes with its own control.
4. Tutor: panel opens, a grounded question is sent and visible, panel closes and
   reopens with context intact.
5. Study: quiz stage opens; Activities reached and its own modal closed; the study
   return chip brings the student back; Course sources round-trips the same way;
   Cards review opens and closes.
6. Studio: a grounded study guide is generated (deterministic loopback fixture),
   its citation chip opens the source, and Escape returns to the workspace.
7. Concepts graph opens, explains its honest empty state, and closes.
8. Today surface opens and shows its real plan.
9. Learning progress opens and closes with explicit controls.
10. Settings and Help dialogs open/close; theme toggles light → dark → light.
11. Returns to Canvas and confirms the board and next-surface chip remain.

## Verification
- `npx tsc -b` → exit 0.
- `npx vitest run` → 163 files / 1019 tests passed.
- Previously failing specs after the fix: `app-cohesion`, `frontier-direction`,
  `progressive-surfaces`, `canvas-mindmap` → **21/21 passed**.
- `tests/e2e/mock-student-every-surface.spec.ts` → **1 passed** (one session,
  all surfaces).
- Final `npm run verify`: **exit 0** — vitest 163 files / 1019 tests, Playwright
  **199 passed, 6 skipped, 0 failed, 0 flaky** (15.0 m). Full log:
  `/tmp/verify-every-surface.log`. This is the first fully green gate for this tree.

## Rules honoured
- Deterministic fixtures for generation; no paid services; no Groq.
- No pinned DOM contracts weakened; added the missing explicit contracts the
  existing specs already asserted.
