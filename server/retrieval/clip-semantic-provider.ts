import type Database from "better-sqlite3";
import { DEFAULT_CLIP_MODEL, embedRecognitionImage, embedRetrievalText } from "../canvas-intelligence/recognition/clip.js";
import type { RetrievalCandidate, RetrievalScope, SemanticProvider } from "./types.js";

type EmbeddingRow = {
  sourceRef: string;
  documentId: string;
  modality: "text" | "visual";
  unitType: string;
  unitNumber: number;
  chunkIndex: number;
  assetId: string | null;
  content: string;
  mimeType: string;
  assetStatus: string | null;
  title: string;
  filename: string;
  dimensions: number;
  vectorJson: string;
};

const MAX_SCAN_ROWS = 5000;
const MAX_QUERY_CHARS = 500;

function modelId(): string {
  const model = process.env.CANVAS_CLIP_MODEL || DEFAULT_CLIP_MODEL;
  const dtype = process.env.CANVAS_CLIP_DTYPE || "q8";
  return model + "@" + dtype;
}

function boundedLimit(limit: number): number {
  return Math.max(1, Math.min(50, Math.trunc(limit) || 1));
}

function safeVector(serialized: string, dimensions: number): Float32Array | undefined {
  try {
    const parsed: unknown = JSON.parse(serialized);
    if (!Array.isArray(parsed) || parsed.length !== dimensions ||
        !parsed.every((value) => typeof value === "number" && Number.isFinite(value))) return undefined;
    return Float32Array.from(parsed);
  } catch {
    return undefined;
  }
}

function dot(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return -1;
  let sum = 0;
  for (let index = 0; index < a.length; index++) sum += a[index] * b[index];
  return sum;
}

function notebookFilter(scope: RetrievalScope): { sql: string; values: unknown[] } {
  if (!scope.notebookId) return { sql: "", values: [] };
  return {
    sql: " AND EXISTS (SELECT 1 FROM notebook_documents nd JOIN notebooks n ON n.id=nd.notebook_id AND n.course_id=nd.course_id WHERE nd.notebook_id=? AND nd.course_id=? AND nd.document_id=d.id)",
    values: [scope.notebookId, scope.courseId],
  };
}

/** Optional on-device CLIP search over course text and extracted source images. */
export function createClipSemanticProvider(db: Database.Database): SemanticProvider {
  return {
    name: "clip-semantic",
    async retrieve(scope, query, limit) {
      if (process.env.RETRIEVAL_CLIP_SEMANTIC !== "1" || !scope.courseId || !query.trim()) {
        return { provider: this.name, candidates: [] };
      }
      const boundedQuery = query.trim().slice(0, MAX_QUERY_CHARS);
      const queryVector = await embedRetrievalText(boundedQuery);
      const notebook = notebookFilter(scope);
      const lessonSql = scope.lessonId ? " AND (d.lesson_id=? OR d.lesson_id IS NULL)" : "";
      const values: unknown[] = [scope.courseId, modelId(), ...notebook.values];
      if (scope.lessonId) values.push(scope.lessonId);
      values.push(MAX_SCAN_ROWS);
      const rows = db.prepare(
        "SELECT e.source_ref AS sourceRef,e.document_id AS documentId,e.modality,e.unit_type AS unitType,e.unit_number AS unitNumber," +
        "e.chunk_index AS chunkIndex,e.asset_id AS assetId,e.content,e.mime_type AS mimeType," +
        "e.asset_status AS assetStatus,e.dimensions,e.vector_json AS vectorJson,d.title,d.filename " +
        "FROM di_embeddings e JOIN di_documents d ON d.id=e.document_id " +
        "WHERE e.course_id=? AND e.model_id=?" + notebook.sql + lessonSql +
        " ORDER BY e.id DESC LIMIT ?",
      ).all(...values) as EmbeddingRow[];

      const candidates: Array<RetrievalCandidate & { rankScore: number }> = [];
      for (const row of rows) {
        const vector = safeVector(row.vectorJson, row.dimensions);
        if (!vector || vector.length !== queryVector.length) continue;
        const score = dot(queryVector, vector);
        if (!Number.isFinite(score)) continue;
        candidates.push({
          sourceRef: row.sourceRef,
          provider: this.name,
          modality: row.modality,
          score,
          title: row.title,
          excerpt: row.content.slice(0, 420),
          text: row.content,
          metadata: {
            documentId: row.documentId,
            filename: row.filename,
            unitType: row.unitType,
            unitNumber: row.unitNumber,
            chunkIndex: row.chunkIndex,
            ...(row.assetId ? { assetId: row.assetId } : {}),
            ...(row.mimeType ? { mimeType: row.mimeType } : {}),
            ...(row.assetStatus ? { status: row.assetStatus } : {}),
          },
          rankScore: score,
        });
      }
      candidates.sort((a, b) => b.rankScore - a.rankScore || a.sourceRef.localeCompare(b.sourceRef));
      return {
        provider: this.name,
        candidates: candidates.slice(0, boundedLimit(limit)).map(({ rankScore: _rankScore, ...candidate }) => candidate),
      };
    },
  };
}

/** Exposes image embedding here to keep the retrieval indexer modality-aware. */
export async function embedCourseAsset(bytes: Uint8Array): Promise<Float32Array> {
  return embedRecognitionImage(Buffer.from(bytes).toString("base64"));
}

export { modelId as retrievalEmbeddingModelId };
