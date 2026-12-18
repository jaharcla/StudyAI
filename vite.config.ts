import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { getStudyAIConfig, LOOPBACK_HOST } from "./server/config.js";

const config = getStudyAIConfig();
const proxy = {
  "/api/copilotkit": { target: `http://${LOOPBACK_HOST}:${config.runtimePort}`, changeOrigin: true },
  "/api": { target: `http://${LOOPBACK_HOST}:${config.dataPort}`, changeOrigin: true },
};
export default defineConfig({
  plugins: [react()],
  // The document viewer is loaded from a lazy chunk; pre-bundle it so the first
  // Lecture click does not block on Vite's on-demand dependency optimization.
  // Lazy surfaces (documents, studio mind maps, chart tool) must not trigger
  // Vite's on-demand re-optimization on their first click in a fresh browser.
  optimizeDeps: { entries: ["index.html"], include: ["react-pdf", "@xyflow/react", "vega-embed", "openchemlib"] },
  server: { host: LOOPBACK_HOST, port: config.webPort, strictPort: true, proxy, watch: { ignored: ["**/data/**", "**/.worktrees/**"] } },
  preview: { host: LOOPBACK_HOST, port: config.webPort, strictPort: true, proxy },
  // Several suites spawn a real Data API child that takes ~11 s to boot on this
  // machine. Unbounded file parallelism makes those children boot simultaneously
  // and lose the race even with a 60 s readiness budget. Two workers keep the
  // suite fast while leaving enough CPU/RAM for each child to start deterministically.
  test: { environment: "node", include: ["tests/**/*.test.ts"], setupFiles: ["tests/setup/node-offscreen-canvas.ts"], maxWorkers: 2, minWorkers: 1, env: { CANVAS_RECOGNITION: "baseline", CANVAS_RECOGNITION_ALLOW_DOWNLOAD: "0" } },
});
