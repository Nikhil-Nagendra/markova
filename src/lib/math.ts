/** LaTeX to SVG with MathJax, used for Word export so equations stay sharp. Loaded on demand. */
type Converter = (tex: string, display: boolean) => string;

let ready: Promise<Converter> | null = null;

export function texConverter(): Promise<Converter> {
  if (!ready) {
    ready = (async () => {
      const [{ mathjax }, { TeX }, { SVG }, { liteAdaptor }, { RegisterHTMLHandler }, { AllPackages }] = await Promise.all([
        import("mathjax-full/js/mathjax.js"),
        import("mathjax-full/js/input/tex.js"),
        import("mathjax-full/js/output/svg.js"),
        import("mathjax-full/js/adaptors/liteAdaptor.js"),
        import("mathjax-full/js/handlers/html.js"),
        import("mathjax-full/js/input/tex/AllPackages.js"),
      ]);
      const adaptor = liteAdaptor();
      RegisterHTMLHandler(adaptor);
      // "require" and "autoload" would try to fetch extensions; everything is bundled instead.
      const packages = AllPackages.filter((p: string) => p !== "require" && p !== "autoload");
      const doc = mathjax.document("", {
        InputJax: new TeX({ packages }),
        OutputJax: new SVG({ fontCache: "none" }),
      });
      return (tex: string, display: boolean) => {
        const node = doc.convert(tex, { display });
        return adaptor.innerHTML(node).replace(/currentColor/g, "#1f1b16");
      };
    })();
  }
  return ready;
}
