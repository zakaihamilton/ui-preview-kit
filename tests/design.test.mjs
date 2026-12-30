import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { compareDesign, readBaseline, writeBaseline } from "../lib/design.mjs";

test("recorded design detects changed, added and removed elements without rewriting the baseline", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ui-preview-design-"));
  const properties = ["margin-top", "font-size", "color"];
  const element = (selector, margin = "8px") => ({
    selector,
    styles: {
      "margin-top": margin,
      "font-size": "16px",
      color: "rgb(0, 0, 0)",
    },
  });
  try {
    await assert.rejects(readBaseline(root, properties), /record --write/);
    await writeBaseline(
      root,
      [
        {
          screen: "home",
          viewport: "desktop",
          design: [element(".a"), element(".b")],
        },
      ],
      properties,
    );
    const baseline = await readBaseline(root, properties);
    assert.equal(baseline.styles.length, 1);
    assert.deepEqual(
      compareDesign(
        baseline,
        "home",
        "desktop",
        [element(".a"), element(".b")],
        properties,
      ),
      [],
    );
    const changes = compareDesign(
      baseline,
      "home",
      "desktop",
      [element(".a", "12px"), element(".c")],
      properties,
    );
    assert.deepEqual(
      changes.map((f) => f.ruleId),
      [
        "design-style-changed",
        "design-element-added",
        "design-element-removed",
      ],
    );
    assert.equal(changes[0].expected, "8px");
    assert.equal(changes[0].actual, "12px");
    assert.equal(
      compareDesign(baseline, "other", "desktop", [], properties)[0].ruleId,
      "design-baseline",
    );
    await assert.rejects(
      readBaseline(root, ["color"]),
      /Invalid or incompatible/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
