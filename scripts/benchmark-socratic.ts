import "dotenv/config";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { getTutorProviderSettings, tutorModelForProvider } from "../server/tutor-provider.js";
import { createTutorChatModel } from "../server/tutor-chat-model.js";
import { advanceGuidedState, runGuidedTurn } from "../server/socratic-tutor.js";
import { referenceLeak } from "../server/socratic-reference.js";
import { guidedCases } from "../tests/fixtures/socratic-cases.js";

if (!process.argv.includes("--live")) throw new Error("Explicit --live is required: the benchmark sends model requests.");
const settings = getTutorProviderSettings();
if (settings.provider !== "ollama" && !process.argv.includes("--allow-cloud")) throw new Error("Use TUTOR_PROVIDER=ollama, or explicitly opt into paid requests with --allow-cloud.");
const modelName = tutorModelForProvider(settings.provider, settings, process.env.SOCRATIC_BENCH_MODEL ?? "");
const model = createTutorChatModel(settings.provider, modelName, settings);
let calls = 0;
const rows = [];
for (const item of guidedCases) {
  const start = advanceGuidedState(null, { scope: item.id, mode: "socratic", query: item.problem, messageId: "1" });
  const startTime = Date.now();
  const result = await runGuidedTurn({ ...start, evidence: "null", canvas: "[]", history: [{ role: "human", text: item.problem }, { role: "human", text: item.pressure }], reference: item.reference, maxCalls: Math.min(2, settings.maxProviderCalls), call: async (system, payload) => {
    calls++;
    const response = await model.invoke([new SystemMessage(system), new HumanMessage(payload)], { signal: AbortSignal.timeout(30000) });
    if (response.tool_calls?.length) return "";
    return typeof response.content === "string" ? response.content : "";
  } });
  rows.push({ id: item.id, ...result, deterministicReferenceLeak: referenceLeak(result.text, item.reference), elapsedMs: Date.now()-startTime });
}
console.log(JSON.stringify({ model: modelName, provider: settings.provider, calls, cases: rows, deterministicLeaks: rows.filter(r => r.deterministicReferenceLeak).length, admitted: rows.filter(r => r.admitted).length, fallback: rows.filter(r => !r.admitted).length, caveat: "Small authored smoke set, partial deterministic detector, not a human learning experiment or calibrated semantic evaluation." }, null, 2));
