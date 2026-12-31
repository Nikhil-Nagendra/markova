/** Helpers to turn SVG and data URLs into bytes, for exports. No network involved. */

export function dataUrlToBytes(url: string): { bytes: Uint8Array; mime: string } {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(url);
  if (!m) throw new Error("Not a data URL");
  const mime = m[1] || "application/octet-stream";
  if (m[2]) {
    const bin = atob(m[3]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { bytes, mime };
  }
  return { bytes: new TextEncoder().encode(decodeURIComponent(m[3])), mime };
}

export function svgToDataUrl(svg: string): string {
  return "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(svg)));
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Image could not be decoded"));
    img.src = src;
  });
}

/** Draw an image (any format the web view can show) to a PNG at the given scale. */
export async function rasterize(src: string, width: number, height: number, scale = 3, background?: string): Promise<Uint8Array> {
  const img = await loadImage(src);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d")!;
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob: Blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("Canvas export failed"))), "image/png"));
  return new Uint8Array(await blob.arrayBuffer());
}

/** Size of an SVG from its width/height attributes or viewBox. */
export function svgSize(svg: string, exPx = 8): { width: number; height: number } {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const el = doc.documentElement;
  const read = (v: string | null) => {
    if (!v) return NaN;
    const n = parseFloat(v);
    if (v.endsWith("ex")) return n * exPx;
    if (v.endsWith("em")) return n * exPx * 2;
    if (v.endsWith("%")) return NaN;
    return n;
  };
  let w = read(el.getAttribute("width"));
  let h = read(el.getAttribute("height"));
  const vb = el.getAttribute("viewBox")?.split(/[\s,]+/).map(Number);
  const style = el.getAttribute("style") ?? "";
  const maxW = /max-width:\s*([\d.]+)px/.exec(style);
  if ((!isFinite(w) || !isFinite(h)) && vb && vb.length === 4) {
    const ratio = vb[3] / vb[2];
    if (!isFinite(w)) w = maxW ? parseFloat(maxW[1]) : vb[2];
    h = w * ratio;
  }
  return { width: w || 300, height: h || 150 };
}

/** Give an SVG explicit pixel dimensions so it rasterizes at a known size. */
export function sizedSvg(svg: string, width: number, height: number): string {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const el = doc.documentElement;
  if (!el.getAttribute("viewBox")) el.setAttribute("viewBox", `0 0 ${width} ${height}`);
  el.setAttribute("width", String(width));
  el.setAttribute("height", String(height));
  el.removeAttribute("style");
  if (!el.getAttribute("xmlns")) el.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  return new XMLSerializer().serializeToString(el);
}
