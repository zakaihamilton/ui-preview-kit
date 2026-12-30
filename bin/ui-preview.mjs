#!/usr/bin/env node
import { readConfig } from "../lib/config.mjs";
import { runAudit, renderMarkdown } from "../lib/runner.mjs";
import { inspectProject, setupProject } from "../lib/setup.mjs";
import { createServerController, handleServerSignals } from "../lib/server.mjs";
import { designProperties } from "../lib/config.mjs";
import { writeBaseline } from "../lib/design.mjs";

const args = process.argv.slice(2);
const command = args.shift();
function option(name, fallback) {
  const index = args.indexOf(name);
  if (index < 0) return fallback;
  if (!args[index + 1] || args[index + 1].startsWith("--"))
    throw new Error(`Missing value for ${name}.`);
  const value = args[index + 1];
  args.splice(index, 2);
  return value;
}
try {
  const format = option("--format", "text");
  const url = option("--url", "http://127.0.0.1:3000");
  const write = args.includes("--write");
  if (write) args.splice(args.indexOf("--write"), 1);
  if (
    args.length ||
    !["text", "json", "markdown"].includes(format) ||
    (write && !["setup", "record"].includes(command))
  )
    throw new Error("Invalid arguments.");
  if (command === "check") {
    const report = await runAudit(await readConfig());
    console.log(
      format === "json" ? JSON.stringify(report) : renderMarkdown(report),
    );
    process.exitCode = report.exitCode;
  } else if (command === "record") {
    if (!write)
      throw new Error(
        "Recording replaces the design baseline. Use record --write after reviewing the preview.",
      );
    const config = await readConfig();
    const report = await runAudit(config, process.cwd(), {
      recordDesign: true,
    });
    if (report.exitCode)
      throw new Error(
        `Cannot record a failing preview.\n${renderMarkdown(report)}`,
      );
    await writeBaseline(
      process.cwd(),
      report.results,
      config.design.properties ?? designProperties,
    );
    console.log(
      "Wrote ui-preview.baseline.json. Review and commit it before enabling checks.",
    );
  } else if (command === "serve") {
    const config = await readConfig();
    if (!config.server || config.server.reuseExisting)
      throw new Error("serve requires a server command without reuseExisting.");
    const server = createServerController(config, process.cwd());
    const removeSignals = handleServerSignals(server);
    try {
      await server.start();
      process.exitCode = await server.wait();
    } finally {
      try {
        await server.stop();
      } finally {
        removeSignals();
      }
    }
  } else if (command === "audit" || command === "setup") {
    const result =
      command === "audit"
        ? await inspectProject(process.cwd(), url)
        : await setupProject(process.cwd(), url, write);
    console.log(JSON.stringify(result, null, format === "json" ? 0 : 2));
  } else {
    throw new Error(
      "Usage: ui-preview <audit|setup|check|record|serve> [--format text|json|markdown] [--url URL] [--write (setup or record)]",
    );
  }
} catch (error) {
  if (formatIsJson())
    console.log(JSON.stringify({ schemaVersion: 1, error: error.message }));
  else console.error(error.message);
  process.exitCode = 2;
}
function formatIsJson() {
  return (
    process.argv.includes("--format") &&
    process.argv[process.argv.indexOf("--format") + 1] === "json"
  );
}
