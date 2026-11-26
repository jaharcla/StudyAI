import { expect, test } from "@playwright/test";
import { createCourseWithLesson, selectCourseOnPage } from "./helpers";

/**
 * Regression for the stale-revision dead end found in the 2026-11-26 live UI review.
 * Simulates a real two-tab conflict: before the first conflict save, a "second tab"
 * advances the persisted revision. The client must then refresh its tracked revision
 * and use the current value for later saves. Old behaviour replayed [10, 10, 10, 11].
 */
test("a canvas save conflict refreshes the revision before later saves", async ({ page, request }) => {
  test.setTimeout(120_000);
  const { course, lesson } = await createCourseWithLesson(request);
  await page.goto("/");
  await selectCourseOnPage(page, course.title);
  await expect(page.getByRole("button", { name: "Choose canvas board" })).toBeVisible();
  await page.getByRole("button", { name: "Choose canvas board" }).click();
  await page.getByRole("button", { name: "New board" }).click();

  await page.getByRole("button", { name: "Draw — D", exact: true }).click();
  const board = (await page.locator(".canvas-board").boundingBox())!;
  const native = page.locator(".quickdraw-native").first();
  await native.focus();

  const revisions: number[] = [];
  let firstConflict = true;
  await page.route("**/api/canvases", async (route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    const body = req.postDataJSON() as { expectedRevision?: number; id?: string };
    if (typeof body.expectedRevision === "number") revisions.push(body.expectedRevision);
    if (firstConflict) {
      firstConflict = false;
      const boards = await request.get(`/api/canvases?course=${course.id}&lesson=${lesson.id}`);
      const rows = (await boards.json()) as Array<{ id: string; revision: number; document: unknown }>;
      const row = rows.find((item) => item.id === body.id);
      // Stand in for a second tab: persist one more revision before returning 409.
      const document = row?.document ?? { version: 1, objects: [] };
      await request.post("/api/canvases", { data: { id: body.id, courseId: course.id, lessonId: lesson.id, name: "Second tab", expectedRevision: row?.revision ?? 0, document } });
      return route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "Canvas revision is stale.", code: "stale_revision", currentRevision: (row?.revision ?? 0) + 1 }) });
    }
    return route.continue();
  });

  const stroke = async (offset: number) => {
    await native.focus();
    await page.mouse.move(board.x + 120 + offset, board.y + 120);
    await page.mouse.down();
    await page.mouse.move(board.x + 180 + offset, board.y + 180, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(900);
  };

  await stroke(0);
  expect(revisions.length).toBeGreaterThanOrEqual(1);
  const staleRevision = revisions[0];

  // The student must see a visible, actionable conflict notice — not the hidden
  // legacy .saved span. Assert real DOM visibility and both recovery choices.
  const notice = page.getByTestId("canvas-save-notice");
  await expect(notice).toBeVisible();
  await expect(notice).toHaveAttribute("role", "status");
  await expect(notice).toContainText("Canvas changed elsewhere");
  await expect(page.getByTestId("reload-board")).toBeVisible();
  await expect(page.getByTestId("overwrite-board")).toBeVisible();

  await stroke(40);
  await stroke(80);

  // Later saves must not replay the exact revision that was just rejected.
  expect(revisions.slice(1)).not.toContain(staleRevision);
});
