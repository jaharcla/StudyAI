# Misconception-to-Mastery Loop: Canvas Errors Become Targeted Practice

## Problem Statement
How might we turn a detected canvas misconception into a lasting change in what the student practices next, without adding a second learning authority?

## Recommended Direction
Add one explicit "Check diagram" action to the Canvas that reuses the existing physics analysis and the existing LearningService authority. When the analysis reports an error-severity issue, the app maps the `PhysicsIssueCode` to a deterministic concept label (e.g. `normal_not_perpendicular` → "normal force direction"), creates that concept for the lesson if it does not exist, and records a failed attempt against it through a new `recordCanvasMisconception` method that updates BKT mastery and ensures an FSRS card. No question is generated in v1: the existing recommendation engine already surfaces concepts below the weak-mastery threshold as practice, so a dropped mastery is enough to put the concept into the student's next review queue. A short toast names the flagged concepts so the student sees cause and effect. The Tutor is not involved in attesting the error; the physics analyzer is the single authority, which keeps the loop deterministic and testable.

This is the smallest change that closes the Phase 4.2 gap. It reuses `src/canvas/physics.ts` (issue codes + suggested corrections), `LearningService` (BKT + FSRS + concept creation), and the recommender's weak-concept path. It adds one UI action, one mapping table, and one service method. Nothing is auto-triggered on edit, so transient dragging cannot penalize mastery; the student chooses when their diagram is "done enough to check."

## Key Assumptions to Validate
- [ ] Students will click "Check diagram" often enough for the loop to fire — test by instrumenting the action in the existing e2e journey and measuring usage; if usage is low, add a passive trigger on Tutor "explain this board."
- [ ] `PhysicsIssueCode` maps one-to-one to a teachable concept for the common FBD cases — validate by listing all six codes against the course's concept vocabulary; if a code is compound, store a primary concept plus an optional secondary and record both.
- [ ] A mastery drop alone is sufficient to change next practice — verify the recommender already emits a practice prompt for mastery < 0.5; if not, add one rule (weight 70) keyed on the new misconception evidence row.
- [ ] Creating concepts from canvas errors does not pollute the concept graph with duplicates — reuse the existing `learning_concepts` (course, lesson, name) uniqueness and normalize the label before insert.
- [ ] Recording a failed attempt without a question/explanation does not break `resume()` or `rate()` — confirm `recordActivityEvidence` already handles outcome-only evidence and mirror its transaction shape.

## MVP Scope
In:
- Mapping table `PhysicsIssueCode` → concept label (deterministic, co-located with `physics.ts`).
- `LearningService.recordCanvasMisconception(courseId, lessonId, issue, canvasDocument)` creating concept if absent, BKT update as incorrect, FSRS card ensured, evidence row stored with `outcome.status = "incorrect"` and the canvas revision. Re-checking the same unfixed error (identified by board + issue code + offending object ids) is idempotent regardless of unrelated edits that bump the revision. A `corrected: true` check records a separate `correct` evidence row so the same BKT/FSRS authority can restore mastery; analyzer prose is labelled `Generated · not verified against course evidence` in the evidence title because it is not retrieved course evidence.
- "Check diagram" button in `CanvasStudio` toolbar (next to the existing physics alert) that runs `analyzePhysics`, filters error-severity issues, calls the service per issue, and shows a toast naming flagged concepts.
- One Playwright assertion: after drawing a mis-angled normal force and clicking Check, the concept appears in the next recommended practice prompt.

Out (v1):
- Auto-trigger on edit/save (noise risk; revisit if Check usage is low).
- Tutor prose attestation of misconceptions.
- Generated questions for the flagged concept (reuse existing reviewed questions only).
- Recurring-pattern detection or adaptive difficulty.
- Cross-lesson or cross-course concept propagation.

## Not Doing (and Why)
- Auto-trigger on every canvas edit — would penalize transient, in-progress work and erode trust in mastery numbers.
- Tutor-attested misconceptions — couples the loop to LLM prose parsing and makes it untestable; the physics analyzer is already the authority.
- New question generation per error — requires LLM + citation and expands scope; existing practice questions already cover the concept once mastery drops.
- A separate "misconception" table or authority — violates the one-authority rule; reuse `learning_mastery_evidence` with a status field.
- Cross-course concept graph changes — out of scope; keep concepts lesson-scoped as today.

## Open Questions
- Should "Check diagram" also run on boards with no physics objects (math/chemistry)? If yes, which other analyzers produce issue codes? Defer non-physics analyzers to v2.
- Is one mastery update per issue code too coarse when a board has the same code three times? Dedupe by (board, issue code, offending object ids) so one check = one update per distinct error, independent of unrelated revision bumps (resolved 2026-11-28).
- Where does the toast live given the Coach is the single surface? Route through the existing Coach prompt rather than a second toast if the Coach is mounted; otherwise a transient toast is acceptable for v1.
