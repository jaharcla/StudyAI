import "dotenv/config";
import { execFileSync } from "node:child_process";
import concurrently from "concurrently";
import { getStudyAIConfig, LOOPBACK_HOST } from "../server/config.js";

const config = getStudyAIConfig();
const ports = { WEB_PORT: config.webPort, RUNTIME_PORT: config.runtimePort, DATA_PORT: config.dataPort, AGENT_PORT: config.agentPort };
if (new Set(Object.values(ports)).size !== 4) throw new Error("Service ports must be distinct");
for (const [key, value] of Object.entries(ports)) process.env[key] = String(value);
process.env.LANGGRAPH_DEPLOYMENT_URL ??= config.langgraphDeploymentUrl;

const proxyRaw = process.env.STUDYAI_HTTP_PROXY?.trim();
if (proxyRaw && process.env.CODESPACES === "true") {
  execFileSync("bash", [new URL("./ensure-codespace-tailscale-proxy.sh", import.meta.url).pathname], { stdio: "inherit" });
}
if (proxyRaw) {
  let proxyUrl: URL;
  try {
    proxyUrl = new URL(proxyRaw);
  } catch {
    throw new Error("STUDYAI_HTTP_PROXY must be a valid http loopback URL");
  }
  if (proxyUrl.protocol !== "http:") throw new Error("STUDYAI_HTTP_PROXY must use http:");
  const host = proxyUrl.hostname;
  if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1" && host !== "[::1]") {
    throw new Error("STUDYAI_HTTP_PROXY must point at a loopback host");
  }
  process.env.HTTP_PROXY = proxyRaw;
  process.env.HTTPS_PROXY = proxyRaw;
  const noProxy = ["localhost", "127.0.0.1", "::1"];
  const existing = process.env.NO_PROXY ? process.env.NO_PROXY.split(",").map((s) => s.trim()).filter(Boolean) : [];
  process.env.NO_PROXY = [...new Set([...existing, ...noProxy])].join(",");
  process.env.no_proxy = process.env.NO_PROXY;

  const [major, minor] = process.versions.node.split(".").map(Number);
  const supportsFlag = (major === 22 && minor >= 21) || (major === 24 && minor >= 5) || major > 24;
  if (!supportsFlag) {
    throw new Error(`STUDYAI_HTTP_PROXY requires Node >=22.21 or >=24.5 (current ${process.versions.node})`);
  }
  process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS, "--use-env-proxy"].filter(Boolean).join(" ");
}

const { result } = concurrently([
  { name: "agent", command: `langgraphjs dev --host ${LOOPBACK_HOST} --port ${config.agentPort} --no-browser --no-reload` },
  { name: "runtime", command: "tsx server/runtime.ts" },
  { name: "data", command: "tsx server/api.ts" },
  { name: "web", command: `tsx scripts/wait-for-services.ts && ${process.env.STUDYAI_E2E_PRODUCTION === "1" ? `vite preview --host ${LOOPBACK_HOST}` : `vite --host ${LOOPBACK_HOST}`}` },
], { killOthersOn: ["failure", "success"] });
await result.catch(() => { process.exitCode = 1; });
