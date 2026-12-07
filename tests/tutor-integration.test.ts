import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import { makeMolecule } from "../src/canvas/model";
import { pdfFixture } from "./fixtures/document-intelligence.js";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), bindTools: vi.fn(), ollamaOptions: [] as unknown[], groqInvoke: vi.fn(), groqBindTools: vi.fn(), groqBindToolOptions: [] as unknown[], groqOptions: [] as unknown[] }));
vi.mock("@langchain/ollama", () => ({ ChatOllama: class {
  invoke = mocks.invoke;
  constructor(options: unknown) { mocks.ollamaOptions.push(options); }
  bindTools(tools: unknown[]) { mocks.bindTools(tools); return this; }
} }));
vi.mock("@langchain/groq", () => ({ ChatGroq: class {
  invoke = mocks.groqInvoke;
  constructor(options: unknown) { mocks.groqOptions.push(options); }
  bindTools(tools: unknown[], options?: unknown) { mocks.groqBindTools(tools); mocks.groqBindToolOptions.push(options); return this; }
} }));
const folder = mkdtempSync(join(tmpdir(), "studyai-tutor-"));
const originalStudyAiDb = process.env.STUDYAI_DB;
const originalTutorProvider = process.env.TUTOR_PROVIDER;
const originalGroqApiKey = process.env.GROQ_API_KEY;
const originalGoogleFactCheckApiKey = process.env.GOOGLE_FACT_CHECK_API_KEY;
const originalGroqRetries = process.env.TUTOR_GROQ_RETRIES;
const originalMaxProviderCalls = process.env.TUTOR_MAX_PROVIDER_CALLS;
const originalMaxGroqCost = process.env.TUTOR_MAX_GROQ_COST_USD;
const originalContextBudget = process.env.TUTOR_CONTEXT_BUDGET;
const originalCompletionTokens = process.env.TUTOR_MAX_COMPLETION_TOKENS;
const originalGroqInputRate = process.env.TUTOR_GROQ_INPUT_USD_PER_1M;
const originalGroqOutputRate = process.env.TUTOR_GROQ_OUTPUT_USD_PER_1M;
const originalDiagnostics = process.env.AI_DIAGNOSTICS;
const originalExternalMcpTools = process.env.STUDYAI_EXTERNAL_MCP_TOOLS;
const originalMaxToolCalls = process.env.TUTOR_MAX_TOOL_CALLS_PER_TURN;
const originalOmnirouteBaseUrl = process.env.OMNIROUTE_BASE_URL;
const originalOmnirouteApiKey = process.env.OMNIROUTE_API_KEY;
const originalOmnirouteModel = process.env.OMNIROUTE_MODEL;
const originalCanvasOmnirouteModel = process.env.CANVAS_OMNIROUTE_MODEL;
process.env.STUDYAI_DB = join(folder, "test.sqlite");
process.env.TUTOR_PROVIDER = "ollama";
process.env.GROQ_API_KEY = "";
process.env.TUTOR_GROQ_RETRIES = "0";
process.env.TUTOR_CONTEXT_BUDGET = "16384";
process.env.TUTOR_MAX_COMPLETION_TOKENS = "2048";
const { db } = await import("../server/db");
for (const [id, title] of [["chem-120", "Chemistry test course"], ["biol-130", "Biology test course"]]) {
  db.prepare("INSERT INTO courses VALUES(?,?,?,?)").run(id, title, "Test fixture", "#abcdef");
  db.prepare("INSERT INTO lessons VALUES(?,?,?)").run("lesson-03", id, "Test lesson");
}
const { importDocuments, searchDocuments } = await import("../server/document-intelligence/service");
const { graph } = await import("../server/agent");
// dotenv loads inside this worker during the imports above; clear the real .env
// gateway afterwards so the Groq -> Ollama fallback fixtures stay isolated.
delete process.env.OMNIROUTE_BASE_URL;
delete process.env.OMNIROUTE_API_KEY;
delete process.env.OMNIROUTE_MODEL;
delete process.env.CANVAS_OMNIROUTE_MODEL;
const molecule = makeMolecule(100, 100);
const context = [
  { description: "StudyAI current workspace and structured canvas metadata", value: { courseId: "chem-120", lessonId: "lesson-03" } },
  { description: "StudyAI active scientific canvas objects", value: { courseId: "chem-120", lessonId: "lesson-03", boardId: "board-1", objects: [molecule] } },
  { description: "Active canvas scene", value: { scope: { courseId: "chem-120", lessonId: "lesson-03", boardId: "board-1" }, selected: [], visible: [], nearbyObjects: [] } },
];
function tutorMetadata(result: { messages: unknown[] }) { return (result.messages.at(-1) as AIMessage).response_metadata.studyai as any; }
type BoundTool = { name?: string; function?: { name?: string; strict?: boolean } };
function boundToolNames(calls: unknown[][]): string[] { return ((calls[0]?.[0] ?? []) as BoundTool[]).map((tool) => tool.function?.name ?? tool.name ?? ""); }
function boundToolStrict(calls: unknown[][]): boolean[] { return ((calls[0]?.[0] ?? []) as BoundTool[]).map((tool) => tool.function?.strict === false); }
beforeEach(() => {
  process.env.TUTOR_PROVIDER = "ollama";
  process.env.GROQ_API_KEY = "";
  delete process.env.GOOGLE_FACT_CHECK_API_KEY;
  process.env.TUTOR_GROQ_RETRIES = "0";
  process.env.TUTOR_MAX_PROVIDER_CALLS = "3";
  process.env.TUTOR_MAX_GROQ_COST_USD = "0.02";
  process.env.TUTOR_CONTEXT_BUDGET = "16384";
  process.env.TUTOR_MAX_COMPLETION_TOKENS = "2048";
  process.env.TUTOR_GROQ_INPUT_USD_PER_1M = "0.15";
  process.env.TUTOR_GROQ_OUTPUT_USD_PER_1M = "0.6";
  delete process.env.AI_DIAGNOSTICS;
  delete process.env.STUDYAI_EXTERNAL_MCP_TOOLS;
  delete process.env.TUTOR_MAX_TOOL_CALLS_PER_TURN;
  mocks.invoke.mockReset(); mocks.bindTools.mockClear(); mocks.ollamaOptions.length = 0; mocks.groqInvoke.mockReset(); mocks.groqBindTools.mockClear(); mocks.groqBindToolOptions.length = 0; mocks.groqOptions.length = 0;
});

afterEach(() => vi.unstubAllGlobals());

it("retrieves course evidence, canonicalizes real citations and removes invented references", async () => {
  await importDocuments(db, "chem-120", [{ name: "lecture.txt", bytes: Buffer.from("The lecture marker is TUTOR-771.") }], join(folder, "documents"));
  const ref = searchDocuments(db, "chem-120", "TUTOR-771")[0].sourceRef;
  mocks.invoke.mockResolvedValue(new AIMessage(`[wrong page](#studyai-citation=${encodeURIComponent(ref)}) [fake](#studyai-citation=made-up)`));
  const result = await graph.invoke({ copilotkit: { context }, messages: [new HumanMessage("What is the lecture marker TUTOR-771?")] });
  expect(result.messages.at(-1)?.content).toContain("lecture.txt · document text");
  expect(result.messages.at(-1)?.content).not.toContain("[unverified citation removed]");
  expect(result.messages.at(-1)?.content).not.toContain("Retrieved candidate excerpts");
  expect(tutorMetadata(result).retrieval.candidates).toHaveLength(1);
  expect(JSON.stringify(mocks.invoke.mock.calls[0][0])).toContain("TUTOR-771");
  expect(JSON.stringify(mocks.invoke.mock.calls[0][0])).not.toContain(molecule.atoms[0].id);
  expect(JSON.stringify(mocks.invoke.mock.calls[0][0])).toContain("Carbon dioxide");
});

it("labels a single uncredited retrieval as a candidate, not a verified citation", async () => {
  const courseId = "citation-single-fixture";
  db.prepare("INSERT INTO courses VALUES(?,?,?,?)").run(courseId, "Citation isolation", "CITE", "#abcdef");
  db.prepare("INSERT INTO lessons VALUES(?,?,?)").run("lesson-03", courseId, "Citation fixture");
  const isolatedContext = [{ ...context[0], value: { courseId, lessonId: "lesson-03" } }];
  const filename = `cite-proof-${Date.now()}.pdf`;
  const marker = `CITE-${Date.now()}`;
  const excerpt = `The carbon dioxide Lewis structure has two double bonds and four nonbonding electrons on each oxygen. The lecture marker is ${marker}.`;
  await importDocuments(db, courseId, [{ name: filename, bytes: pdfFixture(excerpt) }], join(folder, "documents"));
  const prompt = `According to my imported lecture, what is the lecture marker ${marker} and how many bonds does carbon dioxide have? Cite the page.`;
  const hit = searchDocuments(db, courseId, prompt)[0];
  mocks.invoke.mockResolvedValue(new AIMessage(`The lecture marker is ${marker}; carbon dioxide has two double bonds.`));
  const result = await graph.invoke({ copilotkit: { context: isolatedContext }, messages: [new HumanMessage(prompt)] });
  expect(JSON.stringify(mocks.invoke.mock.calls[0][0])).toContain(excerpt);
  expect(tutorMetadata(result).retrieval.candidates).toHaveLength(1);
  expect(result.messages.at(-1)?.content).toContain(`[${filename} · page 1](#studyai-citation=${encodeURIComponent(hit.sourceRef)})`);
  expect(result.messages.at(-1)?.content).toContain("Retrieved passage to check (not a verified citation)");
  expect(tutorMetadata(result).retrieval.citedSourceRefs).not.toContain(hit.sourceRef);
});

it("does not attribute an uncited answer to an arbitrary retrieved source", async () => {
  const marker = "multipassagespecificmarker";
  await importDocuments(db, "chem-120", [{name:"candidate-a.txt",bytes:Buffer.from(`${marker}: first distinct explanation.`)},{name:"candidate-b.txt",bytes:Buffer.from(`${marker}: second distinct explanation.`)}], join(folder,"documents"));
  mocks.invoke.mockResolvedValue(new AIMessage("An answer without a source reference."));
  const result=await graph.invoke({copilotkit:{context},messages:[new HumanMessage(`Explain ${marker}. Cite the page.`)]});
  expect(tutorMetadata(result).retrieval.candidates.length).toBeGreaterThan(1);
  expect(tutorMetadata(result).retrieval.citedSourceRefs).toEqual([]);
  expect(result.messages.at(-1)?.content).not.toContain("#studyai-citation=");
  expect(result.messages.at(-1)?.content).toContain("did not identify a specific supporting citation");
});

it("does not mistake a science question about a light source for a citation request", async () => {
  const marker="opticsuniquemarker";
  await importDocuments(db,"chem-120",[{name:"optics.txt",bytes:Buffer.from(`${marker}: a light source emits radiation.`)}],join(folder,"documents"));
  mocks.invoke.mockResolvedValue(new AIMessage("A lamp emits radiation."));
  const result=await graph.invoke({copilotkit:{context},messages:[new HumanMessage(`What is a light source in ${marker}?`)]});
  expect(tutorMetadata(result).retrieval.candidates.length).toBeGreaterThan(0);
  expect(result.messages.at(-1)?.content).not.toContain("#studyai-citation=");
  expect(tutorMetadata(result).retrieval.citedSourceRefs).toEqual([]);
});

it("returns an exact requested string without retrieval or citation additions", async () => {
  await importDocuments(db, "chem-120", [{ name: "exact-output.txt", bytes: Buffer.from("STUDYAI-GROQ-CONNECTED is a test marker.") }], join(folder, "documents"));
  mocks.invoke.mockResolvedValue(new AIMessage("STUDYAI-GROQ-CONNECTED"));
  const result = await graph.invoke({ copilotkit: { context }, messages: [new HumanMessage("Reply with exactly: STUDYAI-GROQ-CONNECTED")] });

  expect(result.messages.at(-1)?.content).toBe("STUDYAI-GROQ-CONNECTED");
  expect(boundToolNames(mocks.bindTools.mock.calls)).not.toContain("search_course_documents");
});

it("skips course retrieval for greetings even when matching documents exist", async () => {
  await importDocuments(db, "chem-120", [{ name: "greeting.txt", bytes: Buffer.from("Hello, this is a chemistry document greeting.") }], join(folder, "documents"));
  mocks.invoke.mockResolvedValue(new AIMessage("Hello!"));
  const result = await graph.invoke({ copilotkit: { context }, messages: [new HumanMessage("Hello")] });

  expect(result.messages.at(-1)?.content).toBe("Hello!");
  expect(boundToolNames(mocks.bindTools.mock.calls)).not.toContain("search_course_documents");
});

it("includes raw canvas metadata for an explicit identifier and coordinate request", async () => {
  const quickdraw = { ...context[2], value: { ...(context[2].value as Record<string, unknown>), selected: [{ id: "shape-17", type: "text", text: "mass", position: { x: 31, y: 41, rotation: 0, z: 1 }, bounds: { x: 31, y: 41, w: 30, h: 20 } }] } };
  mocks.invoke.mockResolvedValue(new AIMessage("shape-17 is at x 31, y 41."));
  const result = await graph.invoke({ copilotkit: { context: [...context.slice(0, 2), quickdraw] }, messages: [new HumanMessage("Show me the shape IDs and coordinates.")] });
  const prompt = String(mocks.invoke.mock.calls[0][0][0].content);

  expect(prompt).toContain("shape-17");
  expect(prompt).toContain('"x":31');
  expect(tutorMetadata(result).canvas.rawMetadataIncluded).toBe(true);
});

it("projects ordinary canvas descriptions into observations without retrieval metadata", async () => {
  const quickdraw = { ...context[2], value: { ...(context[2].value as Record<string, unknown>), visible: [
    { id: "shape-arrow-9", type: "arrow", position: { x: 10, y: 20, rotation: 0, z: 1 }, bounds: { x: 10, y: 20, w: 100, h: 0 }, arrow: { from: { x: 10, y: 20 }, to: { x: 110, y: 20 }, bend: 0 } },
    { id: "shape-label-9", type: "text", text: "50 m", position: { x: 120, y: 20, rotation: 0, z: 2 }, bounds: { x: 120, y: 20, w: 30, h: 20 } },
  ], spatialRelationships: [{ fromId: "shape-arrow-9", relation: "left of", toId: "shape-label-9" }] } };
  mocks.invoke.mockResolvedValue(new AIMessage("There is a right-pointing arrow and a 50 m label."));
  const result = await graph.invoke({ copilotkit: { context: [...context.slice(0, 2), quickdraw] }, messages: [new HumanMessage("What is on the board?")] });
  const prompt = String(mocks.invoke.mock.calls[0][0][0].content);

  expect(prompt).toContain("50 m");
  expect(prompt).toContain('"direction":"right"');
  expect(prompt).not.toContain("shape-arrow-9");
  expect(prompt).not.toContain('"x":10');
  // The course tool is available on every turn with a course active; whether to use it is the model's call.
  expect(boundToolNames(mocks.bindTools.mock.calls)).toContain("search_course_documents");
  expect(tutorMetadata(result).canvas.rawMetadataIncluded).toBe(false);
});

it("executes deterministic tutor calculations and returns the result to the model", async () => {
  mocks.invoke.mockResolvedValueOnce(new AIMessage({ content: "", tool_calls: [{ name: "calculate_vector", id: "vector-1", args: { operation: "magnitude", vectorA: [3, 4, 0] } }] }))
    .mockResolvedValueOnce(new AIMessage("The vector magnitude is 5 units."));
  const result = await graph.invoke({ copilotkit: { context }, messages: [new HumanMessage("Calculate the vector magnitude for (3,4,0)." )] });
  const boundNames = boundToolNames(mocks.bindTools.mock.calls);
  expect(boundNames).toContain("calculate_vector");
  expect(mocks.invoke).toHaveBeenCalledTimes(2);
  expect(mocks.invoke.mock.calls[1][0].some((message: { content?: unknown }) => String(message.content).includes('"result":5'))).toBe(true);
  expect(result.messages.at(-1)?.content).toContain("magnitude is 5");
});

it("keeps the default prompt and tool set unchanged with external MCP tools off", async () => {
  mocks.invoke.mockResolvedValue(new AIMessage("Plain answer."));
  await graph.invoke({ copilotkit: { context }, messages: [new HumanMessage("Explain the board.")] });
  const prompt = String(mocks.invoke.mock.calls[0][0][0].content);
  const names = boundToolNames(mocks.bindTools.mock.calls);

  expect(prompt).not.toContain("TOOL RULE");
  expect(names).not.toContain("wolfram_compute");
  expect(names).not.toContain("wolfram_alpha");
  expect(names).not.toContain("show_vegalite_chart");
});

it("binds opt-in Wolfram and chart tools only when the flag is enabled", async () => {
  process.env.STUDYAI_EXTERNAL_MCP_TOOLS = "1";
  mocks.invoke.mockResolvedValue(new AIMessage("Chart answer."));
  await graph.invoke({ copilotkit: { context }, messages: [new HumanMessage("Explain the board.")] });
  const prompt = String(mocks.invoke.mock.calls[0][0][0].content);
  const names = boundToolNames(mocks.bindTools.mock.calls);

  expect(prompt).toContain("TOOL RULE");
  expect(names).toEqual(expect.arrayContaining(["wolfram_compute", "wolfram_alpha", "show_vegalite_chart"]));
});

it("caps repeated tool calls within a single tutor turn", async () => {
  process.env.TUTOR_MAX_TOOL_CALLS_PER_TURN = "1";
  const duplicated = new AIMessage({ content: "", tool_calls: [
    { name: "calculate_vector", id: "v1", args: { operation: "magnitude", vectorA: [3, 4, 0] } },
    { name: "calculate_vector", id: "v2", args: { operation: "magnitude", vectorA: [3, 4, 0] } },
  ] });
  mocks.invoke.mockResolvedValueOnce(duplicated).mockResolvedValueOnce(new AIMessage("Done."));
  await graph.invoke({ copilotkit: { context }, messages: [new HumanMessage("Compute the vector magnitude twice.")] });
  const followUp = mocks.invoke.mock.calls[1][0] as Array<{ content?: unknown }>;
  const contents = followUp.map((message) => String(message.content ?? ""));
  expect(contents.some((content) => content.includes('"result":5'))).toBe(true);
  expect(contents.some((content) => content.includes("limit_reached"))).toBe(true);
});

it("makes context omitted under the token budget visible in the tutor answer", async () => {
  // Keep enough room for the richer geometry context plus the tutor's own instruction text; the
  // long conversation still forces omission. The frame is deliberately tight but not impossible.
  process.env.TUTOR_CONTEXT_BUDGET = "3200";
  process.env.TUTOR_MAX_COMPLETION_TOKENS = "256";
  mocks.invoke.mockResolvedValue(new AIMessage("Answer based on current context."));
  const conversation = Array.from({ length: 8 }, (_, index) => [new HumanMessage(`Old question ${index} ${"background ".repeat(200)}`), new AIMessage("Old answer")]).flat();
  conversation.push(new HumanMessage("Current question"));
  const result = await graph.invoke({ activeScope: "chem-120:lesson-03", scopeStart: String(conversation[0].id), copilotkit: { context }, messages: conversation });
  expect(result.messages.at(-1)?.content).toBe("No course evidence · Not in your course material\n\nAnswer based on current context.");
  expect(tutorMetadata(result).context.omittedTurnCount).toBeGreaterThan(0);
  expect(mocks.invoke.mock.calls[0][0].some((message: { content?: unknown }) => String(message.content).includes("Old question 0"))).toBe(false);
});

it("answers canvas inspection when several bounded tool results fill the turn", async () => {
  process.env.TUTOR_CONTEXT_BUDGET = "8192";
  process.env.TUTOR_MAX_COMPLETION_TOKENS = "1024";
  const toolResult = JSON.stringify({ boardId: "board-1", shapes: Array.from({ length: 40 }, (_, index) => ({ id: `shape-${index}`, type: "shape", text: "evidence ".repeat(24) })) });
  mocks.invoke.mockResolvedValue(new AIMessage("The forearm diagram is missing a moment arm."));
  const messages = [
    new HumanMessage("Inspect the forearm free-body diagram."),
    new AIMessage(""),
    new ToolMessage({ content: toolResult, tool_call_id: "read-1" }),
    new ToolMessage({ content: toolResult, tool_call_id: "read-2" }),
    new ToolMessage({ content: toolResult, tool_call_id: "read-3" }),
  ];
  const result = await graph.invoke({ copilotkit: { context }, messages });
  const prompt = JSON.stringify(mocks.invoke.mock.calls[0][0]);
  expect(prompt).toContain("[tool result truncated]");
  expect(prompt).not.toContain("too detailed to answer in one go");
  expect(String(result.messages.at(-1)?.content)).toContain("missing a moment arm");
});

it("flags canvas context already marked truncated by its producer", async () => {
  mocks.invoke.mockResolvedValue(new AIMessage("Answer with available canvas evidence."));
  const active = { ...context[2], value: { ...(context[2].value as Record<string, unknown>), truncated: true, omittedShapeCount: 3 } };
  const result = await graph.invoke({ copilotkit: { context: [...context.slice(0, 2), active] }, messages: [new HumanMessage("Explain the board")] });
  expect(result.messages.at(-1)?.content).toBe(`Course evidence · ${tutorMetadata(result).retrieval.evidence.sourceCount} sources checked\n\nAnswer with available canvas evidence.`);
  expect(tutorMetadata(result).context.incompleteCanvasContextCount).toBe(1);
});

it("serializes arrow attachments into the tutor prompt", async () => {
  mocks.invoke.mockResolvedValue(new AIMessage("b"));
  const active = {
    description: "Active canvas scene",
    value: {
      scene: null,
      shapes: {
        selected: [],
        visible: [{ kind: "arrow", arrow: { from: { x: 0, y: 0 }, to: { x: 0, y: 10 }, bend: 0, length: 138, label: "b", startAttached: [{ kind: "line", label: "2", distance: 1, confidence: 0.8 }], endAttached: [{ kind: "line", label: "1", distance: 1, confidence: 0.8 }] } }],
        nearbyObjects: [],
        spatialRelationships: [],
      },
      selectedIds: [],
      viewport: { x: 0, y: 0, w: 100, h: 100 },
      warnings: [],
    },
  };
  const result = await graph.invoke({ copilotkit: { context: [...context.slice(0, 2), active] }, messages: [new HumanMessage("Which photon has the shortest wavelength?")] });
  expect(result.messages.at(-1)?.content).toBe(`Course evidence · ${tutorMetadata(result).retrieval.evidence.sourceCount} sources checked\n\nb`);
  const prompt = String(mocks.invoke.mock.calls[0][0][0].content);
  expect(prompt).toContain("startAttached");
  expect(prompt).toContain('"label":"2"');
  expect(prompt).toContain('"label":"1"');
});

it("rebuilds arrow attachments from the saved board when the client omits shapes", async () => {
  const shape = (id: string, type: string, x: number, y: number, props: Record<string, unknown>) => ({ id, typeName: "shape", type, x, y, rot: 0, z: 1, props });
  const snapshot = { document: { store: {
    l1: shape("l1", "line", 0, 0, { dx: 100, dy: 0, color: "black", size: "m", dash: "solid" }),
    l2: shape("l2", "line", 0, 50, { dx: 100, dy: 0, color: "black", size: "m", dash: "solid" }),
    t4: shape("t4", "text", -20, -5, { text: "4", color: "black", size: "m", font: "sans", autosize: true, scale: 1 }),
    t2: shape("t2", "text", -20, 45, { text: "2", color: "black", size: "m", font: "sans", autosize: true, scale: 1 }),
    a: shape("a", "arrow", 50, 0, { dx: 0, dy: 50, bend: 0, color: "black", size: "m", dash: "solid" }),
    ta: shape("ta", "text", 55, 20, { text: "a", color: "black", size: "m", font: "sans", autosize: true, scale: 1 }),
    ...Object.fromEntries(Array.from({ length: 30 }, (_, index) => [`filler${index}`, shape(`filler${index}`, "text", 100 + index * 10, 200, { text: `filler ${index}`, color: "black", size: "m", font: "sans", autosize: true, scale: 1 })])),
    tc: shape("tc", "text", 1500, 0, { text: "C", color: "black", size: "m", font: "sans", autosize: true, scale: 1 }),
    th: shape("th", "text", 1540, 0, { text: "H", color: "black", size: "m", font: "sans", autosize: true, scale: 1 }),
  } } };
  db.prepare("INSERT OR REPLACE INTO canvases(id,course_id,lesson_id,name,document,revision) VALUES(?,?,?,?,?,?)").run("board-fallback", "chem-120", "lesson-03", "Fallback", JSON.stringify({ version: 1, snapshot, objects: [] }), 1);
  mocks.invoke.mockResolvedValue(new AIMessage("b"));
  const active = { description: "Active canvas scene", value: { scene: null, shapes: { scope: { boardId: "board-fallback", courseId: "chem-120", lessonId: "lesson-03", revision: 1 }, viewport: { x: 0, y: 0, w: 195, h: 334 }, selected: [], visible: [], nearbyObjects: [], spatialRelationships: [], truncated: false }, selectedIds: [], viewport: { x: 0, y: 0, w: 195, h: 334 }, warnings: [] } };
  await graph.invoke({ copilotkit: { context: [...context.slice(0, 2), active] }, messages: [new HumanMessage("Which change in orbit level produces the shortest wavelength?")] });
  const prompt = String(mocks.invoke.mock.calls[0][0][0].content);
  expect(prompt).toContain("startAttached");
  expect(prompt).toContain('"label":"4"');
  expect(prompt).toContain('"label":"2"');
  expect(prompt).toContain('"text":"C"');
  expect(prompt).toContain('"text":"H"');
  db.prepare("DELETE FROM canvases WHERE id=?").run("board-fallback");
});

it("redacts internal canvas node IDs from ordinary answers", async () => {
  mocks.invoke.mockResolvedValue(new AIMessage("The label is near q:shape:mw877vh004pyqs."));
  const result = await graph.invoke({ copilotkit: { context }, messages: [new HumanMessage("What is the label near?")] });
  expect(result.messages.at(-1)?.content).not.toContain("q:shape:mw877vh004pyqs");
  expect(result.messages.at(-1)?.content).toContain("the referenced canvas item");
});

it("removes inline reasoning before the student sees the answer", async () => {
  mocks.invoke.mockResolvedValue(new AIMessage("<think>Need search docs... selectedCount 0</think>\nThe vector magnitude is 5 units."));
  const result = await graph.invoke({ copilotkit: { context }, messages: [new HumanMessage("What is the magnitude?")] });
  const answer = String(result.messages.at(-1)?.content);
  expect(answer).toBe(`Course evidence · ${tutorMetadata(result).retrieval.evidence.sourceCount} sources checked\n\nThe vector magnitude is 5 units.`);
  expect(answer).not.toMatch(/<think>|Need search docs|selectedCount/i);
});

it("drops placeholder links and ungrounded board citations from the answer", async () => {
  mocks.invoke.mockResolvedValue(new AIMessage("The value is 4. See #studyai-citation=URL_ENCODED_SOURCE_REF and (canvas: science:made-up-ref)."));
  const result = await graph.invoke({ copilotkit: { context }, messages: [new HumanMessage("Explain this canvas.")] });
  const answer = String(result.messages.at(-1)?.content);
  expect(answer).not.toContain("URL_ENCODED_SOURCE_REF");
  expect(answer).not.toContain("(canvas:");
  expect(answer).not.toContain("made-up-ref");
  expect(answer).toContain("The value is 4.");
});

it("renders a grounded board citation with the shared citation grammar", async () => {
  mocks.invoke.mockResolvedValue(new AIMessage(`The Force acts on the molecule (canvas: science:${molecule.id}).`));
  const result = await graph.invoke({ copilotkit: { context }, messages: [new HumanMessage("Describe the board")] });
  const answer = String(result.messages.at(-1)?.content);
  expect(answer).not.toContain("(canvas:");
  expect(answer).toContain(`(#studyai-citation=${encodeURIComponent(`science:${molecule.id}`)})`);
  expect(decodeURIComponent(answer.match(/studyai-citation=([^)]+)/)![1])).toBe(`science:${molecule.id}`);
});

it("gives a plain recoverable message when the model returns only reasoning", async () => {
  mocks.invoke.mockResolvedValue(new AIMessage("<think>Need search docs... Let me cite the exact sourceRef...</think>"));
  const result = await graph.invoke({ copilotkit: { context }, messages: [new HumanMessage("Explain this canvas.")] });
  expect(result.messages.at(-1)?.content).toBe("I couldn't produce an answer just now. Please try again with a narrower question.");
});

it("retries one transient Ollama failure", async () => {
  mocks.invoke.mockRejectedValueOnce(new Error("fetch failed")).mockResolvedValueOnce(new AIMessage("Recovered."));
  const result = await graph.invoke({ copilotkit: { context }, messages: [new HumanMessage("Hello")] });
  expect(result.messages.at(-1)?.content).toBe("Recovered.");
  expect(mocks.invoke).toHaveBeenCalledTimes(2);
});

it("prefers the current shape scope over a stale scene scope", async () => {
  const shape = (id: string, type: string, x: number, y: number, props: Record<string, unknown>) => ({ id, typeName: "shape", type, x, y, rot: 0, z: 1, props });
  const snapshot = { document: { store: { label: shape("label", "text", 0, 0, { text: "MOLECULE", color: "black", size: "m", font: "sans", autosize: true, scale: 1 }) } } };
  db.prepare("INSERT OR REPLACE INTO canvases(id,course_id,lesson_id,name,document,revision) VALUES(?,?,?,?,?,?)").run("board-shapes", "chem-120", "lesson-03", "Shapes", JSON.stringify({ version: 1, snapshot, objects: [] }), 1);
  mocks.invoke.mockResolvedValue(new AIMessage("ok"));
  const active = {
    description: "Active canvas scene",
    value: {
      scene: { scope: { boardId: "board-old", courseId: "chem-120", lessonId: "lesson-03" }, nodes: [], edges: [], truncated: false },
      shapes: { scope: { boardId: "board-shapes", courseId: "chem-120", lessonId: "lesson-03", revision: 1 }, visible: [{ type: "text", text: "partial" }], selected: [], nearbyObjects: [], spatialRelationships: [], truncated: true },
      selectedIds: [], viewport: { x: 0, y: 0, w: 100, h: 100 }, warnings: [],
    },
  };
  await graph.invoke({ copilotkit: { context: [...context.slice(0, 2), active] }, messages: [new HumanMessage("What is on the canvas?")] });
  const prompt = String(mocks.invoke.mock.calls[0][0][0].content);
  expect(prompt).toContain("MOLECULE");
  db.prepare("DELETE FROM canvases WHERE id=?").run("board-shapes");
});

it("sets the Ollama context window to the tutor budget", async () => {
  mocks.invoke.mockResolvedValue(new AIMessage("ok"));
  await graph.invoke({ copilotkit: { context }, messages: [new HumanMessage("Hello")] });
  expect(mocks.ollamaOptions[0]).toMatchObject({ numCtx: 16384 });
});

it("forwards a registered canvas tool call through LangGraph for browser review", async () => {  const response = new AIMessage({ content: "", tool_calls: [{ name: "propose_canvas_edit", id: "edit-1", args: { boardId: "board-1", objectId: molecule.id, patchJson: '{"name":"Reviewed"}', reason: "Clarify" } }] });
  mocks.invoke.mockResolvedValue(response);
  const result = await graph.invoke({ copilotkit: { context, actions: [{ name: "propose_canvas_edit" }] }, messages: [new HumanMessage("Rename my molecule")] });
  expect((result.messages.at(-1) as AIMessage).tool_calls?.[0]).toEqual(response.tool_calls![0]);
  expect(boundToolNames(mocks.bindTools.mock.calls)).toContain("propose_canvas_edit");
});

it("forwards a Library artifact call to the browser instead of consuming it in the server loop", async () => {
  const call = { name: "make_library_artifact", id: "guide-1", args: { kind: "study-guide", focus: "equilibrium" } };
  mocks.invoke.mockResolvedValueOnce(new AIMessage({ content: "", tool_calls: [call] }));
  const result = await graph.invoke({ copilotkit: { context, actions: [{ name: "make_library_artifact" }, { name: "author_board" }] }, messages: [new HumanMessage("Make me a study guide from my notes")] });
  expect(boundToolNames(mocks.bindTools.mock.calls)).toContain("make_library_artifact");
  expect(boundToolNames(mocks.bindTools.mock.calls)).not.toContain("author_board");
  expect((result.messages.at(-1) as AIMessage).tool_calls?.[0]).toEqual(call);
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
});

it("keeps course retrieval available while completing a sketch", async () => {
  mocks.invoke.mockResolvedValue(new AIMessage("No edit proposed."));
  await graph.invoke({ copilotkit: { context, actions: [{ name: "get_canvas_scene" }, { name: "propose_canvas_action" }] }, messages: [new HumanMessage("Finish this drawing")] });
  expect(boundToolNames(mocks.bindTools.mock.calls)).toEqual(expect.arrayContaining(["get_canvas_scene", "propose_canvas_action", "search_course_documents"]));
});

it("binds structured QuickDraw tools only for the active course and forwards calls", async () => {
  const response = new AIMessage({ content: "", tool_calls: [{ name: "propose_canvas_action", id: "shape-1", args: { boardId: "board-1", actions: [{ kind: "createText", id: "label-1", x: 40, y: 50, text: "Nitrate" }] } }] });
  mocks.invoke.mockResolvedValue(response);
  const result = await graph.invoke({ copilotkit: { context, actions: [{ name: "propose_canvas_action" }, { name: "get_canvas_state" }] }, messages: [new HumanMessage("Add a nitrate label")] });
  expect(boundToolNames(mocks.bindTools.mock.calls)).toContain("propose_canvas_action");
  expect(boundToolNames(mocks.bindTools.mock.calls)).toContain("get_canvas_state");
  expect(boundToolStrict(mocks.bindTools.mock.calls).every(Boolean)).toBe(true);
  expect((result.messages.at(-1) as AIMessage).tool_calls?.[0]).toEqual(response.tool_calls![0]);
});

it("binds read_canvas_ink and forwards it for browser execution", async () => {
  const response = new AIMessage({ content: "", tool_calls: [{ name: "read_canvas_ink", id: "ink-1", args: { boardId: "board-1", groupIds: ["g:abc"], profile: "math" } }] });
  mocks.invoke.mockResolvedValue(response);
  const result = await graph.invoke({ copilotkit: { context, actions: [{ name: "read_canvas_ink" }] }, messages: [new HumanMessage("What does the handwritten label say?")] });
  expect(boundToolNames(mocks.bindTools.mock.calls)).toContain("read_canvas_ink");
  expect((result.messages.at(-1) as AIMessage).tool_calls?.[0]).toEqual(response.tool_calls![0]);
});

it("does not force tool_choice for a natural drawing request", async () => {
  process.env.TUTOR_PROVIDER = "auto";
  process.env.GROQ_API_KEY = "mock-key";
  const response = new AIMessage({ content: "", tool_calls: [{ name: "propose_canvas_action", id: "draw-1", args: { boardId: "board-1", actions: [{ kind: "createShape", shape: { type: "line", x: 0, y: 0, props: { color: "black", size: "m" } } }] } }] });
  mocks.groqInvoke.mockResolvedValue(response);
  await graph.invoke({ copilotkit: { context, actions: [{ name: "propose_canvas_action" }, { name: "get_canvas_state" }] }, messages: [new HumanMessage("Draw a straight line and an arrow on the canvas")] });
  const options = mocks.groqBindToolOptions[0] as { tool_choice?: string } | undefined;
  expect(options?.tool_choice).not.toBe("any");
  expect(boundToolNames(mocks.groqBindTools.mock.calls)).toContain("propose_canvas_action");
});

it("reports tool-calling incompatibility without returning JSON as ordinary chat", async () => {
  mocks.invoke.mockRejectedValueOnce(new Error("model does not support tools")).mockResolvedValueOnce(new AIMessage("This model cannot draw an arrow."));
  const result = await graph.invoke({ copilotkit: { context, actions: [{ name: "propose_canvas_action" }] }, messages: [new HumanMessage("Draw an arrow")] });
  expect(result.messages.at(-1)?.content).toContain("did not receive a structured canvas tool call");
  expect(result.messages.at(-1)?.content).not.toContain("{\"kind\"");
});

it("does not report tool-calling incompatibility after a canvas proposal was already made in the thread", async () => {
  const priorProposal = new AIMessage({ content: "", tool_calls: [{ name: "propose_scientific_object", id: "prior-1", args: { boardId: "board-1", kind: "concept", x: 10, y: 20, fieldsJson: "{}", reason: "requested" } }] });
  mocks.invoke.mockResolvedValue(new AIMessage("The object has been proposed for your review."));
  const result = await graph.invoke({
    copilotkit: { context, actions: [{ name: "propose_scientific_object" }] },
    messages: [new HumanMessage("Add a concept object to my board"), priorProposal],
  });
  expect(result.messages.at(-1)?.content).not.toContain("did not receive a structured canvas tool call");
  expect(result.messages.at(-1)?.content).toContain("proposed");
});

it("recovers from a provider tool-call validation error with one corrective retry", async () => {
  const validationError = new Error('400 {"error":{"message":"Tool call validation failed: parameters for tool propose_canvas_action did not match schema"}}');
  const proposal = new AIMessage({ content: "", tool_calls: [{ name: "propose_canvas_action", id: "retry-1", args: { boardId: "board-1", actions: [{ kind: "createText", x: 10, y: 20, text: "Moment arm question", style: {} }] } }] });
  mocks.invoke.mockRejectedValueOnce(validationError).mockResolvedValueOnce(proposal);
  const result = await graph.invoke({ copilotkit: { context, actions: [{ name: "propose_canvas_action" }] }, messages: [new HumanMessage("Add a moment arm question")] });
  expect(mocks.invoke).toHaveBeenCalledTimes(2);
  expect((result.messages.at(-1) as AIMessage).tool_calls?.[0]).toEqual(proposal.tool_calls![0]);
});

it("names a hallucinated tool name in the corrective retry message", async () => {
  const validationError = new Error("Tool call validation failed: attempted to call tool 'json' which was not in request.tools");
  const proposal = new AIMessage({ content: "", tool_calls: [{ name: "propose_canvas_edit", id: "retry-j", args: { boardId: "board-1", objectId: molecule.id, patchJson: '{"name":"Reviewed"}', reason: "Requested" } }] });
  mocks.invoke.mockRejectedValueOnce(validationError).mockResolvedValueOnce(proposal);
  await graph.invoke({ copilotkit: { context, actions: [{ name: "propose_canvas_edit" }] }, messages: [new HumanMessage("Correct the force vector on my board.")] });
  const retryMessages = mocks.invoke.mock.calls[1][0] as Array<{ content?: unknown }>;
  const correction = retryMessages.find((message) => typeof message.content === "string" && /json/i.test(message.content) && /not a bound tool/i.test(message.content));
  expect(correction).toBeDefined();
});

it("allows a text answer when the user explicitly says not to edit the canvas", async () => {
  mocks.invoke.mockResolvedValue(new AIMessage("The canvas directly encodes carbon dioxide with two double bonds. Its other interpretations remain unverified."));
  const result = await graph.invoke({
    copilotkit: { context, actions: [{ name: "propose_canvas_action" }, { name: "get_canvas_state" }] },
    messages: [new HumanMessage("State the molecule and bond pattern, separate observation from uncertainty, and do not edit the board.")],
  });
  expect(result.messages.at(-1)?.content).toContain("carbon dioxide");
  expect(result.messages.at(-1)?.content).not.toContain("did not receive a structured canvas tool call");
});

it("reports an empty provider answer instead of returning a blank message", async () => {
  mocks.invoke.mockResolvedValue(new AIMessage(""));
  const result = await graph.invoke({ copilotkit: { context }, messages: [new HumanMessage("Explain this canvas.")] });
  expect(result.messages.at(-1)?.content).toContain("couldn't produce an answer");
});

it("rejects an invalid canvas analysis before it reaches the inference provider", async () => {
  const result = await graph.invoke({
    copilotkit: { context: [...context, { description: "StudyAI canvas analysis result", value: { boardId: "board-1", courseId: "chem-120", lessonId: "lesson-03", inferredInterpretations: { items: [{ statement: "verified fact" }] } } }] },
    messages: [new HumanMessage("Explain this board")],
  });
  expect(mocks.invoke).not.toHaveBeenCalled();
  expect(result.messages.at(-1)?.content).toContain("rejected as invalid, stale, or out of scope");
});

it("does not bind canvas tools from another course or retrieve another course's excerpts", async () => {
  mocks.invoke.mockResolvedValue(new AIMessage("No course excerpts found."));
  await graph.invoke({ copilotkit: { context: [{ ...context[0], value: { courseId: "biol-130", lessonId: "lesson-03" } }, context[1]], actions: [{ name: "propose_canvas_edit" }] }, messages: [new HumanMessage("According to my lecture, what is TUTOR-771?")] });
  expect(boundToolNames(mocks.bindTools.mock.calls)).not.toContain("propose_canvas_edit");
  // Course isolation: another course's retrieval found nothing, so nothing is supplied, and no
  // excerpt from the other course reaches the prompt. An empty result is omitted rather than
  // serialized, so the absence of the marker is the assertion that matters.
  const systemPrompt = String(mocks.invoke.mock.calls[0][0][0].content);
  expect(systemPrompt).toContain("Course evidence from the server: null");
  expect(systemPrompt).not.toContain("TUTOR-771");
});

it("keeps previous course and lesson conversation out of the current model prompt", async () => {
  mocks.invoke.mockResolvedValue(new AIMessage("Current course only."));
  const current = new HumanMessage({ id: "new-course", content: "Explain this course" });
  const result = await graph.invoke({
    activeScope: "chem-120:lesson-03", scopeStart: "old-course",
    copilotkit: { context: [{ ...context[0], value: { courseId: "biol-130", lessonId: "lesson-03" } }] },
    messages: [new HumanMessage({ id: "old-course", content: "PRIVATE-PREVIOUS-COURSE" }), new AIMessage("OLD-COURSE-ANSWER"), current],
  });
  expect(result.scopeStart).toBe(current.id);
  expect(JSON.stringify(mocks.invoke.mock.calls[0][0])).not.toContain("PRIVATE-PREVIOUS-COURSE");
  expect(JSON.stringify(mocks.invoke.mock.calls[0][0])).not.toContain("OLD-COURSE-ANSWER");
});

it("retains both retrieval tool turns when the model refines its search", async () => {
  const search = (id: string) => new AIMessage({ content: "", tool_calls: [{ name: "search_course_documents", id, args: { query: "TUTOR-771" } }] });
  mocks.invoke.mockResolvedValueOnce(search("search-1")).mockResolvedValueOnce(search("search-2")).mockResolvedValueOnce(new AIMessage("Found the excerpt."));
  await graph.invoke({ copilotkit: { context }, messages: [new HumanMessage("According to my lecture, what is TUTOR-771?")] });
  expect(mocks.invoke).toHaveBeenCalledTimes(3);
  expect(mocks.invoke.mock.calls[2][0].filter((message: { _getType: () => string }) => message._getType() === "tool")).toHaveLength(2);
});

it("reports course evidence restored by a tool after an empty prefetch", async () => {
  const marker = "zephyrretrievaltestmarker";
  const prompt = "Explain xqnonmatchingtopic";
  const courseId = "biol-130";
  await importDocuments(db, courseId, [{ name: "tool-restored-evidence.txt", bytes: Buffer.from(marker) }], join(folder, "documents"));
  expect(searchDocuments(db, courseId, prompt)).toHaveLength(0);
  const ref = searchDocuments(db, courseId, marker)[0].sourceRef;
  mocks.invoke.mockResolvedValueOnce(new AIMessage({ content: "", tool_calls: [{ name: "search_course_documents", id: "restored-search", args: { query: marker } }] }))
    .mockResolvedValueOnce(new AIMessage(`Found [the excerpt](#studyai-citation=${encodeURIComponent(ref)}).`));
  const result = await graph.invoke({ copilotkit: { context: [{ ...context[0], value: { courseId, lessonId: "lesson-03" } }] }, messages: [new HumanMessage(prompt)] });
  expect(tutorMetadata(result).retrieval.evidence).toMatchObject({ status: "grounded", courseId, sourceCount: 1, sourceRefs: [ref] });
  expect(tutorMetadata(result).retrieval.citedSourceRefs).toContain(ref);
});

it("prefers Groq with a bounded completion and accounts for provider usage metadata", async () => {
  process.env.TUTOR_PROVIDER = "auto";
  process.env.GROQ_API_KEY = "mock-key";
  process.env.TUTOR_GROQ_RETRIES = "0";
  process.env.TUTOR_MAX_PROVIDER_CALLS = "3";
  process.env.TUTOR_MAX_GROQ_COST_USD = "0.02";
  process.env.TUTOR_MAX_COMPLETION_TOKENS = "2048";
  process.env.TUTOR_CONTEXT_BUDGET = "16384";
  process.env.AI_DIAGNOSTICS = "1";
  const diagnostic = vi.spyOn(console, "info").mockImplementation(() => {});
  mocks.groqInvoke.mockResolvedValue(new AIMessage({ content: "Groq answer", response_metadata: { costUsd: 0.0004 }, usage_metadata: { input_tokens: 20, output_tokens: 5, total_tokens: 25 } } as any));
  const result = await graph.invoke({ copilotkit: { context }, messages: [new HumanMessage("Explain this canvas.")] });
  expect(result.messages.at(-1)?.content).toContain("Groq answer");
  expect(mocks.groqInvoke).toHaveBeenCalledTimes(1);
  expect(mocks.invoke).not.toHaveBeenCalled();
  expect(mocks.groqOptions[0]).toMatchObject({ model: "openai/gpt-oss-120b", maxRetries: 0, maxTokens: 2048, reasoningEffort: "low" });
  expect(tutorMetadata(result).canvas.rawMetadataIncluded).toBe(false);
  expect(tutorMetadata(result).canvas.rawContext.find((item: { description: string }) => item.description === "StudyAI active scientific canvas objects").value.objects[0].id).toBe(molecule.id);
  const record = diagnostic.mock.calls.map(([line]) => JSON.parse(String(line))).find((item) => item.type === "tutor_request");
  expect(record).toMatchObject({ provider: "groq", invocationCount: 1, usage: { inputTokens: 20, outputTokens: 5, totalTokens: 25 }, estimatedCostUsd: 0.0004 });
  diagnostic.mockRestore();
  if (originalDiagnostics === undefined) delete process.env.AI_DIAGNOSTICS; else process.env.AI_DIAGNOSTICS = originalDiagnostics;
});

it("runs search_fact_checks through Groq and returns publisher evidence to the model", async () => {
  process.env.TUTOR_PROVIDER = "auto";
  process.env.GROQ_API_KEY = "mock-key";
  process.env.GOOGLE_FACT_CHECK_API_KEY = "test-google-key";
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ claims: [{
    text: "A published factual claim.", claimant: "Example claimant", claimReview: [{
      publisher: { name: "Example Review", site: "example.org" }, textualRating: "False", reviewDate: "2025-03-04T00:00:00Z", url: "https://example.org/review",
    }],
  }] }), { status: 200, headers: { "content-type": "application/json" } })));
  mocks.groqInvoke.mockResolvedValueOnce(new AIMessage({ content: "", tool_calls: [{ name: "search_fact_checks", id: "fact-check-1", args: { query: "A published factual claim." } }] }))
    .mockResolvedValueOnce(new AIMessage("Example Review rated the claim false. [Review](https://example.org/review)"));

  const result = await graph.invoke({ copilotkit: { context }, messages: [new HumanMessage("Please fact-check this claim: A published factual claim.")] });

  const boundNames = boundToolNames(mocks.groqBindTools.mock.calls);
  expect(boundNames).toContain("search_fact_checks");
  expect(mocks.groqInvoke).toHaveBeenCalledTimes(2);
  const toolMessage = mocks.groqInvoke.mock.calls[1][0].find((message: { _getType: () => string }) => message._getType() === "tool");
  expect(JSON.parse(String(toolMessage.content))).toMatchObject({
    query: "A published factual claim.", status: "matches_found", results: [{ publisher: "Example Review", rating: "False", ratingSource: "publisher", url: "https://example.org/review" }],
  });
  expect(result.messages.at(-1)?.content).toContain("rated the claim false");
  expect(JSON.stringify(result)).not.toContain("test-google-key");
});

it("falls back once to the selected Ollama model after a Groq provider failure", async () => {
  process.env.TUTOR_PROVIDER = "auto";
  process.env.GROQ_API_KEY = "mock-key";
  process.env.TUTOR_GROQ_RETRIES = "0";
  process.env.TUTOR_MAX_PROVIDER_CALLS = "3";
  process.env.TUTOR_MAX_GROQ_COST_USD = "0.02";
  mocks.groqInvoke.mockRejectedValueOnce(new Error("Groq request failed"));
  mocks.invoke.mockResolvedValue(new AIMessage("Ollama fallback"));
  const result = await graph.invoke({ copilotkit: { context: [...context, { description: "StudyAI selected model", value: { model: "qwen3:8b" } }] }, messages: [new HumanMessage("Explain this canvas.")] });
  expect(result.messages.at(-1)?.content).toContain("Ollama fallback");
  expect(mocks.groqInvoke).toHaveBeenCalledTimes(1);
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
  expect(mocks.ollamaOptions[0]).toMatchObject({ model: "qwen3:8b", numPredict: 2048 });
  expect(boundToolNames(mocks.groqBindTools.mock.calls)).toContain("search_fact_checks");
  expect(boundToolNames(mocks.bindTools.mock.calls)).not.toContain("search_fact_checks");
});

it("does not call Ollama after a Groq failure in Groq-only mode", async () => {
  process.env.TUTOR_PROVIDER = "groq";
  process.env.GROQ_API_KEY = "mock-key";
  mocks.groqInvoke.mockRejectedValueOnce(new Error("Groq request failed"));
  const result = await graph.invoke({ copilotkit: { context }, messages: [new HumanMessage("Explain this canvas.")] });
  expect(result.messages.at(-1)?.content).toContain("provider failed");
  expect(mocks.groqInvoke).toHaveBeenCalledTimes(1);
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it("allows one configured retry for mocked transient Groq failures", async () => {
  process.env.TUTOR_PROVIDER = "auto";
  process.env.GROQ_API_KEY = "mock-key";
  process.env.TUTOR_GROQ_RETRIES = "1";
  process.env.TUTOR_MAX_PROVIDER_CALLS = "3";
  process.env.TUTOR_MAX_GROQ_COST_USD = "0.02";
  mocks.groqInvoke.mockRejectedValueOnce(Object.assign(new Error("rate limited"), { status: 429 })).mockResolvedValueOnce(new AIMessage("Recovered Groq answer"));
  const result = await graph.invoke({ copilotkit: { context }, messages: [new HumanMessage("Explain this canvas.")] });
  expect(result.messages.at(-1)?.content).toContain("Recovered Groq answer");
  expect(mocks.groqInvoke).toHaveBeenCalledTimes(2);
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it("caps combined Groq fallback and Ollama invocations per request", async () => {
  process.env.TUTOR_PROVIDER = "auto";
  process.env.GROQ_API_KEY = "mock-key";
  process.env.TUTOR_GROQ_RETRIES = "0";
  process.env.TUTOR_MAX_PROVIDER_CALLS = "1";
  process.env.TUTOR_MAX_GROQ_COST_USD = "0.02";
  mocks.groqInvoke.mockRejectedValueOnce(new Error("Groq request failed"));
  const result = await graph.invoke({ copilotkit: { context }, messages: [new HumanMessage("Explain this canvas.")] });
  expect(result.messages.at(-1)?.content).toContain("provider call limit");
  expect(mocks.groqInvoke).toHaveBeenCalledTimes(1);
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it("rejects Groq before invocation when one bounded call exceeds the request cost cap", async () => {
  process.env.TUTOR_PROVIDER = "auto";
  process.env.GROQ_API_KEY = "mock-key";
  process.env.TUTOR_GROQ_RETRIES = "0";
  process.env.TUTOR_MAX_PROVIDER_CALLS = "3";
  process.env.TUTOR_MAX_GROQ_COST_USD = "0.001";
  const result = await graph.invoke({ copilotkit: { context }, messages: [new HumanMessage("Explain this canvas.")] });
  expect(result.messages.at(-1)?.content).toContain("Groq cost limit");
  expect(mocks.groqInvoke).not.toHaveBeenCalled();
  expect(mocks.invoke).not.toHaveBeenCalled();
});

afterAll(() => {
  db.close();
  rmSync(folder, { recursive: true, force: true });
  if (originalStudyAiDb === undefined) delete process.env.STUDYAI_DB; else process.env.STUDYAI_DB = originalStudyAiDb;
  if (originalTutorProvider === undefined) delete process.env.TUTOR_PROVIDER; else process.env.TUTOR_PROVIDER = originalTutorProvider;
  if (originalGroqApiKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = originalGroqApiKey;
  if (originalGoogleFactCheckApiKey === undefined) delete process.env.GOOGLE_FACT_CHECK_API_KEY; else process.env.GOOGLE_FACT_CHECK_API_KEY = originalGoogleFactCheckApiKey;
  if (originalGroqRetries === undefined) delete process.env.TUTOR_GROQ_RETRIES; else process.env.TUTOR_GROQ_RETRIES = originalGroqRetries;
  if (originalMaxProviderCalls === undefined) delete process.env.TUTOR_MAX_PROVIDER_CALLS; else process.env.TUTOR_MAX_PROVIDER_CALLS = originalMaxProviderCalls;
  if (originalMaxGroqCost === undefined) delete process.env.TUTOR_MAX_GROQ_COST_USD; else process.env.TUTOR_MAX_GROQ_COST_USD = originalMaxGroqCost;
  if (originalContextBudget === undefined) delete process.env.TUTOR_CONTEXT_BUDGET; else process.env.TUTOR_CONTEXT_BUDGET = originalContextBudget;
  if (originalCompletionTokens === undefined) delete process.env.TUTOR_MAX_COMPLETION_TOKENS; else process.env.TUTOR_MAX_COMPLETION_TOKENS = originalCompletionTokens;
  if (originalGroqInputRate === undefined) delete process.env.TUTOR_GROQ_INPUT_USD_PER_1M; else process.env.TUTOR_GROQ_INPUT_USD_PER_1M = originalGroqInputRate;
  if (originalGroqOutputRate === undefined) delete process.env.TUTOR_GROQ_OUTPUT_USD_PER_1M; else process.env.TUTOR_GROQ_OUTPUT_USD_PER_1M = originalGroqOutputRate;
  if (originalDiagnostics === undefined) delete process.env.AI_DIAGNOSTICS; else process.env.AI_DIAGNOSTICS = originalDiagnostics;
  if (originalExternalMcpTools === undefined) delete process.env.STUDYAI_EXTERNAL_MCP_TOOLS; else process.env.STUDYAI_EXTERNAL_MCP_TOOLS = originalExternalMcpTools;
  if (originalMaxToolCalls === undefined) delete process.env.TUTOR_MAX_TOOL_CALLS_PER_TURN; else process.env.TUTOR_MAX_TOOL_CALLS_PER_TURN = originalMaxToolCalls;
  if (originalOmnirouteBaseUrl === undefined) delete process.env.OMNIROUTE_BASE_URL; else process.env.OMNIROUTE_BASE_URL = originalOmnirouteBaseUrl;
  if (originalOmnirouteApiKey === undefined) delete process.env.OMNIROUTE_API_KEY; else process.env.OMNIROUTE_API_KEY = originalOmnirouteApiKey;
  if (originalOmnirouteModel === undefined) delete process.env.OMNIROUTE_MODEL; else process.env.OMNIROUTE_MODEL = originalOmnirouteModel;
  if (originalCanvasOmnirouteModel === undefined) delete process.env.CANVAS_OMNIROUTE_MODEL; else process.env.CANVAS_OMNIROUTE_MODEL = originalCanvasOmnirouteModel;
});


function savedBoard(id: string, count: number, revision = 1): string {
  const shape = (sid: string, sindex: number) => ({ id: sid, typeName: "shape", type: "text", x: 100 + sindex * 10, y: 200, rot: 0, z: 1, props: { text: `filler ${sindex}`, color: "black", size: "m", font: "sans", autosize: true, scale: 1 } });
  const store = Object.fromEntries(Array.from({ length: count }, (_, index) => [`filler${index}`, shape(`filler${index}`, index)]));
  db.prepare("INSERT OR REPLACE INTO canvases(id,course_id,lesson_id,name,document,revision) VALUES(?,?,?,?,?,?)").run(id, "chem-120", "lesson-03", "Reasoning", JSON.stringify({ version: 1, snapshot: { document: { store } }, objects: [] }), revision);
  return id;
}

function sceneScope(boardId: string, revision: number) {
  return { description: "Active canvas scene", value: { scene: null, shapes: { scope: { boardId, courseId: "chem-120", lessonId: "lesson-03", revision }, selected: [], visible: [], nearbyObjects: [], spatialRelationships: [], truncated: false }, selectedIds: [], viewport: { x: 0, y: 0, w: 4000, h: 3000 }, warnings: [] } };
}

function messagesOf(value: unknown[]): Array<{ content?: unknown }> {
  // A vi.fn() call entry is [messages, options]; the mock body receives messages directly.
  return (Array.isArray(value[0]) ? value[0] : value) as Array<{ content?: unknown }>;
}

function isReasoningCall(value: unknown[]): boolean {
  return String(messagesOf(value)[0]?.content ?? "").includes("only JSON");
}

function reasoningDelta(value: unknown[]): string {
  const prompt = JSON.parse(String(messagesOf(value)[1]?.content ?? "{}")) as { chunk: { id: string; sourceIds: string[] } };
  return JSON.stringify({
    coveredChunkId: prompt.chunk.id,
    entitiesToAdd: [],
    claimsToAdd: [{ subject: "board", relation: "contains", object: "labels", value: "REASONING-MARKER-7", status: "observed", confidence: 0.9, evidence: [prompt.chunk.sourceIds[0]] }],
    contradictions: [], unresolved: [], confidence: 0.9,
  });
}

it("reasons over a large saved board and injects the state instead of the shape list", async () => {
  savedBoard("board-large", 60);
  mocks.invoke.mockImplementation(async (call: unknown[]) => new AIMessage(isReasoningCall(call) ? reasoningDelta(call) : "Answered from the reasoning state."));
  const result = await graph.invoke({ copilotkit: { context: [...context.slice(0, 2), sceneScope("board-large", 1)] }, messages: [new HumanMessage("What is on the board?")] });
  const prompt = String(mocks.invoke.mock.calls.at(-1)![0][0].content); console.error("REPAIR_PROMPT", String((mocks.invoke.mock.calls[1][0] as Array<{content?:unknown}>)[1]?.content).slice(-600));

  expect(result.messages.at(-1)?.content).toContain("reasoning state");
  expect(mocks.invoke.mock.calls.some(isReasoningCall)).toBe(true);
  expect(prompt).toContain("Canvas reasoning state");
  expect(prompt).toContain("REASONING-MARKER-7");
  expect(prompt).not.toContain("filler 59");
  expect(prompt).not.toContain("filler 0");
  db.prepare("DELETE FROM canvases WHERE id=?").run("board-large");
});

it("does not reason over a small saved board", async () => {
  savedBoard("board-small", 10);
  mocks.invoke.mockImplementation(async (call: unknown[]) => new AIMessage(isReasoningCall(call) ? reasoningDelta(call) : "Small board answer."));
  await graph.invoke({ copilotkit: { context: [...context.slice(0, 2), sceneScope("board-small", 1)] }, messages: [new HumanMessage("What is on the board?")] });
  const prompt = String(mocks.invoke.mock.calls.at(-1)![0][0].content);

  expect(mocks.invoke.mock.calls.some(isReasoningCall)).toBe(false);
  expect(prompt).toContain("filler 9");
  expect(prompt).not.toContain("Canvas reasoning state");
  db.prepare("DELETE FROM canvases WHERE id=?").run("board-small");
});

it("falls back to the shape context with a warning when reasoning fails", async () => {
  savedBoard("board-broken", 60);
  mocks.invoke.mockImplementation(async (call: unknown[]) => {
    if (isReasoningCall(call)) throw new Error("provider unavailable");
    return new AIMessage("Fallback answer.");
  });
  const result = await graph.invoke({ copilotkit: { context: [...context.slice(0, 2), sceneScope("board-broken", 1)] }, messages: [new HumanMessage("What is on the board?")] });
  const prompt = String(mocks.invoke.mock.calls.at(-1)![0][0].content);

  expect(result.messages.at(-1)?.content).toContain("Fallback answer");
  expect(prompt).toContain("Canvas reasoning was unavailable");
  expect(prompt).toContain("filler 59");
  expect(prompt).not.toContain("Canvas reasoning state");
  db.prepare("DELETE FROM canvases WHERE id=?").run("board-broken");
});

it("refuses to reason over a board whose revision changed", async () => {
  savedBoard("board-stale", 60, 1);
  mocks.invoke.mockImplementation(async (call: unknown[]) => new AIMessage(isReasoningCall(call) ? reasoningDelta(call) : "Stale answer."));
  const result = await graph.invoke({ copilotkit: { context: [...context.slice(0, 2), sceneScope("board-stale", 2)] }, messages: [new HumanMessage("What is on the board?")] });
  const prompt = String(mocks.invoke.mock.calls.at(-1)![0][0].content);

  expect(result.messages.at(-1)?.content).toContain("Stale answer");
  expect(mocks.invoke.mock.calls.some(isReasoningCall)).toBe(false);
  expect(prompt.toLowerCase()).toContain("stale");
  expect(prompt).not.toContain("Canvas reasoning state");
  db.prepare("DELETE FROM canvases WHERE id=?").run("board-stale");
});





it("forwards explicitly requested guided exercise calls without competing static authoring", async () => {
  const call = { name: "make_course_activity", id: "activity-1", args: { domain: "graph" } };
  mocks.invoke.mockResolvedValueOnce(new AIMessage({ content: "", tool_calls: [call] }));
  const result = await graph.invoke({ copilotkit: { context, actions: [{ name: "make_course_activity" }, { name: "author_board" }] }, messages: [new HumanMessage("Create an interactive linear graph exercise")] });
  expect(boundToolNames(mocks.bindTools.mock.calls)).toContain("make_course_activity");
  expect(boundToolNames(mocks.bindTools.mock.calls)).not.toContain("author_board");
  expect((result.messages.at(-1) as AIMessage).tool_calls?.[0]).toEqual(call);
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
});
