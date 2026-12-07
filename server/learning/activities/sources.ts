import type Database from "better-sqlite3";
import { makeSourceReference, parseSourceReference } from "../../document-intelligence/service.js";
import type { ActivitySourceReference } from "../../../src/learning/activities/contracts.js";

export type ResolvedActivitySource = { sourceRef: string; title: string; excerpt: string };

export function resolveActivitySources(database: Database.Database, courseId: string, references: ActivitySourceReference[]): ResolvedActivitySource[] {
  return references.map((reference) => {
    const parsed = parseSourceReference(reference.sourceRef);
    const row = database.prepare(`SELECT d.title,c.content FROM di_documents d JOIN di_chunks c ON c.document_id=d.id AND c.course_id=d.course_id
      WHERE d.id=? AND d.course_id=? AND c.unit_type=? AND c.unit_number=? AND c.chunk_index=?`).get(
      parsed.documentId, courseId, parsed.unitType, parsed.unitNumber, parsed.chunkIndex,
    ) as { title: string; content: string } | undefined;
    if (!row || !row.content.includes(reference.excerpt)) throw new Error("Source reference or excerpt is not available in this course.");
    return { sourceRef: reference.sourceRef, title: row.title, excerpt: reference.excerpt };
  });
}

/** Select exact indexed evidence for the guided templates, never another lesson's source. */
export function findGuidedActivitySource(database: Database.Database, courseId: string, lessonId: string, preferred?: "force" | "graph") {
  const rows = database.prepare(`SELECT d.id AS documentId,d.title,c.unit_type AS unitType,c.unit_number AS unitNumber,c.chunk_index AS chunkIndex,substr(c.content,1,3000) AS content
    FROM di_documents d JOIN di_chunks c ON c.document_id=d.id AND c.course_id=d.course_id
    WHERE d.course_id=? AND (d.lesson_id=? OR d.lesson_id IS NULL)
      AND (lower(c.content) LIKE '%force%' OR lower(c.content) LIKE '%slope%')
    ORDER BY CASE WHEN d.lesson_id=? THEN 0 ELSE 1 END,d.id,c.unit_number,c.chunk_index LIMIT 500`).all(courseId, lessonId, lessonId) as Array<{
      documentId: string; title: string; unitType: "page" | "slide" | "text"; unitNumber: number; chunkIndex: number; content: string;
    }>;
  for (const row of rows) {
    const excerpt = row.content.trim();
    // Template eligibility, not semantic proof: the force template includes a velocity-time graph.
    const force = /\bforce\b/i.test(excerpt) && /\bmass\b/i.test(excerpt) && /\bacceleration\b/i.test(excerpt) && /\bvelocity\b/i.test(excerpt) && /\bgraph\b/i.test(excerpt);
    const graph = /\bslope\b/i.test(excerpt) && /\bgraph\b/i.test(excerpt) && /\b(linear|intercept)\b/i.test(excerpt);
    if (preferred === "force" ? !force : preferred === "graph" ? !graph : !force && !graph) continue;
    return { domain: preferred ?? (force ? "force" as const : "graph" as const), source: { sourceRef: makeSourceReference(row), excerpt, title: row.title, unitType: row.unitType, unitNumber: row.unitNumber } };
  }
  return null;
}
