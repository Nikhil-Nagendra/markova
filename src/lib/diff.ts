/** Line diff for version history. Trims shared start and end, then LCS on the middle. */
export type DiffLine = { kind: "same" | "add" | "del"; text: string };

const MAX_MIDDLE = 2500;

export function diffLines(oldText: string, newText: string): DiffLine[] | null {
  const a = oldText.split("\n");
  const b = newText.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const ma = a.slice(start, endA);
  const mb = b.slice(start, endB);
  if (ma.length > MAX_MIDDLE || mb.length > MAX_MIDDLE) return null;

  const n = ma.length;
  const m = mb.length;
  const w = m + 1;
  const dp = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * w + j] = ma[i] === mb[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
    }
  }
  const out: DiffLine[] = a.slice(0, start).map((text) => ({ kind: "same", text }));
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (ma[i] === mb[j]) {
      out.push({ kind: "same", text: ma[i] });
      i++;
      j++;
    } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) out.push({ kind: "del", text: ma[i++] });
    else out.push({ kind: "add", text: mb[j++] });
  }
  while (i < n) out.push({ kind: "del", text: ma[i++] });
  while (j < m) out.push({ kind: "add", text: mb[j++] });
  for (const text of a.slice(endA)) out.push({ kind: "same", text });
  return out;
}

/** Collapse long unchanged stretches so the changes stand out. */
export type DiffView = (DiffLine | { kind: "gap"; count: number })[];
export function withContext(lines: DiffLine[], context = 3): DiffView {
  const keep = new Array(lines.length).fill(false);
  lines.forEach((l, i) => {
    if (l.kind !== "same") for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) keep[k] = true;
  });
  const out: DiffView = [];
  let gap = 0;
  lines.forEach((l, i) => {
    if (keep[i]) {
      if (gap) out.push({ kind: "gap", count: gap });
      gap = 0;
      out.push(l);
    } else gap++;
  });
  if (gap) out.push({ kind: "gap", count: gap });
  return out;
}
