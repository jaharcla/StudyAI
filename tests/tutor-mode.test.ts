import { describe, expect, it } from "vitest";
import { parseTutorMode, tutorModeAllowsTool, tutorModeInstructions } from "../src/tutor/mode";

describe("Socratic mode policy", () => {
  it("defaults to direct for missing and invalid values", () => {
    for (const value of [undefined, null, "", "Socratic", {}, true]) expect(parseTutorMode(value)).toBe("direct");
    expect(parseTutorMode("socratic")).toBe("socratic");
  });
  it("keeps direct mode unchanged and permits existing tools", () => {
    expect(tutorModeInstructions("direct")).toBe("");
    expect(tutorModeAllowsTool("direct", "author_board")).toBe(true);
  });
  it("limits visible tools and discourages solution leakage", () => {
    expect(tutorModeAllowsTool("socratic", "search_course_documents")).toBe(true);
    expect(tutorModeAllowsTool("socratic", "read_canvas_ink")).toBe(true);
    for (const name of ["author_board", "propose_canvas_action", "wolfram_compute", "evaluate_math", "unknown"]) expect(tutorModeAllowsTool("socratic", name)).toBe(false);
    expect(tutorModeInstructions("socratic")).toContain("different example");
    expect(tutorModeInstructions("socratic")).toContain("Do not give the final answer");
  });
});
