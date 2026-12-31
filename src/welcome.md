---
title: Welcome to Markova
author: Nikhil
tags: [guide, markdown]
---

# Welcome to Markova

Markova is a reader for the Markdown files on your computer. It opens them like a well-set book, lets you edit when you need to, and exports to Word, PDF and web pages. It never connects to the internet, and your files never leave this machine.

> [!TIP]
> Press **⌘K** (or **Ctrl K** on Windows) to open the command palette. Everything in the app is in there, along with every section of the document you are reading.

## Reading

Pick a theme, a typeface, a text size and a line width from the **Aa** button. Markova remembers where you stopped in each file and brings you back there.

- **Outline** on the left follows you as you scroll. Toggle it with ⌘\\.
- **Reading rail** at the bottom shows every section as a segment. Hover it to preview a section, drag to scrub.
- **Focus mode** (⇧⌘F) dims everything except the paragraph you are reading.
- **Find** (⌘F) highlights every match in the page.
- **Read aloud** uses your computer's own voices, offline.
- When you open Markova again, your tabs come back where you left them.

### Highlights and notes

Select any text in one of your files and choose **Highlight** or **Note**. Click a highlight later to read or change its note. Once a document has highlights, a **Highlights** tab appears next to Contents in the sidebar, and clicking one there takes you to it.

Highlights are kept by Markova on this computer. Your Markdown file is never changed.

## Writing

Press **⌘E** to switch between reading, editing and a side-by-side view. Saving with ⌘S writes the file in place. If another app changes the file, Markova reloads it for you, and asks first if you have unsaved edits. New documents you haven't saved yet are kept for next time.

Every save keeps the previous version for 30 days. Open **Version history** from the ⋯ menu to see what changed and restore an older version.

Task lists in your own files are live. Tick a box and the file is saved:

- [x] Open a Markdown file
- [x] Read the welcome guide
- [ ] Pin a favourite document in the library
- [ ] Export something to Word

## Everything Markdown can do

Text can be **bold**, *italic*, ~~struck through~~, `inline code`, ==highlighted== or a [link to a section](#exporting). Footnotes work too.[^privacy]

### Tables

| Format | What you get | Shortcut |
| :----- | :----------- | -------: |
| PDF | Print-quality pages with selectable text | ⌘P |
| Word | Real headings, lists, tables, footnotes and sharp equations | Export menu |
| Web page | One self-contained file, styles and images included | Export menu |

### Code

```rust
fn reading_time(words: usize) -> usize {
    // About 230 words a minute for most adults
    (words as f64 / 230.0).ceil() as usize
}
```

### Math

The area under a bell curve is one:

$$
\int_{-\infty}^{\infty} \frac{1}{\sigma\sqrt{2\pi}} e^{-\frac{(x-\mu)^2}{2\sigma^2}}\,dx = 1
$$

Inline math also works: $E = mc^2$.

### Diagrams

```mermaid
flowchart LR
  A[Markdown file] --> B(Markova)
  B --> C[Read]
  B --> D[Edit]
  B --> E[Export]
  E --> F[Word]
  E --> G[PDF]
  E --> H[Web page]
```

### Callouts

> [!NOTE]
> Callouts use the same syntax as GitHub.

> [!WARNING]
> Web images are not loaded, because loading them would tell a server that you opened the file. You can still open them in your browser with one click.

## Folders and links

Type three or more letters in the library's search box, or in ⌘K, to search the text inside every file you have opened and every folder in the sidebar. Open a folder to browse every Markdown file in it, and follow `[[wiki links]]` between notes. A document that other notes link to shows them under **Linked from** at the end.

## Presenting

Split a document into slides with `---` lines and press ⇧⌘P. Use the arrow keys to move and Esc to leave.

---

## Exporting

Open the export menu at the top right. Word files keep headings, so the navigation pane in Word works, and equations and diagrams are embedded as sharp vector images.

[^privacy]: Markova has no accounts, no analytics and no network access. The only files it reads are ones you open.
