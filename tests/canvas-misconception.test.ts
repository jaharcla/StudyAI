import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { emptyCanvasDocument, type ScientificObject } from "../src/canvas/model.js";
import { analyzePhysicsFreeBodyDiagram, FBD_ANALYZER_VERSION, PHYSICS_MISCONCEPTION_MAP } from "../src/canvas/physics.js";

const folder = mkdtempSync(join(tmpdir(), "studyai-misconception-"));
process.env.STUDYAI_DB = join(folder, "test.sqlite");
const { db } = await import("../server/db.js");
const { LearningService } = await import("../server/learning/service.js");
const { getRecommendations } = await import("../server/recommendations.js");

const normalForce: ScientificObject = {
  id: "fn-1", kind: "force", x: 100, y: 100, width: 10, height: 80,
  components: [80, 0, 0], units: "N", label: "F_N",
  geometry: { tail: { x: 100, y: 100 }, tip: { x: 180, y: 100 }, unitsPerCanvasUnit: 1 },
} as ScientificObject;

describe("normal-force misconception to targeted practice", () => {
  let learning: InstanceType<typeof LearningService>;
  let firstEvidenceId: string;

  beforeAll(() => {
    learning = new LearningService(db);
    db.prepare("INSERT INTO courses(id,title,code,color) VALUES(?,?,?,?)").run("course-1", "Course One", "C1", "#ef805c");
    db.prepare("INSERT INTO lessons(id,course_id,title) VALUES(?,?,?)").run("lesson-1", "course-1", "Lesson One");
  });

  afterAll(() => {
    db.close();
    rmSync(folder, { recursive: true, force: true });
  });

  const input = (revision: number) => ({
    courseId: "course-1", lessonId: "lesson-1", boardId: "board-1", revision,
    issueCode: "normal_not_perpendicular",
    concept: PHYSICS_MISCONCEPTION_MAP.normal_not_perpendicular.concept,
    message: "Normal force is not perpendicular to the surface.",
    objectIds: ["fn-1"], analyzerVersion: FBD_ANALYZER_VERSION,
    document: { ...emptyCanvasDocument(), objects: [normalForce] },
  });

  it("maps the deterministic analyzer issue to one teachable concept", () => {
    const analysis = analyzePhysicsFreeBodyDiagram({ objects: [normalForce] });
    const issue = analysis.issues.find((item) => item.code === "normal_not_perpendicular");
    expect(issue).toMatchObject({ severity: "error", targetId: "fn-1" });
    expect(PHYSICS_MISCONCEPTION_MAP.normal_not_perpendicular.concept).toBe("Normal force direction");
  });

  it("records one durable evidence row and drops mastery only once for an unfixed error", () => {
    const first = learning.recordCanvasMisconception(input(1));
    const second = learning.recordCanvasMisconception(input(1));
    expect(first.duplicate).toBe(false);
    firstEvidenceId = first.evidenceId;
    expect(second.duplicate).toBe(true);
    expect(second.evidenceId).toBe(first.evidenceId);
    expect(second.mastery).toBe(first.mastery);
    expect(first.mastery).toBeLessThan(0.5);

    const rows = db.prepare("SELECT id,checker_version,outcome_status,canvas_revision,details_json FROM learning_events WHERE course_id=?").all("course-1") as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: first.evidenceId, checker_version: FBD_ANALYZER_VERSION, outcome_status: "incorrect", canvas_revision: 1 });
    expect(JSON.parse(String(rows[0].details_json))).toMatchObject({ issueCode: "normal_not_perpendicular", objectIds: ["fn-1"], studentConfirmed: true, corrected: false, confidence: null });
  });

  it("lets the authoritative recommander target that exact concept next", () => {
    const recommendations = getRecommendations(db, "course-1", "lesson-1");
    const targeted = recommendations.find((item) => item.preparation.focus === "Normal force direction");
    expect(targeted?.concept).toBe("Normal force direction");
    expect(targeted?.title).toContain("Normal force direction");
    expect(["review", "practice", "canvas"]).toContain(targeted?.kind);
  });

  it("treats a different board revision as the same unfixed error, not new evidence", () => {
    const next = learning.recordCanvasMisconception(input(2));
    expect(next.duplicate).toBe(true);
    expect(next.evidenceId).toBe(firstEvidenceId);
    expect(db.prepare("SELECT COUNT(*) AS count FROM learning_events WHERE course_id=?").get("course-1")).toMatchObject({ count: 1 });
  });

  it("keeps the evidence id bounded when course, lesson and object ids are long", () => {
    const longCourse = "course-".padEnd(120, "x");
    const longLesson = "lesson-".padEnd(120, "y");
    db.prepare("INSERT INTO courses(id,title,code,color) VALUES(?,?,?,?)").run(longCourse, "Long course", "LONG", "#fff");
    db.prepare("INSERT INTO lessons(id,course_id,title) VALUES(?,?,?)").run(longLesson, longCourse, "Long lesson");
    const long = learning.recordCanvasMisconception({
      ...input(5),
      courseId: longCourse,
      lessonId: longLesson,
      objectIds: ["force-".padEnd(120, "z")],
    });
    expect(long.duplicate).toBe(false);
    expect(long.evidenceId.length).toBeLessThanOrEqual(200);
  });

  it("records a correction separately so mastery can recover from a fixed drawing", () => {
    const corrected = learning.recordCanvasMisconception({ ...input(3), corrected: true });
    expect(corrected.duplicate).toBe(false);
    expect(db.prepare("SELECT COUNT(*) AS count FROM learning_events WHERE course_id=?").get("course-1")).toMatchObject({ count: 2 });
    const rows = db.prepare("SELECT outcome_status,details_json,mastery_after FROM learning_events WHERE id=?").all(corrected.evidenceId) as Array<Record<string, unknown>>;
    expect(rows[0]).toMatchObject({ outcome_status: "correct" });
    expect(JSON.parse(String(rows[0].details_json))).toMatchObject({ corrected: true });
  });

  it("does not penalize a different error on a new board revision", () => {
    const friction = learning.recordCanvasMisconception({ ...input(4), issueCode: "friction_direction", concept: "Friction direction", message: "Friction points the wrong way." });
    expect(friction.duplicate).toBe(false);
  });
});
