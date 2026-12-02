// The library of saved projects (src/core/library.ts says what is in it):
// a folder of plain files, one folder per project (meta.json, project.mpaint,
// thumb.png, history/<when>/project.mpaint), so it can be backed up or copied
// to another computer by hand. The app is portable: the library is "Model
// Painter Library" in the folder the app is in, unless that folder cannot be
// written (Program Files, a read-only disk), when it is in the app's data
// folder instead. From Gus Gus Goose's library, without moving it in Settings.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, State};

pub const LIBRARY_NAME: &str = "Model Workshop Library";
/// The library's name, and the folder the app installed to, before Model
/// Painter became Model Workshop (0.9.0).
const OLD_LIBRARY_NAME: &str = "Model Painter Library";
const OLD_APP_FOLDER: &str = "Model Painter";

/// The library folder, worked out on first use.
#[derive(Default)]
pub struct Place(pub Mutex<Option<PathBuf>>);

/// The folder the app sits in: the AppImage's folder, the folder holding the
/// .app on macOS, else the executable's own folder.
fn app_folder() -> Option<PathBuf> {
    if let Some(image) = std::env::var_os("APPIMAGE") {
        return PathBuf::from(image).parent().map(Path::to_path_buf);
    }
    let exe = std::env::current_exe().ok()?;
    let exe = exe.canonicalize().unwrap_or(exe);
    let dir = exe.parent()?.to_path_buf();
    // …/Name.app/Contents/MacOS/binary → the folder that holds Name.app
    if dir.ends_with("Contents/MacOS") {
        let app = dir.parent()?.parent()?;
        if app.extension().is_some_and(|e| e == "app") {
            return app.parent().map(Path::to_path_buf);
        }
    }
    Some(dir)
}

/// True when a file can be made in `dir` (a probe, removed again).
fn writable(dir: &Path) -> bool {
    let probe = dir.join(".model-painter-write-test");
    let ok = fs::write(&probe, b"ok").is_ok();
    let _ = fs::remove_file(&probe);
    ok
}

/// The library folder, made on first use.
fn root(app: &AppHandle, place: &Place) -> Result<PathBuf, String> {
    let mut cur = place.0.lock().map_err(|_| "library lock poisoned")?;
    if let Some(p) = cur.as_ref() {
        if p.is_dir() {
            return Ok(p.clone());
        }
    }
    let beside = app_folder().filter(|d| writable(d)).map(|d| d.join(LIBRARY_NAME));
    let mut dir = match beside {
        Some(d) => d,
        None => app.path().app_data_dir().map_err(|e| format!("no app data folder: {e}"))?.join(LIBRARY_NAME),
    };
    if !dir.exists() {
        if let Some(old) = old_library(app) {
            // moved over (the same disk, so it is quick); if it cannot be, it is used where it is
            if fs::rename(&old, &dir).is_err() {
                dir = old;
            }
        }
    }
    fs::create_dir_all(&dir).map_err(|e| format!("cannot make {}: {e}", dir.display()))?;
    *cur = Some(dir.clone());
    Ok(dir)
}

/// The library an earlier version (Model Painter) kept, when there is one:
/// beside the app, in the folder Model Painter was installed or unzipped to
/// next to it, in the folder the app sits in, or in the app's data folder
/// (the app's identifier did not change, so neither did that folder). The
/// installer moves an installed one over itself (installer-hooks.nsh); this
/// finds the rest, such as a portable copy.
fn old_library(app: &AppHandle) -> Option<PathBuf> {
    let mut places = Vec::new();
    if let Some(d) = app_folder() {
        places.push(d.join(OLD_LIBRARY_NAME));
        if let Some(parent) = d.parent() {
            places.push(parent.join(OLD_APP_FOLDER).join(OLD_LIBRARY_NAME));
            places.push(parent.join(OLD_LIBRARY_NAME));
        }
    }
    if let Ok(d) = app.path().app_data_dir() {
        places.push(d.join(OLD_LIBRARY_NAME));
    }
    places.into_iter().find(|p| p.is_dir())
}

/// A path inside the library from the page: plain names joined by '/', never
/// absolute, never '..', never hidden, so nothing outside the library is reached.
pub fn inside(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let mut out = root.to_path_buf();
    let mut any = false;
    for part in rel.split('/') {
        let ok = !part.is_empty()
            && !part.starts_with('.')
            && part.len() <= 128
            && part.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-');
        if !ok {
            return Err(format!("not a library path: {rel}"));
        }
        out.push(part);
        any = true;
    }
    if !any {
        return Err("empty library path".into());
    }
    Ok(out)
}

/// Where the library is, to show in the app.
#[tauri::command]
pub fn library_dir(app: AppHandle, place: State<'_, Place>) -> Result<String, String> {
    Ok(root(&app, &place)?.display().to_string())
}

/// Every project's meta.json (a damaged one is left out rather than hiding the whole library).
#[tauri::command]
pub fn library_list(app: AppHandle, place: State<'_, Place>) -> Result<Vec<serde_json::Value>, String> {
    let dir = root(&app, &place)?;
    let mut out = Vec::new();
    for entry in fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
        let meta = entry.path().join("meta.json");
        if let Ok(text) = fs::read_to_string(&meta) {
            if let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) {
                out.push(value);
            }
        }
    }
    Ok(out)
}

/// A file of the library; an error when it is not there.
#[tauri::command]
pub fn library_read(app: AppHandle, place: State<'_, Place>, path: String) -> Result<Response, String> {
    let file = inside(&root(&app, &place)?, &path)?;
    fs::read(&file).map(Response::new).map_err(|e| format!("{path}: {e}"))
}

/// Writes the body to the library path in the `x-path` header, through a
/// temporary file, so a crash never leaves half a file behind.
#[tauri::command]
pub fn library_write(app: AppHandle, place: State<'_, Place>, request: Request<'_>) -> Result<(), String> {
    let rel = request
        .headers()
        .get("x-path")
        .and_then(|v| v.to_str().ok())
        .ok_or("no x-path header")?
        .to_string();
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected the file's bytes".into());
    };
    let file = inside(&root(&app, &place)?, &rel)?;
    write_atomic(&file, bytes).map_err(|e| format!("{rel}: {e}"))
}

fn write_atomic(file: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir)?;
    }
    let tmp = file.with_extension("partial");
    {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all().ok();
    }
    fs::rename(&tmp, file)
}

/// Moves a file within the library (a project's last save into its history), replacing what is there.
#[tauri::command]
pub fn library_rename(app: AppHandle, place: State<'_, Place>, from: String, to: String) -> Result<(), String> {
    let dir = root(&app, &place)?;
    let (a, b) = (inside(&dir, &from)?, inside(&dir, &to)?);
    rename(&a, &b).map_err(|e| format!("{from} → {to}: {e}"))
}

fn rename(a: &Path, b: &Path) -> std::io::Result<()> {
    if let Some(parent) = b.parent() {
        fs::create_dir_all(parent)?;
    }
    if b.is_file() {
        fs::remove_file(b)?;
    }
    fs::rename(a, b)
}

/// Removes a file or a whole project folder.
#[tauri::command]
pub fn library_remove(app: AppHandle, place: State<'_, Place>, path: String) -> Result<(), String> {
    let target = inside(&root(&app, &place)?, &path)?;
    if target.is_dir() {
        fs::remove_dir_all(&target).map_err(|e| e.to_string())
    } else if target.is_file() {
        fs::remove_file(&target).map_err(|e| e.to_string())
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn library_paths_stay_inside_it() {
        let root = Path::new("/lib");
        assert_eq!(inside(root, "abc-123/history/17/project.mpaint").unwrap(), root.join("abc-123/history/17/project.mpaint"));
        for bad in ["", "..", "a/../b", "/etc/passwd", "a//b", ".hidden", "a/b c", "a\\b"] {
            assert!(inside(root, bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_save_moves_into_history_and_writes_whole() {
        let base = std::env::temp_dir().join(format!("model-painter-library-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let file = base.join("p1").join("project.mpaint");
        write_atomic(&file, b"one").unwrap();
        rename(&file, &base.join("p1/history/5/project.mpaint")).unwrap();
        write_atomic(&file, b"two").unwrap();
        assert_eq!(fs::read(base.join("p1/history/5/project.mpaint")).unwrap(), b"one");
        assert_eq!(fs::read(&file).unwrap(), b"two");
        assert!(!base.join("p1/project.partial").exists());
        let _ = fs::remove_dir_all(&base);
    }
}
