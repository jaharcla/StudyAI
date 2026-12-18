import { expect, test } from "@playwright/test";
import { createCourseWithLesson, selectCourseOnPage } from "./helpers";

/**
 * Regression guard: the Lewis structure control keeps the same DOM contract,
 * dock position, keyboard activation and pointer activation after the chrome work.
 */
test("the Lewis structure control is unchanged by chrome and action-boundary work", async ({ page, request }) => {
  test.setTimeout(120_000);
  const { course } = await createCourseWithLesson(request, `Lewis guard ${Date.now()}`, "Bonding");
  await page.goto("/");
  await selectCourseOnPage(page, course.title);
  const scrim = page.locator(".sidebar-scrim");
  if (await scrim.isVisible()) await scrim.click();

  const opener = page.getByRole("button", { name: "Open canvas tools", exact: true });
  if (await opener.isVisible()) await opener.click();
  await page.getByRole("button", { name: "Lewis structure", exact: true }).click();

  const toolbar = page.getByRole("toolbar", { name: "Lewis tools" });
  await expect(toolbar).toBeVisible();
  for (const testId of ["lewis-place", "lewis-element-row-C", "lewis-element-row-O", "lewis-connect", "lewis-bond-row-toggle", "lewis-finish"]) {
    await expect(page.getByTestId(testId)).toBeVisible();
  }
  const palette = (await page.locator(".canvas-tool-palette").boundingBox())!;
  const dock = (await toolbar.boundingBox())!;
  expect(dock.x).toBeGreaterThanOrEqual(palette.x + palette.width);
  expect(dock.x - (palette.x + palette.width)).toBeLessThan(24);

  const bondToggle = page.getByTestId("lewis-bond-row-toggle");
  await bondToggle.focus();
  await expect(bondToggle).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByTestId("lewis-bond-2").click();
  await expect(bondToggle).toContainText("Double");

  await page.getByTestId("lewis-bond-row-toggle").click();
  await page.getByTestId("lewis-bond-1").click();
  await expect(page.getByTestId("lewis-bond-row-toggle")).toContainText("Single");
});
