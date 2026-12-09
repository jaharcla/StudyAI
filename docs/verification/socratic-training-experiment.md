# CPU training experiment

The branch now includes two independently bounded public-repository CI experiments:

1. `socratic-live.yml`: compare Qwen2.5-1.5B base instruction model and the public MathDial-derived 1.5B Q4_K_M checkpoint with the same 3B judge on five authored pressure-test cases. Uses pinned GGUF revision and checks file size. The checkpoint has no explicit license on the source model card; evaluation only, do not bundle or redistribute it.
2. `socratic-train.yml`: reproducible, small CPU LoRA run on Apache-2.0 Qwen2.5-0.5B-Instruct using only licensed MathDial CC BY 4.0 public data. The script extracts first annotated probing moves, filters explicit disclosure and exact gold-number mentions, masks input tokens in supervised loss, excludes overlapping question IDs across train/test, then compares held-out token NLL and three generated examples before and after. Saves the experimental adapter and attribution. Uses 12 optimization steps and a bounded dataset; **not a production model**.

No cloud model API or paid GPU job is required. The standard GitHub-hosted runner in this public repo is free. Both experiments must report measured outputs before any claim of improvement; deterministic leakage checks cover a small class of answers, and the live comparison is not a blinded benchmark. The trained adapter is experimental and must pass independent quality, admission-format, false-accept, false-reject, and transfer evaluation before being selected.

For a meaningful training program, increase data and steps after confirming smoke viability, build a reviewed answer-leaking/non-leaking preference dataset from held-out problem-disjoint trajectories, train and calibrate an independent judge, then evaluate on MathDial/MathTutorBench and multi-disciplinary canvas tasks. Don't use user chats for training without explicit consent.
