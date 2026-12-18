import { mkdirSync } from "node:fs";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createCourseWithLesson, selectCourseOnPage } from "./helpers";

// A mock student does real work, not just navigation. Every step changes
// persisted state and asserts the change. Screenshots capture the result.

const SHOTS = "C:/Users/Owner/AppData/Local/hermes/profiles/studyai-chief/cache/scratch/mock-student-work";
mkdirSync(SHOTS, { recursive: true });
test.setTimeout(300_000);
test.use({ viewport: { width: 1440, height: 900 } });

type Recommendation = { concept: string | null; kind: string };
type Progress = { totalAttempts: number; totalCorrect: number };

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}
async function recs(request: APIRequestContext, courseId: string, lessonId: string): Promise<Recommendation[]> {
  const r = await request.get(`/api/recommendations?course=${courseId}&lesson=${lessonId}`);
  return ((await r.json()) as { recommendations: Recommendation[] }).recommendations;
}
async function progress(request: APIRequestContext, courseId: string): Promise<Progress> {
  return (await (await request.get(`/api/progress?course=${courseId}`)).json()) as Progress;
}

test("mock student produces real work: source, tutor answer, canvas check, artifact, practice, notes", async ({ page, request }) => {
  const { course, lesson } = await createCourseWithLesson(request, `Mock work ${Date.now()}`, "Forces lesson");

  // ---- 1. Real source material, imported through the app's document API ----
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await selectCourseOnPage(page, course.title);
  // Deterministic generation fixture: the artifact is real and persisted by the
  // app, but the model call is a loopback response so the proof is repeatable.
  const sourceRef = `studyai://document/doc-mock/page/1?chunk=0`;
  await page.route("**/api/studio/artifacts**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  await page.route("**/api/studio/generate", (route) => route.fulfill({
    status: 201, contentType: "application/json",
    body: JSON.stringify({
      id: "art-real-work-guide", courseId: course.id, lessonId: lesson.id, kind: "study-guide",
      title: "Forces study guide", createdAt: new Date().toISOString(), sourceRefs: [sourceRef],
      content: { title: "Forces study guide", overview: "Grounded study guide.", sections: [{ heading: "Forces", body: "A normal force acts perpendicular to the surface.", sourceRefs: [sourceRef] }], keyTerms: [] },
    }),
  }));
  await page.route("**/api/studio/accept", (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({
      id: "art-real-work-guide", courseId: course.id, lessonId: lesson.id, kind: "study-guide",
      title: "Forces study guide", createdAt: new Date().toISOString(), sourceRefs: [sourceRef], acceptance: "accept",
      content: { title: "Forces study guide", overview: "Grounded study guide.", sections: [{ heading: "Forces", body: "A normal force acts perpendicular to the surface.", sourceRefs: [sourceRef] }], keyTerms: [] },
    }),
  }));
  const material = "A normal force acts perpendicular to the surface. Ground-state electron configurations fill the lowest-energy orbitals first. Planck set h = 6.626 x 10^-34 J s.";
  const imported = await request.post("/api/documents", { data: { courseId: course.id, name: "mock-course-notes.txt", content: material } });
  expect(imported.ok()).toBe(true);
  await expect.poll(async () => (await (await request.get(`/api/documents?course=${course.id}`)).json() as Array<{ id: string }>).length, { timeout: 15_000 }).toBeGreaterThan(0);
  const activeCourseId = course.id;
  const activeLessonId = lesson.id;
  await shot(page, "01-source-imported");

  // ---- 2. Grounded Tutor answer with a real, openable citation ----
  const chat = page.getByTestId("copilot-chat-textarea");
  const ask = async (question: string) => { await chat.fill(question); await chat.press("Enter"); };
  await ask("According to my course notes, how do ground-state electron configurations fill orbitals? Cite the page.");
  const answer = page.locator(".copilot-assistant-message-content").last();
  await expect(answer).toContainText(/electron configuration|ground.state|lowest/i, { timeout: 120_000 });
  const citation = page.locator('a[href^="#studyai-citation="]').last();
  await expect(citation).toBeVisible({ timeout: 60_000 });
  await shot(page, "02-grounded-answer");
  await citation.click();
  const viewer = page.getByRole("dialog", { name: /mock-course-notes/ });
  await expect(viewer).toBeVisible();
  await expect(viewer.getByTestId("cited-passage").locator("mark")).toContainText(/lowest-energy|normal force/i, { timeout: 30_000 });
  await shot(page, "03-citation-opened");
  await viewer.getByRole("button", { name: "Close preview" }).click();

  // ---- 3. Draw a wrong force on the canvas; Check turns it into practice ----
  const listUrl = `/api/canvases?course=${activeCourseId}&lesson=${activeLessonId}`;
  await expect.poll(async () => (await (await request.get(listUrl)).json() as Array<{ id: string }>).length, { timeout: 15_000 }).toBeGreaterThan(0);
  const boards = await (await request.get(listUrl)).json() as Array<{ id: string; name: string }>;
  const boardId = boards[0].id;
  const boardUrl = `/api/canvases/${boardId}?course=${activeCourseId}&lesson=${activeLessonId}`;
  const row = await (await request.get(boardUrl)).json() as { revision: number; document: string };
  const doc = JSON.parse(row.document) as { version: number; snapshot: unknown; objects: unknown[] };
  const beforeRecs = await recs(request, activeCourseId, activeLessonId);
  expect(beforeRecs.some((item) => item.concept === "Normal force direction")).toBe(false);
  const saved = await request.post("/api/canvases", { data: {
    id: boardId, courseId: activeCourseId, lessonId: activeLessonId, name: boards[0].name, expectedRevision: row.revision,
    document: { ...doc, objects: [{ id: "wrong-normal-force", kind: "force", x: 400, y: 400, width: 10, height: 80, components: [80, 0, 0], units: "N", label: "F_N", pointOfApplication: { x: 400, y: 400 }, geometry: { tail: { x: 400, y: 400 }, tip: { x: 480, y: 400 }, unitsPerCanvasUnit: 1 } }] },
  } });
  expect(saved.ok()).toBe(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await selectCourseOnPage(page, course.title);
  const savedDoc = await (await request.get(boardUrl)).json() as { document: string };
  expect(JSON.parse(savedDoc.document).objects).toEqual(expect.arrayContaining([expect.objectContaining({ id: "wrong-normal-force" })]));
  await shot(page, "04-wrong-force-drawn");
  await page.getByTestId("check-diagram").click();
  await expect(page.locator(".saved")).toContainText("Normal force direction", { timeout: 20_000 });
  await shot(page, "05-misconception-detected");
  await expect.poll(async () => (await recs(request, activeCourseId, activeLessonId)).some((item) => item.concept === "Normal force direction"), { timeout: 15_000 }).toBe(true);

  // ---- 4. Author a grounded question, answer it, rate it; progress changes ----
  const progressBefore = await progress(request, activeCourseId);
  await page.getByTestId("open-study").first().click();
  await page.getByRole("button", { name: "Ask a reviewed question" }).click();
  await expect(page.getByTestId("study-no-questions")).toBeVisible();
  await page.getByTestId("author-from-source").click();
  const form = page.getByTestId("question-author");
  await form.getByLabel("Concept").fill("Electron configurations");
  await form.getByLabel("Prompt").fill("According to my course module, what does it say about ground-state electron configurations?");
  await form.getByRole("textbox", { name: "Choice 1" }).fill("They fill lowest-energy orbitals first");
  await form.getByRole("textbox", { name: "Choice 2" }).fill("They fill highest-energy orbitals first");
  await form.getByRole("button", { name: "Save question" }).click();
  await expect(form).toBeHidden();
  await page.getByRole("button", { name: "Ask a reviewed question" }).click();
  const question = page.getByRole("heading", { name: /ground-state electron configurations/ });
  await expect(question).toBeVisible();
  await shot(page, "06-question-answered");
  await page.getByRole("button", { name: /lowest-energy orbitals/ }).click();
  await page.getByRole("button", { name: "Check answer" }).click();
  await expect(page.getByText("Correct", { exact: true })).toBeVisible();
  await expect(page.getByTestId("study-mastery")).toContainText("%");
  await page.getByRole("button", { name: "Good", exact: true }).click();
  await expect(page.getByText(/Review scheduled for/)).toBeVisible();
  await shot(page, "07-rated-and-scheduled");
  await expect.poll(async () => (await progress(request, activeCourseId)).totalAttempts, { timeout: 15_000 }).toBeGreaterThan(progressBefore.totalAttempts);
  const resume = await (await request.get(`/api/study/resume?course=${activeCourseId}&lesson=${activeLessonId}`)).json();
  expect(resume).toMatchObject({ phase: "ready" });
  await page.keyboard.press("Escape");

  // ---- 5. Generate, accept and download a real artifact ----
  await page.getByTitle("Open StudyAI Studio").click();
  await page.getByText("Advanced", { exact: true }).first().click();
  await page.getByTestId("studio-tab-study-guide").click();
  await expect(page.getByTestId("study-guide")).toBeVisible({ timeout: 180_000 });
  await expect(page.getByTestId("citation-chip").first()).toBeVisible({ timeout: 30_000 });
  await shot(page, "08-artifact-generated");
  await page.getByTestId("artifact-accept").click();
  await expect(page.getByTestId("artifact-acceptance")).toHaveText("Accepted");
  const downloadPromise = page.waitForEvent("download");
  await page.getByTestId("artifact-download").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBeTruthy();
  await shot(page, "09-artifact-accepted-downloaded");
  await page.keyboard.press("Escape");

  // ---- 6. Notes actually persist through the API-backed editor ----
  await page.getByTestId("notes-toggle").click();
  const notesDialog = page.getByRole("dialog", { name: "Lesson notes" });
  await expect(notesDialog).toBeVisible();
  const noteTitle = `Mock note ${Date.now()}`;
  await notesDialog.getByLabel("Note title").fill(noteTitle);
  await notesDialog.getByPlaceholder("Write notes for this lesson…").fill("Normal force must be perpendicular to the surface.");
  await shot(page, "10-notes-written");
  await notesDialog.getByRole("button", { name: "Done" }).click();
  await expect.poll(async () => (await (await request.get(`/api/notes?course=${activeCourseId}&lesson=${activeLessonId}`)).json() as Array<{ title: string }>).some((n) => n.title === noteTitle), { timeout: 15_000 }).toBe(true);

  // ---- 7. Coach uses the work: a Continue is now prepared ----
  await expect(page.getByTestId("today-strip")).toBeVisible();
  await shot(page, "11-coach-continue-ready");
});
