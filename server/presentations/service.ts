import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { z } from "zod";
import { findDeckTemplate } from "./templates";
import { compileSlideDeck, type LocalDeckGenerateRequest } from "./compile";
import { PresentationRendererUnavailable, type RenderedDeck } from "./renderer";
import { sanitizeCourseText } from "./sanitize";
import { validateDeckText, validateRenderedSlides } from "./validate";
import { decideRepair } from "./repair";
import { initializeStudioSchema } from "../studio/schema";
import { buildGroundingHybrid } from "../studio/grounding";
import { searchWikimediaCommons } from "../stock-images/service.js";
import { generateImage } from "../generated-images/service.js";
import { getSourceAssetFile, parseSourceReference } from "../document-intelligence/service.js";
import type { Grounding, StudioSource } from "../studio/contracts";
import type { SlideDeckComponent } from "../../src/artifacts/package";
import { sourceLabel } from "../../src/studio/api";

export const SlideDeckGenerateSchema = z.object({
  courseId: z.string().min(1).max(512),
  lessonId: z.string().min(1).max(512),
  notebookId: z.string().min(1).max(512).optional(),
  focus: z.string().trim().min(1).max(500).optional().default("Key concepts and mechanisms"),
  templateId: z.string().min(1).max(80).optional().default("general-en"),
  includeStockImages: z.boolean().optional().default(false),
  generatedImagePrompt: z.string().trim().max(2000).optional(),
}).strict();

export type ReviewedSlideDeckClaim = {
  claim: string;
  sourceRef: string;
  excerpt: string;
  relationship: "direct" | "interpretation" | "extension" | "unresolved-conflict";
  confidence?: number;
  evidenceReview?: { outcome: "matched-excerpt" | "needs-review"; reason: string };
};

export type ReviewedSlideDeckComponent = Omit<SlideDeckComponent, "claims" | "slides"> & {
  claims?: ReviewedSlideDeckClaim[];
  slides: Array<Omit<SlideDeckComponent["slides"][number], "claims"> & { claims: ReviewedSlideDeckClaim[] }>;
};

export type SlideDeckArtifact = {
  id: string;
  courseId: string;
  lessonId: string;
  kind: "slide_deck";
  title: string;
  content: ReviewedSlideDeckComponent;
  sourceRefs: string[];
  createdAt: string;
  collection: string;
  filePath: string;
  notice?: string;
};

export const DECK_RENDER_NOTICE = "Your deck's slides and citations are ready, but the .pptx couldn't be saved. Try building it again to export.";
export const DECK_DOWNLOAD_NOTICE = "This deck has no .pptx file. Build it again to export a downloadable copy.";

export type SlideDeckRenderVisual = import("./compile").DeckVisualImage;
export type SlideDeckRenderRequest = LocalDeckGenerateRequest;

export type SlideDeckDeps = {
  renderer: (request: SlideDeckRenderRequest) => Promise<RenderedDeck>;
  readDeckText: (path: string) => Promise<string>;
  ground?: (db: Database.Database, courseId: string, lessonId: string, focus: string, notebookId?: string) => Grounding | Promise<Grounding>;
  inspect?: (presentationId: string) => Promise<Array<Record<string, unknown>>>;
};

type Row = {
  id: string; course_id: string; lesson_id: string; kind: string; title: string;
  content: string; source_refs: string; created_at: string; collection: string; file_path: string;
};

function toArtifact(row: Row): SlideDeckArtifact {
  return {
    id: row.id,
    courseId: row.course_id,
    lessonId: row.lesson_id,
    kind: "slide_deck",
    title: row.title,
    content: JSON.parse(row.content) as ReviewedSlideDeckComponent,
    sourceRefs: JSON.parse(row.source_refs) as string[],
    createdAt: row.created_at,
    collection: row.collection,
    filePath: row.file_path,
  };
}

const FILE_LIKE = /\.[\w]{2,5}$|^[a-z]+\d*[-_][\w-]+$/i;

function humanSlideTitle(source: StudioSource, objective: string, used: Set<string>): string {
  const firstSentence = source.excerpt.trim().split(/[.!?]/, 1)[0]?.trim() ?? "";
  const claimText = firstSentence.split(/\s+/).filter(Boolean).slice(0, 12).join(" ");
  const base = claimText && !FILE_LIKE.test(claimText) ? claimText : objective;
  const stem = (base || "Course evidence").slice(0, 120);
  let title = stem;
  if (used.has(title)) title = `${stem.slice(0, 100)} · ${source.location}`.slice(0, 120);
  let suffix = 2;
  while (used.has(title)) title = `${stem.slice(0, 100)} · ${source.location} (${suffix++})`.slice(0, 120);
  used.add(title);
  return title;
}

function courseVisualAsset(source: StudioSource) {
  if (source.modality !== "visual" || !source.assetId) return undefined;
  const sourceAssetId = source.assetId;
  const pageOrSlide = source.sourcePage ?? Number(source.location.match(/(?:page|slide)\s+(\d+)/i)?.[1] ?? 0);
  if (!pageOrSlide) return undefined;
  const altText = source.excerpt.trim() || `Course visual from ${source.title}, ${source.location}`;
  return {
    assetId: `course-${sourceAssetId}`,
    source: "course" as const,
    provenance: {
      sourceRef: source.ref,
      pageOrSlide,
      retrievalMethod: "course-document-visual-retrieval",
      confidence: 0.7,
    },
    altText,
    caption: `${source.title} · ${source.location}`,
    rights: {
      licenseId: "course-material",
      usageScope: "private-course-study-artifact",
      attributionRequired: false,
      redistributionAllowed: false,
    },
    role: "evidence" as const,
    loadState: { status: "pending" as const, fallback: { placeholderKind: "course-source-visual" } },
    courseGrounding: {
      sourceRef: source.ref,
      pageOrSlide,
      retrievalMethod: "course-document-visual-retrieval",
      confidence: 0.7,
    },
    labels: ["Course source visual", "Image meaning not independently verified"],
  };
}

function buildComponent(grounding: Grounding, templateId: string, objective: string): ReviewedSlideDeckComponent {
  const refs: string[] = [];
  const retrieved = new Map<string, string>();
  for (const source of grounding.sources.slice(0, 5)) {
    refs.push(source.ref);
    retrieved.set(source.ref, source.excerpt);
  }
  const usedTitles = new Set<string>([grounding.focus]);
  const slides: ReviewedSlideDeckComponent["slides"] = [{ role: "title", title: grounding.focus, claims: [] }];
  for (const source of grounding.sources.slice(0, 5)) {
    const rawExcerpt = source.excerpt;
    const excerpt = sanitizeCourseText(rawExcerpt).slice(0, 3000);
    const claimText = excerpt.slice(0, 500);
    const retrievedChunk = retrieved.get(source.ref);
    const sanitizedChunk = retrievedChunk ? sanitizeCourseText(retrievedChunk).slice(0, 3000) : undefined;
    const sourceMatch = source.ref.trim().length > 0
      && retrieved.has(source.ref)
      && retrievedChunk !== undefined
      && retrievedChunk.length > 0
      && sanitizedChunk !== undefined
      && sanitizedChunk.includes(excerpt)
      && excerpt.length > 0;
    if (source.modality === "visual") {
      const visual = courseVisualAsset(source);
      slides.push({
        role: "mechanism",
        title: `Course visual · ${source.title} · ${source.location}`.slice(0, 120),
        claims: [],
        ...(visual ? { visualAssets: [visual] } : {}),
        notes: "Retrieved from course material. Inspect the cited source; image contents are not independently verified.",
      });
      continue;
    }
    slides.push({
      role: "mechanism",
      title: humanSlideTitle(source, objective, usedTitles),
      claims: [{
        claim: claimText,
        sourceRef: source.ref,
        excerpt,
        relationship: "direct",
        evidenceReview: sourceMatch
          ? { outcome: "matched-excerpt", reason: "Source excerpt matched · claim not semantically verified" }
          : { outcome: "needs-review", reason: "Direct claim failed excerpt containment against the retrieved chunk." },
      }],
      visualAssets: searchCuratedAssets(source.title + " " + excerpt, 1),
      notes: [source.title, source.location].filter(Boolean).join(" · "),
    });
  }
  if (slides.length < 2) slides.push({ role: "summary", title: "Review", claims: [], notes: "Recall the key idea in your own words." });
  return {
    id: `deck-${randomUUID()}`,
    kind: "slide_deck",
    sourceRefs: refs,
    claims: [],
    objective,
    templateId,
    language: "en",
    slides,
  };
}

export async function generateSlideDeck(db: Database.Database, rawInput: unknown, deps: SlideDeckDeps): Promise<SlideDeckArtifact> {
  initializeStudioSchema(db);
  const input = SlideDeckGenerateSchema.parse(rawInput);
  if (input.notebookId && !db.prepare("SELECT id FROM notebooks WHERE id=? AND course_id=?").get(input.notebookId, input.courseId)) {
    throw new Error("Notebook not found in this course.");
  }
  const grounding = await (deps.ground ?? buildGroundingHybrid)(db, input.courseId, input.lessonId, input.focus, input.notebookId);
  if (!grounding.sources.length && !grounding.concepts.length && !grounding.canvas.length) {
    throw new Error("No course sources, concepts or canvas knowledge are available for this lesson yet.");
  }

  const component = buildComponent(grounding, input.templateId, grounding.focus);
  let notice: string | undefined;
  const extraImages = new Map<string, { bytes: Buffer; mimeType: string }>();
  if (input.generatedImagePrompt) {
    try {
      const generated = await generateImage(input.generatedImagePrompt);
      const slide = component.slides.find((item) => item.claims.length > 0) ?? component.slides[0];
      slide.visualAssets = [...(slide.visualAssets ?? []), {
        assetId: generated.id, source: "generated", altText: `AI generated illustration: ${input.generatedImagePrompt.slice(0, 180)}`,
        caption: "AI-generated visual · not verified",
        provenance: { source: "generated", provider: "OmniRoute", model: generated.provenance.model, prompt: generated.provenance.prompt, egressPolicyId: generated.provenance.egressPolicy, generatedAt: generated.provenance.generatedAt },
        rights: { licenseId: "Provider terms apply", usageScope: "Study artifact illustration", attributionRequired: false, redistributionAllowed: false },
        role: "illustrative", loadState: { status: "pending" }, labels: ["Generated · not verified", "General label"],
      }];
      extraImages.set(generated.id, { bytes: generated.bytes, mimeType: generated.mimeType });
    } catch { notice = "The deck is ready, but the optional AI image could not be generated. Check the configured image model and try again."; }
  }
  if (input.includeStockImages) {
    try {
      const candidates = await searchWikimediaCommons(input.focus, 2);
      const targets = component.slides.filter((slide) => slide.claims.length > 0);
      candidates.forEach((image, index) => {
        const slide = targets[index];
        if (!slide) return;
        const assetId = image.id;
        const attributionText = `“${image.title}” · ${image.attributionText} · ${image.licenseId}`;
        extraImages.set(assetId, { bytes: image.bytes, mimeType: image.mimeType });
        slide.visualAssets = [...(slide.visualAssets ?? []), {
          assetId, source: "stock", altText: image.title, caption: attributionText,
          provenance: { source: "stock", provider: "Wikimedia Commons", licenseId: image.licenseId, attributionText, fetchUrl: image.descriptionUrl, licenseVerifiedAt: new Date().toISOString() },
          rights: { licenseId: image.licenseId, usageScope: "Study artifact illustration", attributionRequired: true, redistributionAllowed: true },
          role: "illustrative", loadState: { status: "pending" }, labels: ["General label"],
        }];
      });
    } catch { notice = notice ?? "The deck is ready, but licensed stock images could not be retrieved."; }
  }
  const renderVisuals: SlideDeckRenderVisual[] = [];
  for (const [slideIndex, slide] of component.slides.entries()) {
    for (const asset of (slide.visualAssets ?? []).slice(0, 2)) {
      let file = extraImages.get(asset.assetId);
      if (!file && asset.source === "course" && asset.courseGrounding?.sourceRef) {
        try {
          const ref = parseSourceReference(asset.courseGrounding.sourceRef);
          if (ref.assetId) {
            const courseAsset = await getSourceAssetFile(db, input.courseId, ref.assetId);
            if (courseAsset) file = { bytes: courseAsset.bytes, mimeType: courseAsset.mimeType };
          }
        } catch { /* keep the web viewer fallback if a source visual is unavailable */ }
      }
      if (file && file.bytes.byteLength <= 5 * 1024 * 1024) {
        const provenance = asset.provenance as { attributionText?: string };
        renderVisuals.push({ slideNumber: slideIndex + 1, bytes: file.bytes, mimeType: file.mimeType, altText: asset.altText, ...(provenance.attributionText ? { attributionText: provenance.attributionText } : asset.source === "stock" ? { attributionText: asset.caption ?? "Wikimedia Commons source" } : asset.source === "generated" ? { attributionText: "AI generated · not verified" } : {}) });
      }
    }
  }
  const template = findDeckTemplate(component.templateId);
  let request: SlideDeckRenderRequest = { ...compileSlideDeck(component, template), visualAssets: renderVisuals };
  let rendered: RenderedDeck | undefined;
  try {
    for (let generation = 1; generation <= 2; generation++) {
      rendered = await deps.renderer(request);
      const text = await deps.readDeckText(rendered.pptxPath);
      const retrieved = new Map(component.slides.flatMap((slide) => (slide.claims ?? []).map((claim) => [claim.sourceRef, claim.excerpt] as const)));
      const labels = new Map(component.sourceRefs.map((ref) => [sourceLabel(ref), ref] as const));
      const report = validateDeckText(text, component, retrieved, labels);
      if (deps.inspect) {
        const renderedSlides = await deps.inspect(rendered.presentationId);
        report.problems.push(...validateRenderedSlides(renderedSlides).problems);
        report.ok = report.problems.length === 0;
      }
      const decision = decideRepair(report, generation);
      if (report.ok) break;
      if (!decision.needsRepair) throw new Error("Deck validation failed after repair.");
      request = {
        ...request,
        content: decision.report.problems.map((item) => `${item.validator}: ${item.requestedCorrection}`).join("\n"),
      };
    }
  } catch (error) {
    const missing = error instanceof PresentationRendererUnavailable
      || error instanceof Error && /fetch failed|ECONNREFUSED|network/i.test(error.message);
    if (!missing) throw error;
    notice = notice ? `${notice} ${DECK_RENDER_NOTICE}` : DECK_RENDER_NOTICE;
    rendered = undefined;
  }

  const id = randomUUID();
  db.prepare(`INSERT INTO studio_artifacts (id, course_id, lesson_id, kind, title, content, source_refs, created_at, collection, file_path)
    VALUES (?, ?, ?, 'slide_deck', ?, ?, ?, CURRENT_TIMESTAMP, ?, ?)`)
    .run(id, input.courseId, input.lessonId, component.objective.slice(0, 200), JSON.stringify(component), JSON.stringify(component.sourceRefs), "", rendered?.pptxPath ?? "");
  const row = db.prepare("SELECT * FROM studio_artifacts WHERE id = ?").get(id) as Row;
  return notice ? { ...toArtifact(row), notice } : toArtifact(row);
}

export function listSlideDecks(db: Database.Database, courseId: string): SlideDeckArtifact[] {
  initializeStudioSchema(db);
  const rows = db.prepare("SELECT * FROM studio_artifacts WHERE course_id = ? AND kind = 'slide_deck' ORDER BY created_at DESC").all(courseId) as Row[];
  return rows.map(toArtifact);
}

export function getSlideDeck(db: Database.Database, id: string, courseId: string): SlideDeckArtifact | undefined {
  const row = db.prepare("SELECT * FROM studio_artifacts WHERE id = ? AND course_id = ? AND kind = 'slide_deck'").get(id, courseId) as Row | undefined;
  return row ? toArtifact(row) : undefined;
}
