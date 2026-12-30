# UI Preview Kit

<p align="center">
  <img src="https://raw.githubusercontent.com/zakaihamilton/ui-preview-kit/main/assets/ui-preview-icon.svg" alt="UI Preview icon" width="88" height="88" />
</p>

A shared React package for building consistent, isolated UI previews across applications. It provides the preview toolbar, custom dropdowns, shared SVG icon, and a starter route scaffold so teams can preview real interface patterns without routing through login or connecting to live user data.

## Why use it

A preview route is useful for reviewing screens, states, and design changes quickly. Keeping its shell and controls in this package gives every app the same polished starting point:

- **Consistent across projects:** shared spacing, typography, toolbar controls, and the “UI Preview” icon.
- **Less duplicated code:** maintain one toolbar and dropdown implementation instead of copying UI and CSS between repositories.
- **Easier to add:** the `ui-preview-init` command creates a development-only starter route in a Next.js App Router project.
- **Safer to explore:** apps can show synthetic fixtures and simulated actions in a route that is separate from login and protected product flows.
- **Simple to extend:** each application keeps control of its own screens, fixtures, preview state, and route behavior.

## Key Advantages

- **Zero-Friction UI Development:** Test and iterate on visual components without navigating multi-step application journeys, setting up user sessions, or seeding databases.
- **Isolated & Safe by Design:** Keeps synthetic fixtures and mock behaviors strictly isolated in a dedicated development route (`/ui-preview`) protected with `notFound()` in production, preventing test harnesses or dummy content from leaking into production builds.
- **Deep-Linkable Scenario Testing:** Supports instant switching between distinct UI states (e.g. *empty*, *loading*, *populated*, *error*, or different permission tiers) and syncs selections directly with URL query params for shareable and bookmarkable preview links.
- **No Heavy External Harnesses:** Unlike standalone component workbenches that require separate build configs, dev servers, and duplicate bundler tooling, `ui-preview-kit` lives natively inside your existing application shell and runtime environment.
- **Theme & Layout Agnostic:** Seamlessly toggle between dark and light themes, card vs. full-width toolbar variants, and custom viewports while leveraging your application's actual CSS variables and design tokens.
- **Zero Runtime Dependencies:** Built as a clean, tree-shakeable presentation package with no runtime baggage beyond React, shipping compiled CSS and ready-to-use TypeScript definitions.

## What’s included

- `PreviewToolbar` — a shared toolbar with the title, subtitle, optional note and utilities, plus bar or card variants and light or dark themes.
- `PreviewDropdown` — a styled, keyboard-friendly dropdown for navigation or client-side selection.
- `PreviewIcon` — the shared SVG mark, titled “UI Preview”.
- `ui-preview-init` — a scaffold command for a development-only `/ui-preview` route.

The package owns presentation components. It does not own an application’s routing, authentication, fixtures, data access, or action handling.

## Install and scaffold

From the root of a Next.js project using the App Router:

```sh
pnpm add ui-preview-kit@^0.1.3
pnpm exec ui-preview-init
```

The initializer creates `page.tsx`, `preview-client.tsx`, and `page.module.css` under `src/app/ui-preview` or `app/ui-preview`. Its server page returns `notFound()` outside development. It stops without changing files if a `/ui-preview/page.tsx` route already exists.

Replace the sample screens with your own synthetic fixtures and preview-specific UI. The scaffold is a starting point; your app remains responsible for keeping real data and actions out of the preview.

## Use the components

```tsx
'use client';

import { useState } from 'react';
import { PreviewDropdown, PreviewToolbar } from 'ui-preview-kit';

const screens = [
  { value: 'overview', label: 'Overview' },
  { value: 'settings', label: 'Settings' },
];

export function PreviewControls() {
  const [screen, setScreen] = useState('overview');

  return (
    <PreviewToolbar
      subtitle="Synthetic data · local preview"
      note="Actions are simulated; no changes are saved."
    >
      <PreviewDropdown
        label="Screen"
        value={screen}
        options={screens}
        onSelect={setScreen}
      />
    </PreviewToolbar>
  );
}
```

Use `onSelect` for client-side state, as shown above, or set an `href` on each option to navigate between preview URLs. For a route-based preview, derive the selected value from the URL and include it in the option href:

```tsx
const routeOptions = screens.map((item) => ({
  ...item,
  href: '/ui-preview?screen=' + encodeURIComponent(item.value),
}));

<PreviewDropdown label="Screen" value={screen} options={routeOptions} />
```

`PreviewToolbar` also accepts `variant="card"` and `theme="dark"`. Optional utilities can be passed through its `utilities` prop. The package includes its compiled CSS with the components, so a consuming Next.js app does not need a separate package build step.

## Keep preview separate from login and authentication

Mount the preview route outside the authenticated application layout when possible. Give it a preview-only shell and deterministic fixtures. If reusable UI requires auth context, provide a mock only inside the preview route. Do not make preview rendering depend on a real login, session, production database, or authenticated API.

Keep the existing login and authentication flows unchanged. Do not weaken production route protection to make previews accessible. Restrict the preview route on the server to local development—for Next.js App Router, check `process.env.NODE_ENV` in the server page and call `notFound()` outside development. If middleware applies authentication globally, any exception must be limited to the exact preview path and development environment; production checks must remain in force.

Treat preview actions as simulations. Use synthetic data, prevent real form submissions and mutations, and label simulated results clearly.

## Copy-ready prompt for an AI coding agent

Use this prompt when adding the kit to an existing application:

```text
You are working in an existing application. Add an isolated UI Preview experience using `ui-preview-kit`.

First inspect the framework, routing tree, login and authentication flow, middleware, protected layouts, existing UI components, and test setup. Identify exactly where auth is enforced before changing files.

Requirements:
- Add a dedicated `/ui-preview` route that can be opened locally without signing in and is separate from the normal login route and authenticated product layout.
- Keep the current login flow, auth provider, session handling, and production route protection intact. Do not disable or weaken authentication globally.
- Make the preview route development-only with a server-side environment check. In Next.js App Router, use a server `page.tsx` that calls `notFound()` when `process.env.NODE_ENV !== 'development'`, and render client-side preview controls in a separate client component.
- If middleware redirects every unauthenticated request to login, add only a narrowly scoped exception for `/ui-preview` in development. Do not allow that exception in production or for other routes.
- Reuse presentational UI components where practical. If they require auth context, provide a preview-only mock provider or wrapper; do not change the real provider or inject mock data globally.
- Use synthetic fixtures only. Do not read real user data, call authenticated or production APIs, or submit forms or mutations. Make preview actions no-ops or simulated actions and explain that they are simulated.
- Install `ui-preview-kit@^0.1.3` from npm if it is not already installed. Use `PreviewToolbar`, `PreviewDropdown`, and the shared “UI Preview” icon for the preview controls; keep page-specific fixtures and state in this application.
- Preserve existing routes and visual behavior. Add or update focused tests for the preview controls and route guard.

After implementation, report the files changed, how the preview stays separate from login/authentication, and the checks you ran. Do not claim production safety unless the production route guard was verified.
```

## Testing note for Vitest

If Vitest reports an unknown `.css` extension while importing this package, inline it so Vite can transform the package stylesheet. Add this under `test` in `vitest.config.ts`:

```ts
server: { deps: { inline: ['ui-preview-kit'] } },
```

## License

MIT

## Automated design audits

Install the kit and either `@playwright/test` or `playwright` as a development
dependency of the application. Install Chromium with the application's Playwright CLI.

```sh
pnpm exec playwright install chromium
pnpm exec ui-preview audit
pnpm exec ui-preview setup --url http://127.0.0.1:3000
pnpm exec ui-preview setup --url http://127.0.0.1:3000 --write
pnpm exec ui-preview record --write
pnpm exec ui-preview check --format markdown
```

Setup previews its changes unless `--write` is supplied. It creates
`ui-preview.config.json` and adds `health:ui` to package.json when available.
Existing scripts and configurations are preserved. Setup does not install packages,
change agent instructions or approve screenshots.

A configuration can start a local server using an argument array. Omit `server` to
audit an already running server. By default the server runs in a temporary copy
with dependencies linked. Framework-generated files, including `AGENTS.md`, stay
in the copy. Environment files, Git data and common build outputs are excluded.
Servers inherit the process environment. Only set `server.isolate` to `false`
for trusted commands whose writes to the original project you accept. Review server
commands like any other project script. `ui-preview serve` keeps the configured
server running for tools such as Playwright.

```json
{
  "baseURL": "http://127.0.0.1:3000",
  "server": { "command": ["pnpm", "run", "dev"], "timeoutMs": 120000 },
  "screens": [
    { "name": "overview", "path": "/ui-preview?screen=overview", "readySelector": "main" }
  ],
  "viewports": [
    { "name": "desktop", "width": 1440, "height": 900, "colorScheme": "light" },
    { "name": "mobile", "width": 390, "height": 844, "colorScheme": "dark" }
  ],
  "checks": { "overflow": "error", "contrast": "warning" },
  "design": { "selectors": [".card", ".card h2"] },
  "rules": [
    { "selector": ".card", "styles": { "padding-top": "16px", "font-size": "14px" } }
  ]
}
```

Rules can be global or placed on a screen. Use CSS property names and values,
including inherited variables such as `var(--space-4)`. A rule requires one visible
match by default. Set `minCount` or `severity` to change that behavior.
Screens may also specify `actions` containing `{ "type": "click", "selector": "..." }`
or `{ "type": "select", "selector": "...", "value": "..." }`.
Set `waitForThemeAttribute` when the application applies the selected color scheme
through an `html[data-theme]` attribute.

The audit checks computed styles, page overflow and failed web font loads. Text contrast
and clipping checks are optional. Set `checks.fonts` to `warning` or `off` to change
the default font-loading error severity. Local-only font faces, including framework
fallbacks, are excluded from web font load errors.
Contrast is a heuristic that skips unsupported colors, images, gradients and
transparent backgrounds without a known opaque ancestor. Use a dedicated accessibility
audit for broader coverage. Set `checks.clipping` and optionally `clippingSelectors`
to limit text clipping checks to relevant elements. A rule can assert colors, margins, padding, font properties
and gaps. The checker does not infer the intended design.

Setup also configures design snapshots for common elements. `record --write`
records computed margins, padding, font properties and colors in
`ui-preview.baseline.json`. Review and commit this file. Checks compare against it
without rewriting it, including added or removed elements. Narrow `design.selectors`
to stable product elements as needed. Set `design.properties` to override the
property list and `design.severity` to `warning` if desired. Record again only after
reviewing intentional changes, using the same browser and OS as CI.

Reports support `--format json` and `--format markdown`. Exit codes are 0 for
success or warnings, 1 for rule errors, and 2 for setup or startup errors. Screen
failures produce screenshots under `.ui-preview/artifacts/`. Set `screenshots` to
`true` to capture all screens. Ignore this directory in Git and upload it from CI when
needed. The browser only allows same-origin HTTP GET/HEAD requests and blocks
`/api` requests and HTTP redirects. WebSockets are blocked except for the
same-origin Next.js development HMR channel, which only forwards server messages.
Use canonical preview URLs and isolated synthetic preview routes. Playwright 1.48
or newer with Chromium is required for network isolation.

RepNix detects the configured `health:ui` script and runs the audit through
`pnpm health`. For a standalone report, run
`pnpm exec repnix check ui-design --format markdown --output .ui-preview/report.md`.
Screenshot regression comparisons can be added separately using Playwright's
`toHaveScreenshot` and RepNix's existing visual-regression provider. Review and
commit initial references in the same browser and OS environment used by CI.

## Development

Install Chromium before running the browser tests.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm build
pnpm test
```
