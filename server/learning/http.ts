import type { IncomingMessage, ServerResponse } from "node:http";
import type Database from "better-sqlite3";
import { z, ZodError } from "zod";
import { analyzePhysicsFreeBodyDiagram, FBD_ANALYZER_VERSION, PHYSICS_MISCONCEPTION_MAP, type PhysicsIssueCode } from "../../src/canvas/physics.js";
import { parseCanvasDocument } from "../../src/canvas/model.js";
import { CardInputSchema, PracticeAnswerSchema, RateCardSchema, ReviewedQuestionSchema } from "./contracts.js";
import { LearningService } from "./service.js";

const CanvasCheckSchema = z.object({
  courseId: z.string().min(1).max(512),
  lessonId: z.string().min(1).max(512),
  boardId: z.string().min(1).max(512),
  expectedRevision: z.number().int().nonnegative(),
  surfaceAngleDeg: z.number().min(-180).max(180).optional(),
}).strict();

const FIELD_LABELS: Record<string, string> = {
  courseId: "Course", lessonId: "Lesson", concept: "Concept", prompt: "Prompt",
  choices: "Choices", correctChoice: "Correct choice", explanation: "Explanation",
  sourceDocumentId: "Source document", sourcePage: "Source page", sourceExcerpt: "Source excerpt",
  cardId: "Card", choiceId: "Answer", rating: "Rating", front: "Front text", back: "Back text",
  artifactId: "Practice test", questionIndex: "Question", idempotencyKey: "",
};

/** Student-facing validation copy. Never return Zod paths, codes or internal field names. */
function validationMessage(error: ZodError): string {
  const labels = [...new Set(error.issues.map((issue) => FIELD_LABELS[String(issue.path[0] ?? "")]).filter((label): label is string => Boolean(label)))];
  return labels.length ? `Check ${labels.join(", ")} and try again.` : "Check the form and try again.";
}

export function createLearningHandler(service: LearningService, origin: string | ((req: IncomingMessage) => string) = "http://127.0.0.1:5173", database?: Database.Database) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const requestOrigin = typeof origin === "function" ? origin(req) : origin;
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const send = (status: number, value: unknown) => { res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": requestOrigin, "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET,POST,OPTIONS" }); res.end(JSON.stringify(value)); };
    if (req.method === "OPTIONS") { send(204, {}); return true; }
    try {
      if (req.method === "GET" && url.pathname === "/api/study/ask") {
        const course = url.searchParams.get("course") ?? "", lesson = url.searchParams.get("lesson") ?? "";
        if (!course || !lesson) { send(400, { error: "course and lesson are required." }); return true; }
        const question = service.ask(course, lesson, url.searchParams.get("concept") ?? "");
        if (question) { send(200, question); return true; }
        const suggestedSource = service.sources(course)[0] ?? null;
        send(200, {
          status: "no-reviewed-questions",
          reason: "No reviewed questions for this lesson yet. Start from an excerpt of your course material, then answer and rate it to build mastery.",
          nextAction: { kind: "author-question", label: "Create a question from course text" },
          suggestedSource,
        });
        return true;
      }
      if (req.method === "GET" && url.pathname === "/api/study/sources") {
        const course = url.searchParams.get("course") ?? "", lesson = url.searchParams.get("lesson") ?? "";
        if (!course || !lesson) { send(400, { error: "course and lesson are required." }); return true; }
        send(200, { sources: service.sources(course) });
        return true;
      }
      if (req.method === "GET" && url.pathname === "/api/study/resume") {
        const course = url.searchParams.get("course") ?? "", lesson = url.searchParams.get("lesson") ?? "";
        if (!course || !lesson) { send(400, { error: "course and lesson are required." }); return true; }
        send(200, service.resume(course, lesson));
        return true;
      }
      if (req.method === "POST" && url.pathname === "/api/study/cards") {
        send(201, service.registerCard(CardInputSchema.parse(JSON.parse(await readBody(req)))));
        return true;
      }
      if (req.method === "GET" && url.pathname === "/api/study/cards") {
        const course = url.searchParams.get("course") ?? "", lesson = url.searchParams.get("lesson") ?? "";
        if (!course || !lesson) { send(400, { error: "course and lesson are required." }); return true; }
        send(200, service.dueCards(course, lesson));
        return true;
      }
      if (req.method === "POST" && url.pathname === "/api/study/card-reviews") {
        send(200, service.rateCard(RateCardSchema.parse(JSON.parse(await readBody(req)))));
        return true;
      }
      if (req.method === "POST" && url.pathname === "/api/study/questions") {
        const input = ReviewedQuestionSchema.parse(JSON.parse(await readBody(req)));
        const { reviewed: _reviewed, ...draft } = input;
        send(201, service.addReviewedQuestion(draft));
        return true;
      }
      if (req.method === "POST" && url.pathname === "/api/study/attempts") {
        send(200, service.submit(JSON.parse(await readBody(req))));
        return true;
      }
      if (req.method === "POST" && url.pathname === "/api/study/reviews") {
        send(200, service.rate(JSON.parse(await readBody(req))));
        return true;
      }
      if (req.method === "POST" && url.pathname === "/api/study/practice-answer") {
        send(200, service.recordPracticeAnswer(PracticeAnswerSchema.parse(JSON.parse(await readBody(req)))));
        return true;
      }
      if (req.method === "POST" && url.pathname === "/api/study/canvas-check" && database) {
        const input = CanvasCheckSchema.parse(JSON.parse(await readBody(req)));
        const row = database.prepare("SELECT document,revision FROM canvases WHERE id=? AND course_id=? AND lesson_id=?")
          .get(input.boardId, input.courseId, input.lessonId) as { document: string; revision: number } | undefined;
        if (!row) { send(404, { error: "This board is not available." }); return true; }
        if (row.revision !== input.expectedRevision) {
          send(409, { error: "The board changed. Check the current diagram.", currentRevision: row.revision });
          return true;
        }
        const document = parseCanvasDocument(typeof row.document === "string" ? JSON.parse(row.document) : row.document);
        const analysis = analyzePhysicsFreeBodyDiagram({ objects: document.objects, surfaceAngleDeg: input.surfaceAngleDeg });
        const issues = analysis.issues.filter((item) => item.severity === "error").flatMap((issue) => {
          const mapping = PHYSICS_MISCONCEPTION_MAP[issue.code];
          if (!mapping || mapping.severity !== "error") return [];
          const result = service.recordCanvasMisconception({
            courseId: input.courseId, lessonId: input.lessonId, boardId: input.boardId,
            revision: input.expectedRevision, issueCode: issue.code, concept: mapping.concept,
            message: issue.message, objectIds: issue.targetId ? [issue.targetId] : [],
            analyzerVersion: FBD_ANALYZER_VERSION, document,
          });
          return [{
            code: issue.code, concept: mapping.concept, feedback: mapping.feedback,
            nextPractice: `Practice ${mapping.concept}`, duplicate: result.duplicate, evidenceId: result.evidenceId,
          }];
        });
        const currentCodes = new Set(issues.map((issue) => issue.code));
        const priorErrors = database.prepare(`SELECT id,details_json FROM learning_events
          WHERE course_id=? AND lesson_id=? AND canvas_id=? AND checker_id='physics-fbd' AND outcome_status='incorrect'`)
          .all(input.courseId, input.lessonId, input.boardId) as Array<{ id: string; details_json: string | null }>;
        const corrections: Array<{ code: PhysicsIssueCode; concept: string; feedback: string }> = [];
        for (const prior of priorErrors) {
          if (!prior.details_json) continue;
          let details: { issueCode?: unknown; objectIds?: unknown };
          try { details = JSON.parse(prior.details_json) as typeof details; } catch { continue; }
          const code = details.issueCode;
          if (typeof code !== "string" || currentCodes.has(code as PhysicsIssueCode) || !(code in PHYSICS_MISCONCEPTION_MAP)) continue;
          const correctedId = `${prior.id}:corrected`;
          if (database.prepare("SELECT 1 FROM learning_events WHERE id=?").get(correctedId)) continue;
          const mapping = PHYSICS_MISCONCEPTION_MAP[code as PhysicsIssueCode];
          const objectIds = Array.isArray(details.objectIds) ? details.objectIds.filter((id): id is string => typeof id === "string") : [];
          service.recordCanvasMisconception({
            courseId: input.courseId, lessonId: input.lessonId, boardId: input.boardId,
            revision: input.expectedRevision, issueCode: code, concept: mapping.concept,
            message: `The previous ${mapping.concept} issue is no longer present on this checked revision.`,
            objectIds, analyzerVersion: FBD_ANALYZER_VERSION, document, corrected: true,
          });
          corrections.push({ code: code as PhysicsIssueCode, concept: mapping.concept, feedback: `Fixed: ${mapping.feedback}` });
        }
        if (!issues.length && corrections.length) {
          send(200, { status: "corrected", duplicate: false, issues: [], corrections, feedback: corrections.map((item) => item.feedback).join(" ") });
          return true;
        }
        if (!issues.length) {
          send(200, { status: "no_validated_misconception", feedback: "No checked physics error was found on this board revision. Nothing was changed in your mastery.", issues: [], corrections: [] });
          return true;
        }
        const duplicate = issues.every((issue) => issue.duplicate);
        send(200, {
          status: duplicate ? "duplicate" : "recorded", duplicate,
          issueCount: issues.length, issues,
          concept: issues.map((issue) => issue.concept).join(" · "),
          feedback: [...issues.map((issue) => issue.feedback), ...corrections.map((issue) => issue.feedback)].join(" "),
          nextPractice: issues.map((issue) => issue.nextPractice).join(" · "),
          corrections,
          revision: input.expectedRevision,
        });
        return true;
      }
      return false;
    } catch (error) {
      if (error instanceof ZodError) { send(400, { error: validationMessage(error) }); return true; }
      if (error instanceof SyntaxError) { send(400, { error: "The request could not be read. Try again." }); return true; }
      if (error instanceof Error && error.message.includes("UNIQUE constraint failed")) { send(409, { error: "That item is already saved. Try a different prompt or name." }); return true; }
      send(409, { error: error instanceof Error ? error.message : "Invalid request" });
      return true;
    }
  };
}

function readBody(req: IncomingMessage, limit = 50_000) {
  return new Promise<string>((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => { body += chunk; if (body.length > limit) reject(new Error("Payload too large.")); });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}
