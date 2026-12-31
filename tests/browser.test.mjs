import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { runAudit } from "../lib/runner.mjs";
import { inspectDocument } from "../lib/checks.mjs";
import { writeBaseline } from "../lib/design.mjs";

test("normalizes recorded font serialization while detecting real style changes", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ui-preview-fonts-"));
  let color = "black";
  const server = createServer((_req, res) => {
    res.setHeader("Content-Type", "text/html");
    res.end(`<html><body><p class="card" style="font-family:Arial,sans-serif;color:${color}">Text</p></body></html>`);
  });
  try {
    await writeFile(path.join(root, "package.json"), "{}");
    await symlink(
      path.join(process.env.UI_PREVIEW_TEST_APP ?? fileURLToPath(new URL("..", import.meta.url)), "node_modules"),
      path.join(root, "node_modules"),
      "dir",
    );
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const properties = ["font-family", "color"];
    const config = {
      baseURL: `http://127.0.0.1:${server.address().port}`,
      screens: [{ name: "home", path: "/" }],
      viewports: [{ name: "desktop", width: 1000, height: 800 }],
      design: { selectors: [".card"], properties },
      checks: { overflow: "off" },
    };
    const recorded = await runAudit(config, root, { recordDesign: true });
    assert.equal(recorded.exitCode, 0);
    for (const element of recorded.results[0].design)
      element.styles["font-family"] = element.styles["font-family"].replace(/,\s*/g, ",   ");
    await writeBaseline(root, recorded.results, properties);
    assert.equal((await runAudit(config, root)).exitCode, 0);
    color = "red";
    const changed = await runAudit(config, root);
    assert.ok(changed.results[0].findings.some((finding) => finding.property === "color"));
    assert.equal(changed.exitCode, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});

test("browser detects rendered style and overflow violations", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ui-preview-browser-"));
  const server = createServer((_req, res) => {
    res.setHeader("Content-Type", "text/html");
    res.end(
      '<html><body style="margin:0;background:white"><div class="card" style="width:900px;padding:8px;color:#eee">Sample text</div><div class="clipped" style="width:20px;overflow:hidden;white-space:nowrap">Clipped text</div></body></html>',
    );
  });
  try {
    await writeFile(path.join(root, "package.json"), "{}");
    await symlink(
      path.join(
        process.env.UI_PREVIEW_TEST_APP ??
          fileURLToPath(new URL("..", import.meta.url)),
        "node_modules",
      ),
      path.join(root, "node_modules"),
      "dir",
    );
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const report = await runAudit(
      {
        baseURL: `http://127.0.0.1:${server.address().port}`,
        screens: [{ name: "home", path: "/" }],
        viewports: [{ name: "mobile", width: 390, height: 844 }],
        rules: [{ selector: ".card", styles: { "padding-top": "16px" } }],
        checks: { overflow: "error", contrast: "warning", clipping: "warning" },
        clippingSelectors: [".clipped"],
      },
      root,
    );
    assert.equal(report.exitCode, 1);
    const ids = report.results[0].findings.map((f) => f.ruleId);
    assert.ok(ids.includes("style-mismatch"));
    assert.ok(ids.includes("horizontal-overflow"));
    assert.ok(ids.includes("text-contrast"));
    assert.ok(ids.includes("text-clipping"));
    assert.ok(report.results[0].screenshot);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});

test("resolves relative styles in context and identifies each failing element", async () => {
  const root =
    process.env.UI_PREVIEW_TEST_APP ??
    fileURLToPath(new URL("..", import.meta.url));
  const { chromium } = (await import("node:module")).createRequire(
    path.join(root, "package.json"),
  )("@playwright/test");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1000, height: 800 },
    });
    await page.setContent(
      '<div style="width:200px;font-size:20px"><div class="card" style="font-size:1.5em;padding:10%">Correct</div><div class="wrong" style="font-size:40px">One</div><div class="wrong" style="font-size:40px">Two</div></div>',
    );
    const findings = await page.evaluate(inspectDocument, {
      rules: [
        {
          selector: ".card",
          styles: { "font-size": "1.5em", "padding-top": "10%" },
        },
        { selector: ".wrong", styles: { "font-size": "1em" } },
      ],
      checks: { overflow: "off" },
    });
    assert.equal(findings.length, 2);
    assert.deepEqual(
      findings.map((f) => f.expected),
      ["20px", "20px"],
    );
    assert.notEqual(findings[0].selector, findings[1].selector);
    for (const finding of findings)
      assert.equal(await page.locator(finding.selector).count(), 1);
  } finally {
    await browser.close();
  }
});
