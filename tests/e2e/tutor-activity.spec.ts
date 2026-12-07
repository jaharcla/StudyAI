import { expect, test } from "@playwright/test";
import { createCourseWithLesson, selectCourseOnPage } from "./helpers";

type Seam = (input: { domain: "force" | "graph" }) => Promise<{ status: string; message: string }>;

test("Tutor activity handler selects the requested course-backed domain, preserves the original board, and opens a real graded exercise", async ({ page, request }) => {
  test.setTimeout(120_000);
  const { course, lesson } = await createCourseWithLesson(request, `Tutor exercise ${Date.now()}`, "Motion and graphs");
  const importText = async (name: string, content: string) => {
    const response = await request.post("/api/document-intelligence/import", { data: { courseId: course.id, lessonId: lesson.id, files: [{ name, contentBase64: Buffer.from(content).toString("base64") }] } });
    expect(response.ok(), await response.text()).toBeTruthy();
  };
  await importText("Motion.txt", "Net force equals mass times acceleration. A velocity-time graph has slope equal to acceleration.");
  await page.goto("/");
  await selectCourseOnPage(page, course.title);
  await expect(page.getByRole("button", { name: /Choose canvas board/ })).toBeVisible();
  const boardList = async () => (await request.get(`/api/canvases?course=${course.id}&lesson=${lesson.id}`)).json() as Promise<Array<{id: string}>>;
  await expect.poll(async () => (await boardList()).length).toBeGreaterThan(0);
  const original = await boardList();
  const invoke = async (domain: "force" | "graph") => page.evaluate(async (domain) => (window as Window & { __studyaiMakeCourseActivity?: Seam }).__studyaiMakeCourseActivity?.({ domain }), domain);
  await page.waitForFunction(() => typeof (window as Window & { __studyaiMakeCourseActivity?: Seam }).__studyaiMakeCourseActivity === "function");
  expect(await invoke("graph")).toMatchObject({ status: "error", message: expect.stringContaining("No matching course evidence") });
  expect(await boardList()).toEqual(original);
  await importText("Linear graphs.txt", "The slope of a linear graph is rise over run. The intercept is the y-value when x is zero.");
  expect(await invoke("graph")).toMatchObject({ status: "ok", message: expect.stringContaining("Interpret a linear graph") });
  await expect(page.getByRole("heading", { name: "What is the slope of the current linked graph?" })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-kind="graph"]')).toHaveCount(1);
  await page.getByRole("textbox", { name: "Activity answer" }).fill("2");
  await page.getByRole("button", { name: "Check answer" }).click();
  await expect(page.getByText("All tasks complete")).toBeVisible();
  const boards = await boardList();
  expect(boards.map((board) => board.id)).toEqual(expect.arrayContaining(original.map((board) => board.id)));
  expect(boards.length).toBe(original.length + 1);
  const response = await request.get(`/api/activities?course=${course.id}&lesson=${lesson.id}`);
  expect((await response.json()).attempts[0].attempt).toMatchObject({ status: "completed", responses: [{ result: { status: "correct" } }] });
});
