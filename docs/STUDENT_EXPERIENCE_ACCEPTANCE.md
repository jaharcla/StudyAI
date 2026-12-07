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
