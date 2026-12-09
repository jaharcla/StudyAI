import { expect, test } from "@playwright/test";
import { createCourseWithLesson, selectCourseOnPage } from "./helpers";

test("Socratic mode is optional and remains selected after reload", async ({ page, request }) => {
  const { course } = await createCourseWithLesson(request, "Socratic persistence " + Date.now(), "Guided problem");
  await page.goto("/");
  await selectCourseOnPage(page, course.title);
  const mode = page.getByLabel("Teaching mode");
  await expect(mode).toHaveValue("direct");
  await mode.selectOption("socratic");
  await expect(page.getByTestId("tutor-mode-control")).toContainText("progressive hints");
  await page.reload();
  await selectCourseOnPage(page, course.title);
  await expect(page.getByLabel("Teaching mode")).toHaveValue("socratic");
  await page.getByLabel("Teaching mode").selectOption("direct");
  await expect(page.getByTestId("tutor-mode-control")).toContainText("worked solutions");
});

test("Challenge mode can be selected independently", async ({ page, request }) => {
  const { course } = await createCourseWithLesson(request, "Challenge persistence " + Date.now(), "Guided claim");
  await page.goto("/");
  await selectCourseOnPage(page, course.title);
  await page.getByLabel("Teaching mode").selectOption("challenge");
  await expect(page.getByTestId("tutor-mode-control")).toContainText("test assumptions");
  await page.reload();
  await selectCourseOnPage(page, course.title);
  await expect(page.getByLabel("Teaching mode")).toHaveValue("challenge");
});

test("guided-mode controls send a real scoped new-problem turn without a model", async ({ page, request }) => {
  const { course } = await createCourseWithLesson(request, "Socratic mode smoke " + Date.now(), "Guided problem");
  await page.goto("/");
  await selectCourseOnPage(page, course.title);
  await page.getByLabel("Teaching mode").selectOption("socratic");
  await expect(page.getByRole("button", { name: "More specific hint" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Test my understanding" })).toBeVisible();
  await page.getByRole("button", { name: "New problem", exact: true }).click();
  await expect(page.getByTestId("copilot-assistant-message").last()).toContainText("What new problem or claim would you like to investigate?", { timeout: 30000 });
});
