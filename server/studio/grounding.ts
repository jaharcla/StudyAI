import type Database from "better-sqlite3";
import { getDocumentLocation, listDocuments, retrieveCourseDocuments, retrieveCourseDocumentsHybrid } from "../document-intelligence/service.js";
import { queryCourseCanvasScene } from "../canvas-intelligence/scene/service.js";
import type { CanvasKnowledge, Grounding, StudioSource } from "./contracts.js";

export const STUDIO_GROUNDING_CAPS = {
  excerpts: 12,
  excerptChars: 600,
  concepts: 20,
  canvasNodes: 12,
  packetChars: 10_000,
} as const;

/**
 * Builds a bounded, provenance-preserving grounding packet from three authorities that already
 * exist in StudyAI: FTS5 document search, the learning concept table, and the revision-bound
 * canvas scene graph. No new retrieval engine is introduced (see the Studio ADR).
 */
export function buildGrounding(db: Database.Database, courseId: string, lessonId: string, focus: string, notebookId?: string): Grounding {
  const queries = [focus];
  const notebookDocumentIds = notebookId
    ? new Set((db.prepare("SELECT document_id FROM notebook_documents WHERE notebook_id=? AND course_id=?")
      .all(notebookId, courseId) as Array<{ document_id: string }>).map((row) => row.document_id))
    : undefined;
  const documents = listDocuments(db, courseId).documents
    .filter((document) => !notebookDocumentIds || notebookDocumentIds.has(document.id));
  for (const document of documents.slice(0, 4)) {
    if (document.title && document.title !== focus) queries.push(document.title);
  }

  const hits = new Map<string, { sourceRef: string; title: string; excerpt: string; modality?: "text" | "visual"; assetId?: string }>();
  for (const query of queries.slice(0, 5)) {
    for (const hit of retrieveCourseDocuments(db, courseId, query, 6, notebookId, lessonId).results) {
      if (!hits.has(hit.sourceRef)) hits.set(hit.sourceRef, {
        sourceRef: hit.sourceRef,
        title: hit.title,
        excerpt: hit.excerpt,
        modality: hit.modality,
        assetId: hit.assetId,
      });
    }
  }

  const sources: StudioSource[] = [];
  for (const hit of [...hits.values()].slice(0, STUDIO_GROUNDING_CAPS.excerpts)) {
    const location = getDocumentLocation(db, hit.sourceRef, courseId);
    // Use an exact prefix of the stored chunk, not the FTS snippet: the reviewed-question
    // validator requires sourceExcerpt to be a literal substring of the indexed chunk.
    const content = location?.content ?? hit.excerpt;
    const excerpt = content.slice(0, STUDIO_GROUNDING_CAPS.excerptChars).trim()
      || (hit.modality === "visual" ? `Course visual from ${hit.title}, ${location?.unitType ?? "document"} ${location?.unitNumber ?? ""}`.trim() : "");
    if (!excerpt) continue;
    sources.push({
      ref: hit.sourceRef,
      documentId: location?.documentId ?? excerptDocumentId(hit.sourceRef),
      title: location?.title ?? hit.title,
      location: location ? `${location.unitType} ${location.unitNumber}` : "document",
      excerpt,
      sourcePage: location?.unitType === "page" ? location.unitNumber : null,
      ...(hit.modality ? { modality: hit.modality } : {}),
      ...(hit.assetId ? { assetId: hit.assetId } : {}),
    });
  }

  const conceptRows = db.prepare("SELECT DISTINCT name FROM learning_concepts WHERE course_id=? AND (lesson_id=? OR lesson_id IS NULL) ORDER BY name LIMIT ?").all(courseId, lessonId, STUDIO_GROUNDING_CAPS.concepts) as Array<{ name: string }>;
  const concepts = conceptRows.map((row) => row.name).filter(Boolean);

  const canvas: CanvasKnowledge[] = [];
  try {
    const scene = queryCourseCanvasScene(db, courseId, { courseId, lessonId, query: focus, limit: STUDIO_GROUNDING_CAPS.canvasNodes });
    for (const hit of scene.hits.slice(0, STUDIO_GROUNDING_CAPS.canvasNodes)) {
      const label = hit.node.text?.trim() || hit.node.recordType?.trim() || hit.node.kind;
      canvas.push({
        ref: `canvas:${hit.node.ref.scope}:${hit.node.id}`,
        label,
        kind: hit.node.kind,
        relations: hit.edges.slice(0, 6).map((edge) => `${edge.kind} ${edge.to}`),
      });
    }
  } catch {
    // A missing scene graph is normal for a board that has never been analysed. Documents and
    // concepts are still valid grounding, so a canvas miss must not block generation.
  }

  const packet = JSON.stringify({
    focus,
    courseSources: sources.map((source) => ({ ref: source.ref, title: source.title, location: source.location, excerpt: source.excerpt })),
    concepts,
    canvasKnowledge: canvas,
  }, null, 2).slice(0, STUDIO_GROUNDING_CAPS.packetChars);

  return { focus, sources, concepts, canvas, packet };
}

function excerptDocumentId(ref: string): string {
  const match = ref.match(/^studyai:\/\/document\/([^/]+)\//);
  return match ? decodeURIComponent(match[1]) : "";
}


/** Adds semantically retrieved course images to the existing lesson packet when CLIP is enabled. */
export async function buildGroundingHybrid(db: Database.Database, courseId: string, lessonId: string, focus: string, notebookId?: string): Promise<Grounding> {
  const grounding = buildGrounding(db, courseId, lessonId, focus, notebookId);
  const visualResult = await retrieveCourseDocumentsHybrid(db, courseId, focus, 8, notebookId, lessonId);
  const existingRefs = new Set(grounding.sources.map((source) => source.ref));
  const visuals: StudioSource[] = [];
  for (const hit of visualResult.results) {
    if (hit.modality !== "visual" || !hit.assetId || existingRefs.has(hit.sourceRef)) continue;
    const location = getDocumentLocation(db, hit.sourceRef, courseId);
    if (!location) continue;
    const excerpt = (location.content || hit.excerpt || `Course visual from ${location.title}`).slice(0, STUDIO_GROUNDING_CAPS.excerptChars);
    visuals.push({
      ref: hit.sourceRef,
      documentId: location.documentId,
      title: location.title,
      location: `${location.unitType} ${location.unitNumber}`,
      excerpt,
      sourcePage: location.unitType === "page" ? location.unitNumber : null,
      modality: "visual",
      assetId: hit.assetId,
    });
    existingRefs.add(hit.sourceRef);
  }
  // Keep the most relevant visual hits early enough to enter the artifact's source budget.
  grounding.sources = [...visuals.slice(0, 4), ...grounding.sources].slice(0, STUDIO_GROUNDING_CAPS.excerpts);
  grounding.packet = JSON.stringify({
    focus: grounding.focus,
    courseSources: grounding.sources.map((source) => ({
      ref: source.ref,
      title: source.title,
      location: source.location,
      modality: source.modality ?? "text",
      excerpt: source.excerpt,
    })),
    concepts: grounding.concepts,
    canvasKnowledge: grounding.canvas,
  }, null, 2).slice(0, STUDIO_GROUNDING_CAPS.packetChars);
  return grounding;
}
