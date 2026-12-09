# ADR: optional Socratic tutoring mode (2026-12-08)

Status: experimental, not verified. Inspired by UC Berkeley SCET's Vivienne Ming reel (https://www.instagram.com/reel/DfkgEyolXBT/).

Decision: reuse existing React 19.2 / CopilotKit 1.85 and LangGraph 1.7.2 tutor; no added dependencies or model weights. Add explicit client mode state and server-side prompt/tool policy. Direct stays default. Socratic permits source and read-only canvas tools but excludes solution-producing or mutating tools in the first slice. This is an advisory policy, not guaranteed answer withholding. Do not claim educational gains from simulated tests.

Evidence: Bastani et al., PNAS 2025, https://doi.org/10.1073/pnas.2422633122 (unrestricted AI harmed unaided math performance; guarded tutor mitigated harm); MathTutorBench https://eth-lre.github.io/mathtutorbench/ (measure pedagogy separately from solving); MIT Media Lab 2026, https://doi.org/10.1145/3841580.3841620 (Socratic participants could disengage); Ming's forecasting pilot https://arxiv.org/abs/2607.02467 is not a causal classroom learning trial.

Alternatives: prompt-only is vulnerable to answer leakage and tool bypass; a separate fine-tuned model adds hosting, license and evaluation costs before benefit is established. Reuse the existing model with progressive hints and scoped tools first. The next slice should implement a stateful problem/attempt/hint policy and pre-display leakage validation (including tool payloads and citation excerpts), then evaluate across providers against MathDial/MathTutorBench plus held-out STEM canvas problems. Compare unaided transfer, answer leakage, hint usefulness, frustration and latency; measure learner outcomes with actual consented human testing.

Verification: unit policy test, mocked graph integration test, browser selector test authored; require npm run verify and npm run benchmark:canvas against baseline before merging. No benchmark baseline update.
