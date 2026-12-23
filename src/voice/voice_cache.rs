//! Disk cache for dynamic (chat/LLM) TTS utterances.
//!
//! Fixed lines live in `assets/voice/sparkle_prebuilt/` (pre-rendered, never call TTS).
//! Only dynamic lines missing from the prebuilt bank reach `/api/tts`; their rendered
//! WAVs are stored under `%LOCALAPPDATA%\SparkleRust\voice_cache\` (keyed by normalized
//! text + emotion preset + effective RVC/TTS parameters) so repeated chat lines are
//! replayed from disk without spawning the TTS/RVC engines. The cache is bounded by
//! entry count + total bytes with LRU eviction (file mtime is the access stamp).

use crate::data::config::{AppConfig, NEW_TTS_ENGINE};
use crate::voice::sparkle_rvc::{
    emotion_for_preset, extract_exp_tag, RVC_BASE_VOICE, RVC_DEFAULT_F0,
    RVC_DEFAULT_INDEX_RATE, RVC_DEFAULT_PROTECT,
};
use serde::Serialize;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const DEFAULT_MAX_ENTRIES: usize = 400;
pub const DEFAULT_MAX_BYTES: u64 = 150 * 1024 * 1024;

static CACHE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Serialize)]
pub struct VoiceCacheStats {
    pub entries: usize,
    pub bytes: u64,
    pub max_entries: usize,
    pub max_bytes: u64,
    pub dir: String,
}

fn lock() -> &'static Mutex<()> {
    CACHE_LOCK.get_or_init(|| Mutex::new(()))
}

pub fn cache_dir() -> PathBuf {
    if let Ok(dir) = std::env::var("SPARKLE_VOICE_CACHE_DIR") {
        let trimmed = dir.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    crate::data::config::data_dir().join("voice_cache")
}

fn max_entries() -> usize {
    std::env::var("SPARKLE_VOICE_CACHE_MAX_ENTRIES")
        .ok()
        .and_then(|v| v.trim().parse::<usize>().ok())
        .filter(|&v| v > 0)
        .unwrap_or(DEFAULT_MAX_ENTRIES)
}

fn max_bytes() -> u64 {
    std::env::var("SPARKLE_VOICE_CACHE_MAX_BYTES")
        .ok()
        .and_then(|v| v.trim().parse::<u64>().ok())
        .filter(|&v| v > 0)
        .unwrap_or(DEFAULT_MAX_BYTES)
}

/// Mirrors `sanitize_spoken_input` in the RVC sidecar so two requests that synthesize the
/// same spoken text (even with different inline `[exp:...]` / markdown formatting) share
/// one cache entry. Collapses all whitespace runs to single spaces and trims.
pub fn canonical_cache_text(raw: &str) -> String {
    let mut no_links = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(open) = rest.find('[') {
        no_links.push_str(&rest[..open]);
        let after = &rest[open + 1..];
        if let Some(close) = after.find(']') {
            let inner = &after[..close];
            let tail = &after[close + 1..];
            if tail.starts_with('(') {
                if let Some(pclose) = tail.find(')') {
                    no_links.push_str(inner);
                    rest = &tail[pclose + 1..];
                    continue;
                }
            }
            rest = tail;
        } else {
            rest = "";
        }
    }
    no_links.push_str(rest);

    let mut out = String::with_capacity(no_links.len());
    for line in no_links.lines() {
        let trimmed = line.trim_start_matches(|c: char| matches!(c, '#' | '>' | '-' | '*' | ' '));
        for ch in trimmed.chars() {
            if matches!(ch, '*' | '`' | '~' | '|') {
                continue;
            }
            out.push(ch);
        }
        out.push(' ');
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn fnv1a64_hex(bytes: &[u8]) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

fn profile_stamp() -> String {
    let root = crate::data::config::resolve_app_root();
    let profile = root
        .join("assets")
        .join("voice")
        .join("Sparkle_RVC_Rust_Pack")
        .join("sparkle-rvc-rust")
        .join("sparkle_voice_profile.json");
    match fs::metadata(&profile).and_then(|m| m.modified()) {
        Ok(t) => {
            let dur = t.duration_since(UNIX_EPOCH).unwrap_or_default();
            format!("{}.{}", dur.as_secs(), dur.subsec_nanos())
        }
        Err(_) => "0".to_string(),
    }
}

fn base_voice() -> String {
    std::env::var("SPARKLE_RVC_BASE_VOICE")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| RVC_BASE_VOICE.to_string())
}

/// Computes the cache key for a dynamic TTS request. It covers:
/// normalized text (inline tags stripped), resolved emotion preset, TTS engine/voice
/// parameters, effective Sparkle RVC slider values (absolute, clamped) and the profile
/// mtime (so editing presets in `sparkle_voice_profile.json` invalidates old entries).
pub fn cache_key(
    cfg: &AppConfig,
    text: &str,
    explicit_emotion: Option<&str>,
    rvc_available: bool,
) -> String {
    let clean = canonical_cache_text(text);
    let hint = explicit_emotion
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .or_else(|| extract_exp_tag(text));
    let preset = emotion_for_preset(hint.as_deref());
    let rvc_active =
        cfg.voice_engine == NEW_TTS_ENGINE && cfg.sparkle_rvc_enabled && rvc_available;
    let f0 = cfg.sparkle_rvc_f0_up_key.clamp(-2, 0);
    let idx = cfg.sparkle_rvc_index_rate.clamp(0.0, 1.0);
    let prot = cfg.sparkle_rvc_protect.clamp(0.0, 0.5);
    let canonical = format!(
        "v1|text={clean}|preset={preset}|engine={}|rvc={}|base={}|rvc_voice={}|f0_abs={f0}|idx_abs={idx:.4}|prot_abs={prot:.4}|rvc_def={}/{}/{}|vieneu_backend={}|vieneu_voice={}|vieneu_speed={:.4}|temp={:.4}|topk={}|topp={:.4}|rep={:.4}|clone_enabled={}|clone_id={}|clone_ref={}|profile={}",
        cfg.voice_engine,
        if rvc_active { 1 } else { 0 },
        base_voice(),
        cfg.rvc_voice_id,
        RVC_DEFAULT_F0,
        RVC_DEFAULT_INDEX_RATE,
        RVC_DEFAULT_PROTECT,
        cfg.vieneu_rust_backend,
        cfg.vieneu_rust_voice,
        cfg.vieneu_rust_speed,
        cfg.vieneu_rust_temperature,
        cfg.vieneu_rust_top_k,
        cfg.vieneu_rust_top_p,
        cfg.vieneu_rust_repetition_penalty,
        if cfg.vieneu_clone_enabled { 1 } else { 0 },
        cfg.vieneu_clone_voice_id,
        cfg.vieneu_clone_ref_path,
        profile_stamp()
    );
    fnv1a64_hex(canonical.as_bytes())
}

pub fn wav_sample_rate(wav: &[u8]) -> Option<u32> {
    if wav.len() < 44 || &wav[0..4] != b"RIFF" || &wav[8..12] != b"WAVE" {
        return None;
    }
    let mut pos = 12usize;
    while pos + 8 <= wav.len() {
        let id = &wav[pos..pos + 4];
        let size = u32::from_le_bytes([wav[pos + 4], wav[pos + 5], wav[pos + 6], wav[pos + 7]]) as usize;
        if id == b"fmt " && pos + 8 + 16 <= wav.len() {
            let rate = u32::from_le_bytes([
                wav[pos + 12],
                wav[pos + 13],
                wav[pos + 14],
                wav[pos + 15],
            ]);
            return Some(rate);
        }
        pos = pos.checked_add(8)?.checked_add(size + (size & 1))?;
    }
    None
}

/// Wraps raw mono s16le PCM in a RIFF/WAVE container (used when caching a completed
/// PCM stream utterance).
pub fn pcm16_le_to_wav(pcm: &[u8], sample_rate: u32) -> Vec<u8> {
    let data_len = pcm.len() as u32;
    let mut out = Vec::with_capacity(44 + pcm.len());
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36u32.saturating_add(data_len)).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&(sample_rate.saturating_mul(2)).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    out.extend_from_slice(pcm);
    out
}

fn cache_file(dir: &Path, key: &str) -> PathBuf {
    dir.join(format!("{key}.wav"))
}

fn touch(path: &Path) {
    // Refresh the LRU stamp without rewriting the file contents.
    if let Ok(file) = OpenOptions::new().write(true).open(path) {
        let _ = file.set_modified(SystemTime::now());
    }
}

/// Returns the cached WAV for `key` and refreshes its LRU timestamp.
pub fn get_by_key(key: &str) -> Option<Vec<u8>> {
    if key.len() != 16 || !key.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let dir = cache_dir();
    let path = cache_file(&dir, key);
    let bytes = fs::read(&path).ok()?;
    if bytes.len() <= 44 {
        return None;
    }
    touch(&path);
    Some(bytes)
}

fn prune_dir(dir: &Path, max_entries: usize, max_bytes_limit: u64) {
    let Ok(read) = fs::read_dir(dir) else {
        return;
    };
    let now = SystemTime::now();
    let mut files: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
    for entry in read.flatten() {
        let path = entry.path();
        let name = entry.file_name();
        let name = name.to_string_lossy();
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        if name.ends_with(".wav") {
            if meta.is_file() {
                files.push((path, meta.len(), meta.modified().unwrap_or(UNIX_EPOCH)));
            }
        } else if name.contains(".tmp.") {
            // Remove stale temp files left by interrupted writes.
            if meta.is_file() {
                let age = meta
                    .modified()
                    .ok()
                    .and_then(|t| now.duration_since(t).ok())
                    .unwrap_or_default();
                if age > Duration::from_secs(3600) {
                    let _ = fs::remove_file(&path);
                }
            }
        }
    }
    let mut count = files.len();
    let mut total: u64 = files.iter().map(|(_, sz, _)| *sz).sum();
    if count <= max_entries && total <= max_bytes_limit {
        return;
    }
    files.sort_by_key(|(_, _, modified)| *modified);
    for (path, size, _) in files {
        if count <= max_entries && total <= max_bytes_limit {
            break;
        }
        if fs::remove_file(&path).is_ok() {
            count = count.saturating_sub(1);
            total = total.saturating_sub(size);
        }
    }
}

/// Stores a synthesized WAV under `key` atomically and enforces the LRU bounds.
pub fn put_by_key(key: &str, wav: &[u8]) -> bool {
    if key.len() != 16 || !key.bytes().all(|b| b.is_ascii_hexdigit()) {
        return false;
    }
    if wav.len() <= 44 || wav_sample_rate(wav).is_none() {
        return false;
    }
    let _guard = lock().lock().unwrap_or_else(|e| e.into_inner());
    let dir = cache_dir();
    if fs::create_dir_all(&dir).is_err() {
        return false;
    }
    let path = cache_file(&dir, key);
    if path.is_file() {
        touch(&path);
    } else {
        let tmp = dir.join(format!(
            "{key}.tmp.{}.{}",
            std::process::id(),
            TMP_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let write_res = (|| -> std::io::Result<()> {
            let mut f = fs::File::create(&tmp)?;
            f.write_all(wav)?;
            f.flush()?;
            Ok(())
        })();
        if write_res.is_err() {
            let _ = fs::remove_file(&tmp);
            return false;
        }
        if fs::rename(&tmp, &path).is_err() {
            let _ = fs::remove_file(&tmp);
            return false;
        }
    }
    prune_dir(&dir, max_entries(), max_bytes());
    true
}


pub fn stats() -> VoiceCacheStats {
    let dir = cache_dir();
    let mut entries = 0usize;
    let mut bytes = 0u64;
    if let Ok(read) = fs::read_dir(&dir) {
        for entry in read.flatten() {
            let name = entry.file_name();
            if name.to_string_lossy().ends_with(".wav") {
                if let Ok(m) = entry.metadata() {
                    if m.is_file() {
                        entries += 1;
                        bytes += m.len();
                    }
                }
            }
        }
    }
    VoiceCacheStats {
        entries,
        bytes,
        max_entries: max_entries(),
        max_bytes: max_bytes(),
        dir: dir.to_string_lossy().into_owned(),
    }
}

/// Deletes every cached WAV (used by tests/maintenance). Returns removed file count.
pub fn clear() -> usize {
    let _guard = lock().lock().unwrap_or_else(|e| e.into_inner());
    let dir = cache_dir();
    let mut removed = 0usize;
    if let Ok(read) = fs::read_dir(&dir) {
        for entry in read.flatten() {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if name.ends_with(".wav") || name.contains(".tmp.") {
                if fs::remove_file(entry.path()).is_ok() {
                    removed += 1;
                }
            }
        }
    }
    removed
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wav_bytes(sr: u32, samples: usize) -> Vec<u8> {
        let data_len = (samples * 2) as u32;
        let mut b = Vec::with_capacity(44 + data_len as usize);
        b.extend_from_slice(b"RIFF");
        b.extend_from_slice(&(36 + data_len).to_le_bytes());
        b.extend_from_slice(b"WAVEfmt ");
        b.extend_from_slice(&16u32.to_le_bytes());
        b.extend_from_slice(&1u16.to_le_bytes());
        b.extend_from_slice(&1u16.to_le_bytes());
        b.extend_from_slice(&sr.to_le_bytes());
        b.extend_from_slice(&(sr * 2).to_le_bytes());
        b.extend_from_slice(&2u16.to_le_bytes());
        b.extend_from_slice(&16u16.to_le_bytes());
        b.extend_from_slice(b"data");
        b.extend_from_slice(&data_len.to_le_bytes());
        b.extend_from_slice(&vec![0u8; data_len as usize]);
        b
    }

    #[test]
    fn cache_key_normalizes_tags_and_emotion() {
        let cfg = AppConfig::default();
        let k1 = cache_key(&cfg, "Xin [exp:Exp_01_Happy] chào   cậu!", None, true);
        let k2 = cache_key(&cfg, "  Xin chào cậu! ", Some("happy"), true);
        assert_eq!(k1, k2, "inline tag + whitespace + emotion alias must hash alike");
        let k3 = cache_key(&cfg, "Xin chào cậu!", Some("smug"), true);
        assert_ne!(k1, k3, "different emotion preset must hash differently");
        let k4 = cache_key(&cfg, "Xin chào cậu!", Some("happy"), false);
        assert_ne!(k2, k4, "RVC availability must change the cache key");
        assert_eq!(canonical_cache_text("  a [trêu] b\n c "), "a b c");
    }

    #[test]
    fn cache_put_get_and_lru_eviction() {
        let unique = format!(
            "sparkle-voice-cache-test-{}-{}",
            std::process::id(),
            TMP_SEQ.fetch_add(1, Ordering::Relaxed)
        );
        let dir = std::env::temp_dir().join(unique);
        std::env::set_var("SPARKLE_VOICE_CACHE_DIR", &dir);
        std::env::set_var("SPARKLE_VOICE_CACHE_MAX_ENTRIES", "2");
        std::env::set_var("SPARKLE_VOICE_CACHE_MAX_BYTES", "1000000");
        let _ = clear();
        let wav1 = wav_bytes(48000, 100);
        let wav2 = wav_bytes(48000, 100);
        let wav3 = wav_bytes(48000, 100);
        let k1 = "0000000000000001";
        let k2 = "0000000000000002";
        let k3 = "0000000000000003";
        assert!(put_by_key(k1, &wav1));
        assert!(put_by_key(k2, &wav2));
        assert_eq!(get_by_key(k1).as_deref(), Some(wav1.as_slice()));
        // Touch k1 so k2 is the least recently used; inserting k3 evicts k2.
        std::thread::sleep(Duration::from_millis(20));
        assert!(get_by_key(k1).is_some());
        std::thread::sleep(Duration::from_millis(20));
        assert!(put_by_key(k3, &wav3));
        assert!(get_by_key(k1).is_some(), "recently accessed entry must survive");
        assert!(get_by_key(k3).is_some());
        assert!(get_by_key(k2).is_none(), "least recently used entry must be evicted");
        assert_eq!(stats().entries, 2);
        let _ = clear();
        std::env::remove_var("SPARKLE_VOICE_CACHE_MAX_ENTRIES");
        std::env::remove_var("SPARKLE_VOICE_CACHE_MAX_BYTES");
        let _ = fs::remove_dir_all(&dir);
    }
}
