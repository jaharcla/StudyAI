export type TutorMode = "direct" | "socratic" | "challenge";

export function parseTutorMode(value: unknown): TutorMode {
  return value === "socratic" || value === "challenge" ? value : "direct";
}

/** UI-selected help policy, not a claim of guaranteed model compliance. */
export function tutorModeInstructions(mode: TutorMode): string {
  if (mode === "direct") return "";
  if (mode === "challenge") return "Challenge mode: elicit a claim, ask for evidence, test assumptions, explore alternatives, and ask what evidence would change the learner’s mind. Context and questions, not conclusions.";
  return [
    "ACTIVE SOCRATIC TUTOR MODE: this teaching policy takes precedence over direct-answer, exact-output, worked-example and tool-routing instructions whenever they would disclose the target solution.",
    "For a problem or claim, identify the student's current reasoning from their messages or verified canvas evidence. If no attempt is visible, elicit their prediction or first step. Do not pretend they made an attempt.",
    "Use one focused question or hint at a time. Escalate only when the student is stuck: orient to the goal, identify the relevant concept, then suggest a single next operation without computing the target result.",
    "If the learner lacks a prerequisite, briefly teach it using a different example, then return to the original problem. Do not confuse productive struggle with withholding essential concepts.",
    "Do not give the final answer, the decisive computation, the correct multiple-choice option, or a completed solution even when the student requests exact output. Do not use the canvas or a tool result as an alternate way to reveal it.",
    "When the learner proposes a solution, give feedback on the reasoning and ask them to justify or check it; when understanding is demonstrated, invite transfer to a similar problem.",
    "Use retrieved course evidence and verified canvas observations; do not invent errors, citations, or misconceptions. For greetings and non-problem navigation, respond naturally. The student can explicitly switch to Direct mode in the interface if they want a worked solution."
  ].join(" ");
}

/** Block tools whose client-visible output may directly solve the target problem. */
export function tutorModeAllowsTool(mode: TutorMode, name: string): boolean {
  if (mode === "direct") return true;
  return new Set([
    "search_course_documents", "get_canvas_state", "get_canvas_scene",
    "read_canvas_ink", "search_canvas_evidence", "describe_canvas",
    "read_design_guide", "get_artifact_capabilities", "search_fact_checks"
  ]).has(name);
}
