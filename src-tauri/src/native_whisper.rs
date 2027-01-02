use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

static WHISPER_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(input.len() * 3 / 4);
    let mut buf: u32 = 0;
    let mut bits: u8 = 0;
    for b in input.bytes() {
        let val = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' | b'\r' | b'\n' | b' ' => continue,
            _ => return Err("Invalid base64 audio data".into()),
        };
        buf = (buf << 6) | (val as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xFF) as u8);
        }
    }
    Ok(out)
}

fn find_exe(dir: &Path) -> Option<PathBuf> {
    let entries = fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if let Some(found) = find_exe(&path) {
                return Some(found);
            }
        } else if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
            if name.eq_ignore_ascii_case("whisper-cli.exe")
                || name.eq_ignore_ascii_case("main.exe")
                || name == "whisper-cli"
            {
                return Some(path);
            }
        }
    }
    None
}

fn get_native_dir() -> Result<PathBuf, String> {
    #[cfg(target_os = "windows")]
    {
        let local_app = std::env::var("LOCALAPPDATA")
            .map_err(|_| "LOCALAPPDATA not found".to_string())?;
        Ok(PathBuf::from(local_app).join("ShadowNative"))
    }
    #[cfg(not(target_os = "windows"))]
    {
        let home = std::env::var("HOME").map_err(|_| "HOME not found".to_string())?;
        Ok(PathBuf::from(home).join(".shadow-native"))
    }
}

#[tauri::command]
pub fn check_native_whisper() -> bool {
    if let Ok(base_dir) = get_native_dir() {
        let has_exe = find_exe(&base_dir).is_some();
        let has_model = base_dir.join("ggml-small-q5_1.bin").exists();
        return has_exe && has_model;
    }
    false
}

#[tauri::command]
pub async fn transcribe_native_wav(wav_base64: String, lang: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let lock = WHISPER_LOCK.get_or_init(|| Mutex::new(()));
        let _guard = lock.lock().map_err(|_| "Engine lock error".to_string())?;

        let base_dir = get_native_dir()?;
        let exe_path = find_exe(&base_dir)
            .ok_or_else(|| "Native whisper.cpp missing. Run setup-native-engine.ps1 or select a Cloud API key (Gemini/Groq/OpenAI).".to_string())?;
        let model_path = base_dir.join("ggml-small-q5_1.bin");
        if !model_path.exists() {
            return Err("Model ggml-small-q5_1.bin missing. Run setup-native-engine.ps1.".to_string());
        }

        let wav_bytes = decode_base64(&wav_base64)?;
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let tmp_wav = std::env::temp_dir().join(format!("shadow_chunk_{}.wav", ts));
        fs::write(&tmp_wav, wav_bytes).map_err(|e| format!("Temp WAV write failed: {}", e))?;

        let lang_arg = match lang.as_str() {
            "hi" => "hi",
            "en" => "en",
            _ => "auto",
        };

        let mut cmd = Command::new(&exe_path);
        cmd.arg("-m")
            .arg(&model_path)
            .arg("-f")
            .arg(&tmp_wav)
            .arg("-l")
            .arg(lang_arg)
            .arg("-nt")
            .arg("-np")
            .arg("-t")
            .arg("4");

        #[cfg(target_os = "windows")]
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW

        let output = cmd.output();
        let _ = fs::remove_file(&tmp_wav);

        let output = output.map_err(|e| format!("Failed to run whisper.cpp: {}", e))?;
        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr);
            return Err(format!("whisper.cpp error: {}", err.trim()));
        }

        let text = String::from_utf8_lossy(&output.stdout)
            .lines()
            .map(|l| l.trim())
            .filter(|l| !l.is_empty())
            .collect::<Vec<_>>()
            .join(" ");

        Ok(text)
    })
    .await
    .map_err(|e| format!("Worker join error: {}", e))?
}
