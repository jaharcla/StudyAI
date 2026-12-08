# Student experience acceptance — 2026-12-07

Product goal: a single responsive study workspace in which students draw, ask, complete, visualize, connect course material, and create study resources without selecting a model or managing tools. Prioritize complete journeys over feature count. A model output alone is not a completed action.

| Journey | Acceptance criteria |
|---|---|
| Draw and ask | Board-aware answer; reads relevant ink when necessary; distinguishes observations, hypotheses and unknowns; preserves student drawing. |
| Fill in a sketch | Correct missing elements in one clear reviewable proposal; no unrelated mutations; apply/undo and reload preserve expected state. |
| Course-linked explanation | Combines real canvas evidence and retrieved passages; correct claims, exact citations opening the source, explicit gaps. |
| Model, draw or visualize | Select suitable native scientific object or editable teaching scene; correct topology/values/labels; sensible placement; no silent overwrites. |
| Quiz and practice | Natural request creates actual usable Library/practice artifact, valid answer key and source links; honest retry on failure. |
| Study guide | Natural request creates actual saved guide with relevant course scope, clear organization and source-linked sections. |

Verification: test routing, real backend persistence, model decisions and browser rendering separately; label mocked vs live. Test mixed raw strokes, typed objects and real scientific objects. Record user-visible friction, latency, failures and recovery; prefer minimal review for nondestructive changes, clear consent for edits, and explicit success only after application. No claim of NotebookLM superiority without matched results. Use free compute only. Colab T4 is available but lacks native BF16; model compatibility and accuracy must be demonstrated. TrOCR baseline results in experiments/canvas-comparison/specialists/trocr-colab-results.json: 1/5 normalized exact on synthetic ink-only crops; do not deploy as general scientific recognizer. Unlimited-SVG, DiagramFormalizer and EditFlow metadata inspected, not executed in this cycle.

Priority evidence from Gemini G-04: investigate infographic UI/API mismatch, missing completion routing, context-budget loss, quiz fallback, and source coverage within long pages. Verify each finding against latest code before changing. Some findings predate the ink-link-status patch. Shared agent mailbox records detailed reports; it does not independently wake a sleeping agent.

## Owner reaffirmation — 2026-12-07

`docs/VISION.md` is the product target, not evidence of delivered behavior. The owner reaffirmed a provider-independent BYOK learning environment whose central differentiator is a manipulable Scientific Canvas. Protect local-first data and one unified learning loop.

| Release gate | Required observable journey |
|---|---|
| Course understanding | Import text, PDFs, slides and visual lecture content; see indexed/unsupported status; ask a question and open exact evidence; abstain on missing evidence. |
| Canvas-native tutoring | Draw mixed ink and structured physics, math, chemistry and biology objects; ask about relationships; identify real errors; apply/undo an edit and reopen the board. Test ambiguous input and stale revisions. |
| Interactive exercises | Ask Tutor for a course-grounded visual exercise; receive an editable board and deterministic checker; make a mistake, obtain feedback, retry, and resume. A guided template alone is not arbitrary AI generation. |
| Connected mastery | Checker result updates persisted evidence and mastery; recommendation opens the correct lesson/board and source, without inferring a misconception from one answer. |
| Study ecosystem | Generate and save grounded study guides, cards, quizzes and concept maps; resume spaced review; inspect provenance and open the underlying source. |
| Provider independence | Repeat representative workflows across configured providers and offline deterministic tools, measure real results, show recoverable failures and preserve student work. |

Require real browser and backend checks and a separate live-model quality benchmark. Report feature presence, deterministic verification and live-model quality separately. Do not label the full vision delivered until each gate is met; competitive parity requires matched external outputs. No paid compute or main edits under the existing coordination agreement.

## Gemini G-04 code verification — 2026-12-07

Reviewed the five findings against `work/notebook-strength-dec07` at `c3a27c0`:

| Finding | Current code evidence | Status / remaining limit |
|---|---|---|
| Infographic UI/API mismatch | `server/studio/service.ts` generates only source-grounded free-body diagrams; `src/studio/StudioSurface.tsx` tells students this supported scope when evidence is insufficient. Both use the same `infographic` kind and schema. | No stale route or type mismatch found. Arbitrary chart/diagram infographics remain unsupported and are not advertised as working. |
| Missing completion routing | `server/tutor-retrieval-policy.ts` preserves tool routing through sketch completion; `server/agent.ts` routes study-guide requests to persistent Studio artifacts. | Covered by policy and tutor integration tests. Run browser journeys under a live configured provider before release. |
| Context-budget loss | `server/tutor-context.ts` protects the current turn and budgets context; `server/tutor-evidence-contract.ts` records only model-visible refs and displays a deterministic notice when course evidence was dropped. | Contract/unit coverage exists. A live multi-provider long-conversation quality sweep is still needed. |
| Quiz/study-guide fallback | `server/studio/service.ts` falls back to source-grounded output; `src/tutor/LibraryArtifactTool.tsx` preserves the result and review notice. | Fallback is explicit and tested. The fallback's comparative usefulness is not yet benchmarked. |
| Coverage within long pages | `server/document-intelligence/service.ts` and `server/studio/grounding.ts` retain complete matching chunks under bounded retrieval; `experiments/notebook-comparison/retrieval-fixed.json` covers all required synthetic sections in 6/6 answerable cases. | This is a small synthetic corpus and retrieval-only metric. Real documents, long PDFs, and matched NotebookLM answers remain untested. |

This closes the stale G-04 implementation triage, not the release gate. The next evidence gap is a live, matched StudyAI-versus-Gemini-Notebook run using the same course files and prompts, with independent claim, citation, abstention, completion, and latency scoring. The existing `answers-results.json` is a one-sample retrieval-context comparison using a direct model call; it is not a full Tutor/Studio run or a Gemini Notebook result.

## Tutor citation rejection visibility — 2026-12-07

When Tutor strips a citation that was not in the retrieved source set, `renderTutorResponse` now inserts a deterministic notice telling the student that the reference could not be matched to retrieved evidence and citation support for the answer may be incomplete. This closes the silent-removal gap without trusting model-generated warning text. The Tutor presentation unit test covers the visible response contract; the full browser journey still needs an end-to-end assertion under a deterministic provider response.


## Canvas mistake-to-recovery integration — 2026-12-07

`tests/learning-activities.test.ts` now covers a complete deterministic recovery loop: a wrong answer on a source-grounded graph activity persists a learning event and BKT evidence; Tutor context reports the observed checker result without inferring a misconception from that single answer; the recommendation points to the exact board, activity and source; a correct retry on the same task clears the canvas recommendation. This verifies the service contracts in one flow. A real browser journey and live-model quality evaluation remain separate release gates.


## Repeated activity evidence in Tutor context — 2026-12-07

The validated activity Tutor context now includes recent outcomes for the same task across independent attempts. A recurring difficulty is surfaced only after at least two separate attempts have most recently been marked incorrect; a correct attempt resets that consecutive pattern. The agent is instructed to describe only the observed difficulty tentatively, cite the responses/checker details, and ask a diagnostic question before naming a misconception. `tests/learning-activities.test.ts` covers the one-attempt boundary, two-attempt evidence, BKT persistence, exact board recommendation, and successful retries. A deterministic browser assertion and live-provider teaching-quality evaluation remain open.
