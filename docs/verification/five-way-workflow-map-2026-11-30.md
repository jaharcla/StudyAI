# Five-way workflow map — 2026-11-30 (5 hy4-flash-free subagents)

Five parallel reviewers mapped distinct ways a student uses StudyAI. Each ran real
focused Playwright/vitest suites or live API/browser probes; mocked-fixture evidence
is labelled as such. Read-only: no source changed by the reviewers.

## Verdict summary

| Workflow | Verdict | The honest reason |
| --- | --- | --- |
| Tutor hygiene (no reasoning leaks, no placeholder links, course switch clears chat) | WORKS | Deterministic event filter + new-thread keyed on course/lesson. |
| General-knowledge labelling / honest refusal | WORKS | Deterministic grounding contract, not model prose. |
| Grounded answer with openable citation (live model) | PARTIAL → unreliable | Retrieval is bound server-side, but the live provider sometimes ignores the tool and answers with general knowledge; one run failed, reruns passed. |
| Empty/whitespace question | BROKEN | Silently ignored; looks like a frozen tutor. No empty-input UI state. |
| Canvas object work (draw/inspect/edit/persist) | WORKS | 12 e2e passed; revision-guarded, undoable, survives reload. |
| Proposal application | WORKS (UX verified with mocked model) | Explicit approval + `assertCanvasRevision`; no write on decline/stale. |
| Physics Check → practice | PARTIAL | Works end-to-end for `normal_not_perpendicular` only; other 5 mapped physics codes silently ignored; `corrected:true` recovery exists in service but no HTTP/UI caller. |
| Canvas-check errors | PARTIAL | `expectedRevision:0` yields generic "Check the form and try again" instead of stale_revision. |
| Flashcards (live) | WORKS | Only artifact kind where the live model produced validated grounded cards. |
| Slide deck | WORKS | Real PPTX, valid ZIP, download endpoint serves real bytes. |
| Accept + download | WORKS | Verified against real DB/API, not mocks. |
| Study guide / mind map (live) | PARTIAL | HTTP 201 with `STUDIO_FALLBACK_NOTICE`: deterministic excerpt dump / filename stub, not model-composed structure. |
| Quiz (live) | BROKEN | HTTP 201 but zero questions; student opens an empty quiz. Mock passes only with injected question fixture. |
| Infographic one-click | BROKEN | `/api/studio/generate` returns 422 pointing to `/api/studio/package`; repo-wide grep finds **no UI caller** for that route. |
| Failure honesty/retry | PARTIAL | Mocked failure paths good; live fallback returned as success, and infographic 422 maps to generic message with no route to the working path. |
| Author/answer/rate grounded question; progress | WORKS | Isolated 23/23; DB shows mastery 0.1 → 0.4667, real progress counters. |
| Rating schedules real FSRS review | WORKS | `review_logs` rows with future `due_at`, real `fsrs_state`; not a toast. |
| Coach Continue | WORKS | Preloads the real question or source focus; failure never fabricates a target. |
| Empty states (practice/preflight/coach) | WORKS | Concrete author action, no fake questions. |
| Raw error messages on general surfaces | PARTIAL | Practice loop humanizes; App.tsx/CanvasStudio still pass raw `error.message` to status. |
| Onboarding: empty → indexed source → grounded summary + citation | WORKS | j1-today + one-drop specs; live probe shows verbatim summary, 1 openable citation, 3 actions, enabled Continue. |
| PDF viewer search/exact highlight | WORKS | Live probe: 1/1 match, `<mark>` around exact string, next disabled on 0 matches. Minor ~6s text-layer delay. |
| Home/Today/Library/Notes/Settings/Help/Theme/mobile | WORKS | Real dialogs/state; 375px has zero overflow and usable board/nav. |
| First-time clarity | PARTIAL | Raw generated titles, "0 tools" insider chip, duplicate plan CTAs, no PDF-by-default. |
| **Combined real-work journey (source → tutor citation → canvas check → artifact → practice → notes)** | **NOT RELIABLE** | My earlier demo passed once; all 5 reviewers saw it fail at the live tutor citation step (model answered "I don't have access to your course notes"). Downstream steps verified separately, not as one chain. |

## Ranked fixes (from the reviewers)

1. **Make live Tutor grounding deterministic.** When retrieval returns hits, inject
   excerpts into the model context (or force `search_course_documents`) and render
   a citation chip from server-side evidence even if the model omits it. Add a
   bounded retry + honest "no answer" UI for empty/timed-out completions, and
   explicit empty/whitespace input handling. This single issue breaks the whole
   combined journey and was the top finding in 3 of 5 reports.
2. **Fix the artifact contract.** Wire the Studio infographic tab to
   `/api/studio/package`; stop returning HTTP 201 when composition falls back
   (expose a degraded state + retry), and make live quiz generation actually emit
   questions. Keep mocked specs labelled fixture-only.
3. **Finish the physics Check loop.** Iterate all six `PhysicsIssueCodes` instead
   of the hardcoded `normal_not_perpendicular`; surface `corrected:true` recovery
   through HTTP/UI so fixing a drawing restores mastery; return `409 stale_revision`
   for revision 0.
4. **Test infra:** derive Playwright ports per run — the fixed 5183 + `reuseExistingServer`
   caused spurious ECONNREFUSED/trace-copy failures when agents ran concurrently.
5. **First-open polish + error messages:** humanize generated titles and "0 tools",
   de-duplicate plan CTAs deliberately (updating pinned contracts), give PDF a
   visible default, and replace raw `error.message` on general surfaces.

## Follow-up verification (2026-11-30)

Subsequent work changed several previously reported gaps:

- Tutor now answers blank input directly, replaces false course-note access denials when retrieved excerpts exist, and has a deterministic active-canvas vector-components path. The vector unit regression passes; the live browser journey still failed to return a streamed Tutor reply within 120 seconds, so browser-level Tutor reliability is unresolved. Tutor integration coverage is now 51 tests.
- Studio gets one correction attempt when model output fails artifact schema/grounding validation. `tests/studio.test.ts` passed 16/16.
- The `/api/studio/generate` path now serves infographics from deterministic, exact course excerpts with source references; the UI renders cards that open those sources instead of requiring a model-built diagram. The infographic service test and the focused browser test passed.
- Canvas Check now evaluates all six mapped physics issue codes, records each detected error, accepts an untouched board at revision 0, and records a separate mastery-recovery event when a later check no longer finds an earlier error. Physics, API, and misconception regression tests pass; the focused Canvas Check browser journey passed 2/2.
- Scanned-PDF OCR remains available through the configured vision chain. Import APIs accept an optional OCR callback for deterministic callers/tests; the focused scanned/empty import regression passes.
- At the initial workflow-map pass, `npm test -- --reporter=dot` passed **163 files / 1,029 tests**; `npx tsc -b --pretty false` and `git diff --check` succeeded. (The latest full suite, after the model-rejection change, is recorded below.) The infographic and Canvas Check focused browser tests had passed in prior runs.
- Tutor deterministic vector reading passes at graph level and, after aligning the isolated Playwright runtime to its test agent port, returned the exact vector values in the browser. The following provider-dependent canvas-edit request failed because the configured OpenCode Go model `hy4-flash-free` is rejected by the authenticated Go model endpoint (HTTP 400, “isn't included in OpenCode Go”); that endpoint currently lists `hy4-flash` instead. The non-Go free endpoint returns HTTP 429 for `hy4-flash-free` (“Free usage limit reached”). Model rejection now maps to a clear actionable message rather than a generic provider failure. No paid model switch was made.
- Playwright's isolated stack now points `LANGGRAPH_DEPLOYMENT_URL` at its own `AGENT_PORT` instead of inheriting a potentially stale `.env` URL; optional `AI_DIAGNOSTICS=1` is passed through for debugging.
- Full unit suite after the model-rejection messaging change passes **163 files / 1,030 tests**; TypeScript build and `git diff --check` also pass. The infographic and Canvas Check focused browser tests had passed in prior runs.
- First-run usability: the active course now opens its PDF/source pane automatically when it has indexed materials; source discovery does not override a student's view choice made while loading. Empty courses retain the canvas-first introduction. `tests/e2e/app-cohesion.spec.ts` passes 13/13, including source-backed opening and empty first-open.
- Model choice remains unresolved: the user mentioned “Beam free,” but authorization to send prompts/course excerpts to that remote provider was not confirmed; a privacy-consent prompt timed out. No provider configuration was changed.
- Still open: live Tutor tool use until an authorized supported model/usage route; full browser-suite health; quiz quality under real course sources; and general raw-error UX.

## Original evidence locations
Per-reviewer transcripts: `cache/delegation/live/deleg_53d635b4/task-{0..4}.log`.
Earlier commands included isolated practice suite 23/23 passed, canvas suites 20+/20, artifact mocks 8/8 passed, and live probes of the then-current 422/201/fallback responses.

