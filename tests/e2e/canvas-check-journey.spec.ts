import { expect, test } from "@playwright/test";
import { createCourseWithLesson, selectCourseOnPage } from "./helpers";

type Recommendation = { concept: string | null; focus?: string; kind: string };

async function recommendations(request: import("@playwright/test").APIRequestContext, courseId: string, lessonId: string): Promise<Recommendation[]> {
  const response = await request.get(`/api/recommendations?course=${encodeURIComponent(courseId)}&lesson=${encodeURIComponent(lessonId)}`);
  const body = await response.json() as { recommendations: Recommendation[] };
  return body.recommendations;
}

test("a student check turns one wrong normal force into targeted practice without live model output", async ({ page, request }) => {
  test.setTimeout(120_000);
  const { course, lesson } = await createCourseWithLesson(request, `Canvas check ${Date.now()}`, "Forces lesson");
  await page.goto("/");
  await selectCourseOnPage(page, course.title);

  const listUrl = `/api/canvases?course=${encodeURIComponent(course.id)}&lesson=${encodeURIComponent(lesson.id)}`;
  await expect.poll(async () => (await (await request.get(listUrl)).json() as Array<{ id: string }>).length, { timeout: 15_000 }).toBeGreaterThan(0);
  const boards = await (await request.get(listUrl)).json() as Array<{ id: string; name: string }>;
  const boardId = boards[0].id;
  const boardUrl = `/api/canvases/${encodeURIComponent(boardId)}?course=${encodeURIComponent(course.id)}&lesson=${encodeURIComponent(lesson.id)}`;
  const row = await (await request.get(boardUrl)).json() as { revision: number; document: string };
  const document = JSON.parse(row.document) as { version: number; snapshot: unknown; objects: unknown[] };
  const saved = await request.post("/api/canvases", {
    data: {
      id: boardId, courseId: course.id, lessonId: lesson.id, name: boards[0].name,
      expectedRevision: row.revision,
      document: {
        ...document,
        objects: [{
          id: "fn-1", kind: "force", x: 400, y: 400, width: 10, height: 80,
          components: [80, 0, 0], units: "N", label: "F_N",
          pointOfApplication: { x: 400, y: 400 },
          geometry: { tail: { x: 400, y: 400 }, tip: { x: 480, y: 400 }, unitsPerCanvasUnit: 1 },
        }],
      },
    },
  });
  expect(saved.ok()).toBe(true);

  await page.reload();
  await selectCourseOnPage(page, course.title);
  expect((await recommendations(request, course.id, lesson.id)).some((item) => item.concept === "Normal force direction")).toBe(false);

  const check = page.getByTestId("check-diagram");
  await expect(check).toBeEnabled();
  await check.click();
  await expect(page.locator(".saved")).toContainText("Normal force direction", { timeout: 15_000 });
  expect((await recommendations(request, course.id, lesson.id)).some((item) => item.concept === "Normal force direction")).toBe(true);

  // Checking the same revision again is deduplicated; it stays understandable.
  await check.click();
  await expect(page.locator(".saved")).toContainText("Normal force direction", { timeout: 15_000 });
});

test("first-use showcase turns the canvas check into a one-click discovery", async ({ page, request }) => {
  test.setTimeout(120_000);
  const { course, lesson } = await createCourseWithLesson(request, `Showcase ${Date.now()}`, "Forces lesson");
  await page.goto("/");
  await selectCourseOnPage(page, course.title);
  // The wedge card is visible on first open, no tool-opening required.
  const showcase = page.getByTestId("canvas-showcase");
  await expect(showcase).toBeVisible();
  await expect(showcase).toContainText("spot a mistake in your drawing");
  await page.getByTestId("showcase-check").click();
  await expect(showcase).toHaveCount(0);
  await expect(page.locator('.saved')).toContainText("Normal force direction", { timeout: 20_000 });
  const recs = await request.get(`/api/recommendations?course=${encodeURIComponent(course.id)}&lesson=${encodeURIComponent(lesson.id)}`).then((r) => r.json());
  expect((recs.recommendations as Array<{ concept: string | null }>).some((item) => item.concept === "Normal force direction")).toBe(true);
});
