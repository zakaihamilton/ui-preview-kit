// Playwright only routes the first request in an HTTP redirect chain.
// Fetch without following redirects so the browser never receives a redirect.
function allowedRequest(request, origin) {
  const url = new URL(request.url());
  if (!["http:", "https:"].includes(url.protocol)) return true;
  if (url.origin !== origin || !["GET", "HEAD"].includes(request.method()))
    return false;
  let pathname = url.pathname;
  try {
    // Account for servers that decode paths before routing them.
    for (let i = 0; i < 4 && /%[\da-f]{2}/i.test(pathname); i++)
      pathname = decodeURIComponent(pathname);
    if (/%[\da-f]{2}/i.test(pathname)) return false;
    const normalized = new URL(pathname.replaceAll("\\", "/"), origin);
    return (
      normalized.origin === origin &&
      !/^\/api(?:\/|$)/i.test(normalized.pathname)
    );
  } catch {
    return false;
  }
}

export async function restrictPreviewNetwork(context, baseURL, page) {
  if (typeof context.routeWebSocket !== "function")
    throw new Error(
      "UI Preview requires Playwright 1.48 or newer for WebSocket isolation.",
    );
  const origin = new URL(baseURL).origin;
  const websocketOrigin = origin.replace(/^http/, "ws");
  // Preserve native document streaming for frameworks such as Next.js. Chromium
  // exposes response headers before it follows a navigation redirect.
  const session = await context.newCDPSession(page);
  session.on("Fetch.requestPaused", (event) => {
    const redirect =
      event.responseStatusCode >= 300 &&
      event.responseStatusCode < 400 &&
      event.responseStatusCode !== 304;
    const command = redirect
      ? session.send("Fetch.failRequest", {
          requestId: event.requestId,
          errorReason: "BlockedByClient",
        })
      : session.send("Fetch.continueRequest", { requestId: event.requestId });
    void command.catch(() => page.close().catch(() => {}));
  });
  await session.send("Fetch.enable", {
    patterns: [
      { urlPattern: "*", resourceType: "Document", requestStage: "Response" },
    ],
  });
  await context.routeWebSocket("**/*", (socket) => {
    const url = new URL(socket.url());
    // Next.js development hydration needs its HMR channel. Forward server
    // messages only, and never allow application messages to reach the server.
    if (
      url.origin === websocketOrigin &&
      ["/_next/hmr", "/_next/webpack-hmr"].includes(url.pathname) &&
      [...url.searchParams.keys()].every((key) => key === "id") &&
      url.searchParams.getAll("id").every((id) => /^[\w-]{1,128}$/.test(id))
    ) {
      socket.connectToServer();
      socket.onMessage(() => {});
      return;
    }
    return socket.close({
      code: 1008,
      reason: "WebSockets are disabled during UI Preview audits.",
    });
  });
  await context.route("**/*", async (route) => {
    const request = route.request();
    if (!allowedRequest(request, origin)) return route.abort();
    const url = new URL(request.url());
    if (!["http:", "https:"].includes(url.protocol)) return route.continue();
    if (request.isNavigationRequest()) {
      try {
        if (request.frame() === page.mainFrame()) return route.continue();
      } catch {}
      // New pages and frames must not escape the response guard on the main page.
      return route.abort();
    }
    let response;
    try {
      response = await route.fetch({ maxRedirects: 0 });
      if (
        response.status() >= 300 &&
        response.status() < 400 &&
        response.status() !== 304
      )
        return await route.abort();
      await route.fulfill({ response });
    } catch {
      await route.abort().catch(() => {});
    } finally {
      await response?.dispose().catch(() => {});
    }
  });
}
