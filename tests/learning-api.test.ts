import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "node:http";
import Database from "better-sqlite3";
import { LearningService } from "../server/learning/service.js";
import { createLearningHandler } from "../server/learning/http.js";
import { getCourseProgress } from "../server/progress.js";
import { getRecommendations } from "../server/recommendations.js";
import { emptyCanvasDocument } from "../src/canvas/model.js";

const db = new Database(":memory:");
db.exec(`CREATE TABLE courses(id TEXT PRIMARY KEY,title TEXT,code TEXT,color TEXT);
CREATE TABLE lessons(id TEXT,course_id TEXT,title TEXT,PRIMARY KEY(course_id,id));
CREATE TABLE documents(id TEXT PRIMARY KEY,course_id TEXT,title TEXT,path TEXT);
CREATE TABLE document_chunks(id INTEGER PRIMARY KEY,document_id TEXT,course_id TEXT,page INTEGER,content TEXT);
CREATE TABLE di_documents(id TEXT PRIMARY KEY,course_id TEXT,title TEXT);
CREATE TABLE di_chunks(id INTEGER PRIMARY KEY,document_id TEXT,course_id TEXT,unit_type TEXT,unit_number INTEGER,content TEXT);
CREATE TABLE canvases(id TEXT PRIMARY KEY,course_id TEXT,lesson_id TEXT,name TEXT,document TEXT,revision INTEGER NOT NULL DEFAULT 0);
INSERT INTO courses VALUES('c','Course','','#000000'); INSERT INTO lessons VALUES('l','c','Lesson');
INSERT INTO documents VALUES('d','c','Source','source.txt');
INSERT INTO document_chunks(document_id,course_id,page,content) VALUES('d','c',2,'A cell contains DNA in its nucleus.');
INSERT INTO di_documents VALUES('di-d','c','Indexed source');
INSERT INTO di_chunks(document_id,course_id,unit_type,unit_number,content) VALUES('di-d','c','page',2,'A cell contains DNA in its nucleus.');`);
const service = new LearningService(db, () => new Date("2026-11-08T17:00:00.000Z"));
const server = createServer(async (req, res) => { if (!await createLearningHandler(service, "http://127.0.0.1:5173", db)(req, res)) { res.writeHead(404); res.end(); } });
let origin = "";
beforeAll(async () => { await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve)); const address = server.address(); if (address && typeof address !== "string") origin = `http://127.0.0.1:${address.port}`; });
afterAll(async () => { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); db.close(); });

describe("learning HTTP contract", () => {
  it("checks revision zero and records every deterministic issue present on the board", async () => {
    const document = emptyCanvasDocument();
    db.prepare("INSERT INTO canvases(id,course_id,lesson_id,name,document,revision) VALUES(?,?,?,?,?,?)")
      .run("empty-board", "c", "l", "Empty board", JSON.stringify(document), 0);
    const response = await fetch(`${origin}/api/study/canvas-check`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ courseId: "c", lessonId: "l", boardId: "empty-board", expectedRevision: 0 }),
    });
    expect(response.status, await response.clone().text()).toBe(200);
    const body = await response.json() as { issues: Array<{ code: string; status: string }> };
    expect(body.issues.map((issue) => issue.code)).toEqual(expect.arrayContaining(["missing_gravity", "missing_normal_force"]));
    expect(db.prepare("SELECT COUNT(*) AS count FROM learning_events WHERE canvas_id=? AND outcome_status='incorrect'").get("empty-board")).toMatchObject({ count: 2 });
    const correctedDocument = {
      ...document,
      objects: [
        { id: "normal", kind: "force", x: 0, y: 0, width: 10, height: 100, components: [0, 100, 0], units: "N", label: "F_N", geometry: { tail: { x: 0, y: 0 }, tip: { x: 0, y: -100 }, unitsPerCanvasUnit: 1 } },
        { id: "weight", kind: "force", x: 0, y: 0, width: 10, height: 100, components: [0, -100, 0], units: "N", label: "W", geometry: { tail: { x: 0, y: 0 }, tip: { x: 0, y: 100 }, unitsPerCanvasUnit: 1 } },
      ],
    };
    db.prepare("UPDATE canvases SET document=?,revision=1 WHERE id=?").run(JSON.stringify(correctedDocument), "empty-board");
    const recovered = await fetch(`${origin}/api/study/canvas-check`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ courseId: "c", lessonId: "l", boardId: "empty-board", expectedRevision: 1 }),
    });
    const recovery = await recovered.json() as { status: string; corrections: Array<{ code: string }> };
    expect(recovery.status).toBe("corrected");
    expect(recovery.corrections.map((issue) => issue.code)).toEqual(expect.arrayContaining(["missing_gravity", "missing_normal_force"]));
    expect(db.prepare("SELECT COUNT(*) AS count FROM learning_events WHERE canvas_id=? AND outcome_status='correct'").get("empty-board")).toMatchObject({ count: 2 });
    db.prepare("DELETE FROM learning_cards WHERE concept_id IN (SELECT concept_id FROM learning_events WHERE canvas_id=?)").run("empty-board");
    db.prepare("DELETE FROM learning_events WHERE canvas_id=?").run("empty-board");
  });

  it("supports ask, deterministic submission, explicit rating, and durable resume", async () => {
    const create = await fetch(`${origin}/api/study/questions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ courseId: "c", lessonId: "l", concept: "Cell biology", prompt: "Where is DNA located?", choices: [{ id: "a", text: "Nucleus" }, { id: "b", text: "Ribosome" }], correctChoice: "a", explanation: "The source states DNA is in the nucleus.", sourceDocumentId: "di-d", sourcePage: 2, sourceExcerpt: "A cell contains DNA in its nucleus.", reviewed: true }) });
    expect(create.status).toBe(201);
    const ask = await fetch(`${origin}/api/study/ask?course=c&lesson=l`);
    const question = await ask.json() as { presentationId: string; choices: unknown[] };
    expect(question.choices).toHaveLength(2);
    const submit = () => fetch(`${origin}/api/study/attempts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ presentationId: question.presentationId, idempotencyKey: "api-attempt", choiceId: "a" }) });
    const result = await (await submit()).json() as { correct: boolean; evidenceId: string; mastery: number };
    expect(result).toMatchObject({ correct: true, mastery: expect.any(Number) });
    expect(await (await submit()).json()).toMatchObject({ duplicate: true });
    const card = db.prepare("SELECT id FROM learning_cards").get() as { id: string };
    const rated = await fetch(`${origin}/api/study/reviews`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cardId: card.id, idempotencyKey: "api-review", rating: "Easy" }) });
    expect(rated.status).toBe(200);
    expect(await (await fetch(`${origin}/api/study/resume?course=c&lesson=l`)).json()).toMatchObject({ phase: "ready", dueCard: { card_id: card.id } });
    expect(db.prepare("SELECT count(*) total FROM grading_evidence WHERE accepted=1").get()).toMatchObject({ total: 1 });
  });

  it("registers, lists, and rates flashcards over HTTP", async () => {
    const create = await fetch(`${origin}/api/study/cards`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ courseId: "c", lessonId: "l", conceptId: "Water", front: "H2O?", back: "Water" }) });
    expect(create.status).toBe(201);
    const { cardId } = await create.json() as { cardId: string };
    const due = await (await fetch(`${origin}/api/study/cards?course=c&lesson=l`)).json() as Array<{ cardId: string; front: string; back: string }>;
    expect(due.some((card) => card.cardId === cardId && card.front === "H2O?" && card.back === "Water")).toBe(true);
    const review = () => fetch(`${origin}/api/study/card-reviews`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cardId, idempotencyKey: "api-card-review", rating: "Good" }) });
    expect((await review()).status).toBe(200);
    expect(await (await review()).json()).toMatchObject({ duplicate: true });
    expect(await (await fetch(`${origin}/api/study/cards?course=c`)).status).toBe(400);
  });

  it("returns a truthful, actionable next step when a lesson has no reviewed questions", async () => {
    db.prepare("INSERT INTO lessons(id,course_id,title) VALUES('l2','c','Grounded lesson')").run();
    db.prepare("INSERT INTO di_documents(id,course_id,title) VALUES('di-e','c','A real lesson source')").run();
    db.prepare("INSERT INTO di_chunks(document_id,course_id,unit_type,unit_number,content) VALUES('di-e','c','page',7,'Planck set h = 6.626 x 10^-34 J s in his quantum hypothesis.')").run();
    const ask = await fetch(`${origin}/api/study/ask?course=c&lesson=l2`);
    expect(ask.status).toBe(200);
    const body = await ask.json() as { status: string; reason: string; nextAction: { label: string }; suggestedSource: { title: string; excerpt: string } | null };
    expect(body.status).toBe("no-reviewed-questions");
    expect(body.reason.length).toBeGreaterThan(20);
    expect(body.nextAction.label).toMatch(/question/i);
    expect(body.suggestedSource?.title).toBeTruthy();
    const chunkTexts = [...db.prepare("SELECT content FROM document_chunks").all(), ...db.prepare("SELECT content FROM di_chunks").all()] as Array<{ content: string }>;
    expect(chunkTexts.some((chunk) => chunk.content.includes(body.suggestedSource!.excerpt))).toBe(true);
    const sources = await (await fetch(`${origin}/api/study/sources?course=c&lesson=l2`)).json() as { sources: Array<{ documentId: string; title: string }> };
    expect(sources.sources.some((source) => source.documentId === "di-e" && source.title === "A real lesson source")).toBe(true);
    expect(sources.sources.some((source) => source.documentId === "di-d")).toBe(true);
  });

  it("never returns raw Zod JSON for an invalid authoring request", async () => {
    const response = await fetch(`${origin}/api/study/questions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ courseId: "c", lessonId: "l", concept: "Cell biology", prompt: "Where is DNA?", choices: [{ id: "a", text: "Nucleus" }, { id: "b", text: "Ribosome" }], correctChoice: "a", explanation: "The source states DNA is in the nucleus.", sourceDocumentId: "", sourceExcerpt: "A cell contains DNA in its nucleus.", reviewed: true }) });
    expect(response.status).toBe(400);
    const body = await response.json() as { error: string };
    expect(body.error).toContain("Source document");
    expect(body.error).not.toMatch(/sourceDocumentId|path|Zod|\{|\}/);
  });

  it("closes answer, grading, FSRS, mastery, progress and Coach on a di-backed lesson", async () => {
    const create = await fetch(`${origin}/api/study/questions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ courseId: "c", lessonId: "l2", concept: "Quantum constants", prompt: "What value did Planck set for h?", choices: [{ id: "a", text: "6.626e-34 J s" }, { id: "b", text: "9.8 m/s^2" }], correctChoice: "a", explanation: "The cited page states Planck's constant.", sourceDocumentId: "di-e", sourcePage: 7, sourceExcerpt: "Planck set h = 6.626 x 10^-34 J s in his quantum hypothesis.", reviewed: true }) });
    expect(create.status).toBe(201);
    const presented = await (await fetch(`${origin}/api/study/ask?course=c&lesson=l2`)).json() as { presentationId: string; source: { title: string } };
    expect(presented.source.title).toBe("A real lesson source");
    const attempt = await (await fetch(`${origin}/api/study/attempts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ presentationId: presented.presentationId, idempotencyKey: "loop-attempt", choiceId: "a" }) })).json() as { correct: boolean; mastery: number };
    expect(attempt).toMatchObject({ correct: true, mastery: expect.any(Number) });
    const card = db.prepare("SELECT c.id FROM learning_cards c JOIN learning_concepts k ON k.id=c.concept_id WHERE k.name='Quantum constants'").get() as { id: string };
    const rating = await (await fetch(`${origin}/api/study/reviews`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cardId: card.id, idempotencyKey: "loop-review", rating: "Good" }) })).json() as { rating: string };
    expect(rating.rating).toBe("Good");
    const progress = getCourseProgress(db, "c");
    expect(progress.totalAttempts).toBeGreaterThan(0);
    expect(progress.lessons.some((lesson) => lesson.id === "l2" && lesson.attempts >= 1 && lesson.mastery > 0)).toBe(true);
    const coach = getRecommendations(db, "c", "l2");
    expect(coach.length).toBeGreaterThan(0);
    expect(coach[0].source?.title).toBe("A real lesson source");
  });
});
