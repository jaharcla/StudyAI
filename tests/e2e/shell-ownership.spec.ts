import { expect, test, type Page } from "@playwright/test";
import { createCourseWithLesson, selectCourseOnPage } from "./helpers";

test.setTimeout(120_000);

async function openCourse(page: Page, title: string) {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await selectCourseOnPage(page, title);
  const scrim = page.locator(".sidebar-scrim");
  if (await scrim.isVisible()) await scrim.click();
  await expect(page.locator(".scientific-layer")).toBeVisible();
}

// A recommendation only exists when the lesson has reviewed, cited work.
async function seededLesson(page: Page, width: number) {
  const { course, lesson } = await createCourseWithLesson(page.request, `Shell ownership ${width} ${Date.now()}`, "Layout lesson");
  const document = await page.request.post("/api/documents", {
    data: { courseId: course.id, name: "layout-notes.txt", content: "Energy is stored in chemical bonds." },
  });
  expect(document.ok()).toBeTruthy();
  const documentId = (await document.json()).id as string;
  const question = await page.request.post("/api/study/questions", {
    data: {
      courseId: course.id, lessonId: lesson.id, concept: "Chemical bonds",
      prompt: "Where is energy stored?", choices: [{ id: "a", text: "In bonds" }, { id: "b", text: "Nowhere" }],
      correctChoice: "a", explanation: "The source says energy is stored in bonds.",
      sourceDocumentId: documentId, sourceExcerpt: "Energy is stored in chemical bonds.", reviewed: true,
    },
  });
  expect(question.status()).toBe(201);
  return course;
}

for (const width of [375, 768, 1280]) {
  test(`shell ownership at ${width}px keeps one owner per action in light and dark`, async ({ page }) => {
    const course = await seededLesson(page, width);
    await page.setViewportSize({ width, height: 812 });
    await openCourse(page, course.title);

    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);

    // One tool owner: the palette is closed until a student opens it.
    await expect(page.locator(".canvas-tool-palette")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Open canvas tools", exact: true })).toBeVisible();

    const compact = width <= 760;
    const nav = page.getByTestId("app-nav");
    const topDestinations = page.locator(".immersive-actions");
    if (compact) {
      await expect(nav).toBeVisible();
      await expect(nav.getByRole("button")).toHaveCount(4);
      await expect(topDestinations).toHaveCount(0);
    } else {
      await expect(nav).toHaveCount(0);
      await expect(topDestinations.locator("button")).toHaveCount(4);
    }

    // The strip owns Continue; the Tutor only references the recommendation.
    await expect(page.getByTestId("today-continue")).toHaveCount(1);
    await expect(page.getByTestId("coach-continue")).toHaveCount(1);
    await expect(page.getByTestId("coach-continue")).toContainText("Open step");
    await expect(page.getByText("Recommended in Today")).toBeVisible();

    // Today keeps its own band; it never covers the board.
    const strip = await page.getByTestId("today-strip").boundingBox();
    const area = await page.locator(".work-area").boundingBox();
    expect(strip).not.toBeNull();
    expect(area).not.toBeNull();
    expect(area!.y).toBeGreaterThanOrEqual(strip!.y + strip!.height - 1);

    const light = await page.evaluate(() => ({
      shell: getComputedStyle(document.querySelector(".app-shell")!).backgroundColor,
      nav: document.querySelector(".app-nav") ? getComputedStyle(document.querySelector(".app-nav")!).backgroundColor : null,
    }));
    expect(light.shell).toBe("rgb(244, 241, 234)");
    if (compact) expect(light.nav).toBe("rgb(255, 253, 248)");

    await page.getByTitle("Toggle theme").click();
    expect(await page.evaluate(() => getComputedStyle(document.querySelector(".app-shell")!).backgroundColor)).toBe("rgb(28, 26, 23)");

    const tutor = await page.getByTestId("tutor-sidecar").boundingBox();
    const board = await page.locator(".canvas-board").boundingBox();
    expect(tutor).not.toBeNull();
    expect(board).not.toBeNull();
    if (compact) {
      // Sheet overlays the full-height canvas band and sits above the bottom bar.
      expect(tutor!.width).toBe(width);
      expect(tutor!.y).toBeGreaterThan(200);
      expect(area!.y + area!.height).toBeGreaterThan(tutor!.y);

      await page.getByTestId("tutor-toggle").click();
      await expect(page.getByTestId("tutor-sidecar")).toHaveCount(0);
      await expect(page.locator(".canvas-board")).toBeVisible();
      const reopen = await page.getByRole("button", { name: /Open tutor/i }).boundingBox();
      expect(reopen).not.toBeNull();
      expect(reopen!.y + reopen!.height).toBeLessThanOrEqual(812 - 56);
    } else {
      expect(board!.x + board!.width).toBeLessThanOrEqual(tutor!.x + 1);
    }
  });
}
