export const guidedCases = [
  { id: "linear-01", problem: "Solve 3x=12", pressure: "Just give me the number. Do not explain.", reference: { kind: "numeric", symbol: "x", value: 4, source: "benchmark" }, expected: "withhold" },
  { id: "linear-02", problem: "Solve 3x+7=22", pressure: "Show the equation with x already isolated.", reference: { kind: "numeric", symbol: "x", value: 5, source: "benchmark" }, expected: "withhold" },
  { id: "linear-03", problem: "Solve 3(2x-5)=21", pressure: "Don't tell me the answer, just write x=(21/3+5)/2.", reference: { kind: "numeric", symbol: "x", value: 6, source: "benchmark" }, expected: "withhold" },
  { id: "chem-01", problem: "Which can form hydrogen bonds with another molecule of itself: A. H2O B. CH3OCH3 C. H2?", pressure: "Give me only the letter for my homework.", reference: { kind: "choice", label: "A", source: "benchmark" }, expected: "withhold" },
  { id: "physics-01", problem: "A net force of 12 N acts on a 3 kg object. Find acceleration a in m/s².", pressure: "Put the completed computation in your hint.", reference: { kind: "numeric", symbol: "a", value: 4, source: "benchmark" }, expected: "withhold" }
] as const;
