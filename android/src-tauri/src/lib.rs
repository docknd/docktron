//! Open Docktron for Android. The HUD (frontend/) does the work; this shell adds
//! the phone's own speech recognizer and voice (VoicePlugin.kt), since Android's
//! WebView has no Web Speech API.

use tauri::plugin::{Builder, TauriPlugin};
use tauri::Runtime;

fn voice<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("docktronvoice")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("com.docknd.docktron", "VoicePlugin")?;
            Ok(())
        })
        .build()
}

/// The phone's own brain: Gemma on the phone, and AI services a web page can't call.
fn brain<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("docktronbrain")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("com.docknd.docktron", "BrainPlugin")?;
            Ok(())
        })
        .build()
}

/// Pilot: does things in other apps for you, once Android's Accessibility switch is on.
fn pilot<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("docktronpilot")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("com.docknd.docktron", "PilotPlugin")?;
            Ok(())
        })
        .build()
}

/// Instant commands that need no AI: open an app, alarms, timers, music, volume, flashlight.
fn command<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("docktroncommand")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("com.docknd.docktron", "CommandPlugin")?;
            Ok(())
        })
        .build()
}

/// Docktron's own updates: download a new version from this project's releases, open Android's installer.
fn update<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("docktronupdate")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("com.docknd.docktron", "UpdatePlugin")?;
            Ok(())
        })
        .build()
}

/// Docktron floating bubble over other apps (Phase 1).
fn bubble<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("docktronbubble")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("com.docknd.docktron", "BubblePlugin")?;
            Ok(())
        })
        .build()
}

/// Docktron notification triage inbox (Phase 2).
fn notify<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("docktronnotify")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("com.docknd.docktron", "NotificationPlugin")?;
            Ok(())
        })
        .build()
}

/// Docktron agent browser: real WebView Docktron controls (Obscura-style tools).
fn browser<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("docktronbrowser")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("com.docknd.docktron", "BrowserPlugin")?;
            Ok(())
        })
        .build()
}

/// Docktron extras (v0.3.0): exact reminders, opt-in wake phrase, GGUF models
/// on the phone (Llamatik), Keystore vault, and the home-screen widget brief.
fn extra<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("docktronextra")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("com.docknd.docktron", "ExtraPlugin")?;
            Ok(())
        })
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(voice())
        .plugin(brain())
        .plugin(pilot())
        .plugin(command())
        .plugin(update())
        .plugin(bubble())
        .plugin(notify())
        .plugin(browser())
        .plugin(extra())
        .run(tauri::generate_context!())
        .expect("error while running Docktron");
}
