/**
 * Hybrid retrieval orchestrator.
 *
 * Combines lexical and (optionally) semantic candidate providers via reciprocal
 * rank fusion (RRF). Providers are injectable and receive the same scoped
 * request; this module performs no I/O, persistence, or schema access.
 *
 * Callers must supply authorized, course/lesson/board-scoped providers. This
 * orchestrator trusts provider scoping and does not itself enforce authorization.
 */

import {
  DEFAULT_EVIDENCE_CONFIG,
  type EvidenceSufficiencyConfig,
  type FusedCandidate,
  type LexicalProvider,
  type ProviderResult,
  type RetrievalCandidate,
  type RetrievalRequest,
  type RetrievalResponse,
  type RetrievalScope,
  type SemanticProvider,
} from "./types.js";

const RRF_K = 60;

function isCalibrated(config: EvidenceSufficiencyConfig): boolean {
  return config.minCandidateCount > 0 || config.minTopScore > 0 || config.minAverageScore > 0;
}

function evaluateSufficiency(
  candidates: FusedCandidate[],
  config: EvidenceSufficiencyConfig,
): { sufficiency: "sufficient" | "insufficient" | "unknown"; reason: string | null } {
  if (!isCalibrated(config)) {
    return { sufficiency: "unknown", reason: "not evaluated: no calibrated thresholds supplied" };
  }
  if (candidates.length < config.minCandidateCount) {
    return { sufficiency: "insufficient", reason: `candidate count ${candidates.length} < ${config.minCandidateCount}` };
  }
  if (config.minTopScore > 0 && (candidates[0]?.fusedScore ?? 0) < config.minTopScore) {
    return { sufficiency: "insufficient", reason: `top score ${candidates[0]?.fusedScore} < ${config.minTopScore}` };
  }
  if (config.minAverageScore > 0 && candidates.length > 0) {
    const n = Math.min(config.averageWindow, candidates.length);
    const avg = candidates.slice(0, n).reduce((s, c) => s + c.fusedScore, 0) / n;
    if (avg < config.minAverageScore) {
      return { sufficiency: "insufficient", reason: `average top-${n} score ${avg} < ${config.minAverageScore}` };
    }
  }
  return { sufficiency: "sufficient", reason: null };
}

export async function retrieve(request: RetrievalRequest): Promise<RetrievalResponse> {
  const limit = Math.max(1, Math.min(100, request.limit ?? 20));
  const scope: RetrievalScope = request.scope;
  const config: EvidenceSufficiencyConfig = { ...DEFAULT_EVIDENCE_CONFIG, ...request.config };
  const providersUsed: string[] = [];

  const lexical = request.providers?.lexical;
  const semantic = request.providers?.semantic;

  const results: ProviderResult[] = [];
  if (lexical) {
    const r = await lexical.retrieve(scope, request.query, limit);
    results.push(r);
    providersUsed.push(r.provider || lexical.name);
  }
  if (semantic) {
    const r = await semantic.retrieve(scope, request.query, limit);
    results.push(r);
    providersUsed.push(r.provider || semantic.name);
  }

  // Rank fusion: reciprocal rank fusion across providers.
  const ranksByRef = new Map<string, Record<string, number>>();
  const candidateByRef = new Map<string, RetrievalCandidate>();
  for (const result of results) {
    const ranked = [...result.candidates].sort((a, b) => b.score - a.score);
    ranked.forEach((c, i) => {
      const rank = i + 1;
      if (!ranksByRef.has(c.sourceRef)) ranksByRef.set(c.sourceRef, {});
      ranksByRef.get(c.sourceRef)![result.provider] = rank;
      if (!candidateByRef.has(c.sourceRef)) candidateByRef.set(c.sourceRef, c);
    });
  }

  // Deterministic duplicate collapse by sourceRef: keep highest fused score;
  // stable sort by sourceRef for ties.
  const fused: FusedCandidate[] = [...ranksByRef.keys()].map((ref) => {
    const base = candidateByRef.get(ref)!;
    const ranks = ranksByRef.get(ref)!;
    let fusedScore = 0;
    for (const provider of Object.keys(ranks)) {
      fusedScore += 1 / (RRF_K + ranks[provider]);
    }
    return { ...base, fusedScore, ranks };
  });

  fused.sort((a, b) => {
    if (b.fusedScore !== a.fusedScore) return b.fusedScore - a.fusedScore;
    return a.sourceRef < b.sourceRef ? -1 : a.sourceRef > b.sourceRef ? 1 : 0;
  });

  const trimmed = fused.slice(0, limit);
  const { sufficiency, reason } = evaluateSufficiency(trimmed, config);

  return {
    query: request.query,
    scope,
    candidates: trimmed,
    sufficiency,
    sufficiencyReason: reason,
    providersUsed,
  };
}


