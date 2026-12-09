import type { IncomingMessage, ServerResponse } from "node:http";
import { getStockImageFile, searchWikimediaCommons } from "./service.js";

export function createStockImageHandler(resolveAllowedOrigin: (req?: IncomingMessage | string) => string) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (!url.pathname.startsWith("/api/stock-images")) return false;
    const origin = resolveAllowedOrigin(req);
    const headers = { "content-type": "application/json", "access-control-allow-origin": origin, "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET,POST,OPTIONS" };
    const send = (status: number, value: unknown) => { res.writeHead(status, headers); res.end(JSON.stringify(value)); };
    if (req.method === "OPTIONS") { send(204, {}); return true; }
    if (req.method === "GET" && url.pathname.match(/^\/api\/stock-images\/assets\/[0-9a-f-]{36}\/file$/i)) {
      const id = url.pathname.split("/")[4];
      const file = await getStockImageFile(id);
      if (!file) { send(404, { error: "Stock image not found." }); return true; }
      res.writeHead(200, { "content-type": file.mimeType, "content-length": String(file.bytes.byteLength), "x-content-type-options": "nosniff", "cache-control": "private, max-age=3600", "access-control-allow-origin": origin });
      res.end(file.bytes);
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/stock-images/search") {
      let body = "";
      for await (const chunk of req) {
        body += chunk.toString();
        if (body.length > 4096) { send(413, { error: "Request body too large." }); return true; }
      }
      let parsed: unknown;
      try { parsed = JSON.parse(body || "{}"); } catch { send(400, { error: "Invalid JSON." }); return true; }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) { send(400, { error: "Invalid request." }); return true; }
      const input = parsed as Record<string, unknown>;
      const query = typeof input.query === "string" ? input.query.trim().slice(0, 120) : "";
      const limit = typeof input.limit === "number" && Number.isFinite(input.limit) ? Math.max(1, Math.min(5, Math.floor(input.limit))) : 3;
      if (!query) { send(400, { error: "query is required." }); return true; }
      try {
        const results = await searchWikimediaCommons(query, limit);
        send(200, { results: results.map(({ bytes, ...rest }) => rest) });
      } catch (error) {
        send(502, { error: error instanceof Error ? error.message : "Stock search failed." });
      }
      return true;
    }
    return false;
  };
}