mod audio;
mod native_whisper;

use audio::{start_system_audio, stop_system_audio, AudioController};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Emitter, LogicalSize, Manager, Size};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

static GHOST_MODE: AtomicBool = AtomicBool::new(false);

#[tauri::command]
fn set_stealth_mode(window: tauri::WebviewWindow, enabled: bool) -> Result<(), String> {
    window
        .set_content_protected(enabled)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn set_click_through(window: tauri::WebviewWindow, enabled: bool) -> Result<(), String> {
    GHOST_MODE.store(enabled, Ordering::SeqCst);
    window
        .set_ignore_cursor_events(enabled)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn set_compact_mode(window: tauri::WebviewWindow, compact: bool) -> Result<(), String> {
    let size = if compact {
        Size::Logical(LogicalSize::new(280.0, 56.0))
    } else {
        Size::Logical(LogicalSize::new(430.0, 610.0))
    };
    window.set_size(size).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AudioController::default())
        .invoke_handler(tauri::generate_handler![
            set_stealth_mode,
            set_click_through,
            set_compact_mode,
            start_system_audio,
            stop_system_audio,
            native_whisper::transcribe_native_wav,
            native_whisper::check_native_whisper
        ])
        .setup(|app| {
            let toggle_shortcut =
                Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyH);
            let answer_shortcut =
                Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space);
            let ghost_shortcut =
                Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyG);

            app.handle().plugin(
                tauri_plugin_global_shortcut::Builder::new()
                    .with_handler(move |app, shortcut, event| {
                        if event.state() != ShortcutState::Pressed {
                            return;
                        }
                        if let Some(win) = app.get_webview_window("main") {
                            if shortcut == &toggle_shortcut {
                                if win.is_visible().unwrap_or(false) {
                                    let _ = win.hide();
                                } else {
                                    let _ = win.show();
                                    let _ = win.set_focus();
                                }
                            } else if shortcut == &answer_shortcut {
                                let _ = win.show();
                                let _ = win.set_focus();
                                let _ = win.emit("shadow-hotkey-action", ());
                            } else if shortcut == &ghost_shortcut {
                                let next = !GHOST_MODE.load(Ordering::SeqCst);
                                GHOST_MODE.store(next, Ordering::SeqCst);
                                let _ = win.set_ignore_cursor_events(next);
                                let _ = win.emit("shadow-ghost-changed", next);
                            }
                        }
                    })
                    .build(),
            )?;

            let _ = app.global_shortcut().register(toggle_shortcut);
            let _ = app.global_shortcut().register(answer_shortcut);
            let _ = app.global_shortcut().register(ghost_shortcut);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Shadow");
}
