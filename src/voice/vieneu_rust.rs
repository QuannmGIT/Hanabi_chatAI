//! VieNeu-TTS-Rust v0.2.0 provider: spawns the official `vieneu serve` local HTTP
//! server (`tools/vieneu/vieneu.exe`), performs health/readiness checks, streams PCM
//! (`/v1/audio/speech` with `response_format:"pcm", stream:true` + batch WAV fallback),
//! handles zero-shot voice cloning (`/v1/voices/clone`), and runs Sparkle's prosody
//! pipeline (WSOLA speed, pitch, gain/style dynamics, non-verbal cues, limiter).

use crate::ai::prosody::{
    apply_final_limiter, apply_segment_dynamics, parse_prosody_script,
    pitch_shift_preserve_duration, wsola_time_stretch, ProsodyStyle, SpeechSegment,
};
use crate::data::config::{normalize_voice_id, valid_vieneu_backend, AppConfig};
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub const BACKEND_CANDLE_CPU: &str = "candle_cpu";
pub const BACKEND_CANDLE_CUDA: &str = "candle_cuda";
pub const BACKEND_ONNX_NANO: &str = "onnx_nano";
pub const DEFAULT_CLONE_ID: &str = "sparkle";
pub const DEFAULT_CLONE_NAME: &str = "Sparkle (Main 48 kHz)";
pub const DEFAULT_CLONE_REF: &str = "assets/voice/sparkle_clone/sparkle_ref_main_48k.wav";
pub const ALT_CLONE_ID: &str = "sparkle_alt";
pub const ALT_CLONE_NAME: &str = "Sparkle (Alt 48 kHz)";
pub const ALT_CLONE_REF: &str = "assets/voice/sparkle_clone/sparkle_ref_alt_48k.wav";
/// Legacy id/ref used before the dataset was rebuilt from `Test/Sparkle`.
pub const LEGACY_CLONE_ID: &str = "sparkle_clone";
pub const LEGACY_CLONE_REF: &str = "samples/sample_sparkle_hsr_jp_40k.wav";

/// Built-in cached Sparkle clone profiles generated from the cleaned reference WAVs:
/// `(voice_id, display_name, reference_wav_relative_to_app_root)`.
pub const BUILTIN_CLONE_PROFILES: &[(&str, &str, &str)] = &[
    (DEFAULT_CLONE_ID, DEFAULT_CLONE_NAME, DEFAULT_CLONE_REF),
    (ALT_CLONE_ID, ALT_CLONE_NAME, ALT_CLONE_REF),
];

/// Returns `(display_name, reference_wav)` for a built-in Sparkle clone profile id.
pub fn builtin_clone_spec(id: &str) -> Option<(&'static str, &'static str)> {
    BUILTIN_CLONE_PROFILES
        .iter()
        .find(|(cid, _, _)| *cid == id.trim())
        .map(|(_, name, r)| (*name, *r))
}

/// Canonicalizes legacy clone ids/aliases (`sparkle_clone`, `Sparkle Clone`) and returns
/// the built-in target id when `raw` names one of the cached Sparkle clone profiles.
pub fn builtin_clone_target_for(raw: &str) -> Option<&'static str> {
    let t = raw.trim();
    if t.eq_ignore_ascii_case(DEFAULT_CLONE_ID)
        || t.eq_ignore_ascii_case(LEGACY_CLONE_ID)
        || t.eq_ignore_ascii_case("sparkle clone")
    {
        Some(DEFAULT_CLONE_ID)
    } else if t.eq_ignore_ascii_case(ALT_CLONE_ID) {
        Some(ALT_CLONE_ID)
    } else {
        None
    }
}

// ---------------------------------------------------------------------------
// Voice catalog (v0.2.0)
// ---------------------------------------------------------------------------

struct CatalogEntry {
    id: &'static str,
    name: &'static str,
    gender: &'static str,
    description: &'static str,
}

const TURBO_VOICES: &[CatalogEntry] = &[
    CatalogEntry { id: "adam_bua", name: "Adam bựa", gender: "male", description: "Nam · Bắc · Phong cách tự nhiên" },
    CatalogEntry { id: "truc_ly", name: "Trúc Ly", gender: "female", description: "Nữ · Bắc · Phong cách tự nhiên" },
    CatalogEntry { id: "thien_minh", name: "Thiện Minh", gender: "male", description: "Nam · Bắc · Phong cách kể chuyện" },
    CatalogEntry { id: "mai_anh", name: "Mai Anh", gender: "female", description: "Nữ · Bắc · Phong cách tin tức" },
    CatalogEntry { id: "hai_dang", name: "Hải Đăng", gender: "male", description: "Nam · Bắc · Phong cách tự nhiên" },
    CatalogEntry { id: "thuy_dung", name: "Thùy Dung", gender: "female", description: "Nữ · Nam · Phong cách tin tức" },
    CatalogEntry { id: "thien_tam_duc", name: "Thiền Tâm Đức", gender: "male", description: "Nam · Bắc · Phong cách kể chuyện" },
    CatalogEntry { id: "ngoc_huyen", name: "Ngọc Huyền", gender: "female", description: "Nữ · Bắc · Giọng đọc tự nhiên" },
    CatalogEntry { id: "quang_son", name: "Quang Sơn", gender: "male", description: "Nam · Trung · Phong cách tự nhiên" },
    CatalogEntry { id: "ngoc_tran", name: "Ngọc Trân", gender: "female", description: "Nữ · Trung · Phong cách tự nhiên" },
    CatalogEntry { id: "minh_duc", name: "Minh Đức", gender: "male", description: "Nam · Bắc · Phong cách tin tức" },
    CatalogEntry { id: "pham_tuyen", name: "Phạm Tuyên", gender: "male", description: "Nam · Bắc · Phong cách tự nhiên" },
    CatalogEntry { id: "thai_son", name: "Thái Sơn", gender: "male", description: "Nam · Nam · Phong cách kể chuyện" },
    CatalogEntry { id: "xuan_vinh", name: "Xuân Vĩnh", gender: "male", description: "Nam · Bắc · Phong cách tự nhiên" },
    CatalogEntry { id: "thanh_binh", name: "Thanh Bình", gender: "male", description: "Nam · Bắc · Phong cách kể chuyện" },
    CatalogEntry { id: "ngoc_linh", name: "Ngọc Linh", gender: "female", description: "Nữ · Bắc · Phong cách kể chuyện" },
    CatalogEntry { id: "doan_trang", name: "Đoan Trang", gender: "female", description: "Nữ · Bắc · Phong cách tự nhiên" },
    CatalogEntry { id: "thuc_doan", name: "Thục Đoan", gender: "female", description: "Nữ · Nam · Phong cách kể chuyện" },
    CatalogEntry { id: "minh_triet", name: "Minh Triết", gender: "male", description: "Nam · Nam · Phong cách tin tức" },
    CatalogEntry { id: "my_duyen", name: "Mỹ Duyên", gender: "female", description: "Nữ · Nam · Phong cách đọc truyện" },
    CatalogEntry { id: "quynh_anh", name: "Quỳnh Anh", gender: "female", description: "Nữ · Bắc · Phong cách đọc truyện" },
    CatalogEntry { id: "duc_tri", name: "Đức Trí", gender: "male", description: "Nam · Nam · Phong cách đọc truyện" },
    CatalogEntry { id: "kim_thanh", name: "Kim Thanh", gender: "female", description: "Nữ · Nam · Phong cách đọc truyện" },
    CatalogEntry { id: "adam", name: "Adam", gender: "male", description: "Nam · Nam · Giọng đọc tự nhiên" },
    CatalogEntry { id: "quoc_tuan", name: "Quốc Tuấn", gender: "male", description: "Nam · Bắc · Phong cách tự nhiên" },
];

const NANO_ONLY_VOICES: &[CatalogEntry] = &[
    CatalogEntry { id: "ai_han", name: "Ái Hân", gender: "female", description: "Nữ · Nam · Phong cách tin tức" },
    CatalogEntry { id: "huu_quan", name: "Hữu Quân", gender: "male", description: "Nam · Bắc · Phong cách tin tức" },
    CatalogEntry { id: "xuan_tien", name: "Xuân Tiên", gender: "female", description: "Nữ · Bắc · Phong cách tin tức" },
    CatalogEntry { id: "anh_khoi", name: "Anh Khôi", gender: "male", description: "Nam · Bắc · Phong cách kể chuyện" },
    CatalogEntry { id: "minh_quan", name: "Minh Quân", gender: "male", description: "Nam · Bắc · Phong cách tự nhiên" },
    CatalogEntry { id: "manh_dung", name: "Mạnh Dũng", gender: "male", description: "Nam · Bắc · Phong cách tự nhiên" },
];

const NANO_ORDER: &[&str] = &[
    "adam", "anh_khoi", "huu_quan", "mai_anh", "minh_quan", "manh_dung", "my_duyen", "truc_ly",
    "xuan_tien", "ai_han", "duc_tri",
];

fn find_catalog_entry(id: &str) -> Option<&'static CatalogEntry> {
    TURBO_VOICES
        .iter()
        .chain(NANO_ONLY_VOICES.iter())
        .find(|e| e.id == id)
}

pub fn is_nano_voice(id: &str) -> bool {
    NANO_ORDER.contains(&id)
}

pub fn voice_gender(id: &str) -> &'static str {
    find_catalog_entry(id).map(|e| e.gender).unwrap_or("female")
}

#[derive(Debug, Clone, Serialize)]
pub struct VoiceInfo {
    pub id: String,
    pub name: String,
    pub description: String,
    pub gender: String,
    pub custom: bool,
    pub nano: bool,
}

/// Static v0.2.0 catalog filtered for the active backend.
pub fn catalog_for_backend(backend: &str) -> Vec<VoiceInfo> {
    let mut out = Vec::new();
    if backend == BACKEND_ONNX_NANO {
        for id in NANO_ORDER {
            if let Some(e) = find_catalog_entry(id) {
                out.push(VoiceInfo {
                    id: e.id.to_string(),
                    name: e.name.to_string(),
                    description: e.description.to_string(),
                    gender: e.gender.to_string(),
                    custom: false,
                    nano: true,
                });
            }
        }
    } else {
        for e in TURBO_VOICES {
            out.push(VoiceInfo {
                id: e.id.to_string(),
                name: e.name.to_string(),
                description: e.description.to_string(),
                gender: e.gender.to_string(),
                custom: false,
                nano: is_nano_voice(e.id),
            });
        }
    }
    out
}

pub fn backend_label(backend: &str) -> &'static str {
    match backend {
        BACKEND_CANDLE_CUDA => "Candle / CUDA / BF16 base 48 kHz",
        BACKEND_ONNX_NANO => "ONNX / CPU / v3-Nano 24 kHz",
        _ => "Candle / CPU / Q8_0 (GGUF) 48 kHz",
    }
}

pub fn default_sample_rate(backend: &str) -> u32 {
    if backend == BACKEND_ONNX_NANO {
        24_000
    } else {
        48_000
    }
}

// ---------------------------------------------------------------------------
// Public status / result types
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize, Default)]
pub struct VieNeuHealth {
    pub status: Option<String>,
    pub version: Option<String>,
    pub model: Option<String>,
    pub backend: Option<String>,
    pub model_loaded: Option<bool>,
    pub idle_timeout_secs: Option<u64>,
    pub sample_rate: Option<u32>,
    pub preset_voices: Option<u32>,
    pub custom_voices: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct VieNeuStatus {
    pub available: bool,
    pub running: bool,
    pub model_loaded: bool,
    pub port: Option<u16>,
    pub backend: Option<String>,
    pub model: Option<String>,
    pub version: Option<String>,
    pub sample_rate: Option<u32>,
    pub custom_voices: Option<u32>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct PreparedSpeech {
    pub port: u16,
    pub sample_rate: u32,
    pub backend_label: String,
    pub voice: String,
    pub clone_fallback: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct BatchSpeech {
    pub wav: Vec<u8>,
    pub sample_rate: u32,
    pub samples: usize,
    pub voice: String,
    pub backend: String,
    pub ttfa_ms: u64,
    pub used_streaming: bool,
    #[serde(skip_serializing)]
    pub samples_f32: Vec<f32>,
}

#[derive(Debug, Clone)]
pub struct StreamSummary {
    pub sample_rate: u32,
    pub samples_emitted: usize,
    pub ttfa_ms: Option<u64>,
    pub voice: String,
    pub backend: String,
    pub used_batch_fallback: bool,
}

// ---------------------------------------------------------------------------
// Managed child server (kill-on-close Windows Job Object)
// ---------------------------------------------------------------------------

struct ManagedServer {
    child: Child,
    job: Option<usize>,
    port: u16,
    requested_port: u16,
    backend_key: String,
    #[allow(dead_code)]
    started_at: Instant,
}

impl Drop for ManagedServer {
    fn drop(&mut self) {
        if let Some(job) = self.job.take() {
            close_job_handle(job);
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[cfg(windows)]
fn attach_kill_on_close_job(pid: u32) -> Option<usize> {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE,
    };
    unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() {
            return None;
        }
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let ok_info = SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const core::ffi::c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );
        if ok_info == 0 {
            CloseHandle(job);
            return None;
        }
        let proc = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid);
        if proc.is_null() {
            CloseHandle(job);
            return None;
        }
        let ok_assign = AssignProcessToJobObject(job, proc);
        CloseHandle(proc);
        if ok_assign == 0 {
            CloseHandle(job);
            return None;
        }
        Some(job as usize)
    }
}

#[cfg(windows)]
fn close_job_handle(handle: usize) {
    use windows_sys::Win32::Foundation::CloseHandle;
    unsafe {
        CloseHandle(handle as _);
    }
}

#[cfg(not(windows))]
fn attach_kill_on_close_job(_pid: u32) -> Option<usize> {
    None
}

#[cfg(not(windows))]
fn close_job_handle(_handle: usize) {}

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

pub struct VieNeuRustTTSProvider {
    app_root: PathBuf,
    server: Mutex<Option<ManagedServer>>,
    enroll_lock: Mutex<()>,
    last_error: Mutex<Option<String>>,
    last_ttfa_ms: AtomicU64,
}

impl VieNeuRustTTSProvider {
    pub fn new(app_root: PathBuf) -> Self {
        Self {
            app_root,
            server: Mutex::new(None),
            enroll_lock: Mutex::new(()),
            last_error: Mutex::new(None),
            last_ttfa_ms: AtomicU64::new(0),
        }
    }

    pub fn exe_path(&self) -> PathBuf {
        if let Ok(p) = std::env::var("SPARKLE_VIENEU_EXE") {
            let p = p.trim();
            if !p.is_empty() {
                return PathBuf::from(p);
            }
        }
        self.app_root.join("tools").join("vieneu").join("vieneu.exe")
    }

    pub fn home_dir(&self) -> PathBuf {
        if let Ok(p) = std::env::var("SPARKLE_VIENEU_HOME") {
            let p = p.trim();
            if !p.is_empty() {
                return PathBuf::from(p);
            }
        }
        self.app_root.join("tools").join("vieneu")
    }

    pub fn is_available(&self) -> bool {
        let exe = self.exe_path();
        let home = self.home_dir();
        exe.is_file() && home.join("models").is_dir()
    }

    pub fn last_ttfa_ms(&self) -> u64 {
        self.last_ttfa_ms.load(Ordering::Acquire)
    }

    pub fn last_error(&self) -> Option<String> {
        self.last_error.lock().ok().and_then(|g| g.clone())
    }

    fn set_last_error(&self, err: Option<String>) {
        if let Ok(mut g) = self.last_error.lock() {
            *g = err;
        }
    }

    /// Returns the port of our live managed server (reaps dead children).
    pub fn running_port(&self) -> Option<u16> {
        let mut guard = self.server.lock().ok()?;
        let alive = match guard.as_mut() {
            Some(srv) => matches!(srv.child.try_wait(), Ok(None)),
            None => return None,
        };
        if !alive {
            *guard = None;
            return None;
        }
        guard.as_ref().map(|s| s.port)
    }

    pub fn is_running(&self) -> bool {
        self.running_port().is_some()
    }

    /// True when the managed server reports the synthesis model currently resident.
    pub fn is_model_loaded(&self) -> bool {
        let Some(port) = self.running_port() else {
            return false;
        };
        fetch_health_with_timeout(port, Duration::from_millis(450))
            .map(|h| h.model_loaded.unwrap_or(false))
            .unwrap_or(false)
    }

    pub fn status(&self, _cfg: &AppConfig) -> VieNeuStatus {
        let available = self.is_available();
        let running_port = self.running_port();
        let health = running_port.and_then(|p| fetch_health_with_timeout(p, Duration::from_millis(900)).ok());
        VieNeuStatus {
            available,
            running: running_port.is_some(),
            model_loaded: health.as_ref().and_then(|h| h.model_loaded).unwrap_or(false),
            port: running_port,
            backend: health.as_ref().and_then(|h| h.backend.clone()),
            model: health.as_ref().and_then(|h| h.model.clone()),
            version: health.as_ref().and_then(|h| h.version.clone()),
            sample_rate: health.as_ref().and_then(|h| h.sample_rate),
            custom_voices: health.as_ref().and_then(|h| h.custom_voices),
            last_error: self.last_error(),
        }
    }

    /// Starts the sidecar when needed and returns its actual loopback port.
    /// Restarts it automatically if backend/port changed or the child died.
    pub fn ensure_server(&self, cfg: &AppConfig) -> Result<u16, String> {
        let requested_port = if cfg.vieneu_rust_port < 1024 {
            18080
        } else {
            cfg.vieneu_rust_port
        };
        let backend = if valid_vieneu_backend(&cfg.vieneu_rust_backend) {
            cfg.vieneu_rust_backend.as_str()
        } else {
            BACKEND_CANDLE_CPU
        };
        let mut guard = self
            .server
            .lock()
            .map_err(|_| "VieNeu-Rust mutex poisoned".to_string())?;
        if let Some(srv) = guard.as_mut() {
            let alive = matches!(srv.child.try_wait(), Ok(None));
            if alive && srv.backend_key == backend && srv.requested_port == requested_port {
                return Ok(srv.port);
            }
            // Settings changed or the child exited: tear down and respawn.
            *guard = None;
        }
        if !self.is_available() {
            let msg = format!(
                "Không tìm thấy VieNeu-TTS-Rust v0.2.0 tại {} (cần vieneu.exe và thư mục models).",
                self.home_dir().display()
            );
            self.set_last_error(Some(msg.clone()));
            return Err(msg);
        }
        let port = if std::net::TcpListener::bind(("127.0.0.1", requested_port)).is_ok() {
            requested_port
        } else {
            free_loopback_port().unwrap_or(requested_port)
        };
        match self.spawn_managed(cfg, port, requested_port, backend) {
            Ok(srv) => {
                let actual = srv.port;
                self.set_last_error(None);
                *guard = Some(srv);
                Ok(actual)
            }
            Err(e) => {
                self.set_last_error(Some(e.clone()));
                Err(e)
            }
        }
    }

    fn spawn_managed(
        &self,
        cfg: &AppConfig,
        port: u16,
        requested_port: u16,
        backend: &str,
    ) -> Result<ManagedServer, String> {
        let exe = self.exe_path();
        let home = self.home_dir();
        let models_dir = home.join("models");
        let model_missing = match backend {
            BACKEND_ONNX_NANO => {
                !models_dir.join("voices_v3_nano.json").exists()
                    && !dir_has_any(&models_dir, &[".onnx"])
            }
            _ => !dir_has_any(&models_dir, &[".gguf"]),
        };
        if model_missing {
            return Err(format!(
                "Thiếu tệp mô hình VieNeu-Rust cho backend '{backend}' trong {}",
                models_dir.display()
            ));
        }
        let (backend_arg, model_arg, accel_arg) = match backend {
            BACKEND_CANDLE_CUDA => ("candle", "base", "--cuda"),
            BACKEND_ONNX_NANO => ("onnx", "nano", "--cpu"),
            _ => ("candle", "q8", "--cpu"),
        };
        let mut cmd = Command::new(&exe);
        // v0.2.0 uses ONNX Runtime dynamically (`ort` `load-dynamic`) only for the zero-shot
        // cloning path (`speaker_encoder.onnx` + `denoiser.onnx`). Point ORT at the bundled
        // OS-appropriate shared library in `<home>/runtime/` when it is present.
        #[cfg(target_os = "windows")]
        let ort_lib_name = "onnxruntime.dll";
        #[cfg(target_os = "macos")]
        let ort_lib_name = "libonnxruntime.dylib";
        #[cfg(all(unix, not(target_os = "macos")))]
        let ort_lib_name = "libonnxruntime.so";
        let ort_dylib = home.join("runtime").join(ort_lib_name);
        if ort_dylib.is_file() && std::env::var_os("ORT_DYLIB_PATH").is_none() {
            cmd.env("ORT_DYLIB_PATH", &ort_dylib);
        }
        cmd.arg("serve")
            .arg("--home")
            .arg(&home)
            .arg("--host")
            .arg("127.0.0.1")
            .arg("--port")
            .arg(port.to_string())
            .arg("--backend")
            .arg(backend_arg)
            .arg("--model")
            .arg(model_arg)
            .arg(accel_arg)
            .arg("--idle-timeout")
            .arg(cfg.ai_unload_seconds.to_string())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // CREATE_NO_WINDOW (0x08000000)
            cmd.creation_flags(0x0800_0000);
        }
        let child = cmd
            .spawn()
            .map_err(|e| format!("Không thể chạy {}: {e}", exe.display()))?;
        let pid = child.id();
        let job = attach_kill_on_close_job(pid);
        let mut srv = ManagedServer {
            child,
            job,
            port,
            requested_port,
            backend_key: backend.to_string(),
            started_at: Instant::now(),
        };
        let deadline = Instant::now() + Duration::from_secs(30);
        loop {
            if let Ok(Some(status)) = srv.child.try_wait() {
                return Err(format!(
                    "VieNeu-Rust thoát ngay khi khởi động (mã {:?}). Kiểm tra xung đột cổng {port} hoặc tệp mô hình.",
                    status.code()
                ));
            }
            if let Ok(h) = fetch_health_with_timeout(port, Duration::from_millis(400)) {
                if h.status.as_deref().unwrap_or("ok") == "ok" {
                    return Ok(srv);
                }
            }
            if Instant::now() >= deadline {
                return Err(format!(
                    "Hết thời gian chờ VieNeu-Rust khởi động trên cổng {port}."
                ));
            }
            std::thread::sleep(Duration::from_millis(60));
        }
    }

    /// Graceful shutdown: closing the Job Object + killing the child leaves no orphan `vieneu.exe`.
    pub fn shutdown(&self) {
        if let Ok(mut guard) = self.server.lock() {
            *guard = None;
        }
    }

    /// Releases model RAM via `POST /v1/models/unload` while keeping the tiny HTTP server warm.
    pub fn unload_model(&self) -> bool {
        let Some(port) = self.running_port() else {
            return false;
        };
        let agent = short_agent(Duration::from_secs(4));
        let url = format!("http://127.0.0.1:{port}/v1/models/unload");
        match agent.post(&url).call() {
            Ok(resp) => resp
                .into_json::<serde_json::Value>()
                .ok()
                .and_then(|v| v.get("unloaded").and_then(|b| b.as_bool()))
                .unwrap_or(true),
            Err(_) => false,
        }
    }

    /// Ensures the server is running, resolves/auto-enrolls the voice, and returns stream metadata.
    pub fn prepare(&self, cfg: &AppConfig) -> Result<PreparedSpeech, String> {
        let port = self.ensure_server(cfg)?;
        let health = fetch_health_with_timeout(port, Duration::from_millis(2500)).map_err(|e| {
            let msg = format!("VieNeu-Rust chưa sẵn sàng: {e}");
            self.set_last_error(Some(msg.clone()));
            msg
        })?;
        let backend = if valid_vieneu_backend(&cfg.vieneu_rust_backend) {
            cfg.vieneu_rust_backend.clone()
        } else {
            BACKEND_CANDLE_CPU.to_string()
        };
        let sample_rate = health
            .sample_rate
            .unwrap_or_else(|| default_sample_rate(&backend))
            .max(8000);
        let (voice, clone_fallback) = self.resolve_voice_for_backend(port, cfg, &backend)?;
        let backend_label = health
            .backend
            .clone()
            .unwrap_or_else(|| backend_label(&backend).to_string());
        Ok(PreparedSpeech {
            port,
            sample_rate,
            backend_label,
            voice,
            clone_fallback,
        })
    }

    fn resolve_voice_for_backend(
        &self,
        port: u16,
        cfg: &AppConfig,
        backend: &str,
    ) -> Result<(String, bool), String> {
        let clone_id = {
            let s = cfg.vieneu_clone_voice_id.trim();
            if s.is_empty() || s.eq_ignore_ascii_case(LEGACY_CLONE_ID) {
                DEFAULT_CLONE_ID.to_string()
            } else {
                s.to_string()
            }
        };
        let raw = cfg.vieneu_rust_voice.trim();
        // Built-in cached Sparkle profiles (`sparkle` main / `sparkle_alt` alt) plus the
        // configurable clone id and legacy aliases all resolve to a persistent profile in
        // `<home>/voices/<id>.json` so each turn only loads the cached embedding/codes.
        let builtin_target = builtin_clone_target_for(raw);
        let wants_clone = raw == clone_id || builtin_target.is_some();
        if wants_clone {
            if cfg.vieneu_clone_enabled {
                let target_id = if raw == clone_id {
                    clone_id.clone()
                } else {
                    builtin_target.unwrap_or(DEFAULT_CLONE_ID).to_string()
                };
                match self.ensure_clone_enrolled(port, cfg, &target_id) {
                    Ok(()) => return Ok((target_id, false)),
                    Err(e) => {
                        eprintln!(
                            "[VieNeu-Rust] Không thể nạp giọng clone, tạm dùng mai_anh: {e}"
                        );
                        return Ok(("mai_anh".to_string(), true));
                    }
                }
            }
            return Ok(("mai_anh".to_string(), true));
        }
        let mut id = normalize_voice_id(raw, "mai_anh");
        if id == clone_id || builtin_clone_spec(&id).is_some() || id == LEGACY_CLONE_ID {
            // Legacy "Mai Anh" or a clone id while cloning is disabled.
            id = "mai_anh".to_string();
        }
        if backend == BACKEND_ONNX_NANO && !is_nano_voice(&id) {
            id = map_to_nano_voice(&id).to_string();
        }
        Ok((id, false))
    }

    fn ensure_clone_enrolled(
        &self,
        port: u16,
        cfg: &AppConfig,
        clone_id: &str,
    ) -> Result<(), String> {
        let cfg_ref = cfg.vieneu_clone_ref_path.trim();
        let cfg_ref = if cfg_ref.is_empty() || cfg_ref == LEGACY_CLONE_REF {
            DEFAULT_CLONE_REF
        } else {
            cfg_ref
        };
        let (name, ref_path): (String, String) = if let Some((name, builtin_ref)) =
            builtin_clone_spec(clone_id)
        {
            let refp = if clone_id == DEFAULT_CLONE_ID {
                cfg_ref.to_string()
            } else {
                builtin_ref.to_string()
            };
            (name.to_string(), refp)
        } else {
            (clone_id.to_string(), cfg_ref.to_string())
        };
        self.clone_voice_inner(port, clone_id, &name, &ref_path).map(|_| ())
    }

    /// Enrolls a reference WAV as a custom zero-shot voice via `POST /v1/voices/clone`.
    /// Returns `Ok(true)` when a new profile was created, `Ok(false)` when it already existed.
    pub fn clone_voice(
        &self,
        cfg: &AppConfig,
        id: &str,
        name: &str,
        ref_path: &str,
    ) -> Result<bool, String> {
        let id = id.trim();
        if id.is_empty()
            || id.len() > 64
            || !id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
        {
            return Err("Mã giọng clone chỉ gồm chữ không dấu, số, '_' hoặc '-'.".to_string());
        }
        let port = self.ensure_server(cfg)?;
        let clean_name = name.trim();
        let final_name = if clean_name.is_empty() {
            if let Some((builtin_name, _)) = builtin_clone_spec(id) {
                builtin_name
            } else if id == LEGACY_CLONE_ID {
                DEFAULT_CLONE_NAME
            } else {
                id
            }
        } else {
            clean_name
        };
        self.clone_voice_inner(port, id, final_name, ref_path)
    }

    fn clone_voice_inner(
        &self,
        port: u16,
        clone_id: &str,
        name: &str,
        ref_path_raw: &str,
    ) -> Result<bool, String> {
        let _guard = self
            .enroll_lock
            .lock()
            .map_err(|_| "VieNeu-Rust clone mutex poisoned".to_string())?;
        if server_custom_voice_exists(port, clone_id)? {
            return Ok(false);
        }
        let default_ref = builtin_clone_spec(clone_id)
            .map(|(_, r)| r)
            .unwrap_or(DEFAULT_CLONE_REF);
        let ref_path = {
            let p = ref_path_raw.trim();
            let pb = PathBuf::from(if p.is_empty() { default_ref } else { p });
            if pb.is_absolute() {
                pb
            } else {
                self.app_root.join(pb)
            }
        };
        let wav = std::fs::read(&ref_path)
            .map_err(|e| format!("Không đọc được file giọng mẫu {}: {e}", ref_path.display()))?;
        if wav.len() < 1000 {
            return Err("File giọng mẫu quá ngắn hoặc không hợp lệ.".to_string());
        }
        let boundary = "----SparkleVieNeuCloneBoundary7MA4YWxkTrZu0gW";
        let mut body: Vec<u8> = Vec::with_capacity(wav.len() + 1024);
        {
            let mut field = |name: &str, value: &str| {
                body.extend_from_slice(
                    format!(
                        "--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n"
                    )
                    .as_bytes(),
                );
            };
            field("id", clone_id);
            field("name", name);
            field("denoise", "true");
            field("use_ref_codes", "true");
        }
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"audio\"; filename=\"reference.wav\"\r\nContent-Type: audio/wav\r\n\r\n"
            )
            .as_bytes(),
        );
        body.extend_from_slice(&wav);
        body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(2))
            .timeout(Duration::from_secs(120))
            .build();
        let url = format!("http://127.0.0.1:{port}/v1/voices/clone");
        let resp = agent
            .post(&url)
            .set(
                "Content-Type",
                &format!("multipart/form-data; boundary={boundary}"),
            )
            .send_bytes(&body)
            .map_err(|e| ureq_error_to_string("clone giọng mẫu", e))?;
        let status = resp.status();
        if !(200..300).contains(&status) {
            return Err(format!("clone giọng mẫu: HTTP {status}"));
        }
        Ok(true)
    }

    /// Voice list for the Settings UI (static v0.2.0 catalog + custom clone profiles on disk).
    pub fn list_voices(&self, cfg: &AppConfig) -> serde_json::Value {
        let backend = if valid_vieneu_backend(&cfg.vieneu_rust_backend) {
            cfg.vieneu_rust_backend.as_str()
        } else {
            BACKEND_CANDLE_CPU
        };
        let clone_id = {
            let s = cfg.vieneu_clone_voice_id.trim();
            if s.is_empty() || s.eq_ignore_ascii_case(LEGACY_CLONE_ID) {
                DEFAULT_CLONE_ID.to_string()
            } else {
                s.to_string()
            }
        };
        let mut customs = custom_voices_on_disk(&self.voices_dir());
        let has_main_profile = customs.iter().any(|(id, _)| id == DEFAULT_CLONE_ID);
        let mut voices: Vec<VoiceInfo> = Vec::new();
        // 1) Built-in cached Sparkle clone profiles (main / alt 48 kHz references) first.
        for (id, _display, ref_rel) in BUILTIN_CLONE_PROFILES {
            let (name, description) = if *id == DEFAULT_CLONE_ID {
                (
                    "Sparkle — sparkle_ref_main_48k.wav",
                    "Zero-shot đã cache • 48 kHz • 6,74 giây • mẫu chính (mặc định)",
                )
            } else {
                (
                    "Sparkle (Dự phòng) — sparkle_ref_alt_48k.wav",
                    "Zero-shot đã cache • 48 kHz • 9,81 giây • mẫu thay thế",
                )
            };
            let _ = ref_rel;
            let has_profile = customs.iter().any(|(cid, _)| cid == id);
            voices.push(VoiceInfo {
                id: (*id).to_string(),
                name: name.to_string(),
                description: if has_profile {
                    description.to_string()
                } else {
                    format!("{description} • sẽ tự nạp từ {}", ref_rel)
                },
                gender: "female".to_string(),
                custom: true,
                nano: false,
            });
        }
        // 2) Extra user clone profiles on disk (legacy `sparkle_clone` is folded into `sparkle`).
        if cfg.vieneu_clone_enabled && !customs.iter().any(|(id, _)| id == &clone_id) {
            customs.push((clone_id.clone(), DEFAULT_CLONE_NAME.to_string()));
        }
        for (id, name) in customs {
            if builtin_clone_spec(&id).is_some() {
                continue;
            }
            if id == LEGACY_CLONE_ID && has_main_profile {
                continue;
            }
            if !voices.iter().any(|v| v.id == id) {
                voices.push(VoiceInfo {
                    id,
                    name,
                    description: "Giọng nhân bản zero-shot từ file WAV mẫu".to_string(),
                    gender: String::new(),
                    custom: true,
                    nano: true,
                });
            }
        }
        // 3) Built-in v0.2.0 Vietnamese presets for the active backend.
        for v in catalog_for_backend(backend) {
            if !voices.iter().any(|x| x.id == v.id) {
                voices.push(v);
            }
        }
        serde_json::json!({
            "ok": true,
            "backend": backend,
            "backend_label": backend_label(backend),
            "default_voice": if cfg.vieneu_clone_enabled { clone_id } else { "mai_anh".to_string() },
            "voices": voices,
        })
    }

    fn voices_dir(&self) -> PathBuf {
        self.home_dir().join("voices")
    }

    fn speech_body(
        &self,
        text: &str,
        voice: &str,
        format: &str,
        stream: bool,
        cfg: &AppConfig,
        temperature: f32,
    ) -> serde_json::Value {
        serde_json::json!({
            "input": text,
            "voice": voice,
            "response_format": format,
            "stream": stream,
            "temperature": temperature.clamp(0.1, 1.5),
            "top_k": cfg.vieneu_rust_top_k.min(100),
            "top_p": cfg.vieneu_rust_top_p.clamp(0.1, 1.0),
            "repetition_penalty": cfg.vieneu_rust_repetition_penalty.clamp(1.0, 2.0),
            "max_chars": 180
        })
    }

    /// Calls `/v1/audio/speech` with `response_format:"pcm", stream:true` and forwards f32 chunks.
    fn engine_stream_pcm(
        &self,
        port: u16,
        voice: &str,
        text: &str,
        temperature: f32,
        cfg: &AppConfig,
        on_samples: &mut dyn FnMut(&[f32]) -> bool,
    ) -> Result<usize, String> {
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(2))
            .timeout_read(Duration::from_secs(120))
            .build();
        let url = format!("http://127.0.0.1:{port}/v1/audio/speech");
        let body = self.speech_body(text, voice, "pcm", true, cfg, temperature);
        let resp = agent
            .post(&url)
            .set("Content-Type", "application/json")
            .send_json(body)
            .map_err(|e| ureq_error_to_string("tổng hợp giọng (stream)", e))?;
        let status = resp.status();
        if !(200..300).contains(&status) {
            return Err(format!("tổng hợp giọng (stream): HTTP {status}"));
        }
        let mut reader = resp.into_reader();
        let mut raw = [0u8; 8192];
        let mut carry: Option<u8> = None;
        let mut total = 0usize;
        let mut fbuf: Vec<f32> = Vec::with_capacity(4096);
        loop {
            let n = reader
                .read(&mut raw)
                .map_err(|e| format!("đọc PCM stream: {e}"))?;
            if n == 0 {
                break;
            }
            fbuf.clear();
            let mut idx = 0usize;
            if let Some(c) = carry.take() {
                fbuf.push(i16::from_le_bytes([c, raw[0]]) as f32 / 32768.0);
                idx = 1;
            }
            while idx + 1 < n {
                let v = i16::from_le_bytes([raw[idx], raw[idx + 1]]);
                fbuf.push(v as f32 / 32768.0);
                idx += 2;
            }
            if idx < n {
                carry = Some(raw[idx]);
            }
            if !fbuf.is_empty() {
                total += fbuf.len();
                if !on_samples(&fbuf) {
                    break;
                }
            }
        }
        Ok(total)
    }

    /// Non-streaming batch `response_format:"wav"` call, decoded to f32 + actual WAV sample rate.
    fn engine_batch_wav(
        &self,
        port: u16,
        voice: &str,
        text: &str,
        temperature: f32,
        cfg: &AppConfig,
    ) -> Result<(Vec<f32>, u32), String> {
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(2))
            .timeout(Duration::from_secs(180))
            .build();
        let url = format!("http://127.0.0.1:{port}/v1/audio/speech");
        let body = self.speech_body(text, voice, "wav", false, cfg, temperature);
        let resp = agent
            .post(&url)
            .set("Content-Type", "application/json")
            .send_json(body)
            .map_err(|e| ureq_error_to_string("tổng hợp giọng (batch)", e))?;
        let mut reader = resp.into_reader();
        let mut buf = Vec::with_capacity(96 * 1024);
        reader
            .read_to_end(&mut buf)
            .map_err(|e| format!("đọc WAV batch: {e}"))?;
        decode_wav_to_f32(&buf)
    }

    /// Collects one speech segment as raw PCM; tries streaming first (if enabled) and safely
    /// falls back to batch WAV on any stream error/empty result.
    fn collect_segment_raw(
        &self,
        port: u16,
        voice: &str,
        text: &str,
        temperature: f32,
        cfg: &AppConfig,
        expected_sr: u32,
    ) -> Result<(Vec<f32>, bool, u64), String> {
        if cfg.vieneu_rust_streaming {
            let start = Instant::now();
            let mut out: Vec<f32> = Vec::new();
            let mut first_ms: Option<u64> = None;
            let res = self.engine_stream_pcm(port, voice, text, temperature, cfg, &mut |chunk| {
                if first_ms.is_none() && !chunk.is_empty() {
                    first_ms = Some(start.elapsed().as_millis() as u64);
                }
                out.extend_from_slice(chunk);
                true
            });
            match res {
                Ok(n) if n > 0 => return Ok((out, true, first_ms.unwrap_or(0))),
                Ok(_) => {}
                Err(e) => {
                    eprintln!("[VieNeu-Rust] Stream lỗi, chuyển sang batch WAV: {e}");
                }
            }
        }
        let start = Instant::now();
        let (samples, wav_sr) = self.engine_batch_wav(port, voice, text, temperature, cfg)?;
        let ms = start.elapsed().as_millis() as u64;
        let samples = if wav_sr != expected_sr && wav_sr >= 8000 {
            resample_linear(&samples, wav_sr, expected_sr)
        } else {
            samples
        };
        Ok((samples, false, ms))
    }

    /// Complete WAV synthesis for `/api/tts` (internally streams from VieNeu when enabled).
    pub fn synthesize_batch(&self, script: &str, cfg: &AppConfig) -> Result<BatchSpeech, String> {
        let prep = self.prepare(cfg)?;
        self.synthesize_batch_prepared(&prep, script, cfg)
    }

    pub fn synthesize_batch_prepared(
        &self,
        prep: &PreparedSpeech,
        script: &str,
        cfg: &AppConfig,
    ) -> Result<BatchSpeech, String> {
        let sr = prep.sample_rate;
        let clean = sanitize_tts_script(script);
        let segments = parse_prosody_script(&clean);
        if segments.is_empty() {
            let samples = vec![0.0f32; (sr as usize / 10).max(16)];
            let wav = encode_wav_pcm16(&samples, sr);
            return Ok(BatchSpeech {
                wav,
                sample_rate: sr,
                samples: samples.len(),
                voice: prep.voice.clone(),
                backend: prep.backend_label.clone(),
                ttfa_ms: 0,
                used_streaming: cfg.vieneu_rust_streaming,
                samples_f32: samples,
            });
        }
        let speed = cfg.vieneu_rust_speed.clamp(0.5, 2.0);
        let mut full: Vec<f32> = Vec::new();
        let mut first_ttfa = 0u64;
        let mut any_ttfa = false;
        let mut used_streaming = cfg.vieneu_rust_streaming;
        for (idx, seg) in segments.iter().enumerate() {
            let has_more = idx + 1 < segments.len();
            if let Some(cue) = seg.cue_file {
                if let Some(cue_pcm) = load_cue_resampled(&self.app_root, cue, sr) {
                    full.extend_from_slice(&cue_pcm);
                    append_pause(&mut full, sr, seg.pause_after_ms, has_more);
                }
                continue;
            }
            if seg.text.trim().is_empty() {
                continue;
            }
            let temp = effective_temperature(cfg, seg);
            let (raw, streamed, ttfa) =
                self.collect_segment_raw(prep.port, &prep.voice, &seg.text, temp, cfg, sr)?;
            if raw.is_empty() {
                continue;
            }
            if !any_ttfa {
                first_ttfa = ttfa;
                any_ttfa = true;
            }
            if !streamed {
                used_streaming = false;
            }
            let mut processed = process_segment_audio(&raw, sr, seg, speed);
            if processed.is_empty() {
                continue;
            }
            full.append(&mut processed);
            append_pause(&mut full, sr, seg.pause_after_ms, has_more);
        }
        if full.is_empty() {
            full = vec![0.0f32; (sr as usize / 10).max(16)];
        }
        apply_final_limiter(&mut full);
        let wav = encode_wav_pcm16(&full, sr);
        self.last_ttfa_ms.store(first_ttfa, Ordering::Release);
        let samples = full.len();
        Ok(BatchSpeech {
            wav,
            sample_rate: sr,
            samples,
            voice: prep.voice.clone(),
            backend: prep.backend_label.clone(),
            ttfa_ms: first_ttfa,
            used_streaming,
            samples_f32: full,
        })
    }

    /// Incremental PCM synthesis for `/api/tts/stream`. Stream-safe segments are forwarded
    /// chunk-by-chunk as VieNeu produces them; WSOLA/pitch/whisper segments are processed then emitted.
    pub fn synthesize_stream(
        &self,
        prep: &PreparedSpeech,
        script: &str,
        cfg: &AppConfig,
        emit: &mut dyn FnMut(&[f32]) -> bool,
    ) -> Result<StreamSummary, String> {
        let sr = prep.sample_rate;
        let clean = sanitize_tts_script(script);
        let segments = parse_prosody_script(&clean);
        if segments.is_empty() {
            let silence = vec![0.0f32; (sr as usize / 10).max(16)];
            let _ = emit(&silence);
            return Ok(StreamSummary {
                sample_rate: sr,
                samples_emitted: silence.len(),
                ttfa_ms: Some(0),
                voice: prep.voice.clone(),
                backend: prep.backend_label.clone(),
                used_batch_fallback: !cfg.vieneu_rust_streaming,
            });
        }
        let speed = cfg.vieneu_rust_speed.clamp(0.5, 2.0);
        let started = Instant::now();
        let mut out = StreamEmitter::new(emit, started);
        let mut used_batch_fallback = !cfg.vieneu_rust_streaming;

        for (idx, seg) in segments.iter().enumerate() {
            if out.cancelled {
                break;
            }
            let has_more = idx + 1 < segments.len();
            if let Some(cue) = seg.cue_file {
                if let Some(cue_pcm) = load_cue_resampled(&self.app_root, cue, sr) {
                    if out.send(&cue_pcm) {
                        emit_pause(&mut out, sr, seg.pause_after_ms, has_more);
                    }
                }
                continue;
            }
            if seg.text.trim().is_empty() {
                continue;
            }
            let temp = effective_temperature(cfg, seg);
            // Streaming prosody pipeline: every segment (including auto/explicit WSOLA
            // speed, pitch inflection, gain and Whisper/Soft styles) is processed
            // incrementally with a bounded look-ahead (~50-80 ms) instead of waiting
            // for the whole segment to finish.
            let mut proc = StreamSegmentProcessor::new(sr, seg.rate, speed, seg.pitch_st, seg.gain, seg.style);
            let mut raw_seen = 0usize;
            let mut scratch: Vec<f32> = Vec::new();
            let stream_res: Result<usize, String> = if cfg.vieneu_rust_streaming {
                self.engine_stream_pcm(
                    prep.port,
                    &prep.voice,
                    &seg.text,
                    temp,
                    cfg,
                    &mut |chunk| {
                        raw_seen += chunk.len();
                        scratch.clear();
                        proc.push(chunk, &mut scratch);
                        out.send(&scratch)
                    },
                )
            } else {
                Err(String::new())
            };
            match stream_res {
                Ok(_) if raw_seen > 0 => {
                    let mut tail: Vec<f32> = Vec::new();
                    proc.finish(&mut tail);
                    if !out.send(&tail) {
                        break;
                    }
                    if !emit_pause(&mut out, sr, seg.pause_after_ms, has_more) {
                        break;
                    }
                }
                Ok(_) => {
                    used_batch_fallback = true;
                    let (samples, wav_sr) = self
                        .engine_batch_wav(prep.port, &prep.voice, &seg.text, temp, cfg)?;
                    let raw = maybe_resample(&samples, wav_sr, sr);
                    emit_prepared_batch(
                        &mut out,
                        &raw,
                        sr,
                        seg,
                        speed,
                        seg.pause_after_ms,
                        has_more,
                    );
                }
                Err(e) => {
                    if raw_seen > 0 {
                        return Err(format!("Lỗi stream giữa chừng: {e}"));
                    }
                    if !e.is_empty() {
                        eprintln!(
                            "[VieNeu-Rust] Stream lỗi, chuyển sang batch WAV cho đoạn {idx}: {e}"
                        );
                    }
                    used_batch_fallback = true;
                    let (samples, wav_sr) = self
                        .engine_batch_wav(prep.port, &prep.voice, &seg.text, temp, cfg)
                        .map_err(|be| format!("stream: {e}; batch fallback: {be}"))?;
                    let raw = maybe_resample(&samples, wav_sr, sr);
                    emit_prepared_batch(
                        &mut out,
                        &raw,
                        sr,
                        seg,
                        speed,
                        seg.pause_after_ms,
                        has_more,
                    );
                }
            }
        }
        let ttfa = out.ttfa_ms;
        let samples_emitted = out.samples;
        if let Some(ms) = ttfa {
            self.last_ttfa_ms.store(ms, Ordering::Release);
        }
        Ok(StreamSummary {
            sample_rate: sr,
            samples_emitted,
            ttfa_ms: ttfa,
            voice: prep.voice.clone(),
            backend: prep.backend_label.clone(),
            used_batch_fallback,
        })
    }
}

// ---------------------------------------------------------------------------
// Helpers: voice mapping / server voice listing
// ---------------------------------------------------------------------------

fn map_to_nano_voice(id: &str) -> &'static str {
    match id {
        "adam_bua" => "adam",
        "thien_minh" => "anh_khoi",
        "hai_dang" => "minh_quan",
        _ if is_nano_voice(id) => NANO_ORDER
            .iter()
            .find(|x| **x == id)
            .copied()
            .unwrap_or("minh_quan"),
        _ => {
            if voice_gender(id) == "female" {
                "mai_anh"
            } else {
                "minh_quan"
            }
        }
    }
}

fn server_custom_voice_exists(port: u16, id: &str) -> Result<bool, String> {
    let agent = short_agent(Duration::from_secs(4));
    let resp = agent
        .get(&format!("http://127.0.0.1:{port}/v1/voices"))
        .call()
        .map_err(|e| ureq_error_to_string("danh sách giọng", e))?;
    let v: serde_json::Value = resp
        .into_json()
        .map_err(|e| format!("voices json: {e}"))?;
    Ok(v.get("custom")
        .and_then(|c| c.as_array())
        .map(|arr| {
            arr.iter()
                .any(|x| x.get("id").and_then(|i| i.as_str()) == Some(id))
        })
        .unwrap_or(false))
}

fn custom_voices_on_disk(dir: &Path) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(dir) else {
        return out;
    };
    for ent in rd.flatten() {
        let p = ent.path();
        if p.extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("json"))
            .unwrap_or(false)
        {
            let stem = p
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_string();
            let txt = std::fs::read_to_string(&p).unwrap_or_default();
            let v: serde_json::Value =
                serde_json::from_str(&txt).unwrap_or(serde_json::Value::Null);
            let id = v
                .get("id")
                .and_then(|x| x.as_str())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| stem.clone());
            let name = v
                .get("name")
                .and_then(|x| x.as_str())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| {
                    if let Some((builtin_name, _)) = builtin_clone_spec(&id) {
                        builtin_name.to_string()
                    } else if id == DEFAULT_CLONE_ID || id == LEGACY_CLONE_ID {
                        DEFAULT_CLONE_NAME.to_string()
                    } else {
                        id.clone()
                    }
                });
            if !id.is_empty() {
                out.push((id, name));
            }
        }
    }
    out.sort();
    out
}

// ---------------------------------------------------------------------------
// Prosody helpers
// ---------------------------------------------------------------------------

fn effective_temperature(cfg: &AppConfig, seg: &SpeechSegment) -> f32 {
    let cfg_temp = cfg.vieneu_rust_temperature.clamp(0.1, 1.5);
    if (cfg_temp - 0.8).abs() < 0.001 {
        seg.temperature.clamp(0.1, 1.5)
    } else {
        cfg_temp
    }
}

fn append_pause(full: &mut Vec<f32>, sr: u32, pause_ms: u32, has_more: bool) {
    if !has_more || pause_ms == 0 {
        return;
    }
    let n = ((sr as usize) * (pause_ms as usize)) / 1000;
    if n > 0 {
        full.resize(full.len() + n, 0.0);
    }
}

fn maybe_resample(samples: &[f32], from_sr: u32, to_sr: u32) -> Vec<f32> {
    if samples.is_empty() || from_sr == to_sr || from_sr < 8000 || to_sr < 8000 {
        samples.to_vec()
    } else {
        resample_linear(samples, from_sr, to_sr)
    }
}

/// Batch per-segment processing identical to the legacy Rust pipeline:
/// trim edges -> WSOLA (seg.rate * speed) -> pitch shift -> gain/style dynamics.
fn process_segment_audio(raw: &[f32], sr: u32, seg: &SpeechSegment, speed: f32) -> Vec<f32> {
    if raw.is_empty() {
        return Vec::new();
    }
    let trimmed = trim_silence_edges(raw, sr, 0.004, 30);
    let base: &[f32] = if trimmed.is_empty() { raw } else { trimmed };
    let rate = (seg.rate * speed).clamp(0.68, 1.45);
    let mut processed = wsola_time_stretch(base, sr, rate);
    processed = pitch_shift_preserve_duration(&processed, sr, seg.pitch_st);
    apply_segment_dynamics(&mut processed, sr, seg.gain, seg.style);
    processed
}

struct StreamEmitter<'a> {
    emit: &'a mut dyn FnMut(&[f32]) -> bool,
    started: Instant,
    samples: usize,
    ttfa_ms: Option<u64>,
    cancelled: bool,
}

impl<'a> StreamEmitter<'a> {
    fn new(emit: &'a mut dyn FnMut(&[f32]) -> bool, started: Instant) -> Self {
        Self {
            emit,
            started,
            samples: 0,
            ttfa_ms: None,
            cancelled: false,
        }
    }

    fn send(&mut self, chunk: &[f32]) -> bool {
        if self.cancelled {
            return false;
        }
        if chunk.is_empty() {
            return true;
        }
        let ok = (self.emit)(chunk);
        if ok {
            self.samples += chunk.len();
            if self.ttfa_ms.is_none() {
                self.ttfa_ms = Some(self.started.elapsed().as_millis() as u64);
            }
        } else {
            self.cancelled = true;
        }
        ok
    }
}

fn emit_pause(emit: &mut StreamEmitter<'_>, sr: u32, pause_ms: u32, has_more: bool) -> bool {
    if !has_more || pause_ms == 0 {
        return true;
    }
    let n = ((sr as usize) * (pause_ms as usize)) / 1000;
    if n == 0 {
        return true;
    }
    let silence = vec![0.0f32; n];
    emit.send(&silence)
}

fn emit_prepared_batch(
    emit: &mut StreamEmitter<'_>,
    raw: &[f32],
    sr: u32,
    seg: &SpeechSegment,
    speed: f32,
    pause_after_ms: u32,
    has_more: bool,
) -> bool {
    let processed = process_segment_audio(raw, sr, seg, speed);
    if processed.is_empty() {
        return true;
    }
    if !emit.send(&processed) {
        return false;
    }
    emit_pause(emit, sr, pause_after_ms, has_more)
}

/// Memoryless per-sample gain + soft-knee limiter with click-free 12 ms segment fades,
/// delayed by `fade` samples so the fade-out can be applied when the segment ends.
#[allow(dead_code)]
struct PassThroughProcessor {
    gain: f32,
    fade: usize,
    seen: usize,
    pending: Vec<f32>,
}

impl PassThroughProcessor {
    fn new(sr: u32, gain: f32) -> Self {
        let fade = (((sr as usize) * 12) / 1000).clamp(1, 4096);
        Self {
            gain: gain.clamp(0.35, 1.45),
            fade,
            seen: 0,
            pending: Vec::with_capacity(fade + 2048),
        }
    }

    #[inline]
    fn shape(&self, x: f32) -> f32 {
        let v = x * self.gain;
        if v.abs() > 0.85 {
            0.94 * (v / 0.94).tanh()
        } else {
            v
        }
    }

    #[inline]
    fn fade_coeff(i: usize, n: usize) -> f32 {
        let denom = n.saturating_sub(1).max(1) as f32;
        let idx = i.min(n.saturating_sub(1)) as f32;
        0.5 * (1.0 - (std::f32::consts::PI * idx / denom).cos())
    }

    fn push(&mut self, input: &[f32], out: &mut Vec<f32>) {
        for &x in input {
            let mut s = self.shape(x);
            if self.seen < self.fade {
                s *= Self::fade_coeff(self.seen, self.fade);
            }
            self.seen += 1;
            self.pending.push(s);
        }
        if self.pending.len() > self.fade {
            let emit_n = self.pending.len() - self.fade;
            out.extend_from_slice(&self.pending[..emit_n]);
            self.pending.drain(..emit_n);
        }
    }

    fn finish(&mut self, out: &mut Vec<f32>) {
        let n = self.fade;
        let len = self.pending.len();
        for (i, &v) in self.pending.iter().enumerate() {
            let from_end = len - 1 - i;
            let shaped = if from_end < n {
                v * Self::fade_coeff(from_end, n)
            } else {
                v
            };
            out.push(shaped);
        }
        self.pending.clear();
    }
}

// ---------------------------------------------------------------------------
// Incremental prosody pipeline for low-TTFA PCM streaming
// ---------------------------------------------------------------------------

/// Streaming `apply_segment_dynamics`: optional Whisper/Soft one-pole filter, gain +
/// soft-knee limiter, 12 ms cosine fade-in, and a `fade`-sample hold-back so the
/// fade-out can be applied when the segment finishes.
struct StreamDynamics {
    gain: f32,
    style: ProsodyStyle,
    fade: usize,
    seen: usize,
    lp: f32,
    rng: u32,
    prev_n: f32,
    pending: std::collections::VecDeque<f32>,
}

impl StreamDynamics {
    fn new(sr: u32, gain: f32, style: ProsodyStyle) -> Self {
        let fade = (((sr as usize) * 12) / 1000).clamp(1, 4096);
        Self {
            gain: gain.clamp(0.35, 1.45),
            style,
            fade,
            seen: 0,
            lp: 0.0,
            rng: 0x6D2B_79F5,
            prev_n: 0.0,
            pending: std::collections::VecDeque::with_capacity(fade + 4096),
        }
    }

    #[inline]
    fn fade_coeff(i: usize, n: usize) -> f32 {
        let denom = n.saturating_sub(1).max(1) as f32;
        let idx = i.min(n.saturating_sub(1)) as f32;
        0.5 * (1.0 - (std::f32::consts::PI * idx / denom).cos())
    }

    fn push(&mut self, input: &[f32], out: &mut Vec<f32>) {
        for &x in input {
            let mut s = match self.style {
                ProsodyStyle::Whisper => {
                    self.lp += 0.34 * (x - self.lp);
                    self.rng = self.rng.wrapping_mul(1664525).wrapping_add(1013904223);
                    let white = ((self.rng >> 9) as f32 / 4_194_304.0) - 1.0;
                    let hp_air = (white - self.prev_n) * 0.5;
                    self.prev_n = white;
                    let env = x.abs().min(0.6);
                    self.lp * 0.88 + hp_air * env * 0.14
                }
                ProsodyStyle::Soft => {
                    self.lp += 0.52 * (x - self.lp);
                    self.lp
                }
                _ => x,
            };
            let v = s * self.gain;
            s = if v.abs() > 0.85 {
                0.94 * (v / 0.94).tanh()
            } else {
                v
            };
            if self.seen < self.fade {
                s *= Self::fade_coeff(self.seen, self.fade);
            }
            self.seen += 1;
            self.pending.push_back(s);
            if self.pending.len() > self.fade {
                if let Some(front) = self.pending.pop_front() {
                    out.push(front);
                }
            }
        }
    }

    fn finish(&mut self, out: &mut Vec<f32>) {
        let len = self.pending.len();
        let fade = self.fade;
        for i in 0..len {
            if let Some(v) = self.pending.pop_front() {
                let from_end = len - 1 - i;
                out.push(if from_end < fade {
                    v * Self::fade_coeff(from_end, fade)
                } else {
                    v
                });
            }
        }
    }
}

/// Streaming WSOLA time-scale modification. Uses the same frame sizes, similarity
/// search and Hann overlap-add normalization as `wsola_time_stretch`, but places
/// frames online as input arrives. Output is finalized one hop behind the newest
/// frame, giving a bounded look-ahead of roughly `win_len + hop_out + search`
/// input samples (~35–55 ms at 48 kHz).
struct StreamingWsola {
    win_len: usize,
    hop_out: usize,
    search: usize,
    corr_stride: usize,
    hann: Vec<f32>,
    rate: f64,
    buf: Vec<f32>,
    base: usize,
    total_in: usize,
    in_prev: usize,
    frame_idx: usize,
    acc: Vec<f32>,
    acc_norm: Vec<f32>,
    emitted: usize,
    finished: bool,
}

impl StreamingWsola {
    fn new(sr: u32, rate: f32) -> Self {
        let mut win_len = ((sr as f32) * 0.026).round() as usize;
        if win_len % 2 == 1 {
            win_len += 1;
        }
        let win_len = win_len.clamp(256, 2048);
        let hop_out = win_len / 2;
        let search = (((sr as f32) * 0.007).round() as usize).clamp(32, hop_out);
        let hann: Vec<f32> = (0..win_len)
            .map(|i| 0.5 * (1.0 - (2.0 * std::f32::consts::PI * (i as f32) / (win_len as f32)).cos()))
            .collect();
        Self {
            win_len,
            hop_out,
            search,
            corr_stride: if sr >= 40_000 { 4 } else { 2 },
            hann,
            rate: rate as f64,
            buf: Vec::new(),
            base: 0,
            total_in: 0,
            in_prev: 0,
            frame_idx: 0,
            acc: Vec::new(),
            acc_norm: Vec::new(),
            emitted: 0,
            finished: false,
        }
    }

    #[inline]
    fn sample(&self, abs: usize) -> f32 {
        self.buf.get(abs.wrapping_sub(self.base)).copied().unwrap_or(0.0)
    }

    fn best_candidate(&self, min_cand: usize, max_cand: usize, ref_pos: usize) -> usize {
        let mut best_pos = min_cand;
        let mut best_score = f32::NEG_INFINITY;
        let stride = self.corr_stride;
        let mut cand = min_cand;
        while cand <= max_cand {
            let mut dot = 0.0f32;
            let mut e_cand = 1e-8f32;
            let mut e_ref = 1e-8f32;
            let mut k = 0usize;
            while k < self.hop_out {
                let a = self.sample(cand + k);
                let b = self.sample(ref_pos + k);
                dot += a * b;
                e_cand += a * a;
                e_ref += b * b;
                k += stride;
            }
            let score = dot / (e_cand * e_ref).sqrt();
            if score > best_score {
                best_score = score;
                best_pos = cand;
            }
            cand += stride;
        }
        best_pos
    }

    fn place_frame(&mut self, pos: usize, best_pos: usize) {
        let off = pos - self.emitted;
        let need = off + self.win_len;
        if self.acc.len() < need {
            self.acc.resize(need, 0.0);
            self.acc_norm.resize(need, 0.0);
        }
        for i in 0..self.win_len {
            let s = self.sample(best_pos + i);
            let w = self.hann[i];
            self.acc[off + i] += s * w;
            self.acc_norm[off + i] += w;
        }
    }

    fn emit_until(&mut self, limit: usize, out: &mut Vec<f32>) {
        while self.emitted < limit {
            let (v, n) = if self.acc.is_empty() {
                (0.0, 0.0)
            } else {
                (self.acc.remove(0), self.acc_norm.remove(0))
            };
            out.push(if n > 1e-5 { v / n } else { 0.0 });
            self.emitted += 1;
        }
    }

    fn compact(&mut self) {
        let next_target = ((self.frame_idx * self.hop_out) as f64 * self.rate).round() as usize;
        let keep_abs = self
            .in_prev
            .min(next_target.saturating_sub(self.search))
            .max(self.base);
        let drop_n = (keep_abs - self.base).min(self.buf.len());
        if drop_n > 0 {
            self.buf.drain(..drop_n);
            self.base += drop_n;
        }
    }

    fn push(&mut self, input: &[f32], out: &mut Vec<f32>) {
        if input.is_empty() {
            return;
        }
        self.buf.extend_from_slice(input);
        self.total_in += input.len();
        self.produce(out, false);
        self.compact();
    }

    fn produce(&mut self, out: &mut Vec<f32>, flush: bool) {
        loop {
            let pos = self.frame_idx * self.hop_out;
            if self.frame_idx == 0 {
                if self.total_in < self.win_len {
                    break;
                }
                self.place_frame(0, 0);
                self.in_prev = 0;
                self.frame_idx = 1;
                continue;
            }
            let target_in = ((pos as f64) * self.rate).round() as usize;
            if !flush {
                if self.total_in < target_in + self.search + self.win_len {
                    break;
                }
                let ref_pos = self.in_prev + self.hop_out;
                let best = self.best_candidate(
                    target_in.saturating_sub(self.search),
                    target_in + self.search,
                    ref_pos,
                );
                self.place_frame(pos, best);
                self.in_prev = best;
                self.frame_idx += 1;
                self.emit_until(pos, out);
                continue;
            }
            break;
        }
    }

    fn finish(&mut self, out: &mut Vec<f32>) {
        if self.finished {
            return;
        }
        self.finished = true;
        let n = self.total_in;
        if n < self.win_len {
            // Short-input bypass (same spirit as `wsola_time_stretch`): emit raw input.
            // No frames could have been placed yet because `win_len` samples were never
            // available during `push`.
            for abs in self.base..self.total_in {
                out.push(self.sample(abs));
            }
            self.emitted = self.total_in;
            return;
        }
        let out_len = ((n as f64) / self.rate).round() as usize;
        if self.frame_idx == 0 {
            self.place_frame(0, 0);
            self.in_prev = 0;
            self.frame_idx = 1;
        }
        while self.frame_idx * self.hop_out + self.win_len <= out_len {
            let pos = self.frame_idx * self.hop_out;
            let target_in = ((pos as f64) * self.rate).round() as usize;
            let min_cand = target_in.saturating_sub(self.search);
            let max_cand = (target_in + self.search).min(n.saturating_sub(self.win_len));
            let ref_pos = (self.in_prev + self.hop_out).min(n.saturating_sub(self.win_len));
            let best = if min_cand <= max_cand {
                self.best_candidate(min_cand, max_cand, ref_pos)
            } else {
                target_in.min(n.saturating_sub(self.win_len))
            };
            self.place_frame(pos, best);
            self.in_prev = best;
            self.frame_idx += 1;
            self.emit_until(pos, out);
        }
        self.emit_until(out_len, out);
        self.compact();
    }
}

/// Streaming linear-interpolation resampler used for pitch inflection
/// (resamples the WSOLA output by `2^(semitones/12)`).
struct StreamingResampler {
    step: f64,
    buf: Vec<f32>,
    base: usize,
    total_in: usize,
    next_pos: f64,
    finished: bool,
}

impl StreamingResampler {
    fn new(ratio: f32) -> Self {
        Self {
            step: ratio as f64,
            buf: Vec::new(),
            base: 0,
            total_in: 0,
            next_pos: 0.0,
            finished: false,
        }
    }

    #[inline]
    fn sample(&self, abs: usize) -> f32 {
        self.buf.get(abs.wrapping_sub(self.base)).copied().unwrap_or(0.0)
    }

    fn push(&mut self, input: &[f32], out: &mut Vec<f32>) {
        if input.is_empty() {
            return;
        }
        self.buf.extend_from_slice(input);
        self.total_in += input.len();
        loop {
            let idx = self.next_pos.floor() as usize;
            if idx + 1 >= self.total_in {
                break;
            }
            let frac = (self.next_pos - idx as f64) as f32;
            let v = self.sample(idx) * (1.0 - frac) + self.sample(idx + 1) * frac;
            out.push(v);
            self.next_pos += self.step;
        }
        let keep = (self.next_pos.floor() as usize).saturating_sub(1).max(self.base);
        let drop_n = (keep - self.base).min(self.buf.len());
        if drop_n > 0 {
            self.buf.drain(..drop_n);
            self.base += drop_n;
        }
    }

    fn finish(&mut self, out: &mut Vec<f32>) {
        if self.finished {
            return;
        }
        self.finished = true;
        if self.total_in == 0 {
            return;
        }
        loop {
            let idx = self.next_pos.floor() as usize;
            if idx >= self.total_in {
                break;
            }
            let frac = (self.next_pos - idx as f64) as f32;
            let a = self.sample(idx);
            let b = if idx + 1 < self.total_in {
                self.sample(idx + 1)
            } else {
                a
            };
            out.push(a * (1.0 - frac) + b * frac);
            self.next_pos += self.step;
        }
    }
}

/// Incremental equivalent of `process_segment_audio`:
/// leading-silence trim → WSOLA (rate + pitch ratio) → linear pitch resample → dynamics.
struct StreamSegmentProcessor {
    wsola: Option<StreamingWsola>,
    resampler: Option<StreamingResampler>,
    dynamics: StreamDynamics,
    lead_active: bool,
    lead_buf: Vec<f32>,
    lead_pad: usize,
    threshold: f32,
}

impl StreamSegmentProcessor {
    fn new(
        sr: u32,
        seg_rate: f32,
        speed: f32,
        pitch_st: f32,
        gain: f32,
        style: ProsodyStyle,
    ) -> Self {
        let rate = (seg_rate * speed).clamp(0.68, 1.45);
        let st = pitch_st.clamp(-2.5, 2.5);
        let pitch_ratio = if st.abs() < 0.22 {
            1.0f32
        } else {
            2.0f32.powf(st / 12.0)
        };
        let total_rate = (rate as f64 / pitch_ratio as f64) as f32;
        let wsola = if (total_rate - 1.0).abs() >= 0.025 {
            Some(StreamingWsola::new(sr, total_rate))
        } else {
            None
        };
        let resampler = if (pitch_ratio - 1.0).abs() > 1e-4 {
            Some(StreamingResampler::new(pitch_ratio))
        } else {
            None
        };
        let pad = ((sr as usize) * 30) / 1000;
        Self {
            wsola,
            resampler,
            dynamics: StreamDynamics::new(sr, gain, style),
            lead_active: false,
            lead_buf: Vec::new(),
            lead_pad: pad,
            threshold: 0.004,
        }
    }

    fn run_stages(&mut self, samples: &[f32], out: &mut Vec<f32>) {
        if samples.is_empty() {
            return;
        }
        let mut stage1: Vec<f32> = Vec::new();
        if let Some(w) = self.wsola.as_mut() {
            w.push(samples, &mut stage1);
        }
        let after_wsola: &[f32] = if self.wsola.is_some() { &stage1 } else { samples };
        let mut stage2: Vec<f32> = Vec::new();
        if let Some(r) = self.resampler.as_mut() {
            r.push(after_wsola, &mut stage2);
        }
        let after_resample: &[f32] = if self.resampler.is_some() { &stage2 } else { after_wsola };
        self.dynamics.push(after_resample, out);
    }

    fn push(&mut self, input: &[f32], out: &mut Vec<f32>) {
        if input.is_empty() {
            return;
        }
        if !self.lead_active {
            self.lead_buf.extend_from_slice(input);
            if let Some(first) = self.lead_buf.iter().position(|&x| x.abs() > self.threshold) {
                let start = first.saturating_sub(self.lead_pad);
                let tail: Vec<f32> = self.lead_buf[start..].to_vec();
                self.lead_buf.clear();
                self.lead_active = true;
                self.run_stages(&tail, out);
            }
        } else {
            self.run_stages(input, out);
        }
    }

    fn finish(&mut self, out: &mut Vec<f32>) {
        if !self.lead_active {
            let tail = std::mem::take(&mut self.lead_buf);
            self.lead_active = true;
            self.run_stages(&tail, out);
        }
        let mut stage1: Vec<f32> = Vec::new();
        if let Some(w) = self.wsola.as_mut() {
            w.finish(&mut stage1);
        }
        let mut stage2: Vec<f32> = Vec::new();
        let after_resample: &[f32] = if let Some(r) = self.resampler.as_mut() {
            r.finish(&mut stage2);
            &stage2
        } else {
            &stage1
        };
        self.dynamics.push(after_resample, out);
        self.dynamics.finish(out);
    }
}

// ---------------------------------------------------------------------------
// Text sanitizing (strip [exp:...] / markdown before sending to VieNeu)
// ---------------------------------------------------------------------------

fn strip_markdown_links(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(open) = rest.find('[') {
        let after = &rest[open + 1..];
        if let Some(close) = after.find(']') {
            let tail = &after[close + 1..];
            if let Some(after_paren) = tail.strip_prefix('(') {
                if let Some(pclose) = after_paren.find(')') {
                    let target = after_paren[..pclose].trim().to_lowercase();
                    if target.starts_with("http") || target.starts_with("www.") || target.starts_with('/') {
                        out.push_str(&rest[..open]);
                        out.push_str(&after[..close]);
                        rest = &after_paren[pclose + 1..];
                        continue;
                    }
                }
            }
        }
        out.push_str(&rest[..open + 1]);
        rest = &rest[open + 1..];
    }
    out.push_str(rest);
    out
}

/// Removes inline meta/emotion tags (`[exp:...]`, `[emotion:...]`, `[MEMORY:...]`) and
/// markdown formatting while keeping Sparkle prosody tags (`[trêu]`, `[cười]`, `[nghỉ:200]`)
/// intact for `parse_prosody_script`.
pub fn sanitize_tts_script(script: &str) -> String {
    let linkless = strip_markdown_links(script);
    let mut no_meta = String::with_capacity(linkless.len());
    let mut rest = linkless.as_str();
    while let Some(open) = rest.find('[') {
        no_meta.push_str(&rest[..open]);
        let after = &rest[open + 1..];
        if let Some(close) = after.find(']') {
            let inner = &after[..close];
            let lower = inner.trim().to_lowercase();
            let is_meta = ["exp", "emotion", "memory", "mood", "action", "style", "state"]
                .iter()
                .any(|k| {
                    lower
                        .strip_prefix(k)
                        .map(|r| r.starts_with(':') || r.starts_with('='))
                        .unwrap_or(false)
                });
            if !is_meta {
                no_meta.push('[');
                no_meta.push_str(inner);
                no_meta.push(']');
            }
            rest = &after[close + 1..];
        } else {
            no_meta.push('[');
            no_meta.push_str(after);
            rest = "";
        }
    }
    no_meta.push_str(rest);

    let mut out = String::with_capacity(no_meta.len());
    let mut chars = no_meta.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '*' | '`' | '~' | '#' | '>' => {}
            '_' => {
                if chars.peek() == Some(&'_') {
                    chars.next();
                } else {
                    out.push('_');
                }
            }
            '\r' => {}
            '\n' | '\t' => out.push(' '),
            _ => out.push(c),
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

// ---------------------------------------------------------------------------
// WAV / PCM / resampling utilities
// ---------------------------------------------------------------------------

fn trim_silence_edges(samples: &[f32], sr: u32, thresh: f32, pad_ms: usize) -> &[f32] {
    let first = samples.iter().position(|&x| x.abs() > thresh);
    let last = samples.iter().rposition(|&x| x.abs() > thresh);
    match (first, last) {
        (Some(f), Some(l)) if l >= f => {
            let pad = ((sr as usize) * pad_ms) / 1000;
            let s = f.saturating_sub(pad);
            let e = (l + 1 + pad).min(samples.len());
            &samples[s..e]
        }
        _ => &samples[0..0],
    }
}

fn resample_linear(samples: &[f32], from_sr: u32, to_sr: u32) -> Vec<f32> {
    if samples.len() < 2 || from_sr == to_sr {
        return samples.to_vec();
    }
    let out_len = (((samples.len() as f64) * (to_sr as f64)) / (from_sr as f64)).round() as usize;
    if out_len < 2 {
        return samples.to_vec();
    }
    let step = (samples.len() - 1) as f64 / (out_len - 1) as f64;
    let mut out = Vec::with_capacity(out_len);
    let max_idx = samples.len() - 2;
    for i in 0..out_len {
        let pos = (i as f64) * step;
        let idx = (pos as usize).min(max_idx);
        let frac = (pos - idx as f64) as f32;
        out.push(samples[idx] * (1.0 - frac) + samples[idx + 1] * frac);
    }
    out
}

fn load_cue_resampled(app_root: &Path, cue_name: &str, target_sr: u32) -> Option<Vec<f32>> {
    let p = app_root
        .join("assets")
        .join("rvc_models")
        .join("cues")
        .join(cue_name);
    let bytes = std::fs::read(&p).ok()?;
    let (samples, src_sr) = decode_wav_to_f32(&bytes).ok()?;
    if samples.is_empty() {
        return None;
    }
    if src_sr == target_sr || src_sr < 8000 {
        Some(samples)
    } else {
        Some(resample_linear(&samples, src_sr, target_sr))
    }
}

/// Decodes RIFF/WAVE mono/multi-channel PCM16 (also handles streaming 0xFFFFFFFF sizes).
pub fn decode_wav_to_f32(bytes: &[u8]) -> Result<(Vec<f32>, u32), String> {
    if bytes.len() < 12 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("Dữ liệu WAV không hợp lệ (thiếu RIFF/WAVE).".to_string());
    }
    let mut pos = 12usize;
    let mut sample_rate = 0u32;
    let mut channels = 1u16;
    let mut bits = 16u16;
    let mut audio_format = 1u16;
    let mut data_range: Option<(usize, usize)> = None;
    while pos + 8 <= bytes.len() {
        let id = &bytes[pos..pos + 4];
        let size = u32::from_le_bytes([bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]]);
        let body_start = pos + 8;
        if id == b"fmt " && size >= 16 && body_start + 16 <= bytes.len() {
            audio_format = u16::from_le_bytes([bytes[body_start], bytes[body_start + 1]]);
            channels = u16::from_le_bytes([bytes[body_start + 2], bytes[body_start + 3]]).max(1);
            sample_rate = u32::from_le_bytes([
                bytes[body_start + 4],
                bytes[body_start + 5],
                bytes[body_start + 6],
                bytes[body_start + 7],
            ]);
            bits = u16::from_le_bytes([bytes[body_start + 14], bytes[body_start + 15]]);
        } else if id == b"data" {
            let end = if size == u32::MAX {
                bytes.len()
            } else {
                body_start.saturating_add(size as usize).min(bytes.len())
            };
            data_range = Some((body_start, end));
            if sample_rate != 0 {
                break;
            }
        }
        let advance = if size == u32::MAX {
            bytes.len()
        } else {
            (size as usize) + ((size as usize) & 1)
        };
        pos = body_start.saturating_add(advance);
    }
    let (start, end) = data_range.ok_or_else(|| "WAV thiếu chunk data.".to_string())?;
    if sample_rate == 0 {
        return Err("WAV thiếu chunk fmt.".to_string());
    }
    if bits != 16 || (audio_format != 1 && audio_format != 0xFFFE) {
        return Err(format!(
            "Định dạng WAV không hỗ trợ (format={audio_format}, bits={bits}); cần PCM16."
        ));
    }
    let data = &bytes[start..end.min(bytes.len())];
    let frame_bytes = (channels as usize) * 2;
    let frames = data.len() / frame_bytes;
    let mut out = Vec::with_capacity(frames);
    if channels == 1 {
        for i in 0..frames {
            let v = i16::from_le_bytes([data[i * 2], data[i * 2 + 1]]);
            out.push(v as f32 / 32768.0);
        }
    } else {
        for f in 0..frames {
            let base = f * frame_bytes;
            let mut acc = 0.0f32;
            for c in 0..channels as usize {
                let v = i16::from_le_bytes([data[base + c * 2], data[base + c * 2 + 1]]);
                acc += v as f32 / 32768.0;
            }
            out.push(acc / channels as f32);
        }
    }
    Ok((out, sample_rate))
}

/// Converts PCM16 little-endian mono bytes to f32 samples.
pub fn pcm16_le_to_f32(bytes: &[u8]) -> Vec<f32> {
    let n = bytes.len() / 2;
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let v = i16::from_le_bytes([bytes[i * 2], bytes[i * 2 + 1]]);
        out.push(v as f32 / 32768.0);
    }
    out
}

/// Converts f32 samples to PCM16 little-endian mono bytes.
pub fn f32_to_pcm16_le(samples: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(samples.len() * 2);
    for &s in samples {
        let v = (s.clamp(-1.0, 1.0) * 32767.0).round() as i16;
        out.extend_from_slice(&v.to_le_bytes());
    }
    out
}

/// Encodes f32 mono samples as a canonical 44-byte-header PCM16 WAV.
pub fn encode_wav_pcm16(samples: &[f32], sr: u32) -> Vec<u8> {
    let data_bytes = (samples.len() * 2) as u32;
    let mut buf = Vec::with_capacity(44 + data_bytes as usize);
    buf.extend_from_slice(b"RIFF");
    buf.extend_from_slice(&(36 + data_bytes).to_le_bytes());
    buf.extend_from_slice(b"WAVE");
    buf.extend_from_slice(b"fmt ");
    buf.extend_from_slice(&16u32.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes());
    buf.extend_from_slice(&sr.to_le_bytes());
    buf.extend_from_slice(&(sr * 2).to_le_bytes());
    buf.extend_from_slice(&2u16.to_le_bytes());
    buf.extend_from_slice(&16u16.to_le_bytes());
    buf.extend_from_slice(b"data");
    buf.extend_from_slice(&data_bytes.to_le_bytes());
    buf.extend_from_slice(&f32_to_pcm16_le(samples));
    buf
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_strips_meta_tags_and_markdown_but_keeps_prosody() {
        let raw = "**Hì hì** [exp:vui] [trêu] cậu thấy không? [nghỉ:200] [emotion: happy] `ok` [cười]";
        let out = sanitize_tts_script(raw);
        assert!(!out.contains("exp:"));
        assert!(!out.contains("emotion:"));
        assert!(!out.contains('*'));
        assert!(!out.contains('`'));
        assert!(out.contains("[trêu]"));
        assert!(out.contains("[nghỉ:200]"));
        assert!(out.contains("[cười]"));
    }

    #[test]
    fn wav_roundtrip_and_catalog() {
        let samples: Vec<f32> = (0..4800)
            .map(|i| ((i as f32) * 0.05).sin() * 0.4)
            .collect();
        let wav = encode_wav_pcm16(&samples, 48_000);
        let (decoded, sr) = decode_wav_to_f32(&wav).expect("decode wav");
        assert_eq!(sr, 48_000);
        assert_eq!(decoded.len(), samples.len());
        assert!((decoded[100] - samples[100]).abs() < 0.001);
        assert_eq!(catalog_for_backend(BACKEND_CANDLE_CPU).len(), 25);
        assert_eq!(catalog_for_backend(BACKEND_ONNX_NANO).len(), 11);
    }

    #[test]
    fn passthrough_fades_edges_and_limits_peak() {
        let mut proc = PassThroughProcessor::new(48_000, 1.0);
        let input = vec![0.9f32; 2000];
        let mut out = Vec::new();
        proc.push(&input[..1000], &mut out);
        proc.push(&input[1000..], &mut out);
        proc.finish(&mut out);
        assert_eq!(out.len(), 2000);
        assert!(out[0].abs() < 0.01);
        assert!(out[1999].abs() < 0.01);
        assert!(out[1000].abs() <= 0.94);
    }

    #[test]
    fn builtin_clone_profiles_cover_main_alt_and_legacy_alias() {
        assert_eq!(builtin_clone_target_for("sparkle"), Some("sparkle"));
        assert_eq!(builtin_clone_target_for("sparkle_clone"), Some("sparkle"));
        assert_eq!(builtin_clone_target_for("Sparkle Clone"), Some("sparkle"));
        assert_eq!(builtin_clone_target_for("sparkle_alt"), Some("sparkle_alt"));
        assert_eq!(builtin_clone_target_for("mai_anh"), None);
        assert_eq!(builtin_clone_spec("sparkle").unwrap().1, DEFAULT_CLONE_REF);
        assert_eq!(builtin_clone_spec("sparkle_alt").unwrap().1, ALT_CLONE_REF);
        assert!(DEFAULT_CLONE_REF.ends_with("sparkle_ref_main_48k.wav"));
        assert!(ALT_CLONE_REF.ends_with("sparkle_ref_alt_48k.wav"));
    }

    #[test]
    fn nano_voice_mapping_prefers_female_or_male_equivalent() {
        assert_eq!(map_to_nano_voice("thien_minh"), "anh_khoi");
        assert_eq!(map_to_nano_voice("hai_dang"), "minh_quan");
        assert_eq!(map_to_nano_voice("ngoc_huyen"), "mai_anh");
        assert_eq!(map_to_nano_voice("minh_duc"), "minh_quan");
        assert_eq!(map_to_nano_voice("duc_tri"), "duc_tri");
    }
}

fn dir_has_any(dir: &Path, extensions: &[&str]) -> bool {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return false;
    };
    rd.flatten().any(|ent| {
        let p = ent.path();
        if p.is_file() {
            if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
                let ext_l = format!(".{}", ext.to_ascii_lowercase());
                return extensions.iter().any(|x| *x == ext_l);
            }
        } else if p.is_dir() {
            return dir_has_any(&p, extensions);
        }
        false
    })
}

fn free_loopback_port() -> Option<u16> {
    let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).ok()?;
    listener.local_addr().ok().map(|a| a.port())
}

fn short_agent(timeout: Duration) -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(1))
        .timeout_read(timeout)
        .timeout_write(timeout)
        .build()
}

fn fetch_health_with_timeout(port: u16, timeout: Duration) -> Result<VieNeuHealth, String> {
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_millis(500))
        .timeout(timeout)
        .build();
    let resp = agent
        .get(&format!("http://127.0.0.1:{port}/health"))
        .call()
        .map_err(|e| format!("health: {e}"))?;
    let txt = resp
        .into_string()
        .map_err(|e| format!("health body: {e}"))?;
    serde_json::from_str::<VieNeuHealth>(&txt).map_err(|e| format!("health json: {e}"))
}

fn ureq_error_to_string(context: &str, err: ureq::Error) -> String {
    match err {
        ureq::Error::Status(code, resp) => {
            let body = resp.into_string().unwrap_or_default();
            let msg = serde_json::from_str::<serde_json::Value>(&body)
                .ok()
                .and_then(|v| {
                    v.pointer("/error/message")
                        .and_then(|m| m.as_str())
                        .map(|s| s.to_string())
                })
                .unwrap_or_else(|| body.chars().take(240).collect());
            format!("{context}: HTTP {code}: {msg}")
        }
        ureq::Error::Transport(t) => format!("{context}: lỗi kết nối VieNeu-Rust ({t})"),
    }
}
