import { expect, test, type Page } from "@playwright/test";
import { createCourseWithLesson, selectCourseOnPage } from "./helpers";

async function openBoard(page: Page, title: string): Promise<void> {
  await page.goto("/");
  await selectCourseOnPage(page, title);
  await expect(page.locator(".canvas-board")).toBeVisible();
}

test("surface tools open by keyboard, close on Escape with focus restored, and close on outside click", async ({ page, request }) => {
  test.setTimeout(120_000);
  const { course } = await createCourseWithLesson(request);
  await openBoard(page, course.title);

  const opener = page.getByTestId("surface-tools-menu");
  await opener.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("surface-tools")).toBeVisible();
  await expect(opener).toHaveAttribute("aria-expanded", "true");

  await page.keyboard.press("Escape");
  await expect(page.getByTestId("surface-tools")).toHaveCount(0);
  await expect(opener).toBeFocused();

  await opener.click();
  await expect(page.getByTestId("surface-tools")).toBeVisible();
  await page.locator(".topbar .breadcrumbs").click();
  await expect(page.getByTestId("surface-tools")).toHaveCount(0);
  await expect(opener).toHaveAttribute("aria-expanded", "false");
});

test("keyboard activation closes the disclosure and lets the resulting dialog take focus", async ({ page, request }) => {
  test.setTimeout(120_000);
  const { course } = await createCourseWithLesson(request);
  await openBoard(page, course.title);

  const opener = page.getByTestId("surface-tools-menu");
  await opener.focus();
  await page.keyboard.press("Enter");
  const chemistry = page.getByTestId("surface-tools").getByRole("button", { name: "Chemistry", exact: true });
  await chemistry.focus();
  await page.keyboard.press("Enter");

  await expect(page.getByTestId("surface-tools")).toHaveCount(0);
  const dialog = page.getByRole("dialog", { name: "Scientific tools" });
  await expect(dialog).toBeVisible();
  // The dialog takes focus sensibly (its close control or the dialog itself).
  await expect.poll(() => dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("a real bounding-box audit finds no undersized or covered primary targets", async ({ page, request }) => {
  test.setTimeout(120_000);
  const { course } = await createCourseWithLesson(request);
  await openBoard(page, course.title);

  const problems = await page.evaluate(() => {
    const selectors = [
      ".topbar button",
      ".canvas-tools-bar button",
      ".surface-tools-button",
      ".open-tool-palette",
      ".canvas-actions .icon-button",
      ".app-shell > .surface-next-chip",
    ];
    const failures: string[] = [];
    for (const selector of selectors) {
      for (const element of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
        const style = getComputedStyle(element);
        if (style.visibility === "hidden" || style.display === "none" || element.closest("[hidden]")) continue;
        // This audit owns chrome and surface tools only. The Lewis control and graph
        // ports have their own contracts and are explicitly out of scope.
        if (element.closest("[data-testid^='lewis-'], [class*='lewis'], .react-flow__handle, .canvas-tool-palette")) continue;
        const box = element.getBoundingClientRect();
        if (box.width === 0 || box.height === 0) continue;
        const label = element.getAttribute("aria-label") || element.getAttribute("title") || element.textContent?.trim() || selector;
        if (Math.min(box.width, box.height) < 44) failures.push(`${label}: ${Math.round(box.width)}x${Math.round(box.height)}`);
        const centerX = box.x + box.width / 2, centerY = box.y + box.height / 2;
        if (centerX < 0 || centerY < 0 || centerX >= innerWidth || centerY >= innerHeight) continue;
        const top = document.elementFromPoint(centerX, centerY);
        if (!top || !(top === element || element.contains(top))) failures.push(`${label}: center is covered by ${top?.tagName}.${top?.className}`);
      }
    }
    return failures;
  });
  expect(problems).toEqual([]);
});

test("the palette publishes explicit workspace state instead of relying on :has()", async ({ page, request }) => {
  test.setTimeout(120_000);
  const { course } = await createCourseWithLesson(request);
  await openBoard(page, course.title);

  const shell = page.locator(".app-shell");
  const nextChip = page.getByTestId("surface-next");
  await expect(shell).not.toHaveClass(/\bpalette-open\b/);
  await expect(nextChip).toBeVisible();

  await page.getByRole("button", { name: "Open canvas tools", exact: true }).click();
  await expect(shell).toHaveClass(/\bpalette-open\b/);
  await expect(nextChip).toBeHidden();

  await page.getByRole("button", { name: "Collapse canvas tools" }).click();
  await expect(shell).not.toHaveClass(/\bpalette-open\b/);
  await expect(nextChip).toBeVisible();
});

test("navigation records whether a move was a recommendation or a resume", async ({ page, request }) => {
  test.setTimeout(120_000);
  const { course } = await createCourseWithLesson(request);
  await openBoard(page, course.title);

  await expect(page.getByTestId("surface-next")).toHaveAttribute("data-nav-reason", "recommendation");
  await page.getByRole("button", { name: "Study", exact: true }).click();
  const stage = page.locator(".study-stage");
  await expect(stage).toBeVisible();
  await stage.getByRole("button", { name: /Activities/ }).click();
  await expect(page.getByRole("heading", { name: "Learning activities" })).toBeVisible();
  await page.keyboard.press("Escape");

  const back = page.getByTestId("study-return");
  await expect(back).toHaveAttribute("data-nav-reason", "resume");
  await back.click();
  await expect(stage).toBeVisible();
});

test("canvas tools are reachable and activatable without a mouse", async ({ page, request }) => {
  test.setTimeout(120_000);
  const { course } = await createCourseWithLesson(request);
  await openBoard(page, course.title);

  const opener = page.getByRole("button", { name: "Open canvas tools", exact: true });
  await opener.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".canvas-tool-palette")).toBeVisible();

  const force = page.locator(".palette-tool").filter({ hasText: "Force" }).first();
  await force.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".science-mode-status")).toContainText("force");
});
