/** Mermaid diagrams, loaded only when a document has one. Runs fully offline. */
type MermaidApi = typeof import("mermaid").default;
export type DiagramMode = "light" | "dark";

let mod: Promise<MermaidApi> | null = null;
let configuredFor = "";
let counter = 0;
let queue: Promise<unknown> = Promise.resolve();
const cache = new Map<string, string>();

async function load(mode: DiagramMode): Promise<MermaidApi> {
  if (!mod) mod = import("mermaid").then((m) => m.default);
  const m = await mod;
  if (configuredFor !== mode) {
    m.initialize({
      startOnLoad: false,
      // "strict" disables click handlers and scripts inside diagrams and sanitizes labels.
      securityLevel: "strict",
      theme: mode === "dark" ? "dark" : "neutral",
      fontFamily: "Instrument Sans Variable, -apple-system, Segoe UI, sans-serif",
      // Plain SVG text instead of HTML labels, so diagrams can also be rasterized for Word.
      htmlLabels: false,
      flowchart: { htmlLabels: false, curve: "basis" },
    });
    configuredFor = mode;
  }
  return m;
}

/** Render one diagram to SVG markup. Calls are serialized because Mermaid keeps global state. */
export function renderMermaid(source: string, mode: DiagramMode): Promise<string> {
  const key = mode + "\u0000" + source;
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  const job = queue.then(async () => {
    const m = await load(mode);
    const id = `pl-diagram-${++counter}`;
    try {
      const { svg } = await m.render(id, source);
      if (cache.size > 200) cache.clear();
      cache.set(key, svg);
      return svg;
    } finally {
      // Mermaid can leave its measuring node behind on errors.
      document.getElementById("d" + id)?.remove();
      document.getElementById(id)?.remove();
    }
  });
  queue = job.catch(() => undefined);
  return job;
}
