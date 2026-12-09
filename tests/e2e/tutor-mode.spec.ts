import { expect, test } from "@playwright/test";

test("Socratic mode is optional and remains selected after reload", async ({ page }) => {
  await page.goto("/");
  const mode = page.getByLabel("Teaching mode");
  await expect(mode).toHaveValue("direct");
  await mode.selectOption("socratic");
  await expect(page.getByTestId("tutor-mode-control")).toContainText("progressive hints");
  await page.reload();
  await expect(page.getByLabel("Teaching mode")).toHaveValue("socratic");
  await page.getByLabel("Teaching mode").selectOption("direct");
  await expect(page.getByTestId("tutor-mode-control")).toContainText("worked solutions");
});

test("Challenge mode can be selected independently", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Teaching mode").selectOption("challenge");
  await expect(page.getByTestId("tutor-mode-control")).toContainText("test assumptions");
  await page.reload();
  await expect(page.getByLabel("Teaching mode")).toHaveValue("challenge");
});
