//! Screenshot capture pipeline (modeled after N.E.K.O):
//! - Native Win32 GDI desktop capture (no Python / external binary)
//! - Frozen full-frame in memory -> WebView region selector -> crop from original pixels
//! - 720p / JPEG quality 80 compression for chat vision input + optional local save to Pictures.

use crate::app::win32;
use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{ExtendedColorType, RgbaImage};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

const MAX_IMAGE_WIDTH: u32 = 1280;
const MAX_IMAGE_HEIGHT: u32 = 720;
const JPEG_QUALITY: u8 = 80;
const SCREENSHOT_PREFIX: &str = "sparkle_screenshot_";
const RETENTION_DAYS: u64 = 7;

pub struct CapturedFrame {
    pub width: u32,
    pub height: u32,
    pub pixels: Vec<u8>,
}

static LAST_FRAME: Mutex<Option<CapturedFrame>> = Mutex::new(None);

/// Captures the primary monitor work area (the exact screen region covered by Sparkle's WebView).
pub fn capture_work_area() -> Result<CapturedFrame, String> {
    let wa = win32::get_primary_work_area();
    let (width, height, pixels) =
        win32::capture_screen_region(wa.x, wa.y, wa.width as i32, wa.height as i32)?;
    Ok(CapturedFrame {
        width,
        height,
        pixels,
    })
}

pub fn store_frame(frame: CapturedFrame) {
    if let Ok(mut guard) = LAST_FRAME.lock() {
        *guard = Some(frame);
    }
}

pub fn take_frame() -> Option<CapturedFrame> {
    LAST_FRAME.lock().ok().and_then(|mut guard| guard.take())
}

pub fn clear_frame() {
    if let Ok(mut guard) = LAST_FRAME.lock() {
        *guard = None;
    }
}

fn encode_jpeg_resized(
    img: &RgbaImage,
    max_w: u32,
    max_h: u32,
    quality: u8,
) -> Result<(Vec<u8>, u32, u32), String> {
    let (w, h) = img.dimensions();
    if w == 0 || h == 0 {
        return Err("Ảnh chụp rỗng".to_string());
    }
    let scale = ((max_w as f64) / (w as f64))
        .min((max_h as f64) / (h as f64))
        .min(1.0);
    let (nw, nh) = if scale < 1.0 {
        (
            ((w as f64) * scale).round().max(1.0) as u32,
            ((h as f64) * scale).round().max(1.0) as u32,
        )
    } else {
        (w, h)
    };

    let resized;
    let source = if (nw, nh) != (w, h) {
        resized = image::imageops::resize(img, nw, nh, FilterType::Triangle);
        &resized
    } else {
        img
    };

    let rgb = image::RgbImage::from_fn(nw, nh, |x, y| {
        let p = source.get_pixel(x, y);
        image::Rgb([p[0], p[1], p[2]])
    });

    let mut out = Vec::with_capacity((nw as usize) * (nh as usize) / 2);
    let mut encoder = JpegEncoder::new_with_quality(&mut out, quality);
    encoder
        .encode(rgb.as_raw(), nw, nh, ExtendedColorType::Rgb8)
        .map_err(|e| format!("Không nén được ảnh JPEG: {e}"))?;
    Ok((out, nw, nh))
}

fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    let mut chunks = input.chunks_exact(3);
    for chunk in &mut chunks {
        let n = ((chunk[0] as u32) << 16) | ((chunk[1] as u32) << 8) | (chunk[2] as u32);
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(TABLE[((n >> 6) & 63) as usize] as char);
        out.push(TABLE[(n & 63) as usize] as char);
    }
    let rem = chunks.remainder();
    if rem.len() == 1 {
        let n = (rem[0] as u32) << 16;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push('=');
        out.push('=');
    } else if rem.len() == 2 {
        let n = ((rem[0] as u32) << 16) | ((rem[1] as u32) << 8);
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(TABLE[((n >> 6) & 63) as usize] as char);
        out.push('=');
    }
    out
}

pub fn jpeg_data_url(bytes: &[u8]) -> String {
    format!("data:image/jpeg;base64,{}", base64_encode(bytes))
}

/// Low/medium-size JPEG data URL used as the background of the region-selection overlay.
/// The full-resolution RGBA frame stays in memory so the final crop is always pixel-sharp.
pub fn encode_preview_data_url(frame: &CapturedFrame) -> Result<String, String> {
    let img = RgbaImage::from_raw(frame.width, frame.height, frame.pixels.clone())
        .ok_or_else(|| "Không dựng được bộ đệm ảnh xem trước".to_string())?;
    let (bytes, _, _) = encode_jpeg_resized(&img, MAX_IMAGE_WIDTH, MAX_IMAGE_HEIGHT, 78)?;
    Ok(jpeg_data_url(&bytes))
}

/// Crops the stored full frame to the selected rectangle (original pixel coordinates),
/// compresses to 720p JPEG q80, and optionally persists it under Pictures.
pub fn commit_crop(
    frame: CapturedFrame,
    x: u32,
    y: u32,
    width: u32,
    height: u32,
    save_local: bool,
) -> Result<(String, Option<String>, u32, u32), String> {
    let x = x.min(frame.width.saturating_sub(1));
    let y = y.min(frame.height.saturating_sub(1));
    let width = width.max(1).min(frame.width - x);
    let height = height.max(1).min(frame.height - y);

    let img = RgbaImage::from_raw(frame.width, frame.height, frame.pixels)
        .ok_or_else(|| "Không dựng được bộ đệm ảnh chụp màn hình".to_string())?;
    let cropped = image::imageops::crop_imm(&img, x, y, width, height).to_image();
    let (bytes, out_w, out_h) =
        encode_jpeg_resized(&cropped, MAX_IMAGE_WIDTH, MAX_IMAGE_HEIGHT, JPEG_QUALITY)?;

    let mut saved_path = None;
    if save_local {
        match save_screenshot_jpeg(&bytes) {
            Ok(path) => saved_path = Some(path.to_string_lossy().into_owned()),
            Err(e) => eprintln!("[screenshot] Không lưu được ảnh cục bộ: {e}"),
        }
    }

    Ok((jpeg_data_url(&bytes), saved_path, out_w, out_h))
}

pub fn screenshots_dir() -> PathBuf {
    if let Some(profile) = std::env::var_os("USERPROFILE") {
        PathBuf::from(profile)
            .join("Pictures")
            .join("Sparkle")
            .join("Screenshots")
    } else {
        crate::data::config::data_dir().join("screenshots")
    }
}

fn save_screenshot_jpeg(bytes: &[u8]) -> Result<PathBuf, String> {
    let dir = screenshots_dir();
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Không tạo được thư mục {}: {e}", dir.display()))?;
    let stamp = win32::local_timestamp_compact();
    let mut path = dir.join(format!("{SCREENSHOT_PREFIX}{stamp}.jpg"));
    let mut suffix = 1u32;
    while path.exists() {
        path = dir.join(format!("{SCREENSHOT_PREFIX}{stamp}_{suffix}.jpg"));
        suffix += 1;
    }
    std::fs::write(&path, bytes)
        .map_err(|e| format!("Không ghi được ảnh {}: {e}", path.display()))?;
    prune_old_screenshots(&dir);
    Ok(path)
}

/// Prunes only files created by Sparkle older than the retention window (mirrors N.E.K.O janitor).
fn prune_old_screenshots(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let Some(cutoff) = SystemTime::now().checked_sub(Duration::from_secs(RETENTION_DAYS * 86400))
    else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !name.starts_with(SCREENSHOT_PREFIX) || !name.to_ascii_lowercase().ends_with(".jpg") {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        let Ok(modified) = meta.modified() else { continue };
        if modified < cutoff {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}
