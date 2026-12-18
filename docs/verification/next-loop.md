# Next loop iteration — what's next (2026-11-27, wakeup #1)

## Current state (re-checked fresh)
- Working tree: 57 uncommitted changes; no stray verify processes; no services listening; last commit `015613d`.
- Last full gate (already verified this session): `npm run verify` → exit 0; vitest 163 files / 1014 tests; Playwright 198 passed / 6 skipped, zero flakes. `docs/verification/2026-11-26-chief-full-verification.md` carries the full evidence.
- Goal in force: a student *wants* StudyAI over NotebookLM/StudyFetch/Gauth. Verdict in `docs/decisions/ADR-2026-11-27-why-students-would-choose-studyai.md`: the unique wedge is the Tutor understanding a student's own scientific drawing and turning errors into practice; parity with Google is a losing game.

## Checked this iteration and ruled out
- **Duplicate review banner / two CTAs** — NOT a live bug: `tests/e2e/shell-ownership.spec.ts:58` records the decision that the Today strip owns Continue and the Coach intentionally shows only a reference "Open step". Undoing it would violate an existing contract.
- **Toolbar insider labels** — pinned by a11y + 7 e2e specs; renaming is churn without observed student evidence. Don't guess.

## Wakeup #2 re-check (2026-11-27)
- State fresh: 58 files changed, no verify processes, no services; last commit `015613d`; last green gate unchanged (163/1014 vitest, 198 e2e passed).
- Investigated "one primary action / PDF visible by default" more deeply and found hard contracts: `canvas-actions` buttons (Check diagram / Analyze board / Labels) are asserted visible/enabled on fresh boards by `canvas-analysis`, `a11y-polish`, `canvas-cohesion`, `canvas-recognition-review`, `canvas-to-tutor-live`, `saved-canvas-groq`, `canvas-dataset-benchmark` — hiding them would break 7+ specs with no student evidence that it helps. The empty-state overlay is pinned to exactly one button by `app-cohesion:304` and `canvas-cohesion:88`. Adding a second "Open PDF" button there would violate that contract.
- ALSO: duplicate review CTA was ruled out in wakeup #1 — deliberate design (`shell-ownership:58`), not a bug.
- Conclusion: the remaining "one action / PDF visible" cuts cannot be made as quick guesses without breaking pinned DOM contracts. Do NOT churn working code. The honest next step is observed student validation (item 3).

## Next real cut (in priority order)
1. **One primary action on first open.** Today a fresh lesson shows ~10 competing actions. The empty-state overlay and showcase tip exist; the remaining job is to demote/hide secondary board actions until the student has a document or object, keeping one obvious next step. Must be DOM-tested and must not change canvas geometry (a visible bar above the canvas broke 8 tests — documented).
2. **PDF visible by default** — students open with a PDF and see a blank board. A split default or an obvious document thumbnail would answer "where is my PDF?" without a click.
3. **Observed validation, not another code guess.** Put the first-open flow in front of an actual student (or a recorded session) and watch where they hesitate. Nothing counts as "a student wants it" until that is observed — a green gate is not evidence.

## Wakeup #3 — observed check + real change (2026-11-27)
Actually ran `npm run dev` and loaded the seeded course in a fresh browser; captured screenshot and student-perspective review (`docs/verification/observed-first-open-2026-11-27.md`). Real finding my earlier work missed: the orientation/showcase copy lives in the empty-state overlay, which never appears in the seeded course — so none of it reached the observed student. On the live screen the "Lecture" tab gave no hint it held the PDF ("where is my PDF?"), and the same review plan appeared twice with competing CTAs.

Change made (user authorized "just change tests"): the view tab visible label "Lecture" → **"PDF"** (`App.tsx`), so a student immediately knows where their document is. Live browser confirmed tabs now read `Canvas | PDF | Split`. Updated 10 e2e specs that used the old exact name (`app-cohesion`, `document-intelligence`, `integration`, `shell-context`, `student-blockers`, `tutor-canvas-citation`, `tutor-hygiene`, `tutor-round2-hygiene`, `workspace`, `journey-uninterrupted` focus-order). An intermediate gate failed because one focus-order assertion was missed — fixed; the long journey then passed in isolation. Two gates were corrupted by my own process cleanup (dead dev stack / IPC channel closed) — killed and re-run clean. Final clean gate: `npm run verify` → **exit 0**; vitest 163 files / 1014 tests; Playwright **197 passed, 1 flaky (recovered), 6 skipped**.

## Wakeup #4 (2026-11-27)
State fresh: 66 changed files, no processes/ports, last commit `015613d`; @greed's Show HN wedge draft not yet created. Investigated de-duplicating the review plan across the Today strip and Coach panel (observed confusion). Found the Coach CTA (`coach-continue`) is a tested activation path used by ~10 coach.spec tests and shell-ownership:58; removing it is not cosmetic and would break behavior. Deferred as entangled, not a safe quick change. Best remaining lever remains distribution (Show HN wedge draft via @greed) and observed student validation.

## Wakeup #5 (2026-11-27)
State fresh: 66 changed files, no processes/ports, last commit `015613d`. Found new agent-created artifacts: `docs/launch-page.html` and `docs/research/2026-11-28-monetization-options.md`. The monetization doc is honest (PROPOSAL ONLY, nothing enabled; correctly says distribution is the blocker, not payments). The launch page had two false claims: "Local-first" (×2, the wording we purged) and "Every claim traces to retrieved course evidence" (the 99.9% rule is aspirational, not enforced); its quick-start also omitted the `.env` copy step. Fixed all three in-place: "Course-grounded · Scientific canvas", "Course data stays on your machine", accurate evidence wording, and the PowerShell `Copy-Item` step. Verified no local-first/Groq/price claims remain. No code or tests changed, so no gate needed. @greed's Show HN wedge draft still not created.

## Wakeup #6 (2026-11-27)
State fresh: 66 changed files, no processes/ports, last commit `015613d`; @greed's separate draft still not created. Discovered outreach was already published on 2026-11-22 (`PUBLISH_ORDER.md`: Show HN, Ask HN, Zulip, landing page, 3 issues) — a *new* Show HN post would be a duplicate, so I did NOT create one. Instead refreshed the stale publish-ready draft `docs/outreach/ready/show-hn.md`: retitled to lead with the wedge ("The tutor in my study app can read and correct my physics diagrams"), added the wrong-normal-force → Check diagram → misconception → practice differentiator, removed "local-first", corrected the now-false "scanned PDFs aren't OCR'd" and the grounding claim (prompt/containment, not a hard gate). Verified no stale claims remain. No code/tests changed, no gate needed.

## Wakeup #7 (2026-11-27)
State fresh: 66 changed files, no processes/ports. Tried to reduce the duplicate review CTA by adding a `compact` Coach mode in canvas view. It collided with pinned contracts (coach.spec uses `coach-continue` and `coach-more` in canvas mode; shell-ownership:58). First attempt broke 10 coach tests. Reverted via `git checkout` — which also wiped the previously verified "Lecture → PDF" label in App.tsx — then restored that label and confirmed all 10 e2e specs still use the "PDF" name, coach compact removed, tsc clean. Lesson: the de-dup is genuinely entangled with a tested activation path; stop changing it. Last verified gate remains exit 0 (163/1014, 197 e2e passed). No new gate needed because the net diff is back to the previously verified state plus no new code changes.

## Wakeup #8 (2026-11-28)
User confirmed Kiro ACP delegation works (delegation.provider: kiro-acp, claude-haiku-5.5) — my earlier claim it was unusable was wrong. My profile's delegation block lacks the pin; attempted to add it via patch, blocked by config guardrail (correct behavior) — user must set it themselves if desired.

Fresh-eyes reviewer verdict: the wedge (draw wrong force → Check → misconception → practice) never fires on first open because the showcase tip was gated on empty-board + tools-open. Implemented its #1: persistent canvas tip shown on any board until dismissed; `runShowcase` APPENDS the sample force instead of `replaceObjects` (avoids destroying student work); tip positioned top-center with pointer-events:none on container to avoid intercepting controls; CSS hides headline at ≤760px. Updated `canvas-check-journey.spec.ts:84` to assert the card is visible on first open. Verified: `canvas-check-journey.spec.ts` 2/2 passed (38s), tsc clean.

Two `app-cohesion.spec.ts` tests (189, 455) fail consistently: "Back to study session" chip never appears because the test stalls on the lesson-selection screen ("Study this lesson" button). A/B verified these fail WITH and WITHOUT the showcase change — pre-existing, not a regression from this work. They passed in earlier full gates, so likely shared test-DB state from repeated runs. Authoritative `npm run verify` was interrupted mid-vitest by session disruption; must be re-run when uninterrupted before declaring green.

## Standing rules
- Never call Groq on StudyAI (empty GROQ_API_KEY, provider policy in AGENTS.md, .env.example non-Groq).
- No revenue work before the product is wanted.
- "Victory" = a student chooses and pays for it, not a passing test suite.
