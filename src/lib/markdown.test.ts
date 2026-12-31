import { describe, expect, it } from "vitest";
import { toHtml } from "hast-util-to-html";
import { parseMarkdown, toggleTaskAt, splitSlides, countWords } from "./markdown";

const html = (md: string) => toHtml(parseMarkdown(md).hast);

describe("sanitizing hostile documents", () => {
  it("drops script tags, event handlers and javascript links", () => {
    const out = html(
      [
        "<script>alert(1)</script>",
        '<img src="x.png" onerror="alert(2)">',
        '<a href="javascript:alert(3)">click</a>',
        "[md link](javascript:alert(4))",
        '<iframe src="https://evil.example"></iframe>',
        '<div style="background:url(https://evil.example/t.png)">styled</div>',
        '<form action="https://evil.example"><input name="x"></form>',
        '<svg><script>alert(5)</script></svg>',
        '<object data="x.swf"></object>',
        '<meta http-equiv="refresh" content="0;url=https://evil.example">',
        '<link rel="stylesheet" href="https://evil.example/a.css">',
        '<base href="https://evil.example/">',
      ].join("\n\n"),
    );
    expect(out).not.toMatch(/<script/i);
    expect(out).not.toMatch(/onerror/i);
    expect(out).not.toMatch(/javascript:/i);
    expect(out).not.toMatch(/<iframe/i);
    expect(out).not.toMatch(/style=/i);
    expect(out).not.toMatch(/<form/i);
    expect(out).not.toMatch(/<object/i);
    expect(out).not.toMatch(/<meta/i);
    expect(out).not.toMatch(/<link/i);
    expect(out).not.toMatch(/<base/i);
    expect(out).toContain("click");
  });

  it("cannot smuggle markup through math, wiki links or callouts", () => {
    const out = html("$\\href{javascript:alert(1)}{x}$\n\n[[<img src=x onerror=alert(1)>]]\n\n> [!NOTE]\n> <b onclick=x()>hi</b>");
    // KaTeX refuses \href without trust; the source only survives as plain annotation text.
    expect(out).not.toMatch(/href="javascript/i);
    expect(out).not.toMatch(/onerror|onclick/i);
  });

  it("keeps ids from clobbering the page", () => {
    const out = html('<a id="root" name="tabs">x</a>');
    expect(out).not.toMatch(/id="root"/);
    expect(out).toMatch(/user-content-root/);
  });
});

describe("rendering", () => {
  it("renders GFM, callouts, highlights and wiki links", () => {
    const out = html("| a | b |\n|---|--:|\n| 1 | 2 |\n\n> [!WARNING]\n> Careful\n\n==marked== and [[Other note|label]]\n\n~~gone~~");
    expect(out).toMatch(/<table[ >]/);
    expect(out).toContain('class="callout callout-warning"');
    expect(out).toContain("<mark>marked</mark>");
    expect(out).toContain('data-wiki="Other note"');
    expect(out).toContain(">label</a>");
    expect(out).toContain("<del>gone</del>");
  });

  it("renders math with KaTeX and leaves mermaid for the client", () => {
    const out = html("$$\nx^2\n$$\n\n```mermaid\ngraph TD; A-->B\n```\n\n```js\nconst a = 1\n```");
    expect(out).toContain("katex");
    expect(out).toContain('class="mermaid-src"');
    expect(out).toContain("hljs");
  });

  it("links footnote references to their notes", () => {
    const out = html("Text[^1]\n\n[^1]: The note");
    const href = /href="#(user-content-fn-1)"/.exec(out);
    expect(href).not.toBeNull();
    expect(out).toContain(`id="${href![1]}"`);
  });

  it("collects headings with stable ids", () => {
    const p = parseMarkdown("# Title\n\n## Part one\n\n## Part one\n");
    expect(p.headings.map((h) => h.id)).toEqual(["title", "part-one", "part-one-1"]);
  });

  it("reads front matter", () => {
    const p = parseMarkdown("---\ntitle: Hello\ntags: [a, b]\n---\n\nBody");
    expect(p.frontmatter).toEqual({ title: "Hello", tags: ["a", "b"] });
  });

  it("reports broken front matter instead of failing", () => {
    const p = parseMarkdown("---\ntitle: [unclosed\n---\n\nBody");
    expect(p.frontmatter).toBeNull();
    expect(p.frontmatterError).toBeTruthy();
  });
});

describe("helpers", () => {
  it("toggles a task on the given line only", () => {
    const md = "- [ ] one\n- [x] two\n* [ ] three";
    expect(toggleTaskAt(md, 1)).toBe("- [x] one\n- [x] two\n* [ ] three");
    expect(toggleTaskAt(md, 2)).toBe("- [ ] one\n- [ ] two\n* [ ] three");
    expect(toggleTaskAt("plain", 1)).toBeNull();
    expect(toggleTaskAt(md, 99)).toBeNull();
  });

  it("splits slides on thematic breaks", () => {
    const p = parseMarkdown("# One\n\n---\n\n# Two\n\n---\n\n# Three");
    expect(splitSlides(p.hast)).toHaveLength(3);
  });

  it("counts words, skipping front matter and code", () => {
    expect(countWords("---\ntitle: x y z\n---\nHello there world\n\n```\nnot counted at all\n```")).toBe(3);
  });
});
