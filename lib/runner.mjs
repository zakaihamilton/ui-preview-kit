import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { inspectDocument } from "./checks.mjs";
import { designProperties } from "./config.mjs";
import { compareDesign, readBaseline } from "./design.mjs";
import { restrictPreviewNetwork } from "./network.mjs";
import { createServerController, handleServerSignals } from "./server.mjs";

function loadPlaywright(root) {
  const require = createRequire(path.join(root, "package.json"));
  for (const name of ["@playwright/test", "playwright"]) {
    try {
      return require(name).chromium;
    } catch (error) {
      if (error.code !== "MODULE_NOT_FOUND") throw error;
    }
  }
  throw new Error(
    "Install @playwright/test or playwright in the application and install Chromium with its Playwright CLI.",
  );
}

async function normalizeBaselineFonts(page, baseline, properties) {
  const familyIndex = properties.indexOf("font-family");
  if (familyIndex < 0) return baseline;
  // Chromium can serialize font families differently across platforms.
  const normalized = await page.evaluate((values) => {
    const probe = document.createElement("span");
    probe.style.cssText = "position:fixed;visibility:hidden";
    document.documentElement.append(probe);
    try {
      return values.map((value) => {
        probe.style.setProperty("font-family", value, "important");
        return getComputedStyle(probe).fontFamily;
      });
    } finally {
      probe.remove();
    }
  }, baseline.styles.map((style) => style[familyIndex]));
  return {
    ...baseline,
    styles: baseline.styles.map((style, index) =>
      style.map((value, propertyIndex) =>
        propertyIndex === familyIndex ? normalized[index] : value,
      ),
    ),
  };
}
export async function runAudit(
  config,
  root = process.cwd(),
  { recordDesign = false } = {},
) {
  if (recordDesign && !config.design)
    throw new Error("Configure design.selectors before recording.");
  const properties = config.design?.properties ?? designProperties;
  const baseline =
    config.design && !recordDesign
      ? await readBaseline(root, properties)
      : undefined;
  const chromium = loadPlaywright(root);
  const results = [];
  let browser;
  const server = createServerController(config, root);
  const removeSignals = handleServerSignals(server);
  try {
    await server.start();
    browser = await chromium.launch({ headless: true });
    for (const screen of config.screens) {
      for (const viewport of config.viewports) {
        const context = await browser.newContext({
          viewport: { width: viewport.width, height: viewport.height },
          reducedMotion: "reduce",
          colorScheme: viewport.colorScheme ?? "light",
          serviceWorkers: "block",
        });
        const page = await context.newPage();
        await restrictPreviewNetwork(context, config.baseURL, page);
        try {
          const response = await page.goto(
            new URL(screen.path, config.baseURL).href,
            { waitUntil: "domcontentloaded", timeout: 60000 },
          );
          if (!response || !response.ok())
            throw new Error(
              `Preview returned HTTP ${response?.status() ?? "unknown"}.`,
            );
          if (config.waitForThemeAttribute)
            await page
              .locator(`html[data-theme="${viewport.colorScheme ?? "light"}"]`)
              .waitFor({ state: "attached", timeout: 30000 });
          if (screen.readySelector)
            await page
              .locator(screen.readySelector)
              .first()
              .waitFor({ state: "visible", timeout: 30000 });
          for (const action of screen.actions ?? []) {
            const locator = page.locator(action.selector).first();
            if (action.type === "click")
              await locator.click({ timeout: 15000 });
            else if (action.type === "select")
              await locator.selectOption(action.value, { timeout: 15000 });
            else throw new Error(`Unsupported action type: ${action.type}`);
          }
          if (screen.afterActionsSelector)
            await page
              .locator(screen.afterActionsSelector)
              .first()
              .waitFor({ state: "visible", timeout: 30000 });
          await page.evaluate(() => document.fonts.ready);
          const findings = await page.evaluate(inspectDocument, {
            rules: [...(config.rules ?? []), ...(screen.rules ?? [])],
            checks: config.checks ?? {},
            clippingSelectors: config.clippingSelectors,
          });
          let design;
          if (config.design) {
            design = await page.evaluate(inspectDocument, {
              design: { ...config.design, properties },
            });
            if (baseline) {
              const normalized = await normalizeBaselineFonts(
                page,
                baseline,
                properties,
              );
              findings.push(
                ...compareDesign(
                  normalized,
                  screen.name,
                  viewport.name,
                  design,
                  properties,
                  config.design.severity,
                ),
              );
            }
          }
          const result = {
            screen: screen.name,
            viewport: viewport.name,
            findings,
            ...(recordDesign ? { design } : {}),
          };
          if (
            !recordDesign &&
            (findings.length || config.screenshots === true)
          ) {
            const directory = path.join(root, ".ui-preview", "artifacts");
            await mkdir(directory, { recursive: true });
            const relative = path.join(
              ".ui-preview",
              "artifacts",
              `${screen.name}--${viewport.name}.png`,
            );
            await page.screenshot({
              path: path.join(root, relative),
              fullPage: true,
              animations: "disabled",
              style: "nextjs-portal { display: none !important; }",
            });
            result.screenshot = relative;
          }
          results.push(result);
        } catch (error) {
          results.push({
            screen: screen.name,
            viewport: viewport.name,
            findings: [],
            error: error.message,
          });
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    try {
      await browser?.close();
    } finally {
      try {
        await server.stop();
      } finally {
        removeSignals();
      }
    }
  }
  const errors = results.reduce(
    (n, result) =>
      n +
      (result.error ? 1 : 0) +
      result.findings.filter((f) => f.severity === "error").length,
    0,
  );
  const warnings = results.reduce(
    (n, result) =>
      n + result.findings.filter((f) => f.severity === "warning").length,
    0,
  );
  return {
    schemaVersion: 1,
    results,
    summary: { errors, warnings },
    exitCode: errors ? 1 : 0,
  };
}
export function renderMarkdown(report) {
  const lines = [
    "# UI Preview audit",
    "",
    `${report.summary.errors} errors, ${report.summary.warnings} warnings.`,
    "",
  ];
  for (const result of report.results) {
    lines.push(`## ${result.screen} / ${result.viewport}`, "");
    if (result.error) lines.push(`- Error: ${result.error}`);
    for (const finding of result.findings) {
      lines.push(
        `- **${finding.severity}** \`${finding.ruleId}\` on \`${finding.selector}\` — ${finding.message}` +
          (finding.property ? ` \`${finding.property}\`` : "") +
          (finding.expected !== undefined
            ? ` Expected \`${finding.expected}\`, got \`${finding.actual}\`.`
            : ""),
      );
    }
    if (!result.error && !result.findings.length) lines.push("No findings.");
    if (result.screenshot) lines.push("", `[Screenshot](${result.screenshot})`);
    lines.push("");
  }
  return lines.join("\n");
}
