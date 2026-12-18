import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import { z } from "zod";
import { parseCanvasDocument } from "../src/canvas/model.js";
import { stableJson } from "../src/canvas/stable-json.js";
import { CanvasPersistenceInputError, canvasActionIntentSchema, canvasActionSourceSchema, saveCanvasDocument, type SaveCanvasInput, type SaveCanvasResult } from "./canvas-persistence/service.js";

/**
 * The one application boundary for canvas mutations. T tutors and analyzers may
 * propose an action, but only this service validates and executes it. The ledger
 * makes a repeated action idempotent and gives the action history one owner.
 */
export const actionSourceSchema = canvasActionSourceSchema;
export const actionIntentSchema = canvasActionIntentSchema;

export const canvasActionSchema = z.object({
  actionId: z.string().min(1).max(256).optional(),
  expectedRevision: z.number().int().min(0),
  intent: actionIntentSchema,
  source: actionSourceSchema,
  target: z.object({
    boardId: z.string().min(1).max(512),
    courseId: z.string().min(1).max(512),
    lessonId: z.string().min(1).max(512),
  }).strict(),
  payload: z.object({
    document: z.unknown(),
    name: z.string().trim().min(1).max(120).optional(),
  }).strict(),
}).strict();

export type CanvasAction = z.infer<typeof canvasActionSchema>;
export type CanvasActionSource = z.infer<typeof actionSourceSchema>;
export type CanvasActionIntent = z.infer<typeof actionIntentSchema>;
export type CanvasActionResult = {
  status: number;
  body: SaveCanvasResult["body"] & { actionId: string; replayed: boolean; intent: CanvasActionIntent; source: CanvasActionSource };
};

type ActionRow = {
  action_id: string;
  board_id: string;
  course_id: string;
  lesson_id: string;
  intent: string;
  source: string;
  expected_revision: number;
  result_revision: number;
  status: number;
  payload_hash?: string | null;
};

function payloadHash(action: CanvasAction, name: string): string {
  return createHash("sha256")
    .update(stableJson({ document: action.payload.document, name }))
    .digest("hex");
}

export function initializeCanvasActionLedger(database: Database.Database): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS canvas_actions (
      action_id TEXT PRIMARY KEY,
      board_id TEXT NOT NULL,
      course_id TEXT NOT NULL,
      lesson_id TEXT NOT NULL,
      intent TEXT NOT NULL,
      source TEXT NOT NULL,
      expected_revision INTEGER NOT NULL,
      result_revision INTEGER NOT NULL,
      status INTEGER NOT NULL,
      payload_hash TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f','now'))
    );
    CREATE INDEX IF NOT EXISTS canvas_actions_board_idx ON canvas_actions(board_id, created_at);
  `);
  const columns = database.pragma("table_info(canvas_actions)") as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "payload_hash")) database.exec("ALTER TABLE canvas_actions ADD COLUMN payload_hash TEXT");
}

function derivedActionId(action: CanvasAction): string {
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([action.target.boardId, action.expectedRevision, action.intent, action.source, stableJson(action.payload.document)]))
    .digest("hex")
    .slice(0, 32);
  return `${action.intent}:${action.target.boardId}:${action.expectedRevision}:${fingerprint}`;
}

export class ApplicationService {
  constructor(private readonly database: Database.Database, private readonly validateSave?: (input: SaveCanvasInput) => void) {
    initializeCanvasActionLedger(database);
  }

  execute(value: unknown): CanvasActionResult {
    const action = canvasActionSchema.parse(value);
    let document: ReturnType<typeof parseCanvasDocument>;
    try { document = parseCanvasDocument(action.payload.document); }
    catch (error) { throw new CanvasPersistenceInputError(error instanceof Error ? error.message : "Invalid canvas document."); }
    const actionId = action.actionId ?? derivedActionId(action);
    const { boardId, courseId, lessonId } = action.target;

    const prior = this.database.prepare("SELECT * FROM canvas_actions WHERE action_id=?").get(actionId) as ActionRow | undefined;
    if (prior) {
      if (prior.board_id !== boardId || prior.course_id !== courseId || prior.lesson_id !== lessonId || prior.intent !== action.intent || prior.source !== action.source) {
        return { status: 409, body: { error: "This action id belongs to a different action.", code: "action_id_conflict", actionId, replayed: false, intent: action.intent, source: action.source } };
      }
      const priorExisting = this.database.prepare("SELECT name FROM canvases WHERE id=?").get(boardId) as { name: string } | undefined;
      const replayName = action.payload.name ?? priorExisting?.name;
      if (prior.payload_hash != null && replayName && prior.payload_hash !== payloadHash(action, replayName)) {
        return { status: 409, body: { error: "This action id was used with a different payload.", code: "action_id_conflict", actionId, replayed: false, intent: action.intent, source: action.source } };
      }
      return {
        status: prior.status,
        body: { id: boardId, revision: prior.result_revision, actionId, replayed: true, intent: prior.intent as CanvasActionIntent, source: prior.source as CanvasActionSource },
      };
    }

    const write = this.database.transaction((): CanvasActionResult => {
      const current = this.database.prepare("SELECT name FROM canvases WHERE id=?").get(boardId) as { name: string } | undefined;
      const name = action.payload.name ?? current?.name;
      if (!name) return { status: 400, body: { error: "A board name is required.", code: "name_required", actionId, replayed: false, intent: action.intent, source: action.source } };

      const result = saveCanvasDocument(this.database, { id: boardId, courseId, lessonId, name, document, expectedRevision: action.expectedRevision }, this.validateSave);
      if (result.status === 200) {
        this.database.prepare(`INSERT INTO canvas_actions(action_id,board_id,course_id,lesson_id,intent,source,expected_revision,result_revision,status,payload_hash)
          VALUES(?,?,?,?,?,?,?,?,?,?)`)
          .run(actionId, boardId, courseId, lessonId, action.intent, action.source, action.expectedRevision, result.body.revision ?? action.expectedRevision, result.status, payloadHash(action, name));
      }
      return { status: result.status, body: { ...result.body, actionId, replayed: false, intent: action.intent, source: action.source } };
    });
    return write.immediate();
  }

  history(boardId: string): Array<Pick<ActionRow, "action_id" | "intent" | "source" | "expected_revision" | "result_revision" | "status">> {
    return this.database.prepare(`SELECT action_id,intent,source,expected_revision,result_revision,status FROM canvas_actions WHERE board_id=? ORDER BY created_at,action_id`).all(boardId) as Array<Pick<ActionRow, "action_id" | "intent" | "source" | "expected_revision" | "result_revision" | "status">>;
  }
}
