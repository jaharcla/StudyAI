import type Database from "better-sqlite3";
import { getDocumentLocation, listDocuments, makeSourceReference, parseSourceReference, searchDocuments } from "../document-intelligence/service.js";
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
export function buildGrounding(db: Database.Database, courseId: string, lessonId: string, focus: string): Grounding {
  // Keep the strongest focus matches, then give other relevant documents a fair share.
  // A generic overview often matches no text at all (for example, a filename-only PDF).
  const documents = listDocuments(db, courseId).documents;
  const relevant = documents.filter((doc) => doc.lessonId === lessonId || !doc.lessonId);
  const broad = /^(?:key concepts and mechanisms|overview|summary|study guide|all (?:sources|material)|main concepts)$/i.test(focus.trim());
  const candidates = broad ? relevant : documents;
  const hits = new Map<string, { sourceRef: string; title: string; excerpt: string }>();
  const add = (hit: { sourceRef: string; title: string; excerpt: string }) => {
    if (hits.size < STUDIO_GROUNDING_CAPS.excerpts && !hits.has(hit.sourceRef)) hits.set(hit.sourceRef, hit);
  };
  const focusHits = searchDocuments(db, courseId, focus, STUDIO_GROUNDING_CAPS.excerpts);
  const eligible = new Set(candidates.map((doc) => doc.id));
  const ranked = focusHits.filter((hit) => eligible.has(hit.documentId));
  const seen = new Set<string>();
  for (const hit of ranked) {
    if (!seen.has(hit.documentId)) { add(hit); seen.add(hit.documentId); }
  }
  // Broad requests explicitly warrant coverage from the lesson and course-wide sources.
  // Use the indexed chunk authority, not invented title-derived text or another retrieval engine.
  if (broad) {
    type Unit = { unitType: "page" | "slide" | "text"; unitNumber: number; chunkIndex: number };
    const unitKey = (documentId: string, unit: Unit) => `${documentId}:${unit.unitType}:${unit.unitNumber}`;
    const represented = new Set([...hits.keys()].map((ref) => {
      const unit = parseSourceReference(ref);
      return unitKey(unit.documentId, unit);
    }));
    // Only read one indexed chunk reference per unit, with a bounded result per document.
    const distinctUnits = db.prepare(`SELECT unit_type AS unitType, unit_number AS unitNumber, MIN(chunk_index) AS chunkIndex FROM di_chunks WHERE course_id=? AND document_id=? AND trim(content)!='' GROUP BY unit_type,unit_number ORDER BY unit_number,unit_type LIMIT ?`);
    const byDocument: Array<{ doc: typeof candidates[number]; units: Unit[] }> = [];
    const addUnit = (doc: typeof candidates[number], unit: Unit) => {
      add({ sourceRef: makeSourceReference({ documentId: doc.id, ...unit }), title: doc.title, excerpt: "" });
      represented.add(unitKey(doc.id, unit));
    };
    // Give previously unrepresented documents one slot before adding later units.
    for (const doc of candidates) {
      if (hits.size >= STUDIO_GROUNDING_CAPS.excerpts) break;
      const units = distinctUnits.all(courseId, doc.id, STUDIO_GROUNDING_CAPS.excerpts) as Unit[];
      if (!units.length) continue;
      if (!seen.has(doc.id)) addUnit(doc, units[0]);
      byDocument.push({ doc, units });
    }
    // Round robin across remaining distinct units, including documents already matched by FTS.
    const pending = byDocument.map(({ doc, units }) => ({ doc, units: units.filter((unit) => !represented.has(unitKey(doc.id, unit))) }));
    while (hits.size < STUDIO_GROUNDING_CAPS.excerpts && pending.some(({ units }) => units.length)) {
      for (const { doc, units } of pending) {
        if (hits.size >= STUDIO_GROUNDING_CAPS.excerpts) break;
        const unit = units.shift();
        if (unit) addUnit(doc, unit);
      }
    }
  }
  for (const hit of ranked) add(hit);
  // Retain the existing title-query fallback for targeted requests, but only add actual hits.
  if (!broad && hits.size < STUDIO_GROUNDING_CAPS.excerpts) {
    for (const doc of documents.slice(0, 4)) {
      if (doc.title !== focus) for (const hit of searchDocuments(db, courseId, doc.title, 6)) add(hit);
    }
  }

  const sources: StudioSource[] = [];
  for (const hit of [...hits.values()].slice(0, STUDIO_GROUNDING_CAPS.excerpts)) {
    const location = getDocumentLocation(db, hit.sourceRef, courseId);
    // Keep a literal substring of the indexed chunk, but center targeted excerpts
    // on the matching evidence instead of discarding it beyond the first 600 chars.
    // Never substitute a search snippet when its source cannot be resolved.
    if (!location) continue;
    const excerpt = exactExcerpt(location.content, broad ? "" : focus);
    if (!excerpt.trim()) continue;
    sources.push({
      ref: hit.sourceRef,
      documentId: location?.documentId ?? excerptDocumentId(hit.sourceRef),
      title: location?.title ?? hit.title,
      location: location ? `${location.unitType} ${location.unitNumber}` : "document",
      excerpt,
      sourcePage: location?.unitType === "page" ? location.unitNumber : null,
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

  // Budget entire JSON entries: slicing serialized JSON can cut a reference or produce invalid JSON.
  const courseSources = sources.map(({ ref, title, location, excerpt }) => ({ ref, title, location, excerpt }));
  const payload = { focus, courseSources, concepts: [...concepts], canvasKnowledge: [...canvas] };
  const serialize = () => JSON.stringify(payload, null, 2);
  while (serialize().length > STUDIO_GROUNDING_CAPS.packetChars) {
    if (payload.canvasKnowledge.length) payload.canvasKnowledge.pop();
    else if (payload.concepts.length) payload.concepts.pop();
    else if (payload.courseSources.length) payload.courseSources.pop();
    else break;
  }
  const exposed = new Set(payload.courseSources.map((source) => source.ref));
  return { focus, sources: sources.filter((source) => exposed.has(source.ref)), concepts: payload.concepts, canvas: payload.canvasKnowledge, packet: serialize() };
}

function exactExcerpt(content: string, focus: string): string {
  const cap = STUDIO_GROUNDING_CAPS.excerptChars;
  if (content.length <= cap) return content;
  const normalized = content.toLowerCase();
  const terms = focus.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const candidates = [focus.trim().toLowerCase(), ...[...new Set(terms)].filter((term) => term.length >= 3).sort((a, b) => b.length - a.length)];
  const match = candidates.find((term) => term.length > 0 && normalized.includes(term));
  const index = match ? normalized.indexOf(match) : 0;
  const start = Math.max(0, Math.min(index - 100, content.length - cap));
  return content.slice(start, start + cap);
}

function excerptDocumentId(ref: string): string {
  const match = ref.match(/^studyai:\/\/document\/([^/]+)\//);
  return match ? decodeURIComponent(match[1]) : "";
}
