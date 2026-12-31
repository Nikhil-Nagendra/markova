import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { EditorView, keymap, drawSelection, highlightActiveLine, lineNumbers, placeholder } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { syntaxHighlighting, HighlightStyle, bracketMatching, indentOnInput } from "@codemirror/language";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { tags as t } from "@lezer/highlight";

export type EditorHandle = {
  focus: () => void;
  scrollToLine: (line: number) => void;
  topLine: () => number;
  wrap: (before: string, after?: string) => void;
};

const mdHighlight = HighlightStyle.define([
  { tag: t.heading1, fontWeight: "600", fontSize: "1.3em", color: "var(--text)" },
  { tag: t.heading2, fontWeight: "600", fontSize: "1.15em", color: "var(--text)" },
  { tag: [t.heading3, t.heading4, t.heading5, t.heading6], fontWeight: "600", color: "var(--text)" },
  { tag: t.strong, fontWeight: "600" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: [t.link, t.url], color: "var(--accent)" },
  { tag: [t.processingInstruction, t.contentSeparator, t.meta], color: "var(--muted)" },
  { tag: t.monospace, fontFamily: "var(--font-mono)", color: "var(--text-2)" },
  { tag: t.quote, color: "var(--text-2)", fontStyle: "italic" },
  { tag: [t.keyword, t.operator], color: "var(--hl-keyword)" },
  { tag: [t.string, t.special(t.string)], color: "var(--hl-string)" },
  { tag: [t.comment], color: "var(--muted)", fontStyle: "italic" },
  { tag: [t.number, t.bool, t.atom], color: "var(--hl-number)" },
  { tag: [t.function(t.variableName), t.definition(t.variableName)], color: "var(--hl-fn)" },
  { tag: [t.typeName, t.className], color: "var(--hl-type)" },
]);

const theme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "transparent", color: "var(--text)" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", fontSize: "14px", lineHeight: "1.7", padding: "32px 0 40vh" },
  ".cm-content": { maxWidth: "80ch", margin: "0 auto", padding: "0 32px", caretColor: "var(--accent)" },
  ".cm-gutters": { backgroundColor: "transparent", border: "none", color: "var(--muted)", opacity: "0.6" },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--text) 4%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--text-2)" },
  "&.cm-focused": { outline: "none" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": { backgroundColor: "var(--selection) !important" },
  ".cm-cursor": { borderLeftColor: "var(--accent)", borderLeftWidth: "2px" },
  ".cm-placeholder": { color: "var(--muted)" },
  ".cm-panels": { backgroundColor: "var(--surface)", color: "var(--text)", borderColor: "var(--line)" },
  ".cm-searchMatch": { backgroundColor: "var(--mark)" },
});

type Props = { value: string; onChange: (v: string) => void; onScrollLine?: (line: number) => void; readOnly?: boolean };

export const Editor = forwardRef<EditorHandle, Props>(function Editor({ value, onChange, onScrollLine, readOnly }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const changeRef = useRef(onChange);
  const scrollRef = useRef(onScrollLine);
  changeRef.current = onChange;
  scrollRef.current = onScrollLine;

  useEffect(() => {
    if (!host.current) return;
    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        history(),
        drawSelection(),
        highlightActiveLine(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        highlightSelectionMatches(),
        EditorView.lineWrapping,
        markdown({ base: markdownLanguage, codeLanguages: languages }),
        syntaxHighlighting(mdHighlight),
        placeholder("Start writing..."),
        keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
        theme,
        EditorState.readOnly.of(!!readOnly),
        EditorView.contentAttributes.of({ spellcheck: "true", autocorrect: "off", autocapitalize: "off" }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) changeRef.current(u.state.doc.toString());
        }),
        EditorView.domEventHandlers({
          scroll: (_e, v) => {
            const block = v.lineBlockAtHeight(v.scrollDOM.scrollTop + 40);
            scrollRef.current?.(v.state.doc.lineAt(block.from).number);
          },
        }),
      ],
    });
    const v = new EditorView({ state, parent: host.current });
    view.current = v;
    return () => {
      v.destroy();
      view.current = null;
    };
    // Created once per mount; outside updates are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Apply outside changes (live reload, task toggles) without losing the cursor.
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const cur = v.state.doc.toString();
    if (cur !== value) {
      const sel = v.state.selection.main;
      v.dispatch({
        changes: { from: 0, to: cur.length, insert: value },
        selection: { anchor: Math.min(sel.anchor, value.length) },
      });
    }
  }, [value]);

  useImperativeHandle(ref, () => ({
    focus: () => view.current?.focus(),
    scrollToLine: (line: number) => {
      const v = view.current;
      if (!v) return;
      const l = v.state.doc.line(Math.min(Math.max(1, line), v.state.doc.lines));
      v.dispatch({ effects: EditorView.scrollIntoView(l.from, { y: "start", yMargin: 32 }) });
    },
    topLine: () => {
      const v = view.current;
      if (!v) return 1;
      const block = v.lineBlockAtHeight(v.scrollDOM.scrollTop + 40);
      return v.state.doc.lineAt(block.from).number;
    },
    wrap: (before: string, after = before) => {
      const v = view.current;
      if (!v) return;
      const { from, to } = v.state.selection.main;
      const text = v.state.sliceDoc(from, to);
      v.dispatch({
        changes: { from, to, insert: before + text + after },
        selection: { anchor: from + before.length, head: to + before.length },
      });
      v.focus();
    },
  }));

  return <div className="editor" ref={host} />;
});
