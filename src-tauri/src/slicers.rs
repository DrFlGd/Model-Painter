// The slicers on this computer: Bambu Studio, OrcaSlicer and PrusaSlicer,
// found where their installers put them (on Windows also through the
// registry), or picked by hand. "Open in slicer" saves the 3MF into a folder
// of the app's own in the system's temporary folder and starts the slicer
// with it. Only a slicer found here or picked in the dialog is ever started,
// so the page can't start anything else. Also the filament presets the
// person made in Bambu Studio and OrcaSlicer, read for "My filaments".

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;

use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

/// The slicers the page may start: found, picked, or remembered from an earlier pick.
#[derive(Default)]
pub struct Slicers(pub Mutex<HashMap<String, PathBuf>>);

#[derive(serde::Serialize, Clone)]
pub struct Slicer {
    /// bambu, orca or prusa
    id: String,
    name: String,
    path: String,
    /// picked by hand (not found)
    picked: bool,
}

pub const KNOWN: [(&str, &str); 3] = [("bambu", "Bambu Studio"), ("orca", "OrcaSlicer"), ("prusa", "PrusaSlicer")];

/// Where each slicer's installer puts it, by id.
fn default_places(id: &str) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if cfg!(windows) {
        let roots: Vec<PathBuf> = ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"]
            .iter()
            .filter_map(|k| std::env::var_os(k).map(PathBuf::from))
            .chain(std::env::var_os("LOCALAPPDATA").map(|p| PathBuf::from(p).join("Programs")))
            .collect();
        let rel: &[&str] = match id {
            "bambu" => &["Bambu Studio\\bambu-studio.exe", "BambuStudio\\bambu-studio.exe"],
            "orca" => &["OrcaSlicer\\orca-slicer.exe", "Orca Slicer\\orca-slicer.exe"],
            _ => &["Prusa3D\\PrusaSlicer\\prusa-slicer.exe", "PrusaSlicer\\prusa-slicer.exe"],
        };
        for r in &roots {
            for x in rel {
                out.push(r.join(x));
            }
        }
    } else if cfg!(target_os = "macos") {
        let apps: &[&str] = match id {
            "bambu" => &["/Applications/BambuStudio.app", "/Applications/Bambu Studio.app"],
            "orca" => &["/Applications/OrcaSlicer.app"],
            _ => &["/Applications/PrusaSlicer.app", "/Applications/Original Prusa Drivers/PrusaSlicer.app"],
        };
        out.extend(apps.iter().map(PathBuf::from));
    } else {
        let (bin, flatpak): (&str, &str) = match id {
            "bambu" => ("bambu-studio", "com.bambulab.BambuStudio"),
            "orca" => ("orca-slicer", "io.github.softfever.OrcaSlicer"),
            _ => ("prusa-slicer", "com.prusa3d.PrusaSlicer"),
        };
        if let Some(path) = std::env::var_os("PATH") {
            out.extend(std::env::split_paths(&path).map(|d| d.join(bin)));
        }
        out.push(PathBuf::from("/var/lib/flatpak/exports/bin").join(flatpak));
        if let Some(home) = std::env::var_os("HOME") {
            out.push(PathBuf::from(home).join(".local/share/flatpak/exports/bin").join(flatpak));
        }
    }
    out
}

/// A command for a console program, without a console window flashing up on Windows.
fn quiet(program: &str) -> Command {
    #[allow(unused_mut)]
    let mut c = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    c
}

/// The value named `name` in `reg query` output ("    InstallLocation    REG_SZ    C:\…").
pub fn reg_value(output: &str, name: &str) -> Option<String> {
    for line in output.lines() {
        let t = line.trim();
        let Some(rest) = t.strip_prefix(name) else { continue };
        let rest = rest.trim_start();
        let Some(rest) = rest.strip_prefix("REG_SZ").or_else(|| rest.strip_prefix("REG_EXPAND_SZ")) else { continue };
        let v = rest.trim().trim_matches('"').to_string();
        if !v.is_empty() {
            return Some(v);
        }
    }
    None
}

/// The registry keys `reg query … /s /f name /d` lists.
pub fn reg_keys(output: &str) -> Vec<String> {
    output.lines().map(str::trim).filter(|l| l.starts_with("HKEY_")).map(String::from).collect()
}

/// On Windows, where the uninstall entries (and App Paths) say a slicer is.
fn from_registry(id: &str, name: &str) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if !cfg!(windows) {
        return out;
    }
    let exe = match id {
        "bambu" => "bambu-studio.exe",
        "orca" => "orca-slicer.exe",
        _ => "prusa-slicer.exe",
    };
    for hive in ["HKLM", "HKCU"] {
        let app = format!("{hive}\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\{exe}");
        if let Ok(o) = quiet("reg").args(["query", &app, "/ve"]).output() {
            if let Some(v) = reg_value(&String::from_utf8_lossy(&o.stdout), "(Default)") {
                out.push(PathBuf::from(v));
            }
        }
        for root in ["SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall", "SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall"] {
            let key = format!("{hive}\\{root}");
            let Ok(o) = quiet("reg").args(["query", &key, "/s", "/f", name, "/d"]).output() else { continue };
            for k in reg_keys(&String::from_utf8_lossy(&o.stdout)) {
                if k.eq_ignore_ascii_case(&key) {
                    continue;
                }
                let Ok(o) = quiet("reg").args(["query", &k]).output() else { continue };
                let text = String::from_utf8_lossy(&o.stdout).to_string();
                if let Some(dir) = reg_value(&text, "InstallLocation") {
                    out.push(PathBuf::from(dir).join(exe));
                }
                if let Some(icon) = reg_value(&text, "DisplayIcon") {
                    let icon = icon.split(',').next().unwrap_or("").trim_matches('"').to_string();
                    if icon.to_lowercase().ends_with(".exe") {
                        out.push(PathBuf::from(icon));
                    }
                }
            }
        }
    }
    out
}

/// The file remembering slicers picked by hand.
fn remembered_file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("slicers.json"))
}

fn remembered(app: &AppHandle) -> HashMap<String, PathBuf> {
    let Some(file) = remembered_file(app) else { return HashMap::new() };
    let Ok(text) = fs::read_to_string(file) else { return HashMap::new() };
    serde_json::from_str::<HashMap<String, String>>(&text)
        .map(|m| m.into_iter().map(|(k, v)| (k, PathBuf::from(v))).collect())
        .unwrap_or_default()
}

/// The slicers here: each one found (or picked by hand before), Bambu Studio, OrcaSlicer, PrusaSlicer in that order.
#[tauri::command]
pub fn slicer_list(app: AppHandle, slicers: State<'_, Slicers>) -> Result<Vec<Slicer>, String> {
    let picked = remembered(&app);
    let mut allowed = slicers.0.lock().map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for (id, name) in KNOWN {
        let hand = picked.get(id).filter(|p| p.exists());
        let found = hand.cloned().or_else(|| default_places(id).into_iter().chain(from_registry(id, name)).find(|p| p.exists()));
        if let Some(p) = found {
            allowed.insert(id.to_string(), p.clone());
            out.push(Slicer { id: id.into(), name: name.into(), path: p.display().to_string(), picked: hand.is_some() });
        }
    }
    Ok(out)
}

/// Picks a slicer's program by hand (and remembers it); None when cancelled.
#[tauri::command]
pub async fn slicer_pick(app: AppHandle, slicers: State<'_, Slicers>, id: String) -> Result<Option<Slicer>, String> {
    let Some((_, name)) = KNOWN.iter().find(|(k, _)| *k == id) else { return Err(format!("not a slicer: {id}")) };
    let mut dialog = app.dialog().file().set_title(format!("Where is {name}?"));
    if cfg!(windows) {
        dialog = dialog.add_filter("Programs", &["exe"]);
    }
    let picked = if cfg!(target_os = "macos") { dialog.blocking_pick_folder() } else { dialog.blocking_pick_file() };
    let Some(p) = picked else { return Ok(None) };
    let path = p.into_path().map_err(|e| e.to_string())?;
    slicers.0.lock().map_err(|e| e.to_string())?.insert(id.clone(), path.clone());
    let mut all = remembered(&app);
    all.insert(id.clone(), path.clone());
    if let Some(file) = remembered_file(&app) {
        if let Some(dir) = file.parent() {
            let _ = fs::create_dir_all(dir);
        }
        let map: HashMap<String, String> = all.into_iter().map(|(k, v)| (k, v.display().to_string())).collect();
        let _ = fs::write(file, serde_json::to_string_pretty(&map).unwrap_or_default());
    }
    Ok(Some(Slicer { id, name: name.to_string(), path: path.display().to_string(), picked: true }))
}

/// A file name with no path in it.
fn plain(name: &str) -> String {
    let s: String = name.chars().map(|c| if "\\/:*?\"<>|".contains(c) || c.is_control() { '_' } else { c }).collect();
    let s = s.trim().trim_matches('.').to_string();
    if s.is_empty() { "model.3mf".into() } else { s }
}

/// The folder files for the slicer go in: "Model Workshop" in the system's temporary folder.
pub fn hand_over_dir() -> PathBuf {
    std::env::temp_dir().join("Model Workshop")
}

/// Saves the body (a 3MF) as the name in `x-name` in the hand-over folder and
/// opens it in the slicer `x-slicer` (an id slicer_list or slicer_pick gave).
/// The file's path.
#[tauri::command]
pub fn slicer_open(slicers: State<'_, Slicers>, request: Request<'_>) -> Result<String, String> {
    let header = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).map(crate::decode_name);
    let (Some(id), Some(name)) = (header("x-slicer"), header("x-name")) else {
        return Err("expected a slicer and a name".into());
    };
    let exe = slicers.0.lock().map_err(|e| e.to_string())?.get(&id).cloned().ok_or_else(|| format!("{id}: not found on this computer"))?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected the file's bytes".into());
    };
    let dir = hand_over_dir();
    fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let file = dir.join(plain(&name));
    let tmp = file.with_extension("partial");
    fs::write(&tmp, bytes).map_err(|e| format!("{}: {e}", file.display()))?;
    fs::rename(&tmp, &file).map_err(|e| format!("{}: {e}", file.display()))?;
    start(&exe, &file)?;
    Ok(file.display().to_string())
}

fn start(exe: &Path, file: &Path) -> Result<(), String> {
    let mut c = if cfg!(target_os = "macos") && exe.extension().is_some_and(|e| e == "app") {
        let mut c = Command::new("open");
        c.arg("-a").arg(exe).arg(file);
        c
    } else {
        let mut c = Command::new(exe);
        c.arg(file);
        if let Some(dir) = exe.parent() {
            c.current_dir(dir);
        }
        c
    };
    c.spawn().map(|_| ()).map_err(|e| format!("{} couldn't be started: {e}", exe.display()))
}

#[derive(serde::Serialize)]
pub struct Preset {
    /// bambu or orca
    slicer: String,
    file: String,
    text: String,
}

/// The folders slicers keep their settings in: …\BambuStudio and …\OrcaSlicer.
fn settings_dirs() -> Vec<(&'static str, PathBuf)> {
    let base = if cfg!(windows) {
        std::env::var_os("APPDATA").map(PathBuf::from)
    } else if cfg!(target_os = "macos") {
        std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Library/Application Support"))
    } else {
        std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from).or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
    };
    let Some(base) = base else { return Vec::new() };
    vec![("bambu", base.join("BambuStudio")), ("orca", base.join("OrcaSlicer"))]
}

/// The filament presets in a slicer's settings folder: user\<each account>\filament\*.json (and base\ beside them).
pub fn preset_files(dir: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let Ok(users) = fs::read_dir(dir.join("user")) else { return out };
    for user in users.flatten() {
        let fil = user.path().join("filament");
        for d in [fil.clone(), fil.join("base")] {
            let Ok(files) = fs::read_dir(&d) else { continue };
            for f in files.flatten() {
                let p = f.path();
                if p.extension().is_some_and(|e| e.eq_ignore_ascii_case("json")) && p.is_file() {
                    out.push(p);
                }
            }
        }
    }
    out.sort();
    out
}

/// Every user filament preset of Bambu Studio and OrcaSlicer on this computer, as text.
#[tauri::command]
pub fn slicer_presets() -> Vec<Preset> {
    let mut out = Vec::new();
    for (slicer, dir) in settings_dirs() {
        for p in preset_files(&dir).into_iter().take(2000) {
            if fs::metadata(&p).map(|m| m.len() > 1_000_000).unwrap_or(true) {
                continue;
            }
            if let Ok(text) = fs::read_to_string(&p) {
                out.push(Preset { slicer: slicer.into(), file: p.display().to_string(), text });
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registry_output_is_read() {
        let o = "\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{ABC}\r\n    DisplayName    REG_SZ    Bambu Studio\r\n    InstallLocation    REG_SZ    C:\\Program Files\\Bambu Studio\\\r\n    DisplayIcon    REG_SZ    \"C:\\Program Files\\Bambu Studio\\bambu-studio.exe\",0\r\n\r\nEnd of search: 1 match(es) found.\r\n";
        assert_eq!(reg_value(o, "InstallLocation").as_deref(), Some("C:\\Program Files\\Bambu Studio\\"));
        assert_eq!(reg_value(o, "DisplayIcon").as_deref(), Some("C:\\Program Files\\Bambu Studio\\bambu-studio.exe\",0"));
        assert_eq!(reg_value(o, "Missing"), None);
        assert_eq!(reg_keys(o), vec!["HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{ABC}".to_string()]);
        let d = "\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\...\\App Paths\\orca-slicer.exe\r\n    (Default)    REG_SZ    C:\\Program Files\\OrcaSlicer\\orca-slicer.exe\r\n";
        assert_eq!(reg_value(d, "(Default)").as_deref(), Some("C:\\Program Files\\OrcaSlicer\\orca-slicer.exe"));
    }

    #[test]
    fn hand_over_names_have_no_path() {
        assert_eq!(plain("knight.3mf"), "knight.3mf");
        assert_eq!(plain("../x/y.3mf"), "_x_y.3mf");
        assert_eq!(plain(" "), "model.3mf");
    }

    #[test]
    fn presets_are_found_in_each_account() {
        let base = std::env::temp_dir().join(format!("model-painter-presets-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(base.join("user/123/filament/base")).unwrap();
        fs::create_dir_all(base.join("user/default/filament")).unwrap();
        fs::write(base.join("user/123/filament/My PLA.json"), "{}").unwrap();
        fs::write(base.join("user/123/filament/My PLA.info"), "x").unwrap();
        fs::write(base.join("user/123/filament/base/Base.json"), "{}").unwrap();
        fs::write(base.join("user/default/filament/Other.JSON"), "{}").unwrap();
        let found: Vec<String> = preset_files(&base).iter().map(|p| p.file_name().unwrap().to_string_lossy().to_string()).collect();
        assert_eq!(found.len(), 3, "{found:?}");
        assert!(found.contains(&"My PLA.json".to_string()) && found.contains(&"Base.json".to_string()) && found.contains(&"Other.JSON".to_string()));
        let _ = fs::remove_dir_all(&base);
    }
}
