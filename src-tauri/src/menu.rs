//! Native macOS menu bar. Each custom item emits a "menu" event with its id,
//! which the front end maps to the same command as its keyboard shortcut.
//! On Windows the app uses its own in-window controls instead of a menu bar.

#![allow(dead_code)]

use tauri::menu::{AboutMetadata, Menu, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::{AppHandle, Runtime};

fn item<R: Runtime>(app: &AppHandle<R>, id: &str, label: &str, accel: Option<&str>) -> tauri::Result<tauri::menu::MenuItem<R>> {
    let mut b = MenuItemBuilder::with_id(id, label);
    if let Some(a) = accel {
        b = b.accelerator(a);
    }
    b.build(app)
}

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let about = AboutMetadata {
        name: Some("Markova".into()),
        authors: Some(vec!["Nikhil".into()]),
        comments: Some("A calm, fully local Markdown reader".into()),
        copyright: Some("Made by Nikhil · MIT License".into()),
        credits: Some("Made by Nikhil".into()),
        ..Default::default()
    };
    let app_menu = SubmenuBuilder::new(app, "Markova")
        .about(Some(about))
        .separator()
        .item(&item(app, "settings", "Settings...", Some("CmdOrCtrl+,"))?)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;

    let file = SubmenuBuilder::new(app, "File")
        .item(&item(app, "new", "New Document", Some("CmdOrCtrl+N"))?)
        .item(&item(app, "open", "Open...", Some("CmdOrCtrl+O"))?)
        .item(&item(app, "open-folder", "Open Folder...", Some("CmdOrCtrl+Shift+O"))?)
        .item(&item(app, "home", "Library", Some("CmdOrCtrl+Shift+L"))?)
        .separator()
        .item(&item(app, "save", "Save", Some("CmdOrCtrl+S"))?)
        .item(&item(app, "save-as", "Save As...", Some("CmdOrCtrl+Shift+S"))?)
        .separator()
        .item(&item(app, "export-pdf", "Export as PDF...", Some("CmdOrCtrl+P"))?)
        .item(&item(app, "export-docx", "Export as Word...", None)?)
        .item(&item(app, "export-html", "Export as Web Page...", None)?)
        .item(&item(app, "copy-rich", "Copy as Rich Text", Some("CmdOrCtrl+Shift+C"))?)
        .separator()
        .item(&item(app, "history", "Version History...", None)?)
        .item(&item(app, "reveal", "Show in Finder", None)?)
        .item(&item(app, "close-tab", "Close Tab", Some("CmdOrCtrl+W"))?)
        .build()?;

    let edit = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .separator()
        .item(&item(app, "find", "Find...", Some("CmdOrCtrl+F"))?)
        .item(&item(app, "toggle-edit", "Edit Document", Some("CmdOrCtrl+E"))?)
        .build()?;

    let view = SubmenuBuilder::new(app, "View")
        .item(&item(app, "palette", "Command Palette", Some("CmdOrCtrl+K"))?)
        .item(&item(app, "toggle-outline", "Outline", Some("CmdOrCtrl+Backslash"))?)
        .item(&item(app, "toggle-focus", "Focus Mode", Some("CmdOrCtrl+Shift+F"))?)
        .item(&item(app, "present", "Present", Some("CmdOrCtrl+Shift+P"))?)
        .item(&item(app, "read-aloud", "Read Aloud", None)?)
        .separator()
        .item(&item(app, "theme-next", "Next Theme", Some("CmdOrCtrl+Shift+T"))?)
        .item(&item(app, "zoom-in", "Larger Text", Some("CmdOrCtrl+="))?)
        .item(&item(app, "zoom-out", "Smaller Text", Some("CmdOrCtrl+-"))?)
        .item(&item(app, "zoom-reset", "Actual Size", Some("CmdOrCtrl+0"))?)
        .separator()
        .fullscreen()
        .build()?;

    let window = SubmenuBuilder::new(app, "Window")
        .minimize()
        .item(&item(app, "next-tab", "Next Tab", Some("Ctrl+Tab"))?)
        .item(&item(app, "prev-tab", "Previous Tab", Some("Ctrl+Shift+Tab"))?)
        .build()?;

    let help = SubmenuBuilder::new(app, "Help")
        .item(&item(app, "shortcuts", "Keyboard Shortcuts", Some("CmdOrCtrl+/"))?)
        .item(&item(app, "guide", "Open Welcome Guide", None)?)
        .build()?;

    MenuBuilder::new(app).items(&[&app_menu, &file, &edit, &view, &window, &help]).build()
}
