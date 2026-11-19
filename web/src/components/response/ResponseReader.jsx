import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, highlightSpecialChars, keymap, lineNumbers } from "@codemirror/view";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { javascript } from "@codemirror/lang-javascript";
import { css } from "@codemirror/lang-css";
import { tags as t } from "@lezer/highlight";

// The read-only text reader (CodeMirror 6). Loaded on demand: it is only fetched when a Response tab is opened.
//
// It is a text surface and nothing else. CodeMirror renders document text as DOM text nodes (never as HTML), the
// document is replaced as a whole when the text changes, and there is no way to edit, run or follow anything in it.
// Syntax colours are semantic tokens (see .code-inset in index.css); line numbers, wrapping and search are built in.
// The text it is given is already what the reader should see (masked or original): it never decides that itself.

const colour = (name) => `rgb(var(--c-${name}))`;

const highlight = HighlightStyle.define([
  { tag: [t.comment, t.lineComment, t.blockComment], color: colour("faint") },
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.modifier], color: colour("accent") },
  { tag: [t.string, t.special(t.string), t.regexp], color: colour("success") },
  { tag: [t.number, t.bool, t.null, t.atom, t.unit, t.color], color: colour("warning") },
  { tag: [t.propertyName, t.definition(t.variableName), t.function(t.variableName), t.className, t.tagName], color: colour("focus") },
  { tag: [t.operator, t.punctuation, t.bracket, t.separator], color: colour("muted") },
]);

const theme = EditorView.theme(
  {
    "&": { height: "100%", color: colour("ink"), backgroundColor: colour("desk"), fontSize: "13px" },
    "&.cm-focused": { outline: `2px solid ${colour("focus")}`, outlineOffset: "-2px" },
    ".cm-scroller": { fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace', lineHeight: "1.5", overflow: "auto" },
    ".cm-content": { padding: "8px 0", caretColor: colour("ink") },
    ".cm-line": { padding: "0 12px 0 8px" },
    ".cm-gutters": { backgroundColor: colour("surface"), color: colour("faint"), border: "none", borderRight: `1px solid ${colour("border")}`, fontVariantNumeric: "tabular-nums" },
    ".cm-lineNumbers .cm-gutterElement": { padding: "0 8px 0 12px", minWidth: "2.5em" },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: colour("accent-soft") },
    ".cm-searchMatch": { backgroundColor: `rgb(var(--c-warning) / 0.3)`, outline: `1px solid rgb(var(--c-warning) / 0.6)` },
    ".cm-searchMatch-selected": { backgroundColor: `rgb(var(--c-focus) / 0.4)` },
    ".cm-specialChar": { color: colour("danger") },
    ".cm-panels": { backgroundColor: colour("raised"), color: colour("ink"), borderColor: colour("border") },
    ".cm-panels.cm-panels-top": { borderBottom: `1px solid ${colour("border")}` },
    ".cm-search": { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px", padding: "8px 12px", fontSize: "13px" },
    ".cm-search br": { display: "none" },
    ".cm-search label": { display: "inline-flex", alignItems: "center", gap: "4px", minHeight: "32px", color: colour("muted") },
    ".cm-search input.cm-textfield": { minHeight: "32px", padding: "0 8px", borderRadius: "6px", color: colour("ink"), backgroundColor: colour("desk"), border: `1px solid ${colour("strong")}` },
    ".cm-search input.cm-textfield:focus": { outline: `2px solid ${colour("focus")}`, outlineOffset: "1px" },
    ".cm-search button.cm-button": { minHeight: "32px", padding: "0 10px", borderRadius: "6px", color: colour("ink"), backgroundColor: colour("surface"), backgroundImage: "none", border: `1px solid ${colour("strong")}` },
    ".cm-search button.cm-button:focus-visible": { outline: `2px solid ${colour("focus")}`, outlineOffset: "1px" },
    ".cm-search button[name=close]": { color: colour("muted"), fontSize: "18px", border: "none", backgroundColor: "transparent", minWidth: "32px" },
  },
  { dark: true },
);

const languageFor = (name) => (name === "css" ? css() : javascript());

// openSearchPanel puts the panel up but does not always move focus into its search box; typing would then go nowhere on a
// read-only document. So focus is moved explicitly, after the panel has been drawn.
function openSearch(view) {
  openSearchPanel(view);
  queueMicrotask(() => view.dom.querySelector("[main-field]")?.focus());
  return true;
}

export const ResponseReader = forwardRef(function ResponseReader({ text, language = "javascript", wrap = true, label = "Captured response text, read only" }, ref) {
  const host = useRef(null);
  const view = useRef(null);
  const wrapping = useRef(new Compartment());
  const lang = useRef(new Compartment());

  useImperativeHandle(ref, () => ({
    openSearch: () => {
      if (view.current) openSearch(view.current);
    },
    focus: () => view.current?.focus(),
  }));

  useEffect(() => {
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: text,
        extensions: [
          EditorState.readOnly.of(true), // focusable, selectable and searchable, but nothing can be typed or changed
          lineNumbers(),
          highlightSpecialChars(),
          syntaxHighlighting(highlight),
          theme,
          lang.current.of(languageFor(language)),
          wrapping.current.of(wrap ? EditorView.lineWrapping : []),
          search({ top: true }),
          keymap.of([{ key: "/", run: openSearch, preventDefault: true }, { key: "Mod-f", run: openSearch, preventDefault: true }, ...searchKeymap]),
          EditorView.contentAttributes.of({
            "aria-label": label,
            "aria-readonly": "true",
            inputmode: "none", // no on-screen keyboard just for reading
            spellcheck: "false",
            autocorrect: "off",
            autocapitalize: "off",
          }),
        ],
      }),
    });
    view.current = v;
    return () => {
      v.destroy();
      view.current = null;
    };
    // the editor is created once; the effects below keep it in step with the props
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== text) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text }, selection: { anchor: 0 }, scrollIntoView: true });
  }, [text]);
  useEffect(() => {
    view.current?.dispatch({ effects: wrapping.current.reconfigure(wrap ? EditorView.lineWrapping : []) });
  }, [wrap]);
  useEffect(() => {
    view.current?.dispatch({ effects: lang.current.reconfigure(languageFor(language)) });
  }, [language]);

  return <div ref={host} className="h-full min-h-0 w-full overflow-hidden" />;
});

export default ResponseReader;
