import { access, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { configName, defaultDesign, validateConfig } from "./config.mjs";

async function exists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}
export async function inspectProject(root, baseURL = "http://127.0.0.1:3000") {
  const manifest = JSON.parse(
    await readFile(path.join(root, "package.json"), "utf8"),
  );
  const routes = [];
  for (const route of [
    "src/app/ui-preview/page.tsx",
    "app/ui-preview/page.tsx",
    "src/app/ui-preview/page.jsx",
    "app/ui-preview/page.jsx",
  ]) {
    if (await exists(path.join(root, route))) routes.push(route);
  }
  const configExists = await exists(path.join(root, configName));
  const script = manifest.scripts?.["health:ui"];
  return {
    routes,
    configExists,
    script: script ?? null,
    packageManager: manifest.packageManager ?? null,
    baseURL,
  };
}
export async function setupProject(root, baseURL, write = false) {
  const audit = await inspectProject(root, baseURL);
  if (!audit.routes.length && !audit.configExists)
    throw new Error(
      "No supported /ui-preview route found; create the configuration manually.",
    );
  const files = [],
    conflicts = [];
  const script = "ui-preview check --format json";
  if (!audit.configExists) files.push(configName);
  if (audit.script === null) files.push("package.json");
  else if (audit.script !== script)
    conflicts.push("Existing health:ui script was preserved.");
  if (!write) return { ...audit, files, conflicts, applied: false };
  if (conflicts.length) throw new Error(conflicts.join(" "));
  if (!audit.configExists) {
    const config = {
      baseURL,
      screens: [{ name: "preview", path: "/ui-preview" }],
      viewports: [
        { name: "desktop", width: 1440, height: 900 },
        { name: "mobile", width: 390, height: 844 },
      ],
      checks: { overflow: "error", contrast: "warning" },
      design: defaultDesign(),
      rules: [],
    };
    validateConfig(config);
    await writeFile(
      path.join(root, configName),
      JSON.stringify(config, null, 2) + "\n",
      { flag: "wx" },
    );
  }
  if (audit.script === null) {
    const file = path.join(root, "package.json");
    const raw = await readFile(file, "utf8");
    const manifest = JSON.parse(raw);
    manifest.scripts ??= {};
    manifest.scripts["health:ui"] = script;
    const indent = /^([ \t]+)"/m.exec(raw)?.[1] ?? "  ";
    await writeFile(
      file,
      JSON.stringify(manifest, null, indent) + (raw.endsWith("\n") ? "\n" : ""),
    );
  }
  return { ...audit, files, conflicts, applied: true };
}
