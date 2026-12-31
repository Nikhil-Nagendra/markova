import { describe, expect, it } from "vitest";
import { textMap, findAnnotation, annotationFromSelection } from "./anchors";

function page(html: string) {
  const el = document.createElement("article");
  el.innerHTML = html;
  document.body.appendChild(el);
  return el;
}

describe("anchors", () => {
  it("finds a quote that spans elements", () => {
    const el = page("<p>The <b>quick</b> brown fox</p>");
    const r = findAnnotation(textMap(el), { quote: "quick brown", prefix: "The ", suffix: " fox" });
    expect(r?.toString()).toBe("quick brown");
  });

  it("picks the occurrence whose context matches", () => {
    const el = page("<p>alpha cat one</p><p>beta cat two</p>");
    const r = findAnnotation(textMap(el), { quote: "cat", prefix: "beta ", suffix: " two" });
    expect(r?.startContainer.textContent).toBe("beta cat two");
  });

  it("survives edits elsewhere in the document", () => {
    const el = page("<p>New intro paragraph.</p><p>Keep this sentence safe.</p>");
    const r = findAnnotation(textMap(el), { quote: "this sentence", prefix: "Keep ", suffix: " safe." });
    expect(r?.toString()).toBe("this sentence");
  });

  it("snaps a selection to whole words", () => {
    const el = page("<p>The tide came in faster than the chart</p>");
    const t = el.querySelector("p")!.firstChild!;
    const r = document.createRange();
    r.setStart(t, 5);
    r.setEnd(t, 25);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(r);
    expect(annotationFromSelection(el, sel)?.quote).toBe("tide came in faster than");
  });

  it("returns null when the text is gone", () => {
    const el = page("<p>Nothing here</p>");
    expect(findAnnotation(textMap(el), { quote: "missing", prefix: "", suffix: "" })).toBeNull();
  });
});
