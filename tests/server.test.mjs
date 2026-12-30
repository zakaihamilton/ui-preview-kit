import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
test("server writes are isolated and SIGTERM cleans up the server and copy", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ui-preview-server-test-"));
  const listener = createServer();
  await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  let child, copy;
  try {
    await writeFile(path.join(root, "AGENTS.md"), "Keep these instructions\n");
    await writeFile(
      path.join(root, "server.mjs"),
      `
      import { createServer } from 'node:http';
      import { writeFileSync } from 'node:fs';
      writeFileSync('AGENTS.md', 'Framework instructions');
      createServer((_, res) => res.end(process.cwd())).listen(${port}, '127.0.0.1');
    `,
    );
    await writeFile(
      path.join(root, "ui-preview.config.json"),
      JSON.stringify({
        baseURL: `http://127.0.0.1:${port}`,
        server: { command: [process.execPath, "server.mjs"], timeoutMs: 10000 },
        screens: [{ name: "home", path: "/" }],
        viewports: [{ name: "desktop", width: 100, height: 100 }],
      }),
    );
    child = spawn(
      process.execPath,
      [
        fileURLToPath(new URL("../bin/ui-preview.mjs", import.meta.url)),
        "serve",
      ],
      { cwd: root, stdio: "ignore" },
    );
    for (let i = 0; i < 100 && !copy; i++) {
      try {
        copy = await (await fetch(`http://127.0.0.1:${port}`)).text();
      } catch {
        await sleep(100);
      }
    }
    assert.ok(copy, "isolated server started");
    assert.notEqual(copy, root);
    assert.equal(
      await readFile(path.join(root, "AGENTS.md"), "utf8"),
      "Keep these instructions\n",
    );
    const exited = once(child, "exit");
    child.kill("SIGTERM");
    await exited;
    await assert.rejects(access(copy), { code: "ENOENT" });
    await assert.rejects(fetch(`http://127.0.0.1:${port}`));
  } finally {
    if (child && child.exitCode === null && child.signalCode === null)
      child.kill("SIGTERM");
    await rm(root, { recursive: true, force: true });
  }
});
