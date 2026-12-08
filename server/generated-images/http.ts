import type { IncomingMessage, ServerResponse } from "node:http";
import { generateImage, getGeneratedImageFile } from "./service.js";

export function createGeneratedImageHandler(resolveAllowedOrigin: (req?: IncomingMessage | string) => string) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (!url.pathname.startsWith("/api/generated-images")) return false;
    const origin = resolveAllowedOrigin(req);
    const headers = { "content-type": "application/json", "access-control-allow-origin": origin, "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET,POST,OPTIONS" };
    const send = (status: number, value: unknown) => { res.writeHead(status, headers); res.end(JSON.stringify(value)); };
    if (req.method === "OPTIONS") { send(204, {}); return true; }
    if (req.method === "GET" && url.pathname.match(/^\/api\/generated-images\/assets\/[0-9a-f-]{36}\/file$/i)) {
      const id = url.pathname.split("/")[4];
      const file = await getGeneratedImageFile(id);
      if (!file) { send(404, { error: "Generated image not found." }); return true; }
      res.writeHead(200, { "content-type": file.mimeType, "content-length": String(file.bytes.byteLength), "x-content-type-options": "nosniff", "cache-control": "private, max-age=3600", "access-control-allow-origin": origin });
      res.end(file.bytes);
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/generated-images/generate") {
      let body = "";
      for await (const chunk of req) {
        body += chunk.toString();
        if (body.length > 8192) { send(413, { error: "Request body too large." }); return true; }
      }
      let parsed: unknown;
      try { parsed = JSON.parse(body || "{}"); } catch { send(400, { error: "Invalid JSON." }); return true; }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) { send(400, { error: "Invalid request." }); return true; }
      const input = parsed as Record<string, unknown>;
      const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
      if (!prompt) { send(400, { error: "prompt is required." }); return true; }
      if (prompt.length > 2000) { send(400, { error: "prompt is too long." }); return true; }
      try {
        const result = await generateImage(prompt, { env: process.env });
        const { bytes, ...rest } = result;
        send(200, { asset: rest });
      } catch (error) {
        send(502, { error: error instanceof Error ? error.message : "Image generation failed." });
      }
      return true;
    }
    return false;
  };
}
