import { expect, it } from "vitest";
import { referenceLeak, simpleLinearReference } from "../server/socratic-reference";
it("only derives known references for explicit simple equations", () => {
  expect(simpleLinearReference("Solve 3x+7=22")).toEqual({ kind: "numeric", symbol: "x", value: 5, source: "linear-equation" });
  expect(simpleLinearReference("Solve 3(2x-5)=21")).toBeUndefined();
  expect(simpleLinearReference("Solve 0x=12")).toBeUndefined();
  expect(simpleLinearReference("The student thinks 3x=12, is this true?")).toBeUndefined();
});
it("rejects exact and equivalent numeric assignments without executing arbitrary code", () => {
  const ref = simpleLinearReference("Solve 3x=12");
  for (const s of ["x=4", "Could x=(12/3)?", "$x = 8/2$", "x=2+2"]) expect(referenceLeak(s, ref)).toBe(true);
  expect(referenceLeak("Which operation would undo the multiplication?", ref)).toBe(false);
  expect(referenceLeak("x=3", ref)).toBe(false);
  expect(referenceLeak("x=process.exit()", ref)).toBe(false);
});
