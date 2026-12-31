/**
 * Markdown to Word (.docx), built from the Markdown syntax tree so structure is kept:
 * real headings (navigable in Word), bookmarks for internal links, numbered and
 * nested lists, tables with alignment, footnotes, highlighted code, images at
 * full resolution, and equations and diagrams as sharp SVG with a PNG fallback.
 */
import {
  AlignmentType,
  Bookmark,
  BorderStyle,
  Document,
  ExternalHyperlink,
  FootnoteReferenceRun,
  HeadingLevel,
  ImageRun,
  InternalHyperlink,
  LevelFormat,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TableLayoutType,
  TextRun,
  WidthType,
  type ParagraphChild,
  type IRunOptions,
} from "docx";
import GithubSlugger from "github-slugger";
import { common, createLowlight } from "lowlight";
import type { Root, RootContent, PhrasingContent, List, ListItem, Table as MdTable, Code, Definition, FootnoteDefinition } from "mdast";
import type { Root as HRoot, Element as HElement, RootContent as HContent } from "hast";
import { mdParser } from "./markdown";
import { api } from "./ipc";
import { dataUrlToBytes, rasterize, svgSize, sizedSvg, svgToDataUrl, loadImage } from "./raster";
import { renderMermaid } from "./mermaid";
import { texConverter } from "./math";

const lowlight = createLowlight(common);

const PAGE_PX = 624; // 6.5 in at 96 dpi, the text width of a Letter/A4 page with 1 in margins
const FONT_BODY = "Georgia";
const FONT_HEAD = "Georgia";
const FONT_MONO = "Consolas";
const INK = "1F1B16";
const MUTED = "6B6257";
const ACCENT = "B9441D";
const CODE_FILL = "F5F2EC";
const RULE = "DDD6CA";
const TEXT_TWIPS = 9360; // 6.5 in; explicit widths so every word processor lays tables out the same

const HL: Record<string, Partial<IRunOptions>> = {
  "hljs-keyword": { color: "CF222E" },
  "hljs-built_in": { color: "953800" },
  "hljs-type": { color: "953800" },
  "hljs-literal": { color: "0550AE" },
  "hljs-number": { color: "0550AE" },
  "hljs-string": { color: "0A3069" },
  "hljs-regexp": { color: "0A3069" },
  "hljs-symbol": { color: "0550AE" },
  "hljs-comment": { color: "6E7781", italics: true },
  "hljs-doctag": { color: "CF222E" },
  "hljs-meta": { color: "8250DF" },
  "hljs-title": { color: "8250DF" },
  "hljs-function": { color: "8250DF" },
  "hljs-attr": { color: "0550AE" },
  "hljs-attribute": { color: "0550AE" },
  "hljs-variable": { color: "953800" },
  "hljs-params": { color: INK },
  "hljs-tag": { color: "116329" },
  "hljs-name": { color: "116329" },
  "hljs-selector-tag": { color: "116329" },
  "hljs-selector-class": { color: "8250DF" },
  "hljs-property": { color: "0550AE" },
  "hljs-addition": { color: "116329" },
  "hljs-deletion": { color: "82071E" },
  "hljs-section": { color: "0550AE", bold: true },
};

const CALLOUT: Record<string, { title: string; color: string; fill: string }> = {
  NOTE: { title: "Note", color: "2F6FB2", fill: "EEF4FB" },
  TIP: { title: "Tip", color: "2D7D52", fill: "EDF7F1" },
  IMPORTANT: { title: "Important", color: "7A4FB0", fill: "F4EFFA" },
  WARNING: { title: "Warning", color: "9A6A00", fill: "FBF5E6" },
  CAUTION: { title: "Caution", color: "C0392B", fill: "FBEDEB" },
};

type Marks = { bold?: boolean; italics?: boolean; strike?: boolean; code?: boolean; link?: boolean };
type Block = Paragraph | Table;

function bookmarkName(slug: string) {
  const s = "h_" + slug.replace(/[^A-Za-z0-9_]/g, "_");
  return s.slice(0, 40);
}

class Converter {
  defs = new Map<string, Definition>();
  footDefs = new Map<string, FootnoteDefinition>();
  footIds = new Map<string, number>();
  footnotes: Record<string, { children: Paragraph[] }> = {};
  slugger = new GithubSlugger();
  numberingRefs: { reference: string; start: number }[] = [];
  orderedCount = 0;
  tex!: (t: string, d: boolean) => string;
  warnings: string[] = [];

  constructor(
    private docPath: string | null,
    private source: string,
  ) {}

  // ---------- inline ----------

  run(text: string, m: Marks, extra: Partial<IRunOptions> = {}): TextRun {
    return new TextRun({
      text,
      bold: m.bold,
      italics: m.italics,
      strike: m.strike,
      font: m.code ? FONT_MONO : undefined,
      size: m.code ? 19 : undefined,
      shading: m.code ? { type: ShadingType.CLEAR, color: "auto", fill: "EFEAE2" } : undefined,
      color: m.link ? ACCENT : undefined,
      underline: m.link ? {} : undefined,
      ...extra,
    });
  }

  /** Plain text with ==highlight== and [[wiki|label]] handled like the reader does. */
  textRuns(value: string, m: Marks): ParagraphChild[] {
    const out: ParagraphChild[] = [];
    const re = /\[\[([^\]|#\n]+)(#[^\]|\n]+)?(?:\|([^\]\n]+))?\]\]|==([^=\n]+)==/g;
    let last = 0;
    let x: RegExpExecArray | null;
    while ((x = re.exec(value))) {
      if (x.index > last) out.push(this.run(value.slice(last, x.index), m));
      if (x[4] !== undefined) out.push(this.run(x[4], m, { highlight: "yellow" }));
      else out.push(this.run((x[3] ?? x[1]).trim(), { ...m, link: true }));
      last = x.index + x[0].length;
    }
    if (last < value.length) out.push(this.run(value.slice(last), m));
    return out;
  }

  async inline(nodes: PhrasingContent[], m: Marks = {}): Promise<ParagraphChild[]> {
    const out: ParagraphChild[] = [];
    for (const n of nodes) {
      switch (n.type) {
        case "text":
          out.push(...this.textRuns(n.value.replace(/\n/g, " "), m));
          break;
        case "strong":
          out.push(...(await this.inline(n.children, { ...m, bold: true })));
          break;
        case "emphasis":
          out.push(...(await this.inline(n.children, { ...m, italics: true })));
          break;
        case "delete":
          out.push(...(await this.inline(n.children, { ...m, strike: true })));
          break;
        case "inlineCode":
          out.push(this.run(n.value, { ...m, code: true }));
          break;
        case "break":
          out.push(new TextRun({ break: 1 }));
          break;
        case "link":
          out.push(await this.link(n.url, n.children, m));
          break;
        case "linkReference": {
          const d = this.defs.get(n.identifier.toLowerCase());
          if (d) out.push(await this.link(d.url, n.children, m));
          else out.push(...(await this.inline(n.children, m)));
          break;
        }
        case "image":
          out.push(...(await this.image(n.url, n.alt ?? "", n.title ?? undefined)));
          break;
        case "imageReference": {
          const d = this.defs.get(n.identifier.toLowerCase());
          if (d) out.push(...(await this.image(d.url, n.alt ?? "", d.title ?? undefined)));
          break;
        }
        case "footnoteReference": {
          const id = this.footnoteId(n.identifier);
          if (id) out.push(new FootnoteReferenceRun(id));
          break;
        }
        case "inlineMath":
          out.push(...(await this.math(n.value, false)));
          break;
        case "html":
          out.push(...this.inlineHtml(n.value, m));
          break;
        default:
          if ("children" in n) out.push(...(await this.inline((n as { children: PhrasingContent[] }).children, m)));
          else if ("value" in n) out.push(this.run(String((n as { value: string }).value), m));
      }
    }
    return out;
  }

  inlineHtml(html: string, m: Marks): ParagraphChild[] {
    if (/^<br\s*\/?>$/i.test(html.trim())) return [new TextRun({ break: 1 })];
    // Opening/closing tags of inline elements carry no text; their content arrives as text nodes.
    const text = new DOMParser().parseFromString(html, "text/html").body.textContent ?? "";
    return text ? [this.run(text, m)] : [];
  }

  async link(url: string, children: PhrasingContent[], m: Marks): Promise<ParagraphChild> {
    const kids = (await this.inline(children, { ...m, link: true })).filter((k): k is TextRun => k instanceof TextRun);
    if (url.startsWith("#")) {
      return new InternalHyperlink({ anchor: bookmarkName(decodeURIComponent(url.slice(1))), children: kids });
    }
    if (/^(https?|mailto):/i.test(url)) return new ExternalHyperlink({ link: url, children: kids });
    // Links to local files stay as text with the target in brackets, so nothing is lost.
    return new ExternalHyperlink({ link: url, children: kids });
  }

  footnoteId(identifier: string): number | null {
    const key = identifier.toLowerCase();
    if (this.footIds.has(key)) return this.footIds.get(key)!;
    if (!this.footDefs.has(key)) return null;
    const id = this.footIds.size + 1;
    this.footIds.set(key, id);
    return id;
  }

  // ---------- media ----------

  fit(w: number, h: number, max = PAGE_PX) {
    if (w > max) {
      h = (h * max) / w;
      w = max;
    }
    return { width: Math.round(w), height: Math.round(h) };
  }

  async svgRun(svg: string, width: number, height: number, alt: string): Promise<ImageRun> {
    const sized = sizedSvg(svg, width, height);
    const url = svgToDataUrl(sized);
    const png = await rasterize(url, width, height, 3, "#ffffff");
    return new ImageRun({
      type: "svg",
      data: new TextEncoder().encode(sized),
      fallback: { type: "png", data: png },
      transformation: { width, height },
      altText: { name: alt || "image", description: alt, title: alt },
    });
  }

  async image(url: string, alt: string, title?: string): Promise<ParagraphChild[]> {
    try {
      let dataUrl: string;
      if (url.startsWith("data:image/")) dataUrl = url;
      else if (/^https?:/i.test(url)) {
        // Markova never downloads. Keep the reference as a link.
        return [new ExternalHyperlink({ link: url, children: [this.run(`[Image: ${alt || url}]`, { link: true })] })];
      } else if (this.docPath) dataUrl = await api.loadImage(this.docPath, url);
      else return [this.run(`[Image: ${alt || url}]`, { italics: true })];

      const { bytes, mime } = dataUrlToBytes(dataUrl);
      const altText = { name: alt || "image", description: alt || title || "", title: title || alt || "" };
      if (mime === "image/svg+xml") {
        const svg = new TextDecoder().decode(bytes);
        const s = svgSize(svg);
        const { width, height } = this.fit(s.width, s.height);
        return [await this.svgRun(svg, width, height, alt)];
      }
      const img = await loadImage(dataUrl);
      const { width, height } = this.fit(img.naturalWidth, img.naturalHeight);
      const type = mime === "image/png" ? "png" : mime === "image/jpeg" ? "jpg" : mime === "image/gif" ? "gif" : mime === "image/bmp" ? "bmp" : null;
      if (type) return [new ImageRun({ type, data: bytes, transformation: { width, height }, altText })];
      // WebP, AVIF and others: convert to PNG at the image's own resolution.
      const png = await rasterize(dataUrl, img.naturalWidth, img.naturalHeight, 1);
      return [new ImageRun({ type: "png", data: png, transformation: { width, height }, altText })];
    } catch (e) {
      this.warnings.push(`Image ${url}: ${e instanceof Error ? e.message : e}`);
      return [this.run(`[Image: ${alt || url}]`, { italics: true })];
    }
  }

  async math(tex: string, display: boolean): Promise<ParagraphChild[]> {
    try {
      const svg = this.tex(tex, display);
      // MathJax sizes in ex; at 11 pt Georgia one ex is about 7.4 px.
      const s = svgSize(svg, 7.4);
      const { width, height } = this.fit(s.width, s.height);
      return [await this.svgRun(svg, Math.max(1, width), Math.max(1, height), tex)];
    } catch (e) {
      this.warnings.push(`Equation: ${e instanceof Error ? e.message : e}`);
      return [this.run(tex, { code: true })];
    }
  }

  // ---------- blocks ----------

  para(children: ParagraphChild[], opts: Partial<ConstructorParameters<typeof Paragraph>[0] & object> = {}): Paragraph {
    return new Paragraph({ children, ...opts });
  }

  async blocks(nodes: RootContent[], ctx: { quote?: number } = {}): Promise<Block[]> {
    const out: Block[] = [];
    for (const n of nodes) out.push(...(await this.block(n, ctx)));
    return out;
  }

  async block(n: RootContent, ctx: { quote?: number }): Promise<Block[]> {
    const indent = ctx.quote ? { left: 360 * ctx.quote } : undefined;
    switch (n.type) {
      case "heading": {
        const text = n.children.map((c) => ("value" in c ? c.value : "")).join("");
        const slug = this.slugger.slug(plain(n.children) || text);
        const levels = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];
        return [new Paragraph({ heading: levels[n.depth - 1], children: [new Bookmark({ id: bookmarkName(slug), children: (await this.inline(n.children)) as never })] })];
      }
      case "paragraph": {
        // A paragraph holding only display math or one image is centered.
        const kids = await this.inline(n.children);
        const lone = n.children.length === 1 && n.children[0].type === "image";
        return [this.para(kids, { indent, alignment: lone ? AlignmentType.CENTER : undefined })];
      }
      case "math":
        return [this.para(await this.math(n.value, true), { alignment: AlignmentType.CENTER, spacing: { before: 120, after: 200 } })];
      case "thematicBreak":
        return [new Paragraph({ children: [], border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: RULE, space: 1 } }, spacing: { before: 240, after: 240 } })];
      case "blockquote":
        return this.quote(n.children, ctx);
      case "list":
        return this.list(n, 0, ctx);
      case "code":
        return this.code(n);
      case "table":
        return [await this.table(n)];
      case "html": {
        const doc = new DOMParser().parseFromString(n.value, "text/html");
        const out: Block[] = [];
        for (const img of Array.from(doc.querySelectorAll("img"))) {
          const src = img.getAttribute("src");
          if (src) out.push(this.para(await this.image(src, img.getAttribute("alt") ?? ""), { alignment: AlignmentType.CENTER }));
        }
        const text = (doc.body.textContent ?? "").trim();
        if (text) out.push(this.para([this.run(text, {})], { indent }));
        return out;
      }
      case "definition":
      case "footnoteDefinition":
      case "yaml":
        return [];
      default:
        if ("children" in n) return this.blocks((n as { children: RootContent[] }).children, ctx);
        return [];
    }
  }

  async quote(children: RootContent[], ctx: { quote?: number }): Promise<Block[]> {
    const first = children[0];
    let kind: string | null = null;
    if (first?.type === "paragraph" && first.children[0]?.type === "text") {
      const m = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i.exec(first.children[0].value);
      if (m) {
        kind = m[1].toUpperCase();
        first.children[0] = { ...first.children[0], value: first.children[0].value.slice(m[0].length) };
      }
    }
    const inner = await this.blocks(children, { quote: 0 });
    const style = kind ? CALLOUT[kind] : null;
    const body = style ? [new Paragraph({ children: [new TextRun({ text: style.title, bold: true, color: style.color })], spacing: { after: 60 } }), ...inner] : inner;
    const color = style?.color ?? RULE;
    return [
      new Table({
        width: { size: TEXT_TWIPS, type: WidthType.DXA },
        layout: TableLayoutType.FIXED,
        columnWidths: [TEXT_TWIPS],
        indent: ctx.quote ? { size: 360 * ctx.quote, type: WidthType.DXA } : undefined,
        borders: {
          top: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
          bottom: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
          right: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
          left: { style: BorderStyle.SINGLE, size: 18, color },
          insideHorizontal: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
          insideVertical: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
        },
        rows: [
          new TableRow({
            children: [
              new TableCell({
                width: { size: TEXT_TWIPS, type: WidthType.DXA },
                children: body.length ? body : [new Paragraph("")],
                shading: style ? { type: ShadingType.CLEAR, color: "auto", fill: style.fill } : undefined,
                margins: { top: 100, bottom: 40, left: 220, right: 160 },
              }),
            ],
          }),
        ],
      }),
      new Paragraph({ children: [], spacing: { after: 80 } }),
    ];
  }

  numberingFor(list: List): { reference: string; instance: number } {
    const start = list.start ?? 1;
    const reference = `num-${start}`;
    if (!this.numberingRefs.some((r) => r.reference === reference)) this.numberingRefs.push({ reference, start });
    return { reference, instance: ++this.orderedCount };
  }

  async list(list: List, level: number, ctx: { quote?: number }): Promise<Block[]> {
    const out: Block[] = [];
    const num = list.ordered ? this.numberingFor(list) : null;
    for (const item of list.children as ListItem[]) {
      let firstPara = true;
      for (const child of item.children) {
        if (child.type === "list") {
          out.push(...(await this.list(child, level + 1, ctx)));
          continue;
        }
        if (child.type === "paragraph" && firstPara) {
          firstPara = false;
          const kids = await this.inline(child.children);
          if (item.checked !== null && item.checked !== undefined) {
            kids.unshift(new TextRun({ text: item.checked ? "☒ " : "☐ ", font: "Segoe UI Symbol" }));
            out.push(this.para(kids, { indent: { left: 360 * (level + 1) + (ctx.quote ?? 0) * 360, hanging: 300 }, spacing: { after: 60 } }));
          } else if (num) {
            out.push(this.para(kids, { numbering: { reference: num.reference, level, instance: num.instance }, spacing: { after: 60 } }));
          } else {
            out.push(this.para(kids, { numbering: { reference: "bullets", level }, spacing: { after: 60 } }));
          }
          continue;
        }
        // Further paragraphs, code or quotes inside an item keep the item's indent.
        const inner = await this.block(child, ctx);
        for (const b of inner) out.push(b);
      }
    }
    return out;
  }

  code(n: Code): Block[] | Promise<Block[]> {
    const lang = (n.lang ?? "").toLowerCase();
    if (lang === "mermaid") return this.diagram(n.value);
    let lines: ParagraphChild[][] = [[]];
    const push = (text: string, style: Partial<IRunOptions>) => {
      const parts = text.split("\n");
      parts.forEach((p, i) => {
        if (i > 0) lines.push([]);
        if (p) lines[lines.length - 1].push(new TextRun({ text: p, font: FONT_MONO, size: 19, color: INK, ...style }));
      });
    };
    try {
      if (lang && lowlight.registered(lang)) {
        const tree = lowlight.highlight(lang, n.value) as unknown as HRoot;
        const walk = (nodes: HContent[], style: Partial<IRunOptions>) => {
          for (const c of nodes) {
            if (c.type === "text") push(c.value, style);
            else if (c.type === "element") {
              const cls = ((c as HElement).properties.className as string[] | undefined) ?? [];
              const add = cls.reduce((acc, k) => ({ ...acc, ...(HL[k] ?? {}) }), {} as Partial<IRunOptions>);
              walk((c as HElement).children as HContent[], { ...style, ...add });
            }
          }
        };
        walk(tree.children, {});
      } else push(n.value, {});
    } catch {
      lines = [[]];
      push(n.value, {});
    }
    const paras = lines.map(
      (runs) =>
        new Paragraph({
          children: runs.length ? runs : [new TextRun({ text: "", font: FONT_MONO, size: 19 })],
          spacing: { before: 0, after: 0, line: 276 },
        }),
    );
    if (lang) paras.unshift(new Paragraph({ children: [new TextRun({ text: lang, font: FONT_MONO, size: 16, color: MUTED })], spacing: { after: 80 } }));
    return [
      new Table({
        width: { size: TEXT_TWIPS, type: WidthType.DXA },
        layout: TableLayoutType.FIXED,
        columnWidths: [TEXT_TWIPS],
        borders: allBorders("E6E0D5"),
        rows: [new TableRow({ children: [new TableCell({ width: { size: TEXT_TWIPS, type: WidthType.DXA }, children: paras, shading: { type: ShadingType.CLEAR, color: "auto", fill: CODE_FILL }, margins: { top: 120, bottom: 120, left: 200, right: 200 } })] })],
      }),
      new Paragraph({ children: [], spacing: { after: 80 } }),
    ];
  }

  async diagram(source: string): Promise<Block[]> {
    try {
      const svg = await renderMermaid(source, "light");
      const s = svgSize(svg);
      const { width, height } = this.fit(s.width, s.height);
      return [this.para([await this.svgRun(svg, width, height, "Diagram")], { alignment: AlignmentType.CENTER, spacing: { before: 120, after: 200 } })];
    } catch (e) {
      this.warnings.push(`Diagram: ${e instanceof Error ? e.message : e}`);
      return this.code({ type: "code", lang: "text", value: source });
    }
  }

  async table(t: MdTable): Promise<Table> {
    const align = t.align ?? [];
    const toAlign = (a: string | null | undefined) => (a === "center" ? AlignmentType.CENTER : a === "right" ? AlignmentType.RIGHT : AlignmentType.LEFT);
    const rows: TableRow[] = [];
    const colCount = Math.max(1, ...t.children.map((r) => r.children.length));
    const colW = Math.floor(TEXT_TWIPS / colCount);
    for (let r = 0; r < t.children.length; r++) {
      const row = t.children[r];
      const header = r === 0;
      const cells: TableCell[] = [];
      for (let c = 0; c < row.children.length; c++) {
        const kids = await this.inline(row.children[c].children, header ? { bold: true } : {});
        cells.push(
          new TableCell({
            width: { size: colW, type: WidthType.DXA },
            children: [new Paragraph({ children: kids, alignment: toAlign(align[c]), spacing: { before: 40, after: 40 } })],
            shading: header ? { type: ShadingType.CLEAR, color: "auto", fill: "F1ECE3" } : undefined,
            margins: { top: 60, bottom: 60, left: 120, right: 120 },
          }),
        );
      }
      rows.push(new TableRow({ children: cells, tableHeader: header }));
    }
    return new Table({ width: { size: TEXT_TWIPS, type: WidthType.DXA }, layout: TableLayoutType.FIXED, columnWidths: Array(colCount).fill(colW), borders: allBorders(RULE), rows });
  }

  async frontmatterTable(fm: Record<string, unknown>): Promise<Block[]> {
    const rows = Object.entries(fm).map(
      ([k, v]) =>
        new TableRow({
          children: [
            new TableCell({ width: { size: 2340, type: WidthType.DXA }, children: [new Paragraph({ children: [new TextRun({ text: k, color: MUTED, size: 18 })] })], margins: { top: 40, bottom: 40, left: 100, right: 100 } }),
            new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: Array.isArray(v) ? v.join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v), size: 18 })] })], margins: { top: 40, bottom: 40, left: 100, right: 100 } }),
          ],
        }),
    );
    return [new Table({ width: { size: TEXT_TWIPS, type: WidthType.DXA }, layout: TableLayoutType.FIXED, columnWidths: [2340, TEXT_TWIPS - 2340], borders: allBorders("E6E0D5"), rows }), new Paragraph({ children: [], spacing: { after: 200 } })];
  }

  async build(fm: Record<string, unknown> | null): Promise<Blob> {
    this.tex = await texConverter().catch(() => (t: string) => {
      throw new Error("Math unavailable: " + t);
    });
    const tree = mdParser.runSync(mdParser.parse(this.source)) as Root;
    const visitDefs = (nodes: RootContent[]) => {
      for (const n of nodes) {
        if (n.type === "definition") this.defs.set(n.identifier.toLowerCase(), n);
        if (n.type === "footnoteDefinition") this.footDefs.set(n.identifier.toLowerCase(), n);
        if ("children" in n) visitDefs((n as { children: RootContent[] }).children);
      }
    };
    visitDefs(tree.children);

    const body: Block[] = [];
    if (fm && Object.keys(fm).length) body.push(...(await this.frontmatterTable(fm)));
    body.push(...(await this.blocks(tree.children)));

    // Footnotes are converted after the body, in the order they were referenced.
    for (const [key, id] of this.footIds) {
      const def = this.footDefs.get(key)!;
      const paras = (await this.blocks(def.children)).filter((b): b is Paragraph => b instanceof Paragraph);
      this.footnotes[String(id)] = { children: paras.length ? paras : [new Paragraph("")] };
    }

    const bulletChars = ["•", "◦", "▪"];
    const doc = new Document({
      creator: fm?.author ? String(fm.author) : "",
      title: String(fm?.title ?? ""),
      description: String(fm?.description ?? ""),
      keywords: Array.isArray(fm?.tags) ? (fm!.tags as unknown[]).join(", ") : "",
      features: { updateFields: false },
      footnotes: this.footnotes,
      styles: {
        default: {
          document: { run: { font: FONT_BODY, size: 22, color: INK }, paragraph: { spacing: { after: 160, line: 312 } } },
          heading1: { run: { font: FONT_HEAD, size: 40, color: INK }, paragraph: { spacing: { before: 360, after: 160 }, keepNext: true } },
          heading2: { run: { font: FONT_HEAD, size: 32, color: INK }, paragraph: { spacing: { before: 320, after: 120 }, keepNext: true } },
          heading3: { run: { font: FONT_HEAD, size: 26, color: INK, bold: true }, paragraph: { spacing: { before: 280, after: 100 }, keepNext: true } },
          heading4: { run: { font: FONT_HEAD, size: 23, color: INK, bold: true }, paragraph: { spacing: { before: 240, after: 80 }, keepNext: true } },
          heading5: { run: { font: FONT_HEAD, size: 22, color: MUTED, bold: true }, paragraph: { spacing: { before: 200, after: 80 }, keepNext: true } },
          heading6: { run: { font: FONT_HEAD, size: 22, color: MUTED, italics: true }, paragraph: { spacing: { before: 200, after: 80 }, keepNext: true } },
          hyperlink: { run: { color: ACCENT, underline: {} } },
        },
      },
      numbering: {
        config: [
          {
            reference: "bullets",
            levels: Array.from({ length: 9 }, (_, l) => ({
              level: l,
              format: LevelFormat.BULLET,
              text: bulletChars[l % 3],
              alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: 360 * (l + 1), hanging: 260 } } },
            })),
          },
          ...this.numberingRefs.map((r) => ({
            reference: r.reference,
            levels: Array.from({ length: 9 }, (_, l) => ({
              level: l,
              format: [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN][l % 3],
              text: `%${l + 1}.`,
              start: l === 0 ? r.start : 1,
              alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: 360 * (l + 1) + 80, hanging: 340 } } },
            })),
          })),
        ],
      },
      sections: [
        {
          properties: { page: { margin: { top: 1440, bottom: 1440, left: 1440, right: 1440 } } },
          children: body,
        },
      ],
    });
    return Packer.toBlob(doc);
  }
}

function allBorders(color: string) {
  const b = { style: BorderStyle.SINGLE, size: 4, color };
  return { top: b, bottom: b, left: b, right: b, insideHorizontal: b, insideVertical: b };
}

function plain(nodes: PhrasingContent[]): string {
  return nodes.map((n) => ("value" in n ? n.value : "children" in n ? plain((n as { children: PhrasingContent[] }).children) : "")).join("");
}

export async function markdownToDocx(source: string, docPath: string | null, frontmatter: Record<string, unknown> | null) {
  const c = new Converter(docPath, source);
  const blob = await c.build(frontmatter);
  return { bytes: new Uint8Array(await blob.arrayBuffer()), warnings: c.warnings };
}
