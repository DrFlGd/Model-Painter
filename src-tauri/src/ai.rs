// The picture generators behind Generate a picture (src/core/ai/images.ts):
// their requests go out from here rather than from the page, so the
// browser's cross-origin rules don't block them, and only to the providers'
// own addresses (OpenAI's and Stability AI's APIs, over https) or to a
// generator on this computer or the local network (Automatic1111, ComfyUI).
// Redirects are not followed, so a request can't be sent on elsewhere.
//
// The person's generator settings, their API key among them, are kept in
// ai-settings.json in the app's data folder (on Windows,
// %APPDATA%\com.drflgd.modelpainter), and nowhere else: not in projects, the
// library or the app's folder. Nothing here writes the key to a log.

use std::fs;
use std::net::IpAddr;
use std::time::Duration;

use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager};

const SETTINGS_FILE: &str = "ai-settings.json";
/// The most a generator's answer may hold (a picture is a few MB).
const MAX_ANSWER: usize = 64 * 1024 * 1024;

#[derive(serde::Deserialize)]
struct Meta {
    url: String,
    method: String,
    #[serde(default)]
    headers: Vec<(String, String)>,
}

#[derive(serde::Serialize)]
struct Head {
    status: u16,
    headers: Vec<(String, String)>,
}

/// Whether a request may go to `url`: the providers' APIs over https, or a
/// generator on this computer or the local network.
pub fn allowed(url: &str) -> bool {
    let Ok(u) = reqwest::Url::parse(url) else { return false };
    if !u.username().is_empty() || u.password().is_some() {
        return false;
    }
    let scheme = u.scheme();
    let Some(host) = u.host_str() else { return false };
    let host = host.trim_start_matches('[').trim_end_matches(']').to_ascii_lowercase();
    if scheme == "https" && (host == "api.openai.com" || host == "api.stability.ai") {
        return true;
    }
    if scheme != "http" && scheme != "https" {
        return false;
    }
    if host == "localhost" || host.ends_with(".local") {
        return true;
    }
    match host.parse::<IpAddr>() {
        Ok(IpAddr::V4(ip)) => ip.is_loopback() || ip.is_private(),
        Ok(IpAddr::V6(ip)) => ip.is_loopback() || (ip.segments()[0] & 0xfe00) == 0xfc00,
        Err(_) => false,
    }
}

/// Sends one request for the page. The request's address, method and headers
/// come in the `x-request` header (JSON, percent-encoded), its body as the raw
/// body. The answer is the raw bytes: 4 bytes (big-endian) giving the length
/// of a JSON head (status and headers), the head, then the answer's body.
#[tauri::command]
pub async fn ai_request(request: Request<'_>) -> Result<Response, String> {
    let meta = request
        .headers()
        .get("x-request")
        .and_then(|v| v.to_str().ok())
        .map(super::decode_name)
        .ok_or("no request")?;
    let meta: Meta = serde_json::from_str(&meta).map_err(|e| format!("bad request: {e}"))?;
    if !allowed(&meta.url) {
        return Err("That address is not a picture generator Model Workshop may ask".into());
    }
    let method = match meta.method.as_str() {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        _ => return Err("only GET and POST".into()),
    };
    let body = match request.body() {
        InvokeBody::Raw(b) => b.clone(),
        InvokeBody::Json(_) => Vec::new(),
    };
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|e| e.to_string())?;
    let mut req = client.request(method, &meta.url);
    for (k, v) in &meta.headers {
        req = req.header(k.as_str(), v.as_str());
    }
    if !body.is_empty() {
        req = req.body(body);
    }
    // the error says what went wrong and where, never the headers (the key is in them)
    let mut res = req.send().await.map_err(|e| format!("couldn't reach the generator: {}", e.without_url()))?;
    let head = Head {
        status: res.status().as_u16(),
        headers: res
            .headers()
            .iter()
            .filter_map(|(k, v)| v.to_str().ok().map(|v| (k.as_str().to_ascii_lowercase(), v.to_string())))
            .collect(),
    };
    let mut answer = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|e| e.without_url().to_string())? {
        if answer.len() + chunk.len() > MAX_ANSWER {
            return Err("the generator's answer is too big".into());
        }
        answer.extend_from_slice(&chunk);
    }
    let head = serde_json::to_vec(&head).map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(4 + head.len() + answer.len());
    out.extend_from_slice(&(head.len() as u32).to_be_bytes());
    out.extend_from_slice(&head);
    out.extend_from_slice(&answer);
    Ok(Response::new(out))
}

fn settings_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| format!("no app data folder: {e}"))?.join(SETTINGS_FILE))
}

/// The generator settings saved, or "" when there are none.
#[tauri::command]
pub fn ai_settings_read(app: AppHandle) -> Result<String, String> {
    match fs::read_to_string(settings_path(&app)?) {
        Ok(s) => Ok(s),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(e.to_string()),
    }
}

/// Saves the generator settings (JSON), readable only by this user where the system has such a thing.
#[tauri::command]
pub fn ai_settings_write(app: AppHandle, settings: String) -> Result<(), String> {
    serde_json::from_str::<serde_json::Value>(&settings).map_err(|e| format!("bad settings: {e}"))?;
    let path = settings_path(&app)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    fs::write(&path, settings.as_bytes()).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::allowed;

    #[test]
    fn only_the_providers_and_local_generators() {
        for ok in [
            "https://api.openai.com/v1/images/generations",
            "https://api.stability.ai/v2beta/stable-image/generate/core",
            "http://127.0.0.1:7860/sdapi/v1/txt2img",
            "http://localhost:8188/prompt",
            "http://192.168.1.20:7860/",
            "http://10.0.0.5/",
            "http://172.20.1.1/",
            "http://gpu-box.local:8188/",
            "http://[::1]:8188/",
        ] {
            assert!(allowed(ok), "{ok}");
        }
        for no in [
            "http://api.openai.com/v1/images",
            "https://example.com/",
            "https://api.openai.com.evil.com/",
            "http://8.8.8.8/",
            "http://172.32.0.1/",
            "file:///etc/passwd",
            "https://user:pw@api.openai.com/",
            "not a url",
        ] {
            assert!(!allowed(no), "{no}");
        }
    }
}
