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

test("canvas chrome has one tool surface and one disclosure for secondary tools", async ({ page }) => {
  const { course } = await createCourseWithLesson(page.request, `Cohesion chrome ${Date.now()}`, "Workspace lesson");
  await openCourse(page, course.title);

  await expect(page.locator(".workspace-toolbar")).toHaveCount(0);
  await expect(page.locator(".canvas-tools-bar")).toHaveCount(1);

  const surface = page.getByTestId("canvas-tool-surface");
  await expect(surface).toHaveCount(1);
  await expect(page.locator(".topbar").locator(surface)).toHaveCount(1);
  await expect(surface.locator(".view-switch button")).toHaveCount(3);
  await expect(surface.locator(".view-switch .current")).toHaveCount(1);
  await expect(surface.locator(".view-switch button").filter({ hasText: "Notes" })).toHaveCount(0);
  await expect(surface.getByTestId("notes-toggle")).toHaveAttribute("aria-pressed", "false");

  const more = page.getByTestId("surface-tools-menu");
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("surface-tools")).toHaveCount(0);
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  const menu = page.getByTestId("surface-tools");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("button", { name: "Activities" })).toBeVisible();
  await expect(menu.getByRole("button", { name: "Chemistry" })).toBeVisible();
  await expect(menu.getByRole("button", { name: "Library" })).toBeVisible();
  await expect(menu.getByText("Board options")).toBeVisible();
  await expect(menu.getByLabel("Palm rejection")).toBeVisible();
  await more.click();
  await expect(page.getByTestId("surface-tools")).toHaveCount(0);
});

test("the tutor is a docked sidecar that can be closed and reopened", async ({ page }) => {
  const { course } = await createCourseWithLesson(page.request, `Cohesion tutor ${Date.now()}`, "Sidecar lesson");
  await openCourse(page, course.title);

  const tutor = page.getByTestId("tutor-sidecar");
  await expect(tutor).toBeVisible();
  await expect(page.getByTestId("tutor-toggle")).toHaveAttribute("aria-pressed", "true");
  const board = await page.locator(".canvas-board").boundingBox();
  const panel = await tutor.boundingBox();
  expect(board).not.toBeNull();
  expect(panel).not.toBeNull();
  expect(board!.x + board!.width).toBeLessThanOrEqual(panel!.x + 1);
  expect(await tutor.evaluate((element) => getComputedStyle(element).boxShadow)).toBe("none");

  await page.getByTestId("tutor-toggle").click();
  await expect(tutor).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Open tutor/i })).toBeVisible();
  await page.getByRole("button", { name: /Open tutor/i }).click();
  await expect(tutor).toBeVisible();
  await expect(page.getByTestId("tutor-toggle")).toHaveAttribute("aria-pressed", "true");
});

test("warm-paper tokens and quieter hierarchy survive in light and dark", async ({ page }) => {
  const { course } = await createCourseWithLesson(page.request, `Cohesion tokens ${Date.now()}`, "Paper lesson");
  await openCourse(page, course.title);

  const light = await page.evaluate(() => {
    const shell = document.querySelector(".app-shell")!;
    const topbar = document.querySelector(".topbar")!;
    const card = document.querySelector(".tutor-context .context-card")!;
    return {
      shell: getComputedStyle(shell).backgroundColor,
      topbarHeight: getComputedStyle(topbar).height,
      cardBorder: getComputedStyle(card).borderTopStyle,
      cardBackground: getComputedStyle(card).backgroundColor,
    };
  });
  expect(light.shell).toBe("rgb(244, 241, 234)");
  expect(parseFloat(light.topbarHeight)).toBe(64);
  expect(light.cardBorder).toBe("none");
  expect(light.cardBackground).toBe("rgb(243, 231, 223)");

  await page.getByTitle("Toggle theme").click();
  const dark = await page.evaluate(() => getComputedStyle(document.querySelector(".app-shell")!).backgroundColor);
  expect(dark).toBe("rgb(28, 26, 23)");
});

test("the Lewis structure control stays intact beside the sidecar", async ({ page }) => {
  const { course } = await createCourseWithLesson(page.request, `Cohesion lewis ${Date.now()}`, "Bonding lesson");
  await openCourse(page, course.title);

  const opener = page.getByRole("button", { name: "Open canvas tools", exact: true });
  if (await opener.isVisible()) await opener.click();
  await page.getByRole("button", { name: "Lewis structure", exact: true }).click();

  const sidebar = page.locator(".lewis-sidebar");
  await expect(sidebar).toBeVisible();
  await expect(page.getByTestId("lewis-place")).toBeVisible();
  await expect(page.getByTestId("lewis-element-row-O")).toBeVisible();
  await expect(page.getByTestId("lewis-connect")).toBeVisible();
  await expect(page.getByTestId("lewis-finish")).toBeVisible();
  await expect(page.getByTestId("tutor-sidecar")).toBeVisible();

  await page.getByRole("button", { name: "Close Lewis tools", exact: true }).click();
  await expect(sidebar).toHaveCount(0);
});

test("phone width keeps the canvas usable with the tutor as a sheet", async ({ page }) => {
  const { course } = await createCourseWithLesson(page.request, `Cohesion phone ${Date.now()}`, "Phone lesson");
  await page.setViewportSize({ width: 375, height: 812 });
  await openCourse(page, course.title);

  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  await expect(page.locator(".canvas-board")).toBeVisible();
  const panel = await page.getByTestId("tutor-sidecar").boundingBox();
  expect(panel).not.toBeNull();
  expect(panel!.width).toBe(375);
  expect(panel!.height).toBeGreaterThan(400);
  expect(panel!.y).toBeGreaterThan(200);
});
