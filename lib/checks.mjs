// Runs in the browser. Keep all helpers inside this function for Playwright serialization.
export function inspectDocument({ rules, checks, clippingSelectors, design }) {
  const findings = [];
  const describe = (element) => {
    const parts = [];
    for (let current = element; current; current = current.parentElement) {
      if (current.id && !/^_R_|^:r/.test(current.id)) {
        const id = `#${CSS.escape(current.id)}`;
        if (document.querySelectorAll(id).length === 1) {
          parts.unshift(id);
          break;
        }
      }
      const tag = current.tagName.toLowerCase();
      const classes = [...current.classList]
        .slice(0, 2)
        .map((name) => `.${CSS.escape(name)}`)
        .join("");
      const siblings = current.parentElement
        ? [...current.parentElement.children].filter(
            (s) => s.tagName === current.tagName,
          )
        : [];
      const index =
        siblings.length > 1
          ? `:nth-of-type(${siblings.indexOf(current) + 1})`
          : "";
      parts.unshift(tag + classes + index);
      const selector = parts.join(" > ");
      try {
        const matches = document.querySelectorAll(selector);
        if (matches.length === 1 && matches[0] === element) break;
      } catch {}
    }
    return parts.join(" > ");
  };
  const visible = (element) => {
    const style = getComputedStyle(element);
    return (
      style.visibility !== "hidden" &&
      style.display !== "none" &&
      style.clip === "auto" &&
      style.clipPath === "none" &&
      Number(style.opacity) !== 0 &&
      element.getClientRects().length > 0
    );
  };
  if (design) {
    if (
      design.properties.some((property) => !CSS.supports(property, "initial"))
    )
      throw new Error("Unsupported design property. Check design.properties.");
    const elements = new Set();
    for (const selector of design.selectors)
      for (const element of document.querySelectorAll(selector))
        if (visible(element)) elements.add(element);
    if (elements.size > 2000)
      throw new Error("Too many design elements. Narrow design.selectors.");
    return [...elements]
      .map((element) => {
        const style = getComputedStyle(element);
        return {
          selector: describe(element),
          styles: Object.fromEntries(
            design.properties.map((property) => [
              property,
              style.getPropertyValue(property).trim(),
            ]),
          ),
        };
      })
      .sort((a, b) => a.selector.localeCompare(b.selector));
  }
  const add = (ruleId, severity, selector, message, extra = {}) =>
    findings.push({ ruleId, severity, selector, message, ...extra });
  const fonts = checks.fonts ?? "error";
  if (fonts !== "off") {
    // Frameworks can define local-only metric fallback faces. Their absence
    // is expected on some operating systems and is not a failed web download.
    const familyKey = (family) =>
      family.trim().replace(/^(['"])(.*)\1$/, "$2").toLowerCase();
    const sources = new Map();
    const visited = new Set();
    const collect = (sheet) => {
      if (!sheet || visited.has(sheet)) return;
      visited.add(sheet);
      let rules;
      try {
        rules = sheet.cssRules;
      } catch {
        return;
      }
      const visit = (rule) => {
        if (rule.type === CSSRule.FONT_FACE_RULE) {
          const family = familyKey(rule.style.fontFamily);
          const src = rule.style.getPropertyValue("src");
          const source = /\burl\s*\(/i.test(src)
            ? "web"
            : /\blocal\s*\(/i.test(src)
              ? "local"
              : "unknown";
          if (!sources.has(family)) sources.set(family, new Set());
          sources.get(family).add(source);
        } else if (rule.styleSheet) {
          collect(rule.styleSheet);
        } else if (rule.cssRules) {
          for (const nested of rule.cssRules) visit(nested);
        }
      };
      for (const rule of rules) visit(rule);
    };
    for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets])
      collect(sheet);
    for (const face of document.fonts) {
      const source = sources.get(familyKey(face.family));
      if (face.status === "error" && !(source?.size === 1 && source.has("local")))
        add(
          "font-load",
          fonts,
          "html",
          `Web font failed to load: ${face.family} (${face.style}, ${face.weight}).`,
          { expected: "loaded", actual: "error" },
        );
    }
  }
  for (const rule of rules) {
    let elements;
    try {
      elements = [...document.querySelectorAll(rule.selector)].filter(visible);
    } catch {
      add("invalid-selector", "error", rule.selector, "Invalid CSS selector.");
      continue;
    }
    if (elements.length < (rule.minCount ?? 1)) {
      add(
        "missing-element",
        rule.severity ?? "error",
        rule.selector,
        "Too few visible elements matched.",
        {
          expected: String(rule.minCount ?? 1),
          actual: String(elements.length),
        },
      );
    }
    if (elements.length > 2000)
      add(
        "inspection-limit",
        "error",
        rule.selector,
        "Too many elements to inspect. Narrow the selector.",
      );
    for (const element of elements.slice(0, 2000)) {
      for (const [property, expected] of Object.entries(rule.styles)) {
        if (!CSS.supports(property, expected)) {
          add(
            "invalid-style",
            "error",
            rule.selector,
            `Invalid CSS expectation for ${property}.`,
          );
          continue;
        }
        const actual = getComputedStyle(element)
          .getPropertyValue(property)
          .trim();
        // Resolve on the element itself so em and percentages use its real context.
        const inline = element.getAttribute("style");
        let resolved;
        try {
          if (expected.includes("var(")) {
            element.style.setProperty(
              "--ui-preview-expected",
              expected,
              "important",
            );
            const expanded = getComputedStyle(element)
              .getPropertyValue("--ui-preview-expected")
              .trim();
            if (!expanded || !CSS.supports(property, expanded)) {
              add(
                "invalid-style",
                "error",
                describe(element),
                `Unresolved CSS expectation for ${property}.`,
              );
              continue;
            }
          }
          element.style.setProperty("transition", "none", "important");
          element.style.setProperty("animation", "none", "important");
          element.style.setProperty(property, expected, "important");
          resolved = getComputedStyle(element)
            .getPropertyValue(property)
            .trim();
        } finally {
          if (inline === null) element.removeAttribute("style");
          else element.setAttribute("style", inline);
        }
        if (actual !== resolved)
          add(
            "style-mismatch",
            rule.severity ?? "error",
            describe(element),
            `${property} differs from the configured value.`,
            { property, expected: resolved, actual },
          );
      }
    }
  }
  const overflow = checks.overflow ?? "error";
  const width = document.documentElement.clientWidth;
  const scrollWidth = Math.max(
    document.documentElement.scrollWidth,
    document.body?.scrollWidth ?? 0,
  );
  if (overflow !== "off" && scrollWidth > width + 1)
    add(
      "horizontal-overflow",
      overflow,
      "html",
      "The page scrolls horizontally.",
      { expected: `${width}px`, actual: `${scrollWidth}px` },
    );

  const clipping = checks.clipping ?? "off";
  if (clipping !== "off") {
    let candidates;
    try {
      candidates = document.querySelectorAll(
        clippingSelectors?.join(", ") || "body *",
      );
    } catch {
      add("invalid-selector", "error", "html", "Invalid clipping selector.");
      candidates = [];
    }
    for (const element of candidates) {
      if (
        !visible(element) ||
        !element.clientWidth ||
        !element.clientHeight ||
        ![...element.childNodes].some(
          (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim(),
        )
      )
        continue;
      const style = getComputedStyle(element);
      const horizontal =
        ["hidden", "clip"].includes(style.overflowX) &&
        element.scrollWidth > element.clientWidth + 1;
      const vertical =
        ["hidden", "clip"].includes(style.overflowY) &&
        element.scrollHeight > element.clientHeight + 1;
      if (horizontal || vertical)
        add(
          "text-clipping",
          clipping,
          describe(element),
          "Text may be clipped by its container.",
          {
            expected: "Text fits within the element",
            actual: horizontal ? "Horizontal clipping" : "Vertical clipping",
          },
        );
    }
  }

  const contrast = checks.contrast ?? "off";
  if (contrast !== "off") {
    const parse = (color) => {
      const match =
        /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/.exec(
          color,
        );
      return match
        ? [
            Number(match[1]),
            Number(match[2]),
            Number(match[3]),
            match[4] === undefined ? 1 : Number(match[4]),
          ]
        : null;
    };
    const blend = (top, bottom) =>
      top
        .slice(0, 3)
        .map((channel, i) => channel * top[3] + bottom[i] * (1 - top[3]))
        .concat(1);
    const luminance = (color) =>
      color
        .slice(0, 3)
        .map((v) => {
          const n = v / 255;
          return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
        })
        .reduce((sum, n, i) => sum + n * [0.2126, 0.7152, 0.0722][i], 0);
    let count = 0;
    for (const element of document.querySelectorAll("body *")) {
      if (count >= 2500) break;
      if (
        !visible(element) ||
        ![...element.childNodes].some(
          (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim(),
        )
      )
        continue;
      count++;
      const style = getComputedStyle(element);
      const fg = parse(style.color);
      if (!fg || fg[3] !== 1) continue;
      const backgrounds = [];
      let skip = false;
      for (let current = element; current; current = current.parentElement) {
        const s = getComputedStyle(current);
        if (
          s.backgroundImage !== "none" ||
          Number(s.opacity) !== 1 ||
          s.mixBlendMode !== "normal"
        ) {
          skip = true;
          break;
        }
        const bg = parse(s.backgroundColor);
        if (!bg) {
          skip = true;
          break;
        }
        backgrounds.push(bg);
        if (bg[3] === 1) break;
      }
      if (skip || !backgrounds.length || backgrounds.at(-1)[3] !== 1) continue;
      const bg = backgrounds
        .reverse()
        .reduce((bottom, top) => blend(top, bottom), [255, 255, 255, 1]);
      const a = luminance(fg),
        b = luminance(bg);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const large =
        parseFloat(style.fontSize) >= 24 ||
        (parseFloat(style.fontSize) >= 18.66 &&
          Number(style.fontWeight) >= 700);
      const minimum = large ? 3 : 4.5;
      if (ratio + 0.001 < minimum)
        add(
          "text-contrast",
          contrast,
          describe(element),
          "Text contrast is below the recommended ratio.",
          { expected: `${minimum}:1`, actual: `${ratio.toFixed(2)}:1` },
        );
    }
  }
  if (findings.length > 500) {
    const errors = findings.filter((finding) => finding.severity === "error");
    return [
      ...errors.slice(0, 499),
      ...findings
        .filter((finding) => finding.severity === "warning")
        .slice(0, Math.max(0, 499 - errors.length)),
      {
        ruleId: "inspection-limit",
        severity: "error",
        selector: "html",
        message: "Too many findings. Narrow the rules.",
      },
    ];
  }
  return findings;
}
