import { memo, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import { toJsxRuntime } from "hast-util-to-jsx-runtime";
import { toString as hastToString } from "hast-util-to-string";
import type { Root, Element } from "hast";
import { Check, Copy, ImageOff, ExternalLink } from "lucide-react";
import { api, inTauri } from "../lib/ipc";
import { renderMermaid } from "../lib/mermaid";
import { useSettings, resolvedTheme } from "../lib/settings";

type Ctx = { docPath: string | null; onImage?: (src: string, alt: string) => void };

/** Local images are read by Rust and shown as data URLs. Web images stay blocked. */
function LocalImage({ src, alt, title, ctx, width, height, align }: { src?: string; alt?: string; title?: string; ctx: Ctx; width?: string; height?: string; align?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const remote = !!src && /^https?:/i.test(src);

  useEffect(() => {
    setUrl(null);
    setError(null);
    if (!src || remote) return;
    if (src.startsWith("data:image/")) {
      setUrl(src);
      return;
    }
    if (!ctx.docPath || !inTauri) {
      setError("Image not available");
      return;
    }
    let live = true;
    api
      .loadImage(ctx.docPath, src)
      .then((u) => live && setUrl(u))
      .catch((e) => live && setError(String(e)));
    return () => {
      live = false;
    };
  }, [src, ctx.docPath, remote]);

  if (remote) {
    let host = src!;
    try {
      host = new URL(src!).host;
    } catch {
      /* keep raw */
    }
    return (
      <span className="img-blocked" title={src}>
        <ImageOff size={16} strokeWidth={1.5} aria-hidden />
        <span className="img-blocked-text">
          <span>{alt || "Web image"}</span>
          <span className="img-blocked-meta">Not loaded, Markova stays offline · {host}</span>
        </span>
        <button type="button" className="link-btn" data-external={src}>
          Open in browser <ExternalLink size={12} strokeWidth={1.5} aria-hidden />
        </button>
      </span>
    );
  }
  if (error) {
    return (
      <span className="img-blocked" title={src}>
        <ImageOff size={16} strokeWidth={1.5} aria-hidden />
        <span className="img-blocked-text">
          <span>{alt || src}</span>
          <span className="img-blocked-meta">Image not found</span>
        </span>
      </span>
    );
  }
  if (!url) return <span className="img-loading" aria-label={alt} />;
  return (
    <img
      src={url}
      alt={alt ?? ""}
      title={title}
      width={width}
      height={height}
      data-align={align}
      data-original={src}
      loading="lazy"
      decoding="async"
      onClick={() => ctx.onImage?.(url, alt ?? "")}
    />
  );
}

function CodeBlock({ node, children, ...rest }: ComponentProps<"pre"> & { node?: Element }) {
  const [copied, setCopied] = useState(false);
  const code = node?.children[0] as Element | undefined;
  const cls = (code?.properties?.className as string[] | undefined) ?? [];
  const lang = cls.find((c) => c.startsWith("language-"))?.slice(9) ?? "";
  if (cls.includes("math-display")) return <pre {...rest}>{children}</pre>;
  const text = node ? hastToString(node) : "";
  return (
    <div className="codeblock" data-line={(rest as Record<string, unknown>)["data-line"] as string} data-block="">
      <div className="codeblock-head">
        <span className="codeblock-lang">{lang || "text"}</span>
        <button
          type="button"
          className="codeblock-copy"
          aria-label="Copy code"
          onClick={() => {
            navigator.clipboard?.writeText(text.replace(/\n$/, "")).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1400);
            });
          }}
        >
          {copied ? <Check size={14} strokeWidth={1.5} /> : <Copy size={14} strokeWidth={1.5} />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre>{children}</pre>
    </div>
  );
}

function Mermaid({ source, line }: { source: string; line?: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [settings] = useSettings();
  const t = resolvedTheme(settings.theme);
  const mode = t === "night" || t === "ink" ? "dark" : "light";
  useEffect(() => {
    let live = true;
    setErr(null);
    renderMermaid(source, mode)
      .then((s) => live && setSvg(s))
      .catch((e) => live && setErr(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [source, mode]);
  if (err)
    return (
      <div className="diagram diagram-error" data-line={line} data-block="">
        <div className="diagram-error-title">Diagram could not be drawn</div>
        <pre>{err}</pre>
      </div>
    );
  return (
    <div
      className="diagram"
      data-line={line}
      data-block=""
      data-mermaid={source}
      // Mermaid runs with securityLevel "strict" and its output is sanitized by DOMPurify.
      dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}
    />
  );
}

function Div(props: ComponentProps<"div"> & { node?: Element; "data-source"?: string; "data-line"?: string }) {
  const { node: _node, ...rest } = props;
  if (typeof rest.className === "string" && rest.className.includes("mermaid-src")) {
    return <Mermaid source={rest["data-source"] ?? ""} line={rest["data-line"]} />;
  }
  return <div {...rest} />;
}

function Input(props: ComponentProps<"input"> & { node?: Element }) {
  const { node: _n, disabled: _d, ...rest } = props;
  if (rest.type === "checkbox") {
    return <input type="checkbox" checked={!!rest.checked} readOnly className="task-box" aria-label="Task" />;
  }
  return <input {...rest} disabled />;
}

function Table(props: ComponentProps<"table"> & { node?: Element }) {
  const { node: _n, ...rest } = props;
  return (
    <div className="table-wrap">
      <table {...rest} />
    </div>
  );
}

function Anchor(props: ComponentProps<"a"> & { node?: Element }) {
  const { node: _n, ...rest } = props;
  return <a {...rest} draggable={false} />;
}

export const Rendered = memo(function Rendered({ hast, docPath, onImage }: { hast: Root; docPath: string | null; onImage?: (src: string, alt: string) => void }) {
  const ctx: Ctx = { docPath, onImage };
  return toJsxRuntime(hast, {
    Fragment,
    jsx: jsx as never,
    jsxs: jsxs as never,
    passNode: true,
    components: {
      img: (p: ComponentProps<"img"> & { node?: Element }) => (
        <LocalImage src={p.src} alt={p.alt} title={p.title} width={p.width as string} height={p.height as string} align={(p as Record<string, unknown>).align as string} ctx={ctx} />
      ),
      pre: CodeBlock as never,
      div: Div as never,
      input: Input as never,
      table: Table as never,
      a: Anchor as never,
    },
  }) as ReactNode;
});
