<div align="center">

# Markova

**A calm, book-like reader for your Markdown files.**<br>
macOS and Windows. Works offline: no accounts, no analytics, no network code.

[**Download**](https://github.com/Nikhil-Nagendra/markova/releases/latest) · [Install guide](docs/INSTALL.md) · [Build from source](#build-from-source)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/home-dark.png">
  <img src="docs/img/home-light.png" alt="Markova home screen: open a file or a folder, beside a sample page set like a book" width="900">
</picture>

</div>

## Install

**macOS with [Homebrew](https://brew.sh)**

```sh
brew tap nikhil-nagendra/markova https://github.com/Nikhil-Nagendra/markova
brew install --cask nikhil-nagendra/markova/markova
```

**macOS or Windows, by hand:** get the `.dmg`, `.exe` or `.msi` from the [latest release](https://github.com/Nikhil-Nagendra/markova/releases/latest).

Markova is not signed by a verified publisher yet, so your computer warns you the first time, however you install it. The [install guide](docs/INSTALL.md) shows what to click.

## Your library

<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/img/library-dark.png">
  <img src="docs/img/library-light.png" alt="Markova library: pinned and recent documents shown as cards with their first lines" width="900">
</picture>

</div>

## What it does

**Library.** Items you remove go to a **Bin** for 7 days (with Undo and a soft sound you can turn off). Your files on disk are never deleted. Recent and pinned documents appear as paper cards showing their real first lines and how far you have read. Opened folders appear in the sidebar, with search across every file in them.

**Reading.**
- Five themes: Match system, Paper, Sepia, Night and Ink.
- Book, sans and mono typefaces, with adjustable size, line width and line spacing, plus optional justification and hyphenation.
- An outline that follows your scroll.
- A reading rail split into sections that you can hover and scrub.
- Your reading position is remembered for each file.

**Everything Markdown can do.**
- GitHub-flavoured Markdown: tables, task lists, footnotes and strikethrough.
- GitHub callouts (`> [!NOTE]`) and front matter shown as a properties panel.
- KaTeX math, Mermaid diagrams and syntax-highlighted code with a copy button.
- `[[wiki links]]`, `==highlights==` and a "Linked from" section at the end of each document.

**Writing.** Switch between Read, Split and Edit (⌘E). Saving is atomic. Ticking a task box in reading mode saves the file. If another app changes the file, Markova reloads it, or asks first when you have unsaved edits.

**Export.**
- **PDF:** print-quality pages with selectable text.
- **Word (.docx):** real headings (so Word's navigation pane works), working internal links, nested and numbered lists, tables with alignment, footnotes, highlighted code, full-resolution images, and equations and diagrams as sharp SVG with a PNG fallback.
- **Web page:** a single self-contained HTML file with fonts and images embedded.
- **Copy as rich text** for pasting into mail or chat.

**Highlights and notes.** Select text to highlight it or attach a note. They're stored by Markova, never written into your files.

**Version history.** Every save keeps the previous version for 30 days, with a view of what changed and one-click restore.

**Search inside files** from the library or ⌘K, across every opened file and folder. Your tabs reopen where you left them.

**Also included:**
- Command palette (⌘K) covering commands, sections and recent files.
- Find in page (⌘F) and focus mode (⇧⌘F).
- Presentation mode (⇧⌘P), with `---` separating slides.
- Read aloud using the operating system's offline voices.
- An image lightbox.
- Drag and drop, and **Open With** from Finder and File Explorer.

## Privacy and security

- **No network access.** The web view runs under a strict Content Security Policy. It allows only the app's own files and its IPC bridge (`connect-src 'self' ipc:`), and blocks remote scripts, images, fonts and frames. Navigation away from the app is refused in Rust.
- **Web images are not loaded**, because loading them would tell a server that you opened the file. A placeholder shows the host, and you can open the image in your browser with one click.
- **Hostile documents are contained.** Raw HTML in Markdown is sanitized (GitHub's rules) before any rendering. Scripts, event handlers, `javascript:` links, iframes, forms and inline styles are removed. KaTeX runs with `trust: false`, and Mermaid runs with `securityLevel: "strict"`.
- **The front end has no general file access.** It can only ask Rust for files you picked yourself: through a native dialog, Open With, drag and drop, or a folder you opened. Rust checks every request against that list and only reads Markdown and image files.
- **Exports go where you choose.** The front end cannot pick the target path. Rust shows the native save dialog.
- **Read aloud** only uses voices marked as local, so text is never sent to an online speech service.
- Recent files, pins and reading positions are stored in one JSON file in the OS app-data folder:
  - macOS: `~/Library/Application Support/app.markova.reader/library.json`
  - Windows: `%APPDATA%\app.markova.reader\library.json`

  Appearance settings are kept in the web view's local storage.

See [SECURITY.md](SECURITY.md) to report a problem.

## Build from source

Requirements: [Rust](https://rustup.rs) (stable) and Node.js 20 or newer. Windows also needs the WebView2 runtime, which ships with Windows 10 and 11, and the Microsoft C++ Build Tools.

```sh
npm install
npm run app:dev      # run with hot reload
npm run app:build    # build the installer for this OS
```

The build output goes to `src-tauri/target/release/bundle/`: a `.app` and `.dmg` on macOS, and `.msi` and `.exe` installers on Windows. The GitHub Actions workflow in `.github/workflows/build.yml` builds both platforms on every push.

Tests:

```sh
npm test                               # Markdown pipeline and sanitizer
(cd src-tauri && cargo test)           # file access rules, storage, link resolution
```

### Signing

Release builds are not signed by a verified publisher yet, so your computer warns you the first time. [docs/INSTALL.md](docs/INSTALL.md) shows what to click. To sign builds, see [docs/SIGNING.md](docs/SIGNING.md).

## Project layout

```
src/                 React front end
  components/        Library, reader, editor, palette, overlays
  lib/markdown.ts    Markdown pipeline (parse, sanitize, render)
  lib/exportDocx.ts  Word export
  lib/exportHtml.ts  Web page export and rich-text copy
  styles/            Design tokens, app chrome, page typography, print
  vendor/react-bits/ Adapted React Bits component (own license)
src-tauri/
  src/access.rs      Which files the app may touch
  src/docs.rs        Reading, writing, images, folders, search
  src/store.rs       Recent files and reading positions
  src/lib.rs         Commands, window, Open With handling
  src/menu.rs        macOS menu bar
```

## Credits

- Built with [Tauri](https://tauri.app), [React](https://react.dev), [unified/remark/rehype](https://unifiedjs.com), [CodeMirror](https://codemirror.net), [KaTeX](https://katex.org), [MathJax](https://www.mathjax.org) (equations in Word export), [Mermaid](https://mermaid.js.org), [highlight.js](https://highlightjs.org) and [docx](https://docx.js.org).
- Typefaces: Newsreader, Instrument Sans, JetBrains Mono and Fraunces (the name), all under the SIL Open Font License and bundled with the app.
- Design direction follows [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky (CC BY 4.0) and [UI/UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) (MIT).
- The reading rail is adapted from [React Bits](https://reactbits.dev) "ChapterRail" by David Haz, under MIT + Commons Clause (see `src/vendor/react-bits/LICENSE.md`). That license allows using the component inside an application like this one, but not selling or redistributing the component on its own.

## License

[MIT](LICENSE) © 2026 Nikhil, except files under `src/vendor/react-bits/`, which keep their own license.

---

<div align="center">Made by <b>Nikhil</b></div>
