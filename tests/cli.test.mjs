import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { validateConfig } from "../lib/config.mjs";
import { setupProject } from "../lib/setup.mjs";
import { renderMarkdown } from "../lib/runner.mjs";

const valid = () => ({
  baseURL: "http://127.0.0.1:3000",
  screens: [{ name: "home", path: "/ui-preview" }],
  viewports: [{ name: "desktop", width: 1440, height: 900 }],
});

test("validates local URLs, unique names and rules", () => {
  assert.equal(validateConfig(valid()).screens[0].name, "home");
  assert.throws(() =>
    validateConfig({ ...valid(), baseURL: "https://example.com" }),
  );
  assert.throws(() =>
    validateConfig({
      ...valid(),
      screens: [{ name: "home", path: "//example.com" }],
    }),
  );
  assert.throws(() =>
    validateConfig({
      ...valid(),
      viewports: [valid().viewports[0], valid().viewports[0]],
    }),
  );
  assert.throws(() =>
    validateConfig({ ...valid(), rules: [{ selector: "p", styles: {} }] }),
  );
});

test("setup previews changes, preserves conflicts and is repeatable", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ui-preview-"));
  try {
    await mkdir(path.join(root, "src/app/ui-preview"), { recursive: true });
    await writeFile(path.join(root, "src/app/ui-preview/page.tsx"), "");
    const manifest = path.join(root, "package.json");
    await writeFile(
      manifest,
      JSON.stringify({ scripts: { "health:ui": "custom-check" } }),
    );
    const plan = await setupProject(root, "http://localhost:3000");
    assert.equal(plan.conflicts.length, 1);
    await assert.rejects(setupProject(root, "http://localhost:3000", true));
    assert.equal(
      JSON.parse(await readFile(manifest)).scripts["health:ui"],
      "custom-check",
    );
    await writeFile(manifest, JSON.stringify({ name: "example" }));
    await setupProject(root, "http://localhost:3000", true);
    const second = await setupProject(root, "http://localhost:3000");
    assert.deepEqual(second.files, []);
    assert.equal(
      JSON.parse(await readFile(manifest)).scripts["health:ui"],
      "ui-preview check --format json",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("markdown includes findings and screenshots", () => {
  const markdown = renderMarkdown({
    summary: { errors: 1, warnings: 0 },
    results: [
      {
        screen: "home",
        viewport: "desktop",
        screenshot: ".ui-preview/artifacts/home.png",
        findings: [
          {
            ruleId: "style-mismatch",
            severity: "error",
            selector: ".card",
            message: "Padding differs",
            property: "padding-top",
            expected: "16px",
            actual: "8px",
          },
        ],
      },
    ],
  });
  assert.match(markdown, /16px/);
  assert.match(markdown, /home\.png/);
});
