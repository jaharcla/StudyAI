/**
 * Modality-neutral retrieval contracts.
 *
 * Both text chunks and visual course assets are retrieval candidates in the
 * same corpus. Every candidate carries a canonical, stable `sourceRef` string
 * that uniquely identifies its provenance (document + unit + chunk/asset id).
 * Providers are injectable and scoped by callers; this module performs no I/O,
 * no persistence, and no schema changes.
 */

/** A stable, canonical provenance reference string. */
export type SourceRef = string;

/** Normalized retrieval scope passed through every provider. */
export type RetrievalScope = {
  courseId: string;
  notebookId?: string | null;
  lessonId?: string | null;
  boardId?: string | null;
};

/** A modality-neutral retrieval candidate. */
export type RetrievalCandidate = {
  /** Stable canonical provenance reference. */
  sourceRef: SourceRef;
  /** Provider that produced this candidate (e.g. "fts", "semantic"). */
  provider: string;
  /** Coarse modality label; "text" or "visual". */
  modality: "text" | "visual";
  /** Raw lexical/semantic score from the provider (higher is better). */
  score: number;
  /** Optional normalized text used for deduplication/display. */
  text?: string;
  /** Optional title/label for display. */
  title?: string;
  /** Optional excerpt/snippet. */
  excerpt?: string;
  /** Free-form provider metadata (kept small; no raw image bytes). */
  metadata?: Record<string, unknown>;
};

/** Result of a single provider query. */
export type ProviderResult = {
  provider: string;
  candidates: RetrievalCandidate[];
};

/** Injectable lexical candidate provider. */
export interface LexicalProvider {
  readonly name: string;
  retrieve(scope: RetrievalScope, query: string, limit: number): Promise<ProviderResult> | ProviderResult;
}

/** Injectable semantic candidate provider (may be absent; no embeddings fabricated). */
export interface SemanticProvider {
  readonly name: string;
  retrieve(scope: RetrievalScope, query: string, limit: number): Promise<ProviderResult> | ProviderResult;
}

/** Evidence sufficiency configuration. */
export type EvidenceSufficiencyConfig = {
  /** Minimum number of distinct candidates required. */
  minCandidateCount: number;
  /** Minimum top candidate score required (0 disables). */
  minTopScore: number;
  /** Minimum average top-N score required (0 disables). */
  minAverageScore: number;
  /** How many top candidates to average for the average-score check. */
  averageWindow: number;
};

export const DEFAULT_EVIDENCE_CONFIG: EvidenceSufficiencyConfig = {
  minCandidateCount: 0,
  minTopScore: 0,
  minAverageScore: 0,
  averageWindow: 3,
};

export type RetrievalRequest = {
  query: string;
  scope: RetrievalScope;
  limit?: number;
  providers?: {
    lexical?: LexicalProvider;
    semantic?: SemanticProvider;
  };
  config?: Partial<EvidenceSufficiencyConfig>;
};

export type FusedCandidate = RetrievalCandidate & {
  /** Fused rank score (higher is better). */
  fusedScore: number;
  /** Ranks (1-based) per provider that contributed. */
  ranks: Record<string, number>;
};

export type RetrievalResponse = {
  query: string;
  scope: RetrievalScope;
  candidates: FusedCandidate[];
  /**
   * Tri-state evidence sufficiency. "unknown" means no calibrated thresholds
   * were supplied and sufficiency was not evaluated; RRF rank/fused score is
   * not a relevance confidence.
   */
  sufficiency: "sufficient" | "insufficient" | "unknown";
  /** Human-readable reason, including "not evaluated" when unknown. */
  sufficiencyReason: string | null;
  providersUsed: string[];
};
