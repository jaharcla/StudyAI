import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { emptyCanvasDocument } from "../src/canvas/model.js";

const folder = mkdtempSync(join(tmpdir(), "studyai-actions-"));
process.env.STUDYAI_DB = join(folder, "test.sqlite");
const { db } = await import("../server/db.js");
const { ApplicationService } = await import("../server/application-service.js");

describe("one-owner revision-aware action boundary", () => {
  let application: InstanceType<typeof ApplicationService>;

  beforeAll(() => {
    application = new ApplicationService(db);
    db.prepare("INSERT INTO courses(id,title,code,color) VALUES(?,?,?,?)").run("course-1", "Course One", "C1", "#ef805c");
    db.prepare("INSERT INTO lessons(id,course_id,title) VALUES(?,?,?)").run("lesson-1", "course-1", "Lesson One");
  });

  afterAll(() => {
    db.close();
    rmSync(folder, { recursive: true, force: true });
  });

  const action = (overrides: Record<string, unknown> = {}) => ({
    actionId: "tutor-proposal-1",
    expectedRevision: 0,
    intent: "tutor_proposal",
    source: "tutor",
    target: { boardId: "board-1", courseId: "course-1", lessonId: "lesson-1" },
    payload: { document: emptyCanvasDocument(), name: "Board 1" },
    ...overrides,
  });

  it("executes a tutor proposal once, then replays the same action id without a second write", () => {
    const first = application.execute(action());
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ actionId: "tutor-proposal-1", replayed: false, intent: "tutor_proposal", source: "tutor", revision: 1 });

    const replay = application.execute(action());
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({ actionId: "tutor-proposal-1", replayed: true, revision: 1 });

    const board = db.prepare("SELECT revision FROM canvases WHERE id=?").get("board-1") as { revision: number };
    expect(board.revision).toBe(1);
    expect(application.history("board-1")).toEqual([{
      action_id: "tutor-proposal-1", intent: "tutor_proposal", source: "tutor",
      expected_revision: 0, result_revision: 1, status: 200,
    }]);
  });

  it("rejects a stale revision without recording an action or changing the board", () => {
    const stale = application.execute(action({ actionId: "stale-1" }));
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: "stale_revision", replayed: false });
    expect((db.prepare("SELECT revision FROM canvases WHERE id=?").get("board-1") as { revision: number }).revision).toBe(1);
    expect(application.history("board-1")).toHaveLength(1);
  });

  it("rejects reuse of an action id with a different payload without replaying the first action", () => {
    const changed = application.execute(action({ actionId: "tutor-proposal-1", payload: { document: emptyCanvasDocument(), name: "Different name" } }));
    expect(changed.status).toBe(409);
    expect(changed.body).toMatchObject({ code: "action_id_conflict", replayed: false });
    const board = db.prepare("SELECT name, revision FROM canvases WHERE id=?").get("board-1") as { name: string; revision: number };
    expect(board.name).toBe("Board 1");
    expect(board.revision).toBe(1);
  });

  it("rolls back the canvas write when the ledger insert fails", () => {
    // A real DB-level failure between the save and the ledger insert: the
    // board must not advance. A trigger is a stronger simulation than a stub
    // because it exercises SQLite's actual transaction rollback.
    db.exec(`CREATE TRIGGER canvas_actions_fail BEFORE INSERT ON canvas_actions
      BEGIN SELECT RAISE(ABORT, 'ledger unavailable'); END`);
    try {
      expect(() => application.execute(action({ actionId: "atomic-failure-1", target: { boardId: "board-atomic", courseId: "course-1", lessonId: "lesson-1" }, payload: { document: emptyCanvasDocument(), name: "Atomic board" } }))).toThrow(/ledger unavailable/);
      const board = db.prepare("SELECT revision FROM canvases WHERE id=?").get("board-atomic");
      expect(board).toBeUndefined();
    } finally {
      db.exec("DROP TRIGGER canvas_actions_fail");
    }
  });

  it("records student and analyzer actions through the same execution path", () => {
    const board2 = { boardId: "board-2", courseId: "course-1", lessonId: "lesson-1" };
    const student = application.execute({ expectedRevision: 0, intent: "canvas_save", source: "student", target: board2, payload: { document: emptyCanvasDocument(), name: "Board 2" } });
    expect(student.status).toBe(200);
    expect(student.body.replayed).toBe(false);
    expect(student.body.actionId).toMatch(/^canvas_save:board-2:0:/);
    const analyzer = application.execute({ actionId: "physics-fix-1", expectedRevision: 1, intent: "physics_correction", source: "analyzer", target: board2, payload: { document: emptyCanvasDocument() } });
    // Identical document is a no-op save; the action is still observable once.
    expect(analyzer.status).toBe(200);
    expect(application.history("board-2").map((row: { source: string }) => row.source)).toEqual(["student", "analyzer"]);
  });
});
