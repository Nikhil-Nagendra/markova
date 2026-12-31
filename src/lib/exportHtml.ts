/**
 * Self-contained HTML export: the rendered page exactly as it looks in the
 * reader, with styles, fonts, images and diagrams embedded. It opens offline
 * in any browser and contains no scripts.
 */

async function fontToDataUrl(url: string): Promise<string | null> {
  try {
    // Fonts are part of the app bundle ('self'); nothing is fetched from outside.
    const res = await fetch(url);
    if (!res.ok) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    let s = "";
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    const type = url.endsWith(".woff2") ? "font/woff2" : url.endsWith(".woff") ? "font/woff" : "font/ttf";
    return `data:${type};base64,${btoa(s)}`;
  } catch {
    return null;
  }
}

async function collectCss(needMath: boolean): Promise<string> {
  const parts: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSFontFaceRule) {
        const family = rule.style.getPropertyValue("font-family").replace(/["']/g, "");
        const wanted = /Newsreader|JetBrains|Instrument/.test(family) || (needMath && /KaTeX/.test(family));
        if (!wanted) continue;
        // Keep only Latin subsets for the app fonts to keep the file small; KaTeX fonts are already small.
        const range = rule.style.getPropertyValue("unicode-range");
        if (range && !/KaTeX/.test(family) && !/U\+0000-00FF/i.test(range)) continue;
        let text = rule.cssText;
        const urls = Array.from(text.matchAll(/url\(["']?([^"')]+)["']?\)/g)).map((m) => m[1]);
        for (const u of urls) {
          const abs = new URL(u, sheet.href ?? location.href).href;
          const data = await fontToDataUrl(abs);
          if (data) text = text.split(u).join(data);
        }
        parts.push(text);
      } else {
        parts.push(rule.cssText);
      }
    }
  }
  return parts.join("\n");
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

export async function buildHtml(prose: HTMLElement, title: string, theme: string): Promise<string> {
  const clone = prose.cloneNode(true) as HTMLElement;
  // Strip interactive bits that only make sense inside the app.
  clone.querySelectorAll(".codeblock-copy, .props-toggle svg, .link-btn").forEach((el) => el.remove());
  clone.querySelectorAll(".is-focus").forEach((el) => el.classList.remove("is-focus"));
  clone.classList.remove("focus-on");
  clone.querySelectorAll("[data-external]").forEach((el) => el.removeAttribute("data-external"));
  clone.querySelectorAll("a.wikilink").forEach((a) => a.removeAttribute("href"));
  clone.querySelectorAll("script, iframe, object, embed").forEach((el) => el.remove());
  const needMath = !!clone.querySelector(".katex");
  const css = await collectCss(needMath);
  const style = prose.getAttribute("style") ?? "";
  return `<!doctype html>
<html lang="en" data-theme="${escapeHtml(theme)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Markova">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">
<title>${escapeHtml(title)}</title>
<style>
${css}
html, body { margin: 0; background: var(--bg); }
body { padding: 64px 24px 96px; }
.prose { margin: 0 auto; }
</style>
</head>
<body>
<article class="${escapeHtml(clone.className)}" style="${escapeHtml(style)}">
${clone.innerHTML}
</article>
</body>
</html>
`;
}

/** Copy the rendered document as rich text, for pasting into mail, Docs, Slack or Word. */
export async function copyRich(prose: HTMLElement, markdown: string): Promise<boolean> {
  const clone = prose.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(".codeblock-head, .props, .katex-html").forEach((el) => el.remove());
  const html = clone.innerHTML;
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([markdown], { type: "text/plain" }),
        }),
      ]);
      return true;
    }
  } catch {
    /* fall through */
  }
  // Fallback: select the rendered page and copy it.
  const sel = window.getSelection();
  if (!sel) return false;
  const range = document.createRange();
  range.selectNodeContents(prose);
  sel.removeAllRanges();
  sel.addRange(range);
  const ok = document.execCommand("copy");
  sel.removeAllRanges();
  return ok;
}
