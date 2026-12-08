import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { realpath } from "node:fs/promises";
import { embedRetrievalText } from "../canvas-intelligence/recognition/clip.js";
import { embedCourseAsset, retrievalEmbeddingModelId } from "./clip-semantic-provider.js";
import { initializeDocumentIntelligenceSchema } from "../document-intelligence/schema.js";
import { canvasOCR, canvasOCRProvider } from "../canvas-intelligence/groq.js";

type ChunkRow = { unitType: string; unitNumber: number; chunkIndex: number; content: string };
type AssetRow = { id: string; unitType: string; unitNumber: number; assetId: string; mimeType: string; storagePath: string; caption: string; ocrText: string | null; status: string };

const MAX_ITEMS_PER_DOCUMENT = 1000;

function sourceRef(documentId: string, unitType: string, unitNumber: number, chunkIndex: number, assetId?: string): string {
  const base = "studyai://document/" + encodeURIComponent(documentId) + "/" + unitType + "/" + unitNumber + "?";
  return assetId ? base + "asset=" + encodeURIComponent(assetId) : base + "chunk=" + chunkIndex;
}

function isInside(root: string, candidate: string): boolean {
  const base = resolve(root);
  const path = resolve(candidate);
  return path.startsWith(base.endsWith(sep) ? base : base + sep);
}

async function readStoredAsset(storagePath: string, documentPath: string): Promise<Uint8Array> {
  const assetRoot = await realpath(join(dirname(documentPath), "assets"));
  const realAsset = await realpath(storagePath);
  if (!isInside(assetRoot, realAsset)) throw new Error("Asset path is outside document storage.");
  return readFile(realAsset);
}

function persistEmbedding(db: Database.Database, input: {
  courseId: string; documentId: string; sourceRef: string; unitType: string; unitNumber: number;
  chunkIndex: number; assetId?: string; modality: "text" | "visual"; content: string;
  mimeType?: string; assetStatus?: string; vector: Float32Array; modelId: string;
}): void {
  const insert = db.prepare(
    "INSERT INTO di_embeddings(course_id,document_id,source_ref,unit_type,unit_number,chunk_index,asset_id,modality,content,mime_type,asset_status,model_id,dimensions,vector_json) " +
    "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(source_ref,model_id) DO UPDATE SET " +
    "course_id=excluded.course_id,document_id=excluded.document_id,unit_type=excluded.unit_type,unit_number=excluded.unit_number," +
    "chunk_index=excluded.chunk_index,asset_id=excluded.asset_id,modality=excluded.modality,content=excluded.content," +
    "mime_type=excluded.mime_type,asset_status=excluded.asset_status,dimensions=excluded.dimensions,vector_json=excluded.vector_json",
  );
  insert.run(input.courseId, input.documentId, input.sourceRef, input.unitType, input.unitNumber, input.chunkIndex,
    input.assetId ?? null, input.modality, input.content, input.mimeType ?? "", input.assetStatus ?? null,
    input.modelId, input.vector.length, JSON.stringify(Array.from(input.vector)));
}

/** Indexes course text and extracted images on-device; explicit opt-in avoids surprise model downloads. */
export async function indexDocumentEmbeddings(db: Database.Database, courseId: string, documentId: string): Promise<{ indexed: number; skipped: number; error?: string }> {
  if (process.env.RETRIEVAL_CLIP_SEMANTIC !== "1") return { indexed: 0, skipped: 0 };
  initializeDocumentIntelligenceSchema(db);
  const document = db.prepare("SELECT storage_path AS storagePath FROM di_documents WHERE id=? AND course_id=?")
    .get(documentId, courseId) as { storagePath: string } | undefined;
  if (!document) return { indexed: 0, skipped: 0 };
  const modelId = retrievalEmbeddingModelId();
  const chunks = db.prepare("SELECT unit_type AS unitType,unit_number AS unitNumber,chunk_index AS chunkIndex,content FROM di_chunks WHERE course_id=? AND document_id=? ORDER BY unit_type,unit_number,chunk_index LIMIT ?")
    .all(courseId, documentId, MAX_ITEMS_PER_DOCUMENT) as ChunkRow[];
  const assets = db.prepare("SELECT id,unit_type AS unitType,unit_number AS unitNumber,asset_id AS assetId,mime_type AS mimeType,storage_path AS storagePath,caption,ocr_text AS ocrText,status FROM di_source_assets WHERE course_id=? AND document_id=? AND provenance='course' ORDER BY unit_type,unit_number,asset_id LIMIT ?")
    .all(courseId, documentId, MAX_ITEMS_PER_DOCUMENT) as AssetRow[];
  try {
    await embedRetrievalText("StudyAI course retrieval index");
  } catch {
    return { indexed: 0, skipped: chunks.length + assets.length, error: "The local CLIP model could not be loaded." };
  }
  let indexed = 0;
  let skipped = 0;

  for (const chunk of chunks) {
    try {
      const vector = await embedRetrievalText(chunk.content);
      persistEmbedding(db, { courseId, documentId, sourceRef: sourceRef(documentId, chunk.unitType, chunk.unitNumber, chunk.chunkIndex),
        unitType: chunk.unitType, unitNumber: chunk.unitNumber, chunkIndex: chunk.chunkIndex, modality: "text",
        content: chunk.content, vector, modelId });
      indexed++;
    } catch {
      skipped++;
    }
  }
  for (const asset of assets) {
    try {
      if (!asset.mimeType.toLowerCase().startsWith("image/")) { skipped++; continue; }
      const bytes = await readStoredAsset(asset.storagePath, document.storagePath);
      let ocrText = asset.ocrText;
      if (!ocrText && canvasOCRProvider() === "openai-compatible" && process.env.OMNIROUTE_API_KEY?.trim()) {
        try {
          const result = await canvasOCR({
            base64: Buffer.from(bytes).toString("base64"),
            mimeType: asset.mimeType,
            profile: "general",
          });
          ocrText = result.items.map((item) => item.text.trim()).filter(Boolean).join("\n").slice(0, 12_000);
          if (ocrText) {
            db.prepare("UPDATE di_source_assets SET ocr_text=? WHERE id=? AND course_id=?").run(ocrText, asset.id, courseId);
          }
        } catch {
          // OCR is an optional retrieval signal; keep visual indexing available on provider failures.
        }
      }
      const vector = await embedCourseAsset(bytes);
      persistEmbedding(db, { courseId, documentId, sourceRef: sourceRef(documentId, asset.unitType, asset.unitNumber, -1, asset.id),
        unitType: asset.unitType, unitNumber: asset.unitNumber, chunkIndex: -1, assetId: asset.id, modality: "visual",
        content: [asset.caption, ocrText].filter(Boolean).join("\n").slice(0, 12_000),
        mimeType: asset.mimeType, assetStatus: asset.status, vector, modelId });
      indexed++;
    } catch {
      skipped++;
    }
  }
  return { indexed, skipped };
}

/** Reindex a course after semantic retrieval is enabled or the embedding model changes. */
export async function reindexCourseEmbeddings(db: Database.Database, courseId: string): Promise<{ documents: number; indexed: number; skipped: number }> {
  if (process.env.RETRIEVAL_CLIP_SEMANTIC !== "1") throw new Error("Enable RETRIEVAL_CLIP_SEMANTIC=1 before indexing.");
  initializeDocumentIntelligenceSchema(db);
  const documents = db.prepare("SELECT id FROM di_documents WHERE course_id=? ORDER BY imported_at")
    .all(courseId) as Array<{ id: string }>;
  let indexed = 0;
  let skipped = 0;
  for (const document of documents) {
    const result = await indexDocumentEmbeddings(db, courseId, document.id);
    indexed += result.indexed;
    skipped += result.skipped;
  }
  return { documents: documents.length, indexed, skipped };
}

export type EmbeddingJobStatus = "queued" | "running" | "completed" | "failed";
export type EmbeddingJob = {
  id: string;
  courseId: string;
  status: EmbeddingJobStatus;
  totalDocuments: number;
  processedDocuments: number;
  indexedItems: number;
  skippedItems: number;
  currentDocumentId?: string;
  error?: string;
  attempts: number;
  createdAt: string;
  updatedAt: string;
};

type EmbeddingJobRow = {
  id: string; courseId: string; status: EmbeddingJobStatus; totalDocuments: number;
  processedDocuments: number; indexedItems: number; skippedItems: number;
  currentDocumentId: string | null; error: string | null; attempts: number;
  createdAt: string; updatedAt: string;
};

const activeWorkers = new WeakSet<object>();
const recoveredDatabases = new WeakSet<object>();
const MAX_JOB_RETRIES = 2;
const MAX_FAILURE_TEXT = 400;

function jobFromRow(row: EmbeddingJobRow | undefined): EmbeddingJob | undefined {
  if (!row) return undefined;
  return {
    id: row.id,
    courseId: row.courseId,
    status: row.status,
    totalDocuments: row.totalDocuments,
    processedDocuments: row.processedDocuments,
    indexedItems: row.indexedItems,
    skippedItems: row.skippedItems,
    ...(row.currentDocumentId ? { currentDocumentId: row.currentDocumentId } : {}),
    ...(row.error ? { error: row.error } : {}),
    attempts: row.attempts,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function readJob(db: Database.Database, id: string, courseId: string): EmbeddingJob | undefined {
  const row = db.prepare(`SELECT id,course_id AS courseId,status,total_documents AS totalDocuments,
    processed_documents AS processedDocuments,indexed_items AS indexedItems,skipped_items AS skippedItems,
    current_document_id AS currentDocumentId,error,attempts,created_at AS createdAt,updated_at AS updatedAt
    FROM di_embedding_jobs WHERE id=? AND course_id=?`).get(id, courseId) as EmbeddingJobRow | undefined;
  return jobFromRow(row);
}

function scheduleWorker(db: Database.Database): void {
  if (activeWorkers.has(db)) return;
  activeWorkers.add(db);
  setImmediate(() => {
    void (async () => {
      try {
        while (process.env.RETRIEVAL_CLIP_SEMANTIC === "1") {
          const next = db.prepare(`SELECT id,course_id AS courseId FROM di_embedding_jobs
            WHERE status='queued' ORDER BY created_at,id LIMIT 1`).get() as { id: string; courseId: string } | undefined;
          if (!next) break;
          const claimed = db.prepare(`UPDATE di_embedding_jobs SET status='running',attempts=attempts+1,
            updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='queued'`).run(next.id);
          if (!claimed.changes) continue;
          const documents = db.prepare("SELECT id FROM di_documents WHERE course_id=? ORDER BY imported_at,id")
            .all(next.courseId) as Array<{ id: string }>;
          const checkpoint = db.prepare(`SELECT processed_documents AS processed,indexed_items AS indexed,
            skipped_items AS skipped,last_completed_document_id AS lastCompleted,error FROM di_embedding_jobs WHERE id=?`)
            .get(next.id) as { processed: number; indexed: number; skipped: number; lastCompleted: string | null; error: string | null };
          let startIndex = 0;
          if (checkpoint.lastCompleted) {
            const completedIndex = documents.findIndex((document) => document.id === checkpoint.lastCompleted);
            if (completedIndex >= 0) startIndex = completedIndex + 1;
          }
          const resumeCheckpoint = startIndex > 0;
          if (!resumeCheckpoint) {
            checkpoint.processed = 0;
            checkpoint.indexed = 0;
            checkpoint.skipped = 0;
            checkpoint.error = null;
          }
          db.prepare(`UPDATE di_embedding_jobs SET total_documents=?,processed_documents=?,current_document_id=NULL,
            last_completed_document_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
            .run(documents.length, startIndex, resumeCheckpoint ? checkpoint.lastCompleted : null, next.id);
          let processed = startIndex;
          let indexed = checkpoint.indexed;
          let skipped = checkpoint.skipped;
          const failures: string[] = checkpoint.error ? [checkpoint.error] : [];
          const seenDocumentIds = new Set(documents.slice(0, startIndex).map((document) => document.id));
          let pendingDocuments = documents.slice(startIndex);
          while (true) {
          for (const document of pendingDocuments) {
            seenDocumentIds.add(document.id);
            db.prepare("UPDATE di_embedding_jobs SET current_document_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")
              .run(document.id, next.id);
            let result: { indexed: number; skipped: number; error?: string } | undefined;
            let lastError: unknown;
            for (let attempt = 0; attempt <= MAX_JOB_RETRIES; attempt++) {
              try {
                result = await indexDocumentEmbeddings(db, next.courseId, document.id);
                lastError = undefined;
                break;
              } catch (error) {
                lastError = error;
              }
            }
            if (result) {
              indexed += result.indexed;
              skipped += result.skipped;
              if (result.error) failures.push(`${document.id}: ${result.error}`);
            } else failures.push(`${document.id}: ${lastError instanceof Error ? lastError.message : "indexing failed"}`);
            processed++;
            db.prepare(`UPDATE di_embedding_jobs SET processed_documents=?,indexed_items=?,skipped_items=?,
              last_completed_document_id=?,error=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(processed, indexed, skipped,
                document.id, failures.length ? failures.slice(-10).join("; ").slice(0, MAX_FAILURE_TEXT) : null, next.id);
          }
            const latestDocuments = db.prepare("SELECT id FROM di_documents WHERE course_id=? ORDER BY imported_at,id")
              .all(next.courseId) as Array<{ id: string }>;
            pendingDocuments = latestDocuments.filter((document) => !seenDocumentIds.has(document.id));
            if (!pendingDocuments.length) break;
            db.prepare("UPDATE di_embedding_jobs SET total_documents=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")
              .run(seenDocumentIds.size + pendingDocuments.length, next.id);
          }
          db.prepare(`UPDATE di_embedding_jobs SET status=?,current_document_id=NULL,error=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
            .run(failures.length ? "failed" : "completed",
              failures.length ? failures.slice(-10).join("; ").slice(0, MAX_FAILURE_TEXT) : null, next.id);
        }
      } finally {
        activeWorkers.delete(db);
        const queued = db.prepare("SELECT 1 FROM di_embedding_jobs WHERE status='queued' LIMIT 1").get();
        if (queued && process.env.RETRIEVAL_CLIP_SEMANTIC === "1") scheduleWorker(db);
      }
    })();
  });
}

/** Recover interrupted jobs once per DB connection, then resume queued work. */
export function resumePendingEmbeddingJobs(db: Database.Database): void {
  if (process.env.RETRIEVAL_CLIP_SEMANTIC !== "1") return;
  initializeDocumentIntelligenceSchema(db);
  if (!recoveredDatabases.has(db)) {
    db.prepare(`UPDATE di_embedding_jobs SET status='queued',current_document_id=NULL,
      error='Resumed after server restart; completed documents will be safely reindexed.',updated_at=CURRENT_TIMESTAMP
      WHERE status='running'`).run();
    recoveredDatabases.add(db);
  }
  scheduleWorker(db);
}

/** Starts a durable course reindex job; duplicate active course jobs are rejected. */
export function enqueueCourseEmbeddingReindex(db: Database.Database, courseId: string): EmbeddingJob {
  if (process.env.RETRIEVAL_CLIP_SEMANTIC !== "1") throw new Error("Enable RETRIEVAL_CLIP_SEMANTIC=1 before indexing.");
  initializeDocumentIntelligenceSchema(db);
  const id = randomUUID();
  try {
    db.prepare("INSERT INTO di_embedding_jobs(id,course_id,status) VALUES(?,?,'queued')").run(id, courseId);
  } catch (error) {
    if (db.prepare("SELECT 1 FROM di_embedding_jobs WHERE course_id=? AND status IN ('queued','running')").get(courseId)) {
      throw new Error("A semantic indexing job is already active for this course.");
    }
    throw error;
  }
  resumePendingEmbeddingJobs(db);
  const job = readJob(db, id, courseId);
  if (!job) throw new Error("Could not create semantic indexing job.");
  return job;
}

/** Returns the latest course job and resumes pending queue work. */
export function getLatestCourseEmbeddingJob(db: Database.Database, courseId: string): EmbeddingJob | undefined {
  initializeDocumentIntelligenceSchema(db);
  resumePendingEmbeddingJobs(db);
  const row = db.prepare(`SELECT id FROM di_embedding_jobs WHERE course_id=?
    ORDER BY created_at DESC,id DESC LIMIT 1`).get(courseId) as { id: string } | undefined;
  return row ? readJob(db, row.id, courseId) : undefined;
}

/** Retry a failed job by reindexing the whole course; embedding upserts are idempotent. */
export function retryCourseEmbeddingJob(db: Database.Database, courseId: string, jobId: string): EmbeddingJob {
  initializeDocumentIntelligenceSchema(db);
  const previous = readJob(db, jobId, courseId);
  if (!previous) throw new Error("Indexing job not found in this course.");
  if (previous.status !== "failed" && !(previous.status === "completed" && previous.skippedItems > 0)) {
    throw new Error("Only failed or partially skipped indexing jobs can be retried.");
  }
  return enqueueCourseEmbeddingReindex(db, courseId);
}
