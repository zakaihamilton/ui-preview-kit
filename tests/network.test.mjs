import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { inspectDocument } from "../lib/checks.mjs";
import { restrictPreviewNetwork } from "../lib/network.mjs";

const root =
  process.env.UI_PREVIEW_TEST_APP ??
  fileURLToPath(new URL("..", import.meta.url));
const { chromium } = createRequire(path.join(root, "package.json"))(
  "@playwright/test",
);
const listen = async (server) => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${server.address().port}`;
};
const close = (server) => new Promise((resolve) => server.close(resolve));

test("blocks redirects, API requests and WebSockets before reaching their targets", async () => {
  const received = [];
  const other = createServer((req, res) => {
    received.push(`other ${req.url}`);
    res.end("external");
  });
  const server = createServer((req, res) => {
    received.push(`${req.method} ${req.url}`);
    const destinations = {
      "/redirect-api": "/api/private",
      "/redirect-chain": "/redirect-api",
      "/redirect-other": `${otherOrigin}/private`,
    };
    if (destinations[req.url]) {
      res.writeHead(302, { location: destinations[req.url] });
      return res.end();
    }
    res.setHeader("content-type", "text/html");
    res.end("<html><body>Preview</body></html>");
  });
  for (const [name, instance] of [
    ["local", server],
    ["other", other],
  ])
    instance.on("upgrade", (req, socket) => {
      received.push(`${name} websocket ${req.url}`);
      socket.destroy();
    });
  let browser;
  const otherOrigin = await listen(other);
  const origin = await listen(server);
  try {
    browser = await chromium.launch();
    const context = await browser.newContext();
    const page = await context.newPage();
    await restrictPreviewNetwork(context, origin, page);
    await page.goto(origin);
    const results = await page.evaluate(
      async ({ origin, otherOrigin }) => {
        const requests = await Promise.all(
          [
            "/asset",
            "/api/private",
            "/a%70i/private",
            "/redirect-api",
            "/redirect-chain",
            "/redirect-other",
          ].map((url) =>
            fetch(url).then(
              (r) => r.ok,
              () => false,
            ),
          ),
        );
        const post = await fetch("/mutate", { method: "POST" }).then(
          () => true,
          () => false,
        );
        await Promise.all(
          [origin, otherOrigin].map(
            (url) =>
              new Promise((resolve) => {
                const socket = new WebSocket(
                  url.replace(/^http/, "ws") + "/socket",
                );
                socket.onclose = resolve;
                socket.onerror = resolve;
              }),
          ),
        );
        return { requests, post };
      },
      { origin, otherOrigin },
    );
    assert.deepEqual(results, {
      requests: [true, false, false, false, false, false],
      post: false,
    });
    await assert.rejects(page.goto(`${origin}/redirect-api`));
    await assert.rejects(page.goto(`${origin}/redirect-other`));
    assert.ok(
      !received.some((entry) =>
        /api\/private|a%70i|other |websocket|mutate|\/redirect-api$/.test(
          entry.replace(/^GET \/redirect-api$/, ""),
        ),
      ),
    );
    assert.ok(received.includes("GET /redirect-chain"));
  } finally {
    await browser?.close();
    await Promise.all([close(server), close(other)]);
  }
});

test("reports failed web fonts after the font loading promise resolves", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(
      "<style>@font-face{font-family:Broken;src:url(data:font/woff2;base64,AAAA)}p{font-family:Broken,serif}</style><p>Text</p>",
    );
    await page.evaluate(() => document.fonts.ready);
    const findings = await page.evaluate(inspectDocument, {
      rules: [],
      checks: { overflow: "off" },
    });
    assert.equal(findings[0]?.ruleId, "font-load");
    assert.equal(findings[0]?.severity, "error");
    const disabled = await page.evaluate(inspectDocument, {
      rules: [],
      checks: { overflow: "off", fonts: "off" },
    });
    assert.deepEqual(disabled, []);
  } finally {
    await browser.close();
  }
});

test("ignores unavailable local-only fallback faces while reporting web font failures", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<style>
      @font-face { font-family: "Example Fallback"; src: local("Missing System Font 12345"); }
      @font-face { font-family: "Broken Web"; src: url(data:font/woff2;base64,AAAA); }
      p { font-family: "Example Fallback", "Broken Web", serif; }
    </style><p>Text</p>`);
    await page.evaluate(() => document.fonts.ready);
    const statuses = await page.evaluate(() =>
      [...document.fonts].map((face) => face.status),
    );
    assert.deepEqual(statuses, ["error", "error"]);
    const findings = await page.evaluate(inspectDocument, {
      rules: [],
      checks: { overflow: "off" },
    });
    assert.equal(findings.length, 1);
    assert.match(findings[0].message, /Broken Web/);
  } finally {
    await browser.close();
  }
});

test("allows Next HMR server messages without forwarding browser messages", async () => {
  const messages = [];
  const server = createServer((_req, res) => {
    res.setHeader("content-type", "text/html");
    res.end("<html><body>Preview</body></html>");
  });
  server.on("upgrade", (request, socket) => {
    const accept = createHash("sha1")
      .update(
        `${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`,
      )
      .digest("base64");
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    socket.write(Buffer.from([0x81, 0x02, 0x6f, 0x6b]));
    socket.on("data", (data) => {
      if ((data[0] & 0x0f) === 1) messages.push("text");
      if ((data[0] & 0x0f) === 8) socket.end();
    });
  });
  const origin = await listen(server);
  let browser;
  try {
    browser = await chromium.launch();
    const context = await browser.newContext();
    const page = await context.newPage();
    await restrictPreviewNetwork(context, origin, page);
    await page.goto(origin);
    const message = await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const socket = new WebSocket(
            location.origin.replace(/^http/, "ws") + "/_next/hmr?id=test",
          );
          socket.onerror = reject;
          socket.onmessage = (event) => {
            socket.send("must not reach the server");
            setTimeout(() => {
              socket.close();
              resolve(event.data);
            }, 100);
          };
        }),
    );
    assert.equal(message, "ok");
    assert.deepEqual(messages, []);
  } finally {
    await browser?.close();
    await close(server);
  }
});
