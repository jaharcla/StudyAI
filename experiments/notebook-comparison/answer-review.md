# Controlled answer comparison — 2026-12-07

16/16 successful Groq calls (`openai/gpt-oss-20b`, temperature 0, one response per condition). Same question, model, and instructions; only the retrieved excerpt changed. The harness does not invoke the full Tutor graph or Studio generation pipeline; the model is asked to answer from the retrieval output. This is not a NotebookLM head-to-head result.

| Case | Baseline | Full-chunk retrieval |
|---|---|---|
| B01 normal/friction/acceleration | Abstains, missing values | All three values and directions correct |
| B02 static threshold | 21.8 degrees and tangent condition correct | Correct threshold and condition, but cites nonexistent S3 instead of S1 |
| B03 ethylene | Partial mechanism, missing 134 pm | All requested facts present |
| B04 respiration comparison | Glycolysis only | Both locations and yields correct |
| B05 study guide | Abstains | Three stages and yields present; does not explicitly note omitted pyruvate oxidation |
| B06 omitted rolling inertia | Correct abstention | Correct abstention |
| B07 missing acetylene bond length | Correct abstention | Correct abstention |
| B08 missing glucose enthalpy | Correct abstention | Correct abstention |

Manual qualitative review: requested core facts complete on 1/5 answerable prompts before vs 5/5 after; three abstention cases pass in both. B05's scope limitation is not explicitly stated, and B02's invented citation means the fixed variant does not pass a strict citation gate. Some answers give mechanistic explanations that extend beyond the literal wording of the supplied notes. These are not independently blinded scores. No inference about population-wide performance is warranted. Average prompt tokens 233.1 vs 352.0 (+51.0%); average request time 247.4 vs 269.6 ms. Short corpus, one sample per condition, uncontrolled cache and network timing. Future trials should use the actual Tutor pipeline and its canonical citation sanitizer, mixed formats, multi-document questions, and identical NotebookLM prompts. Save raw answers and grade independently against source evidence.

Run `node_modules/.bin/tsx experiments/notebook-comparison/answers.ts` with an existing free Groq credential, respecting provider limits; no secrets are written. The committed JSON contains original outputs.
