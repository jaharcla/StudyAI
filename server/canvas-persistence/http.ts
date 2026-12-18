import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type Database from "better-sqlite3";
import { ZodError } from "zod";
import { ApplicationService } from "../application-service.js";
import { CanvasPersistenceInputError, saveCanvasDocument, saveCanvasSchema, type SaveCanvasInput } from "./service.js";

export function createCanvasPersistenceHandler(database: Database.Database, origin: string | ((request: IncomingMessage) => string), validateSave?: (value: SaveCanvasInput) => void, application?: ApplicationService) {
  return async (request: IncomingMessage, response: ServerResponse): Promise<boolean> => {
    const requestOrigin = typeof origin === "function" ? origin(request) : origin;
    if (request.method !== "POST" || new URL(request.url ?? "/", "http://localhost").pathname !== "/api/canvases") return false;
    const send = (status: number, value: unknown) => {
      response.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": requestOrigin, "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET,POST,DELETE,OPTIONS" });
      response.end(JSON.stringify(value));
    };
    try {
      const input = JSON.parse(await readBody(request));
      if (application) {
        const parsed = saveCanvasSchema.parse(input);
        const boardId = parsed.id ?? randomUUID();
        const result = application.execute({
          actionId: parsed.actionId,
          expectedRevision: parsed.expectedRevision,
          intent: parsed.intent ?? "canvas_save",
          source: parsed.source ?? "student",
          target: { boardId, courseId: parsed.courseId, lessonId: parsed.lessonId },
          payload: { document: parsed.document, name: parsed.name },
        });
        send(result.status, result.body);
        return true;
      }
      const result = saveCanvasDocument(database, input, validateSave);
      send(result.status, result.body);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) send(413, { error: error.message });
      else if (error instanceof ZodError || error instanceof CanvasPersistenceInputError || error instanceof SyntaxError) send(400, { error: error instanceof ZodError ? "Invalid canvas save." : error.message });
      else if (error && typeof error === "object" && "status" in error && typeof error.status === "number") send(error.status, { error: error instanceof Error ? error.message : "Canvas save rejected." });
      else send(500, { error: "Canvas save failed." });
    }
    return true;
  };
}

/** One HTTP entry point for validated, revision-aware, idempotent canvas actions. */
export function createCanvasActionHandler(application: ApplicationService, origin: string | ((request: IncomingMessage) => string)) {
  return async (request: IncomingMessage, response: ServerResponse): Promise<boolean> => {
    const requestOrigin = typeof origin === "function" ? origin(request) : origin;
    const url = new URL(request.url ?? "/", "http://localhost");
    const send = (status: number, value: unknown) => {
      response.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": requestOrigin, "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET,POST,OPTIONS" });
      response.end(JSON.stringify(value));
    };
    try {
      if (request.method === "OPTIONS" && url.pathname === "/api/canvas-actions") { send(204, {}); return true; }
      if (url.pathname !== "/api/canvas-actions") return false;
      if (request.method === "GET" && url.pathname === "/api/canvas-actions") {
        const boardId = url.searchParams.get("board") ?? "";
        if (!boardId) { send(400, { error: "board is required." }); return true; }
        send(200, { actions: application.history(boardId) });
        return true;
      }
      if (request.method !== "POST" || url.pathname !== "/api/canvas-actions") return false;
      const result = application.execute(JSON.parse(await readBody(request)));
      send(result.status, result.body);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) send(413, { error: error.message });
      else if (error instanceof ZodError || error instanceof CanvasPersistenceInputError || error instanceof SyntaxError) send(400, { error: "Invalid canvas action." });
      else send(500, { error: "Canvas action failed." });
    }
    return true;
  };
}

class PayloadTooLargeError extends Error {}

function readBody(request: IncomingMessage, limit = 20_000_000): Promise<string> {
  return new Promise((resolve, reject) => {
    let value = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      value += chunk;
      if (value.length > limit) reject(new PayloadTooLargeError("Canvas payload is too large."));
    });
    request.on("end", () => resolve(value));
    request.on("error", reject);
  });
}
