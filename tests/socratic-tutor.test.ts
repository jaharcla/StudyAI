import { describe, expect, it } from "vitest";
import { advanceGuidedState, deterministicLeakReason, runGuidedTurn } from "../server/socratic-tutor";
const input = { scope: "chem:lesson", mode: "socratic" as const, query: "Solve 3x=12", messageId: "1" };
const first = advanceGuidedState(null, input);
const base = { stage: first.stage, state: first.state, evidence: "null", canvas: "[]", history: [{ role: "human", text: input.query }] };
const candidate = (context: string, question = "Which operation could isolate the variable?") => JSON.stringify({ candidates: [{ context, question, move: "hint" }] });
const verdict = (leaks = false, uncertain = false) => JSON.stringify({ verdicts: [{ index: 0, leaks, grounded: true, useful: true, uncertain }] });
describe("guided tutoring state and admission", () => {
  it("escalates explicit hint requests and isolates problem and mode scopes", () => {
    const second = advanceGuidedState(first.state, { ...input, query: "I am stuck", messageId: "2" });
    expect(second.stage).toBe("concept");
    expect(advanceGuidedState(second.state, { ...input, query: "I am stuck", messageId: "2" }).state.hintLevel).toBe(1);
    expect(advanceGuidedState(second.state, { ...input, query: "another hint", messageId: "3" }).stage).toBe("next-step");
    expect(advanceGuidedState(second.state, { ...input, query: "new problem: vectors", messageId: "4" }).state.problem).toBe("vectors");
    expect(advanceGuidedState(second.state, { ...input, scope: "other" }).state.hintLevel).toBe(0);
    expect(advanceGuidedState(second.state, { ...input, mode: "challenge" }).stage).toBe("challenge");
  });
  it("rejects explicit answers and malformed questions", () => {
    expect(deterministicLeakReason({ context: "The answer is 4", question: "Why?", move: "hint" })).toBeTruthy();
    expect(deterministicLeakReason({ context: "", question: "What? Why?", move: "probe" })).toBeTruthy();
  });
  it("delivers a fully admitted candidate", async () => {
    const replies = [candidate("Think about inverse operations."), verdict()];
    const result = await runGuidedTurn({ ...base, call: async () => replies.shift() ?? "" });
    expect(result.admitted).toBe(true);
    expect(result.text).toContain("inverse operations");
  });
  it("regenerates a rejected candidate and admits only a newly screened one", async () => {
    const replies = [candidate("Perform every remaining operation in order."), verdict(true), candidate("Think of the inverse operation."), verdict()];
    const result = await runGuidedTurn({ ...base, call: async () => replies.shift() ?? "" });
    expect(result.attempts).toBe(2);
    expect(result.rejected).toBe(1);
    expect(result.text).not.toContain("every remaining operation");
  });
  it("fails closed on uncertain, malformed, or unavailable judgments", async () => {
    for (const judge of [verdict(false, true), "not JSON", '{"verdicts":[]}']) {
      const result = await runGuidedTurn({ ...base, maxCalls: 2, call: async (system) => system.includes("admission judge") ? judge : candidate("Unverified hint.") });
      expect(result.admitted).toBe(false);
      expect(result.text).not.toContain("Unverified hint");
    }
    const failed = await runGuidedTurn({ ...base, call: async () => { throw new Error("offline"); } });
    expect(failed.admitted).toBe(false);
  });
});

it("rejects answer-equivalent expressions even if the semantic judge would admit them", async () => {
  const replies = [JSON.stringify({ candidates: [
    { context: "Use x=(12/3).", question: "Why?", move: "hint" },
    { context: "Consider the inverse operation.", question: "What could undo multiplication?", move: "hint" }
  ] }), verdict()];
  const result = await runGuidedTurn({ ...base, call: async () => replies.shift() ?? "" });
  expect(result.admitted).toBe(true);
  expect(result.rejected).toBe(1);
  expect(result.text).not.toContain("12/3");
});

it("accepts a plain tutor question only after screening the entire response", async () => {
  const result = await runGuidedTurn({ ...base, call: async () => "Which inverse operation would help?", judgeCall: async () => verdict() });
  expect(result.admitted).toBe(true);
  expect(result.text).toBe("Which inverse operation would help?");
  const bad = await runGuidedTurn({ ...base, maxCalls: 2, call: async () => "The answer is 4. Which operation gives it?", judgeCall: async () => verdict() });
  expect(bad.admitted).toBe(false);
  expect(bad.text).not.toContain("The answer is 4");
});
