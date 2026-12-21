//! 100% Pure-Rust VieNeu-TTS v3 Turbo ONNX Engine (48 kHz studio Vietnamese, Mai Anh + 25 voices).
//! - Zero Python, zero PyTorch, zero `tokenizers` C++ dep!
//! - Zero-copy ORT `DynValue` KV-cache handoff across 12-layer Qwen3 backbone + acoustic decoder + MOSS 48 kHz codec.

use crate::ai::prosody::{
    apply_final_limiter, apply_segment_dynamics, parse_prosody_script,
    pitch_shift_preserve_duration, wsola_time_stretch, SpeechSegment,
};
use crate::voice::vi_g2p::vietnamese_text_to_vieneu_phonemes;
use std::path::PathBuf;
use half::f16;
use ort::environment::Environment;
use ort::session::builder::{GraphOptimizationLevel, PrepackedWeights};
use ort::session::{Session, SessionInputValue};
use ort::value::{DynValue, Tensor};
use std::collections::{HashMap, VecDeque};
use std::fs::File;
use std::io::{BufReader, Read};
use std::path::Path;
use std::sync::Mutex;

const N_VQ: usize = 16;
const HIDDEN: usize = 768;
const NUM_LAYERS: usize = 12;
const NH_LOC: usize = 8;
const HD_LOC: usize = 96;
const AUDIO_VOCAB: usize = 1024;
const SAMPLE_RATE: u32 = 48_000;
const REP_WINDOW: usize = 64;

// Token IDs from VieNeu-TTS-v3-Turbo config.json
const TPS_ID: usize = 3;
const TPE_ID: usize = 4;
const SGS_ID: usize = 5;
const EOS_SPEECH_ID: usize = 6;
const REF_SLOT_ID: usize = 7;
const DEFAULT_STYLE_ID: usize = 16;
const UNK_ID: usize = 43;

struct ByteLevelBpeTokenizer {
    byte_to_char: [char; 256],
    vocab: HashMap<String, usize>,
    merges: HashMap<(String, String), usize>,
    special_tokens: Vec<(String, usize)>,
}

impl ByteLevelBpeTokenizer {
    fn from_json_file(path: &Path) -> Result<Self, String> {
        let raw = std::fs::read_to_string(path)
            .map_err(|e| format!("Không đọc được tokenizer.json: {e}"))?;
        let val: serde_json::Value =
            serde_json::from_str(&raw).map_err(|e| format!("tokenizer.json lỗi JSON: {e}"))?;

        let mut vocab = HashMap::new();
        if let Some(obj) = val
            .get("model")
            .and_then(|m| m.get("vocab"))
            .and_then(|v| v.as_object())
        {
            for (k, id_val) in obj {
                if let Some(id) = id_val.as_u64() {
                    vocab.insert(k.clone(), id as usize);
                }
            }
        }

        let mut merges = HashMap::new();
        if let Some(arr) = val
            .get("model")
            .and_then(|m| m.get("merges"))
            .and_then(|v| v.as_array())
        {
            for (rank, item) in arr.iter().enumerate() {
                if let Some(pair) = item.as_array() {
                    if pair.len() == 2 {
                        if let (Some(a), Some(b)) = (pair[0].as_str(), pair[1].as_str()) {
                            merges.insert((a.to_string(), b.to_string()), rank);
                        }
                    }
                } else if let Some(s) = item.as_str() {
                    if let Some((a, b)) = s.split_once(' ') {
                        merges.insert((a.to_string(), b.to_string()), rank);
                    }
                }
            }
        }

        let mut special_tokens = Vec::new();
        if let Some(arr) = val.get("added_tokens").and_then(|v| v.as_array()) {
            for item in arr {
                if let (Some(content), Some(id)) = (
                    item.get("content").and_then(|c| c.as_str()),
                    item.get("id").and_then(|i| i.as_u64()),
                ) {
                    if content.starts_with("<|") {
                        special_tokens.push((content.to_string(), id as usize));
                        vocab.insert(content.to_string(), id as usize);
                    }
                }
            }
        }
        // Sort longest special token first
        special_tokens.sort_by(|a, b| b.0.len().cmp(&a.0.len()));

        Ok(Self {
            byte_to_char: build_gpt2_byte_to_unicode(),
            vocab,
            merges,
            special_tokens,
        })
    }

    fn encode(&self, text: &str) -> Vec<usize> {
        let mut out = Vec::with_capacity(text.len());
        let mut rest = text;

        while !rest.is_empty() {
            // Find earliest special token `<|...|>`
            let mut earliest: Option<(usize, &str, usize)> = None;
            for (tok_str, tok_id) in &self.special_tokens {
                if let Some(pos) = rest.find(tok_str.as_str()) {
                    if earliest.map(|e| pos < e.0).unwrap_or(true) {
                        earliest = Some((pos, tok_str.as_str(), *tok_id));
                    }
                }
            }

            if let Some((pos, tok_str, tok_id)) = earliest {
                if pos > 0 {
                    self.encode_ordinary(&rest[..pos], &mut out);
                }
                out.push(tok_id);
                rest = &rest[pos + tok_str.len()..];
            } else {
                self.encode_ordinary(rest, &mut out);
                break;
            }
        }
        out
    }

    fn encode_ordinary(&self, span: &str, out: &mut Vec<usize>) {
        for piece in gpt2_pretokenize(span) {
            // Map raw UTF-8 bytes to GPT-2 ByteLevel chars
            let mut word: Vec<String> = piece
                .as_bytes()
                .iter()
                .map(|&b| self.byte_to_char[b as usize].to_string())
                .collect();

            while word.len() >= 2 {
                let mut best_pair: Option<(usize, usize)> = None; // (rank, index)
                for i in 0..word.len() - 1 {
                    if let Some(&rank) = self.merges.get(&(word[i].clone(), word[i + 1].clone())) {
                        if best_pair.map(|bp| rank < bp.0).unwrap_or(true) {
                            best_pair = Some((rank, i));
                        }
                    }
                }
                let Some((_, idx)) = best_pair else {
                    break;
                };
                let merged = format!("{}{}", word[idx], word[idx + 1]);
                word[idx] = merged;
                word.remove(idx + 1);
            }

            for sym in word {
                let id = self.vocab.get(&sym).copied().unwrap_or(UNK_ID);
                out.push(id);
            }
        }
    }
}

fn build_gpt2_byte_to_unicode() -> [char; 256] {
    let mut table = ['\0'; 256];
    let mut used = [false; 256];
    for b in (b'!'..=b'~')
        .chain(0xA1u8..=0xACu8)
        .chain(0xAEu8..=0xFFu8)
    {
        table[b as usize] = b as char;
        used[b as usize] = true;
    }
    let mut n = 0u32;
    for b in 0..256usize {
        if !used[b] {
            table[b] = char::from_u32(256 + n).unwrap();
            n += 1;
        }
    }
    table
}

/// Standard GPT-2 pre-tokenizer matching HuggingFace `ByteLevel` + `Split` regex on IPA text:
/// `[^\\r\\n\\p{L}\\p{N}]?\\p{L}+|\\p{N}| ?[^\\s\\p{L}\\p{N}]+|\\s+`
fn gpt2_pretokenize(text: &str) -> Vec<&str> {
    let mut pieces = Vec::new();
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let n = chars.len();
    let mut i = 0;

    let end_byte = |idx: usize| -> usize {
        if idx < n {
            chars[idx].0
        } else {
            text.len()
        }
    };

    while i < n {
        let ch = chars[i].1;
        // Single space followed by letter or non-whitespace punctuation attaches to it!
        if ch == ' ' && i + 1 < n {
            let next = chars[i + 1].1;
            if next.is_alphabetic() {
                let start = chars[i].0;
                i += 2;
                while i < n && chars[i].1.is_alphabetic() {
                    i += 1;
                }
                pieces.push(&text[start..end_byte(i)]);
                continue;
            } else if !next.is_whitespace() && !next.is_numeric() {
                let start = chars[i].0;
                i += 2;
                while i < n
                    && !chars[i].1.is_whitespace()
                    && !chars[i].1.is_alphabetic()
                    && !chars[i].1.is_numeric()
                {
                    i += 1;
                }
                pieces.push(&text[start..end_byte(i)]);
                continue;
            }
        }

        if ch.is_alphabetic() {
            let start = chars[i].0;
            i += 1;
            while i < n && chars[i].1.is_alphabetic() {
                i += 1;
            }
            pieces.push(&text[start..end_byte(i)]);
        } else if ch.is_numeric() {
            let start = chars[i].0;
            i += 1;
            pieces.push(&text[start..end_byte(i)]);
        } else if ch.is_whitespace() {
            let start = chars[i].0;
            i += 1;
            while i < n && chars[i].1.is_whitespace() {
                i += 1;
            }
            pieces.push(&text[start..end_byte(i)]);
        } else {
            // Non-letter, non-digit, non-space prefix optionally followed by letters
            let start = chars[i].0;
            if i + 1 < n && chars[i + 1].1.is_alphabetic() {
                i += 2;
                while i < n && chars[i].1.is_alphabetic() {
                    i += 1;
                }
            } else {
                i += 1;
                while i < n
                    && !chars[i].1.is_whitespace()
                    && !chars[i].1.is_alphabetic()
                    && !chars[i].1.is_numeric()
                {
                    i += 1;
                }
            }
            pieces.push(&text[start..end_byte(i)]);
        }
    }
    pieces
}

struct Heads {
    vt: usize,
    text_emb: Box<[f32]>,  // [vt * 768] (~1.28 MB)
    audio_emb: Box<[f16]>, // [16 * 1024 * 768] compressed f16 (~25.1 MB instead of 50.3 MB!)
    xvec_w: Box<[f32]>,    // [768 * 192]
    xvec_b: Box<[f32]>,    // [768]
    xvec_ln_w: Box<[f32]>, // [768]
    xvec_ln_b: Box<[f32]>, // [768]
    xvec_ln_eps: f32,
}

impl Heads {
    fn load(path: &Path) -> Result<Self, String> {
        let file = File::open(path).map_err(|e| format!("Không mở được heads.bin: {e}"))?;
        let mut r = BufReader::with_capacity(64 * 1024, file);

        let mut hdr = [0u8; 28];
        r.read_exact(&mut hdr)
            .map_err(|e| format!("heads.bin header error: {e}"))?;
        if &hdr[0..4] != b"VNHD" {
            return Err("Invalid heads.bin magic".to_string());
        }
        let vt = u32::from_le_bytes(hdr[4..8].try_into().unwrap()) as usize;
        let hidden = u32::from_le_bytes(hdr[8..12].try_into().unwrap()) as usize;
        let n_vq = u32::from_le_bytes(hdr[12..16].try_into().unwrap()) as usize;
        let va = u32::from_le_bytes(hdr[16..20].try_into().unwrap()) as usize;
        let spk_dim = u32::from_le_bytes(hdr[20..24].try_into().unwrap()) as usize;
        let xvec_ln_eps = f32::from_le_bytes(hdr[24..28].try_into().unwrap());

        if hidden != HIDDEN || n_vq != N_VQ || va != AUDIO_VOCAB {
            return Err(format!(
                "heads.bin dim mismatch: hidden={hidden}, n_vq={n_vq}, va={va}"
            ));
        }

        let read_f32s = |r: &mut BufReader<File>, count: usize| -> Result<Box<[f32]>, String> {
            let mut out = Vec::with_capacity(count);
            let mut b4 = [0u8; 4];
            for _ in 0..count {
                r.read_exact(&mut b4).map_err(|e| e.to_string())?;
                out.push(f32::from_le_bytes(b4));
            }
            Ok(out.into_boxed_slice())
        };

        let read_f16s_from_f32 = |r: &mut BufReader<File>, count: usize| -> Result<Box<[f16]>, String> {
            let mut out = Vec::with_capacity(count);
            let mut b4 = [0u8; 4];
            for _ in 0..count {
                r.read_exact(&mut b4).map_err(|e| e.to_string())?;
                out.push(f16::from_f32(f32::from_le_bytes(b4)));
            }
            Ok(out.into_boxed_slice())
        };

        let text_emb = read_f32s(&mut r, vt * hidden)?;
        let audio_emb = read_f16s_from_f32(&mut r, n_vq * va * hidden)?;
        let xvec_w = read_f32s(&mut r, hidden * spk_dim)?;
        let xvec_b = read_f32s(&mut r, hidden)?;
        let xvec_ln_w = read_f32s(&mut r, hidden)?;
        let xvec_ln_b = read_f32s(&mut r, hidden)?;

        Ok(Self {
            vt,
            text_emb,
            audio_emb,
            xvec_w,
            xvec_b,
            xvec_ln_w,
            xvec_ln_b,
            xvec_ln_eps,
        })
    }

    fn compute_speaker_anchor(&self, spk_emb: &[f32]) -> Box<[f32]> {
        let spk_dim = spk_emb.len();
        let mut v = vec![0.0f32; HIDDEN];
        for h in 0..HIDDEN {
            let row = &self.xvec_w[h * spk_dim..(h + 1) * spk_dim];
            let mut sum = self.xvec_b[h];
            for k in 0..spk_dim {
                sum += row[k] * spk_emb[k];
            }
            v[h] = sum;
        }
        let mean = v.iter().sum::<f32>() / (HIDDEN as f32);
        let var = v
            .iter()
            .map(|&x| {
                let d = x - mean;
                d * d
            })
            .sum::<f32>()
            / (HIDDEN as f32);
        let inv_std = 1.0 / (var + self.xvec_ln_eps).sqrt();
        for h in 0..HIDDEN {
            v[h] = (v[h] - mean) * inv_std * self.xvec_ln_w[h] + self.xvec_ln_b[h];
        }
        v.into_boxed_slice()
    }

    #[inline]
    fn text_row(&self, id: usize) -> &[f32] {
        let safe = id.min(self.vt - 1);
        &self.text_emb[safe * HIDDEN..(safe + 1) * HIDDEN]
    }

    #[inline]
    fn audio_row(&self, ch: usize, code: usize) -> &[f16] {
        let base = (ch * AUDIO_VOCAB + code.min(AUDIO_VOCAB - 1)) * HIDDEN;
        &self.audio_emb[base..base + HIDDEN]
    }
}

struct VoicePreset {
    anchor: Box<[f32]>,
    ref_codes: Box<[[usize; N_VQ]]>,
}

struct VieneuSessions {
    prefill: Session,
    decode_step: Session,
    acoustic: Session,
    codec_dec: Session,
}

pub struct VieneuRustEngine {
    app_root: PathBuf,
    tokenizer: ByteLevelBpeTokenizer,
    heads: Heads,
    voices: HashMap<String, VoicePreset>,
    sessions: Mutex<VieneuSessions>,
    rng_state: Mutex<u64>,
}

struct ChannelWindow {
    counts: [u16; AUDIO_VOCAB],
    order: VecDeque<u16>,
}

impl ChannelWindow {
    fn new() -> Self {
        Self {
            counts: [0u16; AUDIO_VOCAB],
            order: VecDeque::with_capacity(REP_WINDOW + 1),
        }
    }

    fn push(&mut self, code: usize) {
        if code >= AUDIO_VOCAB {
            return;
        }
        self.counts[code] = self.counts[code].saturating_add(1);
        self.order.push_back(code as u16);
        if self.order.len() > REP_WINDOW {
            if let Some(old) = self.order.pop_front() {
                let idx = old as usize;
                self.counts[idx] = self.counts[idx].saturating_sub(1);
            }
        }
    }
}

fn build_vieneu_session(
    env: &Environment,
    path: &Path,
    label: &str,
    intra: usize,
    prepacked: Option<&PrepackedWeights>,
) -> Result<Session, String> {
    if !path.exists() {
        return Err(format!("Thiếu file VieNeu ONNX ({label}): {}", path.display()));
    }
    let cpu_ep = ort::ep::CPU::default().with_arena_allocator(false).build();
    let mut builder = Session::builder(env)
        .map_err(|e| format!("VieNeu builder ({label}): {e}"))?
        .with_execution_providers([cpu_ep])
        .map_err(|e| format!("VieNeu EP ({label}): {e}"))?
        .with_optimization_level(GraphOptimizationLevel::Level3)
        .map_err(|e| format!("VieNeu opt ({label}): {e}"))?
        .with_intra_threads(intra)
        .map_err(|e| format!("VieNeu intra ({label}): {e}"))?
        .with_inter_threads(1)
        .map_err(|e| format!("VieNeu inter ({label}): {e}"))?
        .with_intra_op_spinning(false)
        .map_err(|e| format!("VieNeu spin ({label}): {e}"))?
        .with_inter_op_spinning(false)
        .map_err(|e| format!("VieNeu spin ({label}): {e}"))?
        .with_memory_pattern(false)
        .map_err(|e| format!("VieNeu mem ({label}): {e}"))?
        .with_device_allocated_initializers()
        .map_err(|e| format!("VieNeu init ({label}): {e}"))?;
    if let Some(pw) = prepacked {
        builder = builder
            .with_prepacked_weights(pw)
            .map_err(|e| format!("VieNeu prepack ({label}): {e}"))?;
    }
    builder
        .commit_from_file(path)
        .map_err(|e| format!("Không nạp được {label}: {e}"))
}

impl VieneuRustEngine {
    pub fn load(env: &Environment, app_root: &Path) -> Result<Self, String> {
        let dir = app_root.join("assets").join("vieneu_v3");
        let tokenizer = ByteLevelBpeTokenizer::from_json_file(&dir.join("tokenizer.json"))?;
        let heads = Heads::load(&dir.join("heads.bin"))?;

        // Parse all 25 voice presets (including Mai Anh)
        let voices_raw = std::fs::read_to_string(dir.join("voices.json"))
            .map_err(|e| format!("Không đọc được voices.json: {e}"))?;
        let voices_json: serde_json::Value =
            serde_json::from_str(&voices_raw).map_err(|e| format!("voices.json lỗi JSON: {e}"))?;
        let presets_obj = voices_json
            .get("presets")
            .unwrap_or(&voices_json)
            .as_object()
            .ok_or_else(|| "voices.json thiếu presets".to_string())?;

        let mut voices = HashMap::with_capacity(presets_obj.len());
        for (name, entry) in presets_obj {
            let Some(emb_arr) = entry.get("speaker_emb").and_then(|v| v.as_array()) else {
                continue;
            };
            let spk_emb: Vec<f32> = emb_arr
                .iter()
                .filter_map(|x| x.as_f64().map(|f| f as f32))
                .collect();
            if spk_emb.is_empty() {
                continue;
            }
            let anchor = heads.compute_speaker_anchor(&spk_emb);

            let mut ref_codes = Vec::new();
            if let Some(codes_arr) = entry
                .get("codes")
                .or_else(|| entry.get("ref_codes"))
                .and_then(|v| v.as_array())
            {
                for row in codes_arr {
                    if let Some(r_arr) = row.as_array() {
                        if r_arr.len() >= N_VQ {
                            let mut frame = [0usize; N_VQ];
                            for ch in 0..N_VQ {
                                frame[ch] = r_arr[ch].as_u64().unwrap_or(0) as usize;
                            }
                            ref_codes.push(frame);
                        }
                    }
                }
            }
            voices.insert(
                name.clone(),
                VoicePreset {
                    anchor,
                    ref_codes: ref_codes.into_boxed_slice(),
                },
            );
        }

        if voices.is_empty() {
            return Err("Không tìm thấy giọng nào trong voices.json".to_string());
        }

        let intra = std::thread::available_parallelism()
            .map(|n| (n.get() / 2).clamp(2, 6))
            .unwrap_or(4);

        // Share a single PrepackedWeights container between prefill & decode_step (eliminates duplicate 12-layer Qwen3 backbone!)
        let shared_backbone_pw = PrepackedWeights::new();
        let prefill = build_vieneu_session(
            env,
            &dir.join("vieneu_prefill.onnx"),
            "prefill",
            intra,
            Some(&shared_backbone_pw),
        )?;
        let decode_step = build_vieneu_session(
            env,
            &dir.join("vieneu_decode_step.onnx"),
            "decode_step",
            intra,
            Some(&shared_backbone_pw),
        )?;
        let acoustic =
            build_vieneu_session(env, &dir.join("vieneu_acoustic_cached.onnx"), "acoustic", 2, None)?;
        let codec_dec = build_vieneu_session(
            env,
            &dir.join("moss_audio_tokenizer_decode_full.onnx"),
            "moss_codec_dec",
            intra,
            None,
        )?;

        let seed = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(0x9E37_79B9_7F4A_7C15)
            | 1;

        Ok(Self {
            app_root: app_root.to_path_buf(),
            tokenizer,
            heads,
            voices,
            sessions: Mutex::new(VieneuSessions {
                prefill,
                decode_step,
                acoustic,
                codec_dec,
            }),
            rng_state: Mutex::new(seed),
        })
    }

    fn resolve_voice(&self, requested: &str) -> &VoicePreset {
        let req = requested.trim();
        if let Some(v) = self.voices.get(req) {
            return v;
        }
        // Retired Sparkle timbre presets (and empty requests) fall back to the neutral
        // Vietnamese base voice; Sparkle's identity comes from the SparkleHSRJP RVC model.
        if let Some(v) = self.voices.get("Mai Anh") {
            return v;
        }
        self.voices.values().next().unwrap()
    }

    fn load_cue_resampled(&self, cue_name: &str, target_sr: u32) -> Option<Vec<f32>> {
        let p = self
            .app_root
            .join("assets")
            .join("rvc_models")
            .join("cues")
            .join(cue_name);
        let bytes = std::fs::read(&p).ok()?;
        if bytes.len() <= 44 || &bytes[0..4] != b"RIFF" {
            return None;
        }
        let src_sr = u32::from_le_bytes(bytes[24..28].try_into().ok()?).max(8000);
        let pcm_bytes = &bytes[44..];
        let n = pcm_bytes.len() / 2;
        let mut s = Vec::with_capacity(n);
        for i in 0..n {
            let v = i16::from_le_bytes([pcm_bytes[i * 2], pcm_bytes[i * 2 + 1]]);
            s.push((v as f32) / 32768.0);
        }
        if src_sr == target_sr || s.len() < 4 {
            return Some(s);
        }
        let out_len = ((s.len() as f64) * (target_sr as f64) / (src_sr as f64)).round() as usize;
        let mut out = Vec::with_capacity(out_len);
        let step = (s.len() - 1) as f64 / (out_len.max(1) as f64);
        for i in 0..out_len {
            let pos = (i as f64) * step;
            let idx = (pos as usize).min(s.len() - 2);
            let frac = (pos - idx as f64) as f32;
            out.push(s[idx] * (1.0 - frac) + s[idx + 1] * frac);
        }
        Some(out)
    }

    fn next_rand_f32(&self) -> f32 {
        let mut s = self.rng_state.lock().unwrap();
        // xorshift64*
        let mut x = *s;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        *s = x;
        let r = x.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 40;
        (r as f32) / 16_777_216.0
    }

    fn synthesize_raw_48k_segment(
        &self,
        text: &str,
        preset: &VoicePreset,
        temperature: f32,
    ) -> Result<Vec<f32>, String> {
        let chunks = split_text_chunks(text, 175);
        if chunks.is_empty() {
            return Ok(Vec::new());
        }
        let mut out = Vec::new();
        for (idx, chunk) in chunks.iter().enumerate() {
            let phonemes = vietnamese_text_to_vieneu_phonemes(chunk);
            if phonemes.is_empty() {
                continue;
            }
            let piece = self.infer_single_chunk(&phonemes, preset, temperature)?;
            let trimmed = trim_silence_edges(&piece, SAMPLE_RATE as usize, 0.004, 30);
            if !trimmed.is_empty() {
                out.extend_from_slice(trimmed);
                if idx + 1 < chunks.len() {
                    let pause = (SAMPLE_RATE as f32 * 0.14) as usize;
                    out.resize(out.len() + pause, 0.0);
                }
            }
        }
        Ok(out)
    }

    pub fn synthesize_48k_f32(&self, script: &str, voice_name: &str) -> Result<Vec<f32>, String> {
        let segments = parse_prosody_script(script);
        if segments.is_empty() {
            return Ok(vec![0.0f32; 4800]);
        }

        let mut full_audio = Vec::new();
        for (idx, seg) in segments.iter().enumerate() {
            if let Some(cue) = seg.cue_file {
                if let Some(cue_pcm) = self.load_cue_resampled(cue, SAMPLE_RATE) {
                    full_audio.extend_from_slice(&cue_pcm);
                    if idx + 1 < segments.len() && seg.pause_after_ms > 0 {
                        let pause_samples = ((SAMPLE_RATE as usize) * (seg.pause_after_ms as usize)) / 1000;
                        full_audio.resize(full_audio.len() + pause_samples, 0.0);
                    }
                }
                continue;
            }
            let preset = self.resolve_voice(voice_name);
            let raw = self.synthesize_raw_48k_segment(&seg.text, preset, seg.temperature)?;
            if raw.is_empty() {
                continue;
            }
            let stretched = wsola_time_stretch(&raw, SAMPLE_RATE, seg.rate);
            let mut pitched = pitch_shift_preserve_duration(&stretched, SAMPLE_RATE, seg.pitch_st);
            apply_segment_dynamics(&mut pitched, SAMPLE_RATE, seg.gain, seg.style);
            full_audio.extend_from_slice(&pitched);

            if idx + 1 < segments.len() && seg.pause_after_ms > 0 {
                let pause_samples = ((SAMPLE_RATE as usize) * (seg.pause_after_ms as usize)) / 1000;
                full_audio.resize(full_audio.len() + pause_samples, 0.0);
            }
        }

        if full_audio.is_empty() {
            return Ok(vec![0.0f32; 4800]);
        }
        apply_final_limiter(&mut full_audio);
        Ok(full_audio)
    }

    pub fn synthesize_48k_wav(&self, script: &str, voice_name: &str) -> Result<Vec<u8>, String> {
        let samples = self.synthesize_48k_f32(script, voice_name)?;
        Ok(encode_pcm16_wav(&samples, SAMPLE_RATE))
    }

    /// Synthesizes each prosody segment in Mai Anh / Sparkle JP 48 kHz, decimates 3:1 to 16 kHz, and applies
    /// pitch-preserving WSOLA time-stretch BEFORE Sparkle RVC so the neural vocoder renders crisp harmonics!
    pub fn synthesize_16k_segments(
        &self,
        script: &str,
        voice_name: &str,
    ) -> Result<Vec<(Vec<f32>, SpeechSegment)>, String> {
        let segments = parse_prosody_script(script);
        let mut results = Vec::with_capacity(segments.len());

        for seg in segments {
            if seg.cue_file.is_some() {
                results.push((Vec::new(), seg));
                continue;
            }
            let preset = self.resolve_voice(voice_name);
            let s48 = self.synthesize_raw_48k_segment(&seg.text, preset, seg.temperature)?;
            if s48.len() < 480 {
                continue;
            }
            let out_len = s48.len() / 3;
            let mut s16 = Vec::with_capacity(out_len);
            for i in 0..out_len {
                let b = i * 3;
                let prev = if b > 0 { s48[b - 1] } else { s48[b] };
                let v = 0.2 * prev + 0.35 * s48[b] + 0.30 * s48[b + 1] + 0.15 * s48[b + 2];
                s16.push(v);
            }
            let s16_paced = wsola_time_stretch(&s16, 16_000, seg.rate);
            results.push((s16_paced, seg));
        }
        Ok(results)
    }

    fn infer_single_chunk(
        &self,
        phonemes: &str,
        preset: &VoicePreset,
        temperature: f32,
    ) -> Result<Vec<f32>, String> {
        let phone_ids = self.tokenizer.encode(phonemes);
        if phone_ids.is_empty() {
            return Ok(Vec::new());
        }
        let max_new_frames = compute_max_expected_frames(phonemes).min(300);

        // Build prompt_embeds [1, T_prompt, 768] directly in one contiguous buffer
        let t_text = 2 + phone_ids.len() + 1;
        let t_ref = preset.ref_codes.len();
        let t_prompt = t_text + t_ref;
        let mut prompt_embeds = vec![0.0f32; t_prompt * HIDDEN];

        let mut write_text_row = |row_idx: usize, tok_id: usize| {
            let dst = &mut prompt_embeds[row_idx * HIDDEN..(row_idx + 1) * HIDDEN];
            let te = self.heads.text_row(tok_id);
            for h in 0..HIDDEN {
                dst[h] = te[h] + preset.anchor[h];
            }
        };

        write_text_row(0, DEFAULT_STYLE_ID);
        write_text_row(1, TPS_ID);
        for (i, &pid) in phone_ids.iter().enumerate() {
            write_text_row(2 + i, pid);
        }
        write_text_row(2 + phone_ids.len(), TPE_ID);

        let ref_te = self.heads.text_row(REF_SLOT_ID);
        for (r_idx, codes) in preset.ref_codes.iter().enumerate() {
            let row_idx = t_text + r_idx;
            let dst = &mut prompt_embeds[row_idx * HIDDEN..(row_idx + 1) * HIDDEN];
            for h in 0..HIDDEN {
                dst[h] = ref_te[h] + preset.anchor[h];
            }
            for ch in 0..N_VQ {
                let ae = self.heads.audio_row(ch, codes[ch]);
                for h in 0..HIDDEN {
                    dst[h] += ae[h].to_f32();
                }
            }
        }

        let mut sess = self
            .sessions
            .lock()
            .map_err(|_| "VieNeu session lock poisoned".to_string())?;

        // 1. Backbone Prefill -> extract last hidden state `h` + zero-copy ORT DynValue KV caches!
        let t_pre_in = Tensor::from_array(([1usize, t_prompt, HIDDEN], prompt_embeds))
            .map_err(|e| format!("Prefill tensor error: {e}"))?;

        let (mut h, mut kv_cache) = {
            let mut pre_out = sess
                .prefill
                .run(ort::inputs!["inputs_embeds" => t_pre_in])
                .map_err(|e| format!("Prefill run error: {e}"))?;

            let h_vec = {
                let (_, h_data) = pre_out["hidden"]
                    .try_extract_tensor::<f32>()
                    .map_err(|e| format!("Prefill hidden extract: {e}"))?;
                h_data[(t_prompt - 1) * HIDDEN..t_prompt * HIDDEN].to_vec()
            };

            let mut kv: Vec<DynValue> = Vec::with_capacity(NUM_LAYERS * 2);
            for i in 0..NUM_LAYERS {
                let k = pre_out
                    .remove(format!("present_k_{i}"))
                    .ok_or_else(|| format!("Missing present_k_{i}"))?;
                kv.push(k);
            }
            for i in 0..NUM_LAYERS {
                let v = pre_out
                    .remove(format!("present_v_{i}"))
                    .ok_or_else(|| format!("Missing present_v_{i}"))?;
                kv.push(v);
            }
            (h_vec, kv)
        };

        // 2. Autoregressive Frame Generation Loop
        let mut rep_hist: Vec<ChannelWindow> = (0..N_VQ).map(|_| ChannelWindow::new()).collect();
        let mut frames: Vec<i32> = Vec::with_capacity(max_new_frames * N_VQ);
        let sgs_te = self.heads.text_row(SGS_ID);

        for t in 0..max_new_frames {
            let (codes, eos) = self.run_acoustic_frame(&mut sess.acoustic, &h, &mut rep_hist, temperature)?;
            for &c in &codes {
                frames.push(c as i32);
            }
            if eos {
                break;
            }

            // Build 1-step backbone input embedding: text_emb[sgs] + sum(audio_emb[ch][code]) + anchor
            let mut step_emb = vec![0.0f32; HIDDEN];
            for d in 0..HIDDEN {
                step_emb[d] = sgs_te[d] + preset.anchor[d];
            }
            for ch in 0..N_VQ {
                let ae = self.heads.audio_row(ch, codes[ch]);
                for d in 0..HIDDEN {
                    step_emb[d] += ae[d].to_f32();
                }
            }

            let t_se = Tensor::from_array(([1usize, 1usize, HIDDEN], step_emb))
                .map_err(|e| format!("Decode emb tensor: {e}"))?;
            let t_pos = Tensor::from_array(([1usize, 1usize], vec![(t_prompt + t) as i64]))
                .map_err(|e| format!("Decode pos tensor: {e}"))?;

            // Positional ValueSlice in exact graph input order: [inputs_embeds, position_ids, past_k_0..11, past_v_0..11]
            let mut step_inputs: Vec<SessionInputValue<'_>> = Vec::with_capacity(2 + NUM_LAYERS * 2);
            step_inputs.push(SessionInputValue::from(t_se));
            step_inputs.push(SessionInputValue::from(t_pos));
            for kv_val in &kv_cache {
                step_inputs.push(SessionInputValue::from(kv_val));
            }

            let (next_h, next_kv) = {
                let mut dec_out = sess
                    .decode_step
                    .run(step_inputs.as_slice())
                    .map_err(|e| format!("Decode step run error: {e}"))?;

                let nh = {
                    let (_, hd) = dec_out["hidden"]
                        .try_extract_tensor::<f32>()
                        .map_err(|e| format!("Decode hidden extract: {e}"))?;
                    hd[0..HIDDEN].to_vec()
                };

                let mut nkv: Vec<DynValue> = Vec::with_capacity(NUM_LAYERS * 2);
                for i in 0..NUM_LAYERS {
                    nkv.push(
                        dec_out
                            .remove(format!("present_k_{i}"))
                            .ok_or_else(|| format!("Missing dec present_k_{i}"))?,
                    );
                }
                for i in 0..NUM_LAYERS {
                    nkv.push(
                        dec_out
                            .remove(format!("present_v_{i}"))
                            .ok_or_else(|| format!("Missing dec present_v_{i}"))?,
                    );
                }
                (nh, nkv)
            };

            h = next_h;
            kv_cache = next_kv;
        }
        drop(kv_cache);

        let num_frames = frames.len() / N_VQ;
        if num_frames == 0 {
            return Ok(Vec::new());
        }

        // 3. MOSS 48 kHz Audio Codec Decode
        let t_codes = Tensor::from_array(([1usize, num_frames, N_VQ], frames))
            .map_err(|e| format!("Codec codes tensor: {e}"))?;
        let t_lens = Tensor::from_array(([1usize], vec![num_frames as i32]))
            .map_err(|e| format!("Codec len tensor: {e}"))?;

        let codec_out = sess
            .codec_dec
            .run(ort::inputs![
                "audio_codes" => t_codes,
                "audio_code_lengths" => t_lens
            ])
            .map_err(|e| format!("MOSS codec run error: {e}"))?;

        let (a_shape, a_data) = codec_out["audio"]
            .try_extract_tensor::<f32>()
            .map_err(|e| format!("MOSS audio extract: {e}"))?;
        let (_, l_data) = codec_out["audio_lengths"]
            .try_extract_tensor::<i32>()
            .map_err(|e| format!("MOSS audio_lengths extract: {e}"))?;

        let channels = (a_shape.get(1).copied().unwrap_or(1) as usize).max(1);
        let stride = a_shape.get(2).copied().unwrap_or(0) as usize;
        let valid_samples = (l_data.first().copied().unwrap_or(stride as i32).max(0) as usize).min(stride);

        let mut mono = vec![0.0f32; valid_samples];
        if channels == 1 {
            mono.copy_from_slice(&a_data[..valid_samples]);
        } else {
            let inv_c = 1.0 / (channels as f32);
            for ch in 0..channels {
                let ch_slice = &a_data[ch * stride..ch * stride + valid_samples];
                for s in 0..valid_samples {
                    mono[s] += ch_slice[s] * inv_c;
                }
            }
        }
        Ok(mono)
    }

    fn run_acoustic_frame(
        &self,
        ac_sess: &mut Session,
        h: &[f32],
        rep_hist: &mut [ChannelWindow],
        temperature: f32,
    ) -> Result<([usize; N_VQ], bool), String> {
        let mut codes = [0usize; N_VQ];

        // Step 0: [cond = h, txt = text_emb[sgs]] -> [1, 2, 768]
        let mut tok0 = Vec::with_capacity(2 * HIDDEN);
        tok0.extend_from_slice(h);
        tok0.extend_from_slice(self.heads.text_row(SGS_ID));

        let t_tok0 = Tensor::from_array(([1usize, 2usize, HIDDEN], tok0))
            .map_err(|e| format!("Acoustic tok0: {e}"))?;
        let t_pos0 = Tensor::from_array(([1usize, 2usize], vec![0i64, 1i64]))
            .map_err(|e| format!("Acoustic pos0: {e}"))?;
        let empty_k = Tensor::from_array(([1usize, NH_LOC, 0usize, HD_LOC], Vec::<f32>::new()))
            .map_err(|e| format!("Acoustic empty_k: {e}"))?;
        let empty_v = Tensor::from_array(([1usize, NH_LOC, 0usize, HD_LOC], Vec::<f32>::new()))
            .map_err(|e| format!("Acoustic empty_v: {e}"))?;

        let (slot0, slot1, mut pk, mut pv) = {
            let mut out0 = ac_sess
                .run(ort::inputs![
                    "token_emb" => t_tok0,
                    "position_ids" => t_pos0,
                    "past_k_0" => empty_k,
                    "past_v_0" => empty_v
                ])
                .map_err(|e| format!("Acoustic step 0 run: {e}"))?;

            let (s0, s1) = {
                let (_, hd) = out0["hidden"]
                    .try_extract_tensor::<f32>()
                    .map_err(|e| format!("Acoustic hidden0: {e}"))?;
                (hd[0..HIDDEN].to_vec(), hd[HIDDEN..2 * HIDDEN].to_vec())
            };
            let k = out0.remove("present_k_0").ok_or("Missing ac present_k_0")?;
            let v = out0.remove("present_v_0").ok_or("Missing ac present_v_0")?;
            (s0, s1, k, v)
        };

        // Check EOS from slot0 @ text_emb.T
        let mut best_text_id = 0usize;
        let mut best_text_logit = f32::NEG_INFINITY;
        for tid in 0..self.heads.vt {
            let row = self.heads.text_row(tid);
            let mut dot = 0.0f32;
            for d in 0..HIDDEN {
                dot += slot0[d] * row[d];
            }
            if dot > best_text_logit {
                best_text_logit = dot;
                best_text_id = tid;
            }
        }
        let eos = best_text_id == EOS_SPEECH_ID;

        codes[0] = self.sample_codebook(0, &slot1, &mut rep_hist[0], temperature);

        // Steps ch = 1..16
        for ch in 1..N_VQ {
            let emb_prev: Vec<f32> = self
                .heads
                .audio_row(ch - 1, codes[ch - 1])
                .iter()
                .map(|x| x.to_f32())
                .collect();
            let t_tok = Tensor::from_array(([1usize, 1usize, HIDDEN], emb_prev))
                .map_err(|e| format!("Acoustic tok {ch}: {e}"))?;
            let t_pos = Tensor::from_array(([1usize, 1usize], vec![(ch + 1) as i64]))
                .map_err(|e| format!("Acoustic pos {ch}: {e}"))?;

            let inputs = [
                SessionInputValue::from(t_tok),
                SessionInputValue::from(t_pos),
                SessionInputValue::from(&pk),
                SessionInputValue::from(&pv),
            ];
            let (vec_ch, next_pk, next_pv) = {
                let mut out_c = ac_sess
                    .run(inputs.as_slice())
                    .map_err(|e| format!("Acoustic step {ch} run: {e}"))?;
                let vc = {
                    let (_, hd) = out_c["hidden"]
                        .try_extract_tensor::<f32>()
                        .map_err(|e| format!("Acoustic hidden {ch}: {e}"))?;
                    hd[0..HIDDEN].to_vec()
                };
                let nk = out_c.remove("present_k_0").ok_or("Missing ac present_k_0")?;
                let nv = out_c.remove("present_v_0").ok_or("Missing ac present_v_0")?;
                (vc, nk, nv)
            };
            pk = next_pk;
            pv = next_pv;
            codes[ch] = self.sample_codebook(ch, &vec_ch, &mut rep_hist[ch], temperature);
        }

        Ok((codes, eos))
    }

    fn sample_codebook(
        &self,
        ch: usize,
        hidden_vec: &[f32],
        hist: &mut ChannelWindow,
        temperature: f32,
    ) -> usize {
        let inv_temp = 1.0 / temperature.clamp(0.55, 1.15);
        const TOP_K: usize = 25;
        const TOP_P: f32 = 0.95;
        const REP_PEN: f32 = 1.2;

        let mut logits = [0.0f32; AUDIO_VOCAB];
        let ch_base = ch * AUDIO_VOCAB * HIDDEN;
        for v in 0..AUDIO_VOCAB {
            let row = &self.heads.audio_emb[ch_base + v * HIDDEN..ch_base + (v + 1) * HIDDEN];
            let mut dot = 0.0f32;
            for d in 0..HIDDEN {
                dot += hidden_vec[d] * row[d].to_f32();
            }
            if hist.counts[v] > 0 {
                dot = if dot < 0.0 { dot * REP_PEN } else { dot / REP_PEN };
            }
            logits[v] = dot * inv_temp;
        }

        // Fast top-25 selection without sorting all 1024 entries
        let mut cands: [(f32, usize); AUDIO_VOCAB] = std::array::from_fn(|i| (logits[i], i));
        cands.select_nth_unstable_by(TOP_K, |a, b| b.0.total_cmp(&a.0));
        let top = &mut cands[..TOP_K];
        top.sort_unstable_by(|a, b| b.0.total_cmp(&a.0));

        let max_l = top[0].0;
        let mut probs = [0.0f32; TOP_K];
        let mut sum = 0.0f32;
        for (i, &(l, _)) in top.iter().enumerate() {
            let p = (l - max_l).exp();
            probs[i] = p;
            sum += p;
        }
        let inv_sum = 1.0 / sum.max(1e-12);
        for p in &mut probs {
            *p *= inv_sum;
        }

        // Nucleus top-p filtering inside top-k
        let mut cum = 0.0f32;
        let mut kept_sum = 0.0f32;
        for p in &mut probs {
            let keep = (cum) < TOP_P;
            cum += *p;
            if keep {
                kept_sum += *p;
            } else {
                *p = 0.0;
            }
        }

        let r = self.next_rand_f32() * kept_sum.max(1e-12);
        let mut acc = 0.0f32;
        let mut chosen = top[0].1;
        for (i, &p) in probs.iter().enumerate() {
            if p <= 0.0 {
                continue;
            }
            acc += p;
            if r <= acc {
                chosen = top[i].1;
                break;
            }
        }

        hist.push(chosen);
        chosen
    }
}

fn compute_max_expected_frames(phonemes: &str) -> usize {
    let eff_len = phonemes.chars().count();
    let mut cap = 24 + (2 * eff_len);
    if !phonemes.contains("<|emotion_") {
        let syl = phonemes.split_whitespace().count().max(1);
        if syl <= 4 && eff_len <= 12 * syl {
            cap = cap.min(13 + 5 * (syl - 1));
        }
    }
    cap
}

fn split_text_chunks(text: &str, max_chars: usize) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    for part in text.split_inclusive(['.', '!', '?', ';', '\n']) {
        let trimmed = part.trim();
        if trimmed.is_empty() {
            continue;
        }
        if cur.chars().count() + trimmed.chars().count() + 1 > max_chars && !cur.is_empty() {
            out.push(cur.trim().to_string());
            cur.clear();
        }
        if trimmed.chars().count() > max_chars {
            for sub in trimmed.split_inclusive(',') {
                let st = sub.trim();
                if st.is_empty() {
                    continue;
                }
                if cur.chars().count() + st.chars().count() + 1 > max_chars && !cur.is_empty() {
                    out.push(cur.trim().to_string());
                    cur.clear();
                }
                if !cur.is_empty() {
                    cur.push(' ');
                }
                cur.push_str(st);
            }
        } else {
            if !cur.is_empty() {
                cur.push(' ');
            }
            cur.push_str(trimmed);
        }
    }
    if !cur.trim().is_empty() {
        out.push(cur.trim().to_string());
    }
    out
}

fn trim_silence_edges(samples: &[f32], sr: usize, thresh: f32, pad_ms: usize) -> &[f32] {
    let first = samples.iter().position(|&x| x.abs() > thresh);
    let last = samples.iter().rposition(|&x| x.abs() > thresh);
    match (first, last) {
        (Some(f), Some(l)) if l >= f => {
            let pad = (sr * pad_ms) / 1000;
            let s = f.saturating_sub(pad);
            let e = (l + 1 + pad).min(samples.len());
            &samples[s..e]
        }
        _ => &samples[0..0],
    }
}

fn encode_pcm16_wav(samples: &[f32], sr: u32) -> Vec<u8> {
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
    for &s in samples {
        let v = (s.clamp(-1.0, 1.0) * 32767.0).round() as i16;
        buf.extend_from_slice(&v.to_le_bytes());
    }
    buf
}
