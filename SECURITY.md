# Security policy

Markova opens files from anywhere on disk, so it treats every document as untrusted.

## Reporting

Please do not open a public issue for security problems. Use GitHub's private vulnerability reporting ("Report a vulnerability" on the Security tab) with:

- what you found and its impact
- a Markdown file or steps that reproduce it
- the Markova version and operating system

You should get a reply within a week.

## What counts

The following are security bugs:

- A document that runs script, loads anything from the network, or navigates the window.
- A document that makes Markova read or write a file the user did not open.
- Data leaving the machine in any way.
- A crash or hang caused by a crafted document. These count as lower severity.

## Design summary

- Strict Content Security Policy, with no remote origins. Navigation is locked in Rust.
- HTML in Markdown is sanitized before rendering. Our own plugins run only after the sanitizer.
- All file system access goes through Rust commands, which check a list of files and folders the user picked. Only Markdown and image files can be read through them.
- Writes are atomic: the app writes a temporary file and then renames it.
- There is no auto-updater, telemetry or crash reporter.
