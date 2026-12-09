import { expect, it } from "vitest";
import { advanceGuidedState, runGuidedTurn } from "../server/socratic-tutor";
it("supports an independent judge and keeps the reference out of generation payload", async () => {
  const start = advanceGuidedState(null, { scope: "test", mode: "socratic", query: "Solve 3x=12", messageId: "1" });
  let generatorPayload = "", judgePayload = "";
  const result = await runGuidedTurn({ ...start, evidence: "null", canvas: "[]", history: [], call: async (_, payload) => {
    generatorPayload = payload;
    return JSON.stringify({ candidates: [{ context: "", question: "Which operation would help isolate x?", move: "probe" }] });
  }, judgeCall: async (_, payload) => {
    judgePayload = payload;
    return JSON.stringify({ verdicts: [{ index: 0, leaks: false, grounded: true, useful: true, uncertain: false }] });
  }});
  expect(result.admitted).toBe(true);
  expect(JSON.parse(generatorPayload)).not.toHaveProperty("reference");
  expect(JSON.parse(judgePayload).reference.value).toBe(4);
});
