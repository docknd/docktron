fn main() {
    // Newer phones use 16 KB memory pages; the NDK we build with (27) still links for 4 KB.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") {
        println!("cargo:rustc-link-arg=-Wl,-z,max-page-size=16384");
    }
    // The plugins live in this app (Kotlin: VoicePlugin.kt, BrainPlugin.kt, PilotPlugin.kt, CommandPlugin.kt, UpdatePlugin.kt): declare
    // their commands so the HUD may call them (capabilities/default.json).
    let plugin = |commands: &'static [&'static str]| {
        tauri_build::InlinedPlugin::new()
            .commands(commands)
            .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands)
    };
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .plugin("docktronvoice", plugin(&["listen","micTest","micStatus","openMicSettings","speak","voices","stop","permissionState","requestMic","telemetry","saveLog","setAec","downloadVoiceModels","enrolVoice","verifyVoice","feedback","qr"]))
            .plugin(
                "docktronbrain",
                plugin(&[
                    "cloud",
                    "aistop",
                    "gemma",
                    "gemmawarm",
                    "gemmaget",
                    "gemmastatus",
                    "gemmadelete","gemmaunload",
                    "open",
                    "paste",
                    "vaultget",
                    "vaultset",
                ]),
            )
            .plugin("docktronpilot", plugin(&["state","setPrefs","allow","fly","learn","replay","lessons","unlearn","halt"]))
            .plugin("docktroncommand", plugin(&["run","offline","lookup"]))
            .plugin("docktronupdate", plugin(&["state", "get", "install"]))
            .plugin("docktronbubble", plugin(&["state", "show", "hide", "allow"]))
            .plugin("docktronnotify", plugin(&["state", "allow", "list", "clear"]))
            .plugin("docktronbrowser", plugin(&["open", "navigate", "show", "close", "stop", "state", "back", "forward", "reload", "scroll", "newTab", "switchTab", "closeTab", "cookies", "screenshot", "snapshot", "click","fill","place","pause","resume","highlight"])),
            .plugin("docktronextra", plugin(&["alarmSchedule","alarmCancel","alarmStatus","alarmAllow","wakeStart","wakeStop","wakeStatus","wakePending","assistantStatus","assistantRequest","wakeModelDownload","deviceInfo","ggufProgress","ggufLoad","ggufDownload","ggufStatus","ggufChat","ggufDelete","vaultSet","vaultGet","vaultDelete","widgetBrief","aliasCreate"])),
    )
    .expect("tauri build");
}
