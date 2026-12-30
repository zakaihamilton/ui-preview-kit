import { readFile } from "node:fs/promises";
import path from "node:path";

export const configName = "ui-preview.config.json";
export const baselineName = "ui-preview.baseline.json";
export const designProperties = [
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "color",
  "background-color",
];
export const defaultDesign = () => ({
  selectors: [
    "main",
    "section",
    "article",
    "header",
    "h1",
    "h2",
    "h3",
    "p",
    "button",
    "input",
    "select",
    "textarea",
  ],
});
export function validateConfig(config) {
  if (!config || typeof config !== "object")
    throw new Error("Expected a configuration object.");
  const base = new URL(config.baseURL);
  if (
    !["http:", "https:"].includes(base.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(base.hostname) ||
    base.username ||
    base.password
  )
    throw new Error("baseURL must be a local HTTP(S) URL without credentials.");
  if (!Array.isArray(config.screens) || !config.screens.length)
    throw new Error("Configure at least one screen.");
  if (!Array.isArray(config.viewports) || !config.viewports.length)
    throw new Error("Configure at least one viewport.");
  const names = (items, kind) => {
    const seen = new Set();
    for (const item of items) {
      if (
        !item ||
        typeof item.name !== "string" ||
        !/^[a-zA-Z0-9_-]+$/.test(item.name) ||
        seen.has(item.name)
      )
        throw new Error(
          `${kind} names must be unique and contain only letters, numbers, underscores or hyphens.`,
        );
      seen.add(item.name);
    }
  };
  names(config.screens, "Screen");
  names(config.viewports, "Viewport");
  if (
    config.design !== undefined &&
    (!config.design ||
      !Array.isArray(config.design.selectors) ||
      !config.design.selectors.length ||
      config.design.selectors.some((s) => typeof s !== "string" || !s) ||
      (config.design.properties !== undefined &&
        (!Array.isArray(config.design.properties) ||
          !config.design.properties.length ||
          config.design.properties.some(
            (p) => typeof p !== "string" || !/^[a-z][a-z-]*$/.test(p),
          ) ||
          new Set(config.design.properties).size !==
            config.design.properties.length)) ||
      (config.design.severity !== undefined &&
        !["error", "warning"].includes(config.design.severity)))
  )
    throw new Error(
      "design requires selectors and optional unique CSS properties and severity.",
    );
  if (config.rules !== undefined && !Array.isArray(config.rules))
    throw new Error("rules must be an array.");
  for (const screen of config.screens) {
    const url = new URL(screen.path, base);
    if (
      typeof screen.path !== "string" ||
      !screen.path.startsWith("/") ||
      url.origin !== base.origin
    )
      throw new Error(`Invalid local path for ${screen.name}.`);
    if (
      screen.afterActionsSelector !== undefined &&
      typeof screen.afterActionsSelector !== "string"
    )
      throw new Error("afterActionsSelector must be a CSS selector.");
    if (
      screen.actions !== undefined &&
      (!Array.isArray(screen.actions) ||
        screen.actions.some(
          (a) =>
            !a ||
            !["click", "select"].includes(a.type) ||
            typeof a.selector !== "string" ||
            (a.type === "select" && typeof a.value !== "string"),
        ))
    )
      throw new Error("Invalid screen actions.");
    if (screen.rules !== undefined && !Array.isArray(screen.rules))
      throw new Error("Screen rules must be an array.");
    for (const rule of [...(config.rules ?? []), ...(screen.rules ?? [])]) {
      if (
        !rule ||
        typeof rule.selector !== "string" ||
        !rule.selector ||
        !rule.styles ||
        typeof rule.styles !== "object" ||
        Array.isArray(rule.styles) ||
        !Object.keys(rule.styles).length ||
        Object.values(rule.styles).some((v) => typeof v !== "string") ||
        (rule.severity !== undefined &&
          !["error", "warning"].includes(rule.severity))
      )
        throw new Error(
          "Rules require a selector, CSS styles and an optional error/warning severity.",
        );
      if (
        rule.minCount !== undefined &&
        (!Number.isInteger(rule.minCount) || rule.minCount < 0)
      )
        throw new Error("Rule minCount must be a nonnegative integer.");
    }
  }
  for (const viewport of config.viewports) {
    if (
      ![viewport.width, viewport.height].every(
        (v) => Number.isInteger(v) && v > 0,
      )
    )
      throw new Error(`Invalid dimensions for ${viewport.name}.`);
    if (
      viewport.colorScheme !== undefined &&
      !["light", "dark"].includes(viewport.colorScheme)
    )
      throw new Error("Invalid colorScheme.");
  }
  if (
    config.clippingSelectors !== undefined &&
    (!Array.isArray(config.clippingSelectors) ||
      config.clippingSelectors.some(
        (selector) => typeof selector !== "string" || !selector,
      ))
  )
    throw new Error("clippingSelectors must be an array of CSS selectors.");
  for (const key of ["overflow", "contrast", "clipping", "fonts"]) {
    if (
      config.checks?.[key] !== undefined &&
      !["error", "warning", "off"].includes(config.checks[key])
    )
      throw new Error(`Invalid severity for ${key}.`);
  }
  if (
    config.server &&
    (!Array.isArray(config.server.command) ||
      !config.server.command.length ||
      config.server.command.some((part) => typeof part !== "string" || !part))
  )
    throw new Error(
      "server.command must be a nonempty array of command arguments.",
    );
  if (
    config.server?.isolate !== undefined &&
    typeof config.server.isolate !== "boolean"
  )
    throw new Error("server.isolate must be a boolean.");
  return config;
}
export async function readConfig(root = process.cwd()) {
  return validateConfig(
    JSON.parse(await readFile(path.join(root, configName), "utf8")),
  );
}
