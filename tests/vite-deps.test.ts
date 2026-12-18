import { describe, expect, it } from "vitest";
import { resolveConfig } from "vite";

describe("dev server dependencies", () => {
  it("pre-bundles react-pdf so the first Lecture view does not wait for on-demand optimization", async () => {
    const config = await resolveConfig({ configFile: "vite.config.ts" }, "serve");
    expect(config.optimizeDeps.include).toContain("react-pdf");
  });
});
