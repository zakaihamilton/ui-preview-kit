import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { baselineName } from "./config.mjs";

const key = (screen, viewport) => JSON.stringify([screen, viewport]);

export async function readBaseline(root, properties) {
  let baseline;
  try {
    baseline = JSON.parse(
      await readFile(path.join(root, baselineName), "utf8"),
    );
  } catch (error) {
    throw new Error(
      `Cannot read ${baselineName}. Run ui-preview record --write and review the result.`,
      { cause: error },
    );
  }
  if (
    baseline.schemaVersion !== 1 ||
    !Array.isArray(baseline.properties) ||
    JSON.stringify(baseline.properties) !== JSON.stringify(properties) ||
    !Array.isArray(baseline.styles) ||
    !Array.isArray(baseline.screens) ||
    baseline.styles.some(
      (s) =>
        !Array.isArray(s) ||
        s.length !== properties.length ||
        s.some((v) => typeof v !== "string"),
    ) ||
    baseline.screens.some(
      (s) =>
        !s ||
        typeof s.screen !== "string" ||
        typeof s.viewport !== "string" ||
        !Array.isArray(s.elements) ||
        s.elements.some(
          (e) =>
            !Array.isArray(e) ||
            typeof e[0] !== "string" ||
            !Number.isInteger(e[1]) ||
            !baseline.styles[e[1]],
        ),
    )
  )
    throw new Error(
      `Invalid or incompatible ${baselineName}. Review the configuration before recording again.`,
    );
  return baseline;
}

export function compareDesign(
  baseline,
  screen,
  viewport,
  elements,
  properties,
  severity = "error",
) {
  const section = baseline.screens.find(
    (s) => key(s.screen, s.viewport) === key(screen, viewport),
  );
  const finding = (ruleId, selector, message, extra = {}) => ({
    ruleId,
    severity,
    selector,
    message,
    ...extra,
  });
  if (!section)
    return [
      finding(
        "design-baseline",
        "html",
        "No design baseline for this screen and viewport.",
      ),
    ];
  const previous = new Map(
    section.elements.map(([selector, index]) => [
      selector,
      baseline.styles[index],
    ]),
  );
  const findings = [];
  for (const { selector, styles } of elements) {
    const expected = previous.get(selector);
    if (!expected) {
      findings.push(
        finding(
          "design-element-added",
          selector,
          "A design element was added since the baseline.",
        ),
      );
      continue;
    }
    previous.delete(selector);
    for (const [index, property] of properties.entries())
      if (expected[index] !== styles[property])
        findings.push(
          finding(
            "design-style-changed",
            selector,
            `${property} changed since the baseline.`,
            { property, expected: expected[index], actual: styles[property] },
          ),
        );
  }
  for (const selector of previous.keys())
    findings.push(
      finding(
        "design-element-removed",
        selector,
        "A design element is missing since the baseline.",
      ),
    );
  if (findings.length > 500)
    return [
      ...findings.slice(0, 499),
      {
        ruleId: "inspection-limit",
        severity: "error",
        selector: "html",
        message: "Too many design changes. Review and record a new baseline.",
      },
    ];
  return findings;
}

export async function writeBaseline(root, results, properties) {
  const styles = [],
    indices = new Map();
  const screens = results.map(({ screen, viewport, design }) => ({
    screen,
    viewport,
    elements: design.map(({ selector, styles: values }) => {
      const valuesArray = properties.map((p) => values[p]);
      const signature = JSON.stringify(valuesArray);
      if (!indices.has(signature)) {
        indices.set(signature, styles.length);
        styles.push(valuesArray);
      }
      return [selector, indices.get(signature)];
    }),
  }));
  if (!screens.some((s) => s.elements.length))
    throw new Error("No design elements matched; baseline was not written.");
  const rows = (items) =>
    items.map((item) => `    ${JSON.stringify(item)}`).join(",\n");
  const sections = screens
    .map(
      (s) =>
        `  {\n    "screen": ${JSON.stringify(s.screen)}, "viewport": ${JSON.stringify(s.viewport)},\n    "elements": [\n${rows(s.elements)}\n    ]\n  }`,
    )
    .join(",\n");
  const content = `{\n  "schemaVersion": 1,\n  "properties": ${JSON.stringify(properties)},\n  "styles": [\n${rows(styles)}\n  ],\n  "screens": [\n${sections}\n  ]\n}\n`;
  await writeFile(path.join(root, baselineName), content);
}
