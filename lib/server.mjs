import { spawn } from "node:child_process";
import { cp, lstat, mkdtemp, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const excluded = new Set([
  ".git",
  ".next",
  "node_modules",
  ".pnpm-store",
  ".ui-preview",
  ".repnix",
  ".vercel",
  ".local-storage",
  "coverage",
  "test-results",
  "playwright-report",
  "AGENTS.md",
]);

async function isolateProject(root, directory) {
  await cp(root, directory, {
    recursive: true,
    filter: async (source) => {
      if (source === root) return true;
      const name = path.basename(source);
      if (
        excluded.has(name) ||
        /^\.env(?:\.|$)/.test(name) ||
        /(?:\.tsbuildinfo|\.log|\.local\.json|\.worker(?:\.template)?\.json)$/.test(name)
      )
        return false;
      if ((await lstat(source)).isSymbolicLink())
        throw new Error(
          `Cannot isolate symbolic link ${path.relative(root, source)}. Use a regular file or configure server.isolate=false for a trusted server.`,
        );
      return true;
    },
  });
  try {
    await lstat(path.join(root, "node_modules"));
    await symlink(
      path.join(root, "node_modules"),
      path.join(directory, "node_modules"),
      process.platform === "win32" ? "junction" : "dir",
    );
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function reachable(url) {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(1500),
      redirect: "manual",
    });
    return response.status < 500;
  } catch {
    return false;
  }
}

// Own the server and its temporary project for the entire startup and audit lifecycle.
export function createServerController(config, root) {
  let child,
    directory,
    stopping,
    failure,
    output = "";
  const stop = () =>
    (stopping ??= (async () => {
      if (child?.pid) {
        const signal = (name) => {
          try {
            if (process.platform === "win32") child.kill(name);
            else process.kill(-child.pid, name);
            return true;
          } catch {
            return false;
          }
        };
        if (signal("SIGTERM")) {
          for (let i = 0; i < 20 && signal(0); i++) await sleep(50);
          signal("SIGKILL");
        }
      }
      if (directory) await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    })());
  return {
    async start() {
      const url = new URL(config.screens[0].path, config.baseURL).href;
      const running = await reachable(url);
      if (!config.server) {
        if (!running)
          throw new Error(
            `Preview server is unavailable at ${url}. Start it or configure server.command.`,
          );
        return;
      }
      if (running) {
        if (config.server.reuseExisting === true) return;
        throw new Error(
          `A server is already listening at ${url}; stop it or explicitly enable server.reuseExisting.`,
        );
      }
      let cwd = root;
      if (config.server.isolate !== false) {
        directory = await mkdtemp(path.join(os.tmpdir(), "ui-preview-server-"));
        await isolateProject(root, directory);
        cwd = directory;
      }
      const [command, ...args] = config.server.command;
      child = spawn(command, args, {
        cwd,
        shell: false,
        detached: process.platform !== "win32",
        stdio: ["ignore", "pipe", "pipe"],
        env: process.env,
      });
      const collect = (data) => {
        output = (output + data.toString()).slice(-3000);
      };
      child.stdout.on("data", collect);
      child.stderr.on("data", collect);
      child.on("error", (error) => {
        failure = error.message;
      });
      const deadline = Date.now() + (config.server.timeoutMs ?? 120000);
      while (Date.now() < deadline) {
        if (failure || child.exitCode !== null || child.signalCode)
          throw new Error(
            `Preview server failed to start: ${failure ?? output}`,
          );
        if (await reachable(url)) return;
        await sleep(400);
      }
      throw new Error(`Timed out starting preview server. ${output}`);
    },
    wait() {
      if (!child) throw new Error("No preview server was started.");
      if (child.exitCode !== null || child.signalCode)
        return Promise.resolve(child.exitCode ?? 1);
      return new Promise((resolve) =>
        child.once("exit", (code) => resolve(code ?? 1)),
      );
    },
    stop,
  };
}

export function handleServerSignals(controller) {
  const handlers = new Map();
  for (const [signal, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
    ["SIGHUP", 129],
  ]) {
    const handler = () => {
      void controller.stop().finally(() => process.exit(code));
    };
    handlers.set(signal, handler);
    process.on(signal, handler);
  }
  return () => {
    for (const [signal, handler] of handlers) process.off(signal, handler);
  };
}
