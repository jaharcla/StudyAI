import { evaluate } from "mathjs";

/** References are either deterministic or supplied by a reviewed benchmark. Never infer a reference from an LLM guess. */
export type GuidedReference = { kind: "numeric"; symbol: string; value: number; source: "linear-equation" | "benchmark" } | { kind: "choice"; label: string; source: "benchmark" };

/** Only handle a whole, explicit, single-variable linear equation. Everything else is unknown. */
export function simpleLinearReference(problem: string): GuidedReference | undefined {
  const s = problem.trim().replace(/\$/g, "").replace(/\s+/g, "").replace(/^solve(?:for[a-z]:?|:)?/i, "").replace(/[?!.]$/, "");
  const m = /^([+-]?\d+(?:\.\d+)?)\*?([a-z])(?:([+-])(\d+(?:\.\d+)?))?=([+-]?\d+(?:\.\d+)?)$/i.exec(s);
  if (!m) return undefined;
  const a = Number(m[1]), b = m[3] ? Number(m[3] + m[4]) : 0, c = Number(m[5]);
  if (!a || ![a,b,c].every(v => Number.isFinite(v) && Math.abs(v) <= 1e9)) return undefined;
  const value = (c-b)/a;
  return Number.isFinite(value) ? { kind: "numeric", symbol: m[2].toLowerCase(), value, source: "linear-equation" } : undefined;
}

export function referenceLeak(text: string, reference?: GuidedReference): boolean {
  if (!reference) return false;
  if (reference.kind === "choice") {
    if (!/^[A-E]$/i.test(reference.label)) return false;
    return new RegExp("\\b(?:option|choice|answer)\\s*[:(]?\\s*" + reference.label + "\\b", "i").test(text);
  }
  if (!/^[a-z]$/i.test(reference.symbol)) return false;
  // No evaluation of arbitrary model text: only a short arithmetic expression with
  // digits, operators and parentheses. No names, functions, properties or assignments.
  const plain = text.replace(/\$|\\left|\\right/g, "").replace(/\\frac\{([0-9.+*/ ()-]+)\}\{([0-9.+*/ ()-]+)\}/g, "($1)/($2)");
  const pattern = new RegExp("\\b" + reference.symbol + "\\s*=\\s*([0-9.()+*/ -]{1,80})(?![0-9.()+*/ -])", "gi");
  for (const m of plain.matchAll(pattern)) {
    const expression = m[1].trim().replace(/\.$/, "");
    if (!expression || !/^[0-9.()+*/ -]+$/.test(expression)) continue;
    try {
      const value: unknown = evaluate(expression);
      if (typeof value === "number" && Number.isFinite(value) && Math.abs(value-reference.value) <= 1e-9*Math.max(1, Math.abs(reference.value))) return true;
    } catch { /* not an arithmetic scalar; leave semantic assessment to the judge */ }
  }
  return false;
}
