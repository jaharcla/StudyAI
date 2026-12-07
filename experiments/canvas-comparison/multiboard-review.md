# Multiboard comparison — 2026-12-07

20 successful HTTP calls to the same `openai/gpt-oss-20b` model, temperature 0, one response per condition. Five existing Quickdraw snapshots, no native scientific objects or OCR injected, gold annotations excluded. This is a context representation comparison, not a complete product or model benchmark. Results are raw model answers; review below is qualitative and not a blinded independent score.

| Representation | Mean prompt tokens | Mean request wall time (ms) |
|---|---:|---:|
| Original production | 1086.8 | 556.8 |
| Compact V2 | 735.4 | 509.8 |
| Compact V3 | 875.6 | 500.0 |
| Corrected production | 1135.4 | 509.0 |

V3 saves 19.4% of prompt tokens versus the original. It separates undirected lines from arrows, explicitly describes untranscribed ink, and identifies geometric lengths as screen units. Original and V2 both over-infer force direction on an unheaded connector; V3 and corrected production abstain. Original falsely confirms vertical equilibrium from arrow length; V3 and corrected production correctly report insufficient evidence. Chemistry answers correctly recognize resonance but do not reliably identify the specific charged oxygen in each drawing; V2 confuses bond lines with arrows. Biology and electric-field cases demonstrate missing ink recognition, not an OCR evaluation: V3 can state uncertainty but cannot transcribe the DNA or plus sign. These representations do not prove general model superiority. Do not ship V3 as a wholesale replacement yet.

Production fix committed separately as 27d3441: preserve signed line angle for mathematics while removing directed-force semantics, identify length basis, qualify untranscribed marks. 54 focused unit tests and TypeScript passed after this fix. Prior full gate: 1,004 passed, one skipped. Follow-up: add actual OCR/ink tool outputs, verified scientific objects, native edit tasks and multiple independent trials before any representation replacement. Gemini G-01 report is available in `/workspaces/.studyai-coordination/G-01-report.md`; its infographic claim is not accepted without reviewing the explicit package compiler route in `server/studio/http.ts`. Its evidence-contract finding is confirmed and assigned to Hermes H-03.
