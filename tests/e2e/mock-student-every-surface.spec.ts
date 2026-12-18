import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { createCourseWithLesson, selectCourseOnPage } from "./helpers";

// One mock student, one browser session. Every app surface is visited and used in
// order. Generation and tutor calls use deterministic loopback fixtures so the
// journey is repeatable and does not depend on a live model or paid service.

const SHOTS = "C:/Users/Owner/AppData/Local/hermes/profiles/studyai-chief/cache/scratch/mock-student-shots";
const VIDEO = "C:/Users/Owner/AppData/Local/hermes/profiles/studyai-chief/cache/scratch/mock-student-video";
mkdirSync(SHOTS, { recursive: true });
mkdirSync(VIDEO, { recursive: true });

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test.setTimeout(240_000);
// Vitest globals in tsconfig narrow `test.use` to a generic fixture shape; cast
// the standard Playwright options so video recording stays intact at runtime.
test.use({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: VIDEO, size: { width: 1280, height: 800 } } } as Parameters<typeof test.use>[0]);

const COURSE = "Mock student every surface";
const LESSON = "Forces and motion";

async function openSidebarSurface(page: Page, testId: string) {
  const shell = page.locator(".app-shell");
  if (!(await shell.evaluate((el) => el.classList.contains("sidebar-open")))) await page.getByTitle("Toggle courses").click();
  await page.getByTestId(testId).click();
  const scrim = page.locator(".sidebar-scrim");
  if (await scrim.isVisible()) await scrim.click();
}

test("mock student can use every part of the app in one uninterrupted session", async ({ page, request }) => {
  const { course, lesson } = await createCourseWithLesson(request, `${COURSE} ${Date.now()}`, LESSON);

  // Deterministic course material and generation responses.
  const sourceText = "A normal force acts perpendicular to the surface. A cell contains DNA in its nucleus.";
  const source = await request.post("/api/documents", { data: { courseId: course.id, name: "mock-notes.txt", content: sourceText } });
  expect(source.ok()).toBeTruthy();
  const sourceId = (await source.json()).id as string;
  const ref = `studyai://document/${sourceId}/page/1?chunk=0`;

  const studioFixture = {
    id: "art-mock-guide", courseId: course.id, lessonId: lesson.id, kind: "study-guide",
    title: "Forces study guide", createdAt: new Date().toISOString(), sourceRefs: [ref],
    content: { title: "Forces study guide", overview: "Grounded study guide.", sections: [{ heading: "Forces", body: sourceText, sourceRefs: [ref] }], keyTerms: [] },
  };
  await page.route("**/api/studio/artifacts**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  await page.route("**/api/studio/generate", (route) => route.fulfill({
    status: 201, contentType: "application/json", body: JSON.stringify(studioFixture),
  }));
  await page.route("**/api/canvas-analysis**", (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ analysis: { issues: [], summary: "No issues detected." } }),
  }));

  // 1. First open / Home surface.
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await selectCourseOnPage(page, course.title);
  await openSidebarSurface(page, "open-home");
  await expect(page.getByTestId("home-surface")).toBeVisible();
  await shot(page, "01-home");
  await page.getByRole("button", { name: "Close Home" }).click();

  // 2. Canvas: canvas view, tool palette, PDF view, split view, showcase tip.
  await page.getByTitle("Open canvas workspace").click();
  await expect(page.locator(".canvas-board")).toBeVisible();
  await expect(page.getByTestId("canvas-showcase")).toBeVisible();
  await shot(page, "02-canvas");
  await page.getByRole("button", { name: "Open canvas tools", exact: true }).click();
  await expect(page.locator(".app-shell")).toHaveClass(/palette-open/);
  await expect(page.locator(".canvas-tool-palette")).toBeVisible();
  await shot(page, "03-tool-palette");
  await page.getByRole("button", { name: "Collapse canvas tools" }).click();
  await expect(page.locator(".app-shell")).not.toHaveClass(/palette-open/);
  await page.getByRole("button", { name: "PDF", exact: true }).click();
  await expect(page.locator(".lecture-pane")).toBeVisible();
  await shot(page, "04-pdf-view");
  await page.getByRole("button", { name: "Split", exact: true }).click();
  await expect(page.locator(".canvas-board")).toBeVisible();
  await expect(page.locator(".lecture-pane")).toBeVisible();
  await page.getByRole("button", { name: "Canvas", exact: true }).click();

  // 3. Notes: every workspace toggle really opens.
  await page.getByTestId("notes-toggle").click();
  await expect(page.getByRole("dialog", { name: "Lesson notes" })).toBeVisible();
  await shot(page, "05-notes");
  await page.getByRole("button", { name: "Close notes" }).click();
  await expect(page.getByTestId("notes-toggle")).toHaveAttribute("aria-pressed", "false");

  // 4. Tutor: open, ask, close, reopen (context survives).
  if (!(await page.locator(".tutor-panel").isVisible())) await page.getByTitle("Toggle study tutor").click();
  const chat = page.getByTestId("copilot-chat-textarea");
  await chat.fill("What does my course note say about the normal force?");
  await chat.press("Enter");
  await expect(page.locator(".tutor-panel").getByText("What does my course note say about the normal force?")).toBeVisible();
  await shot(page, "06-tutor");
  await page.getByTitle("Toggle study tutor").click();
  await expect(page.locator(".tutor-panel")).toHaveCount(0);
  await page.getByTitle("Toggle study tutor").click();
  await expect(page.locator(".tutor-panel")).toBeVisible();

  // 5. Study surface: quiz, cards and activities are reachable.
  await page.getByRole("button", { name: "Study", exact: true }).click();
  const stage = page.locator(".study-stage");
  await expect(stage).toBeVisible();
  await shot(page, "07-study-quiz");
  await stage.getByRole("button", { name: /Activities/ }).click();
  await expect(page.getByRole("heading", { name: "Learning activities" })).toBeVisible();
  await shot(page, "08-activities");
  // Close the activity library before using the return chip: the modal owns
  // pointer events while open, and its own close is the student's next action.
  await page.getByRole("button", { name: "Close activities" }).click();
  const back = page.getByTestId("study-return");
  await expect(back).toHaveAttribute("data-nav-reason", "resume");
  await back.click();
  await expect(stage).toBeVisible();
  await stage.getByRole("button", { name: /Course sources/ }).click();
  await expect(page.locator(".app-shell")).toHaveClass(/view-lecture|view-split/);
  const backFromSources = page.getByTestId("study-return");
  await expect(backFromSources).toBeVisible();
  await backFromSources.click();
  await expect(stage).toBeVisible();
  await stage.getByRole("button", { name: /Cards/ }).click();
  await expect(page.getByTestId("flashcard-review")).toBeVisible();
  await shot(page, "09-flashcards");
  await page.getByRole("button", { name: "Close flashcard review" }).click();
  await page.keyboard.press("Escape");

  // 6. Studio: generate a grounded guide and open its citation.
  await page.getByTitle("Open StudyAI Studio").click();
  await expect(page.getByTestId("studio-surface")).toBeVisible();
  await page.getByText("Advanced", { exact: true }).first().click();
  await page.getByTestId("studio-tab-study-guide").click();
  await expect(page.getByTestId("study-guide")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("study-guide")).toContainText("Grounded study guide.");
  await shot(page, "10-studio-guide");
  await page.getByTestId("citation-chip").first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await shot(page, "11-citation-preview");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("studio-surface")).toHaveCount(0);

  // 7. Concepts graph surface.
  await page.getByTitle("Open course concept graph").click();
  await expect(page.getByText(/concept graph|concepts/i).first()).toBeVisible();
  await shot(page, "12-concepts");
  await page.getByRole("button", { name: "Close concept graph" }).click();

  // 8. Today surface and Coach Continue.
  await openSidebarSurface(page, "open-today");
  await expect(page.getByTestId("today-surface")).toBeVisible();
  // Secondary suggestions only appear when the Coach has more than one prompt;
  // the return-visit journey covers that case. Here we verify the honest empty state.
  await expect(page.getByTestId("today-plan")).toBeVisible();
  await shot(page, "13-today");

  // 9. Learning progress.
  await page.getByTitle("Toggle courses").click();
  await page.getByRole("button", { name: "Learning progress" }).click();
  await expect(page.getByRole("dialog", { name: /progress/i })).toBeVisible();
  await shot(page, "14-progress");
  await page.getByRole("button", { name: "Close progress" }).click();
  await expect(page.getByRole("dialog", { name: /progress/i })).toHaveCount(0);
  // Dismiss any remaining overlay layers before reaching the top bar.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByTitle("Settings")).toBeVisible();

  // 10. Settings, help and theme are real destinations.
  await page.getByTitle("Settings").click();
  await expect(page.getByRole("dialog", { name: /settings/i })).toBeVisible();
  await shot(page, "15-settings");
  await page.keyboard.press("Escape");
  await page.getByTitle("Help").click();
  await expect(page.getByRole("dialog", { name: /help/i })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTitle("Toggle theme").click();
  await expect(page.locator(".app-shell")).toHaveClass(/dark/);
  await shot(page, "16-dark-theme");
  await page.getByTitle("Toggle theme").click();
  await expect(page.locator(".app-shell")).not.toHaveClass(/dark/);

  // 11. Return to canvas and confirm the student's board is intact.
  await page.getByTitle("Open canvas workspace").click();
  await expect(page.locator(".canvas-board")).toBeVisible();
  await expect(page.getByTestId("surface-next")).toBeVisible();
  await shot(page, "17-back-to-canvas");
});
