import type Database from "better-sqlite3";
import type {
  ProviderResult,
  RetrievalCandidate,
  RetrievalScope,
} from "./types.js";

type TextRow = {
  documentId: string;
  title: string;
  filename: string;
  unitType: string;
  unitNumber: number;
  chunkIndex: number;
  excerpt: string;
  rank: number;
};

type AssetRow = {
  id: string;
  assetId: string;
  documentId: string;
  title: string;
  filename: string;
  unitType: string;
  unitNumber: number;
  mimeType: string;
  caption: string;
  status: string;
  excerpt: string;
  rank: number;
};

const MAX_TERMS = 20;
const MAX_LIMIT = 50;

function toFtsQuery(query: string): string {
  const terms = (query.match(/[\p{L}\p{N}_]+/gu) ?? []).slice(0, MAX_TERMS);
  return terms.map((term) => '"' + term + '"').join(" OR ");
}

function boundedLimit(limit: number): number {
  return Math.max(1, Math.min(MAX_LIMIT, Math.trunc(limit) || 1));
}

function lessonFilter(scope: RetrievalScope, alias: string): { sql: string; values: unknown[] } {
  if (!scope.lessonId) return { sql: "", values: [] };
  return { sql: " AND (" + alias + ".lesson_id=? OR " + alias + ".lesson_id IS NULL)", values: [scope.lessonId] };
}

function notebookFilter(scope: RetrievalScope, documentAlias: string): { sql: string; values: unknown[] } {
  if (!scope.notebookId) return { sql: "", values: [] };
  return {
    sql:
      " AND EXISTS (SELECT 1 FROM notebook_documents nd" +
      " JOIN notebooks n ON n.id=nd.notebook_id AND n.course_id=nd.course_id" +
      " WHERE nd.notebook_id=? AND nd.course_id=? AND nd.document_id=" +
      documentAlias + ".id)",
    values: [scope.notebookId, scope.courseId],
  };
}

function scoreByRank(index: number): number {
  // Provider rank is used for ordering; this is not a confidence or sufficiency score.
  return 1 / (60 + index + 1);
}

/**
 * Course scoped FTS5 provider over both text chunks and source visual captions.
 * Notebook membership is an inner scope filter. Source filesystem paths and image
 * bytes never leave this server-side provider.
 */
export type SqliteLexicalProvider = {
  readonly name: string;
  retrieve(scope: RetrievalScope, query: string, limit: number): ProviderResult;
};

export function createSqliteLexicalProvider(db: Database.Database): SqliteLexicalProvider {
  return {
    name: "sqlite-fts5",
    retrieve(scope: RetrievalScope, query: string, limit: number): ProviderResult {
      const ftsQuery = toFtsQuery(query);
      if (!scope.courseId || !ftsQuery) return { provider: this.name, candidates: [] };

      const take = boundedLimit(limit);
      const lesson = lessonFilter(scope, "d");
      const notebook = notebookFilter(scope, "d");

      const textRows = db.prepare(
        "SELECT c.document_id AS documentId,d.title,d.filename,c.unit_type AS unitType," +
        "c.unit_number AS unitNumber,c.chunk_index AS chunkIndex," +
        "snippet(di_chunk_search,0,'','','…',28) AS excerpt,bm25(di_chunk_search) AS rank " +
        "FROM di_chunk_search JOIN di_chunks c ON c.id=di_chunk_search.rowid " +
        "JOIN di_documents d ON d.id=c.document_id " +
        "WHERE di_chunk_search MATCH ? AND c.course_id=? " +
        lesson.sql + notebook.sql +
        " ORDER BY rank ASC,c.document_id,c.unit_type,c.unit_number,c.chunk_index LIMIT ?",
      ).all(ftsQuery, scope.courseId, ...lesson.values, ...notebook.values, take) as TextRow[];

      const assetRows = db.prepare(
        "SELECT a.id,a.asset_id AS assetId,a.document_id AS documentId,d.title,d.filename," +
        "a.unit_type AS unitType,a.unit_number AS unitNumber,a.mime_type AS mimeType," +
        "a.caption,a.status,snippet(di_source_asset_search,0,'','','…',28) AS excerpt," +
        "bm25(di_source_asset_search) AS rank " +
        "FROM di_source_asset_search " +
        "JOIN di_source_assets a ON a.rowid=di_source_asset_search.rowid " +
        "JOIN di_documents d ON d.id=a.document_id " +
        "WHERE di_source_asset_search MATCH ? AND a.course_id=? AND a.provenance='course' " +
        lesson.sql + notebook.sql +
        " ORDER BY rank ASC,a.document_id,a.unit_type,a.unit_number,a.asset_id LIMIT ?",
      ).all(ftsQuery, scope.courseId, ...lesson.values, ...notebook.values, take) as AssetRow[];

      const textCandidates: RetrievalCandidate[] = textRows.map((row, index) => ({
        sourceRef: "studyai://document/" + encodeURIComponent(row.documentId) + "/" +
          row.unitType + "/" + row.unitNumber + "?chunk=" + row.chunkIndex,
        provider: this.name,
        modality: "text",
        score: scoreByRank(index),
        title: row.title,
        excerpt: row.excerpt,
        text: row.excerpt,
        metadata: {
          documentId: row.documentId,
          filename: row.filename,
          unitType: row.unitType,
          unitNumber: row.unitNumber,
          chunkIndex: row.chunkIndex,
        },
      }));

      const assetCandidates: RetrievalCandidate[] = assetRows.map((row, index) => ({
        sourceRef: "studyai://document/" + encodeURIComponent(row.documentId) + "/" + row.unitType + "/" + row.unitNumber + "?asset=" + encodeURIComponent(row.id),
        provider: this.name,
        modality: "visual",
        score: scoreByRank(index),
        title: row.title,
        excerpt: row.excerpt || row.caption,
        text: row.caption,
        metadata: {
          assetId: row.id,
          documentId: row.documentId,
          filename: row.filename,
          unitType: row.unitType,
          unitNumber: row.unitNumber,
          mimeType: row.mimeType,
          status: row.status,
          provenance: "course",
        },
      }));

      const candidates = [...textCandidates, ...assetCandidates]
        .sort((a, b) => b.score - a.score || a.sourceRef.localeCompare(b.sourceRef))
        .slice(0, take);
      return { provider: this.name, candidates };
    },
  };
}
