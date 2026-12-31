import { useState } from "react";
import { ChevronRight } from "lucide-react";

function display(v: unknown): React.ReactNode {
  if (v === null || v === undefined) return <span className="prop-empty">empty</span>;
  if (Array.isArray(v))
    return (
      <span className="prop-tags">
        {v.map((x, i) => (
          <span className="prop-tag" key={i}>
            {typeof x === "object" ? JSON.stringify(x) : String(x)}
          </span>
        ))}
      </span>
    );
  if (v instanceof Date) return v.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
  if (typeof v === "object") return <code>{JSON.stringify(v)}</code>;
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return String(v);
}

/** Front matter shown as a quiet, collapsible table above the document. */
export function Properties({ data }: { data: Record<string, unknown> }) {
  const [open, setOpen] = useState(true);
  const entries = Object.entries(data);
  if (!entries.length) return null;
  return (
    <section className={`props ${open ? "is-open" : ""}`} data-block="">
      <button type="button" className="props-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        <ChevronRight size={14} strokeWidth={1.5} className="props-chevron" aria-hidden />
        Properties
        <span className="props-count">{entries.length}</span>
      </button>
      {open && (
        <dl className="props-list">
          {entries.map(([k, v]) => (
            <div className="props-row" key={k}>
              <dt>{k}</dt>
              <dd>{display(v)}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
