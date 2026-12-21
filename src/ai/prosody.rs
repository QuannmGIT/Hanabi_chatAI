//! Pure-Rust Human-Like Speech Prosody Engine:
//! - Parses DeepSeek-directed inline prosody tags (`[nhanh]`, `[chậm]`, `[to]`, `[nhỏ]`, `[thì thầm]`, `[nhấn]`, `[nghỉ:...]`)
//! - Strips prosody tags cleanly for chat UI display while keeping full delivery script for TTS
//! - Automatic natural Vietnamese clause-level prosody fallback when no explicit tags exist
//! - Pitch-preserving WSOLA (Waveform Similarity Overlap-Add) time-scale modification (fast/slow without chipmunking)
//! - Smooth volume dynamics, whisper breathiness, soft-knee limiting, and natural human pauses

use std::f32::consts::PI;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProsodyStyle {
    Normal,
    Emphasis,
    Soft,
    Whisper,
    Excited,
    Teasing,
}

#[derive(Debug, Clone)]
pub struct SpeechSegment {
    pub text: String,
    /// Speech rate multiplier: < 1.0 slower (e.g. 0.80), 1.0 normal, > 1.0 faster (e.g. 1.24)
    pub rate: f32,
    /// Linear output volume gain: whisper ~0.46, soft ~0.64, normal 1.0, loud/emphasis ~1.28
    pub gain: f32,
    /// Pitch emphasis delta in semitones: low ~ -1.4, normal 0.0, emphasis/excited ~ +1.6
    pub pitch_st: f32,
    /// Smooth upward/downward pitch glide on the final voiced syllable (e.g. +1.8 st for Sparkle's teasing `~nhé?` / `~nè~`)
    pub tail_glide_st: f32,
    /// Silence pause AFTER this segment in milliseconds
    pub pause_after_ms: u32,
    /// Sampling temperature hint for VieNeu v3 (higher = more expressive inflection)
    pub temperature: f32,
    pub style: ProsodyStyle,
    /// Optional authentic non-verbal dry studio cue WAV filename in `assets/rvc_models/cues/`
    pub cue_file: Option<&'static str>,
}

impl Default for SpeechSegment {
    fn default() -> Self {
        Self {
            text: String::new(),
            rate: 1.0,
            gain: 1.0,
            pitch_st: 0.0,
            tail_glide_st: 0.0,
            pause_after_ms: 180,
            temperature: 0.80,
            style: ProsodyStyle::Normal,
            cue_file: None,
        }
    }
}

#[derive(Debug, Clone, Copy)]
struct ProsodyState {
    rate: f32,
    gain: f32,
    pitch_st: f32,
    tail_glide_st: f32,
    temperature: f32,
    style: ProsodyStyle,
}

impl Default for ProsodyState {
    fn default() -> Self {
        Self {
            rate: 1.0,
            gain: 1.0,
            pitch_st: 0.0,
            tail_glide_st: 0.0,
            temperature: 0.80,
            style: ProsodyStyle::Normal,
        }
    }
}

/// Checks if a bracket tag (content inside `[...]`, trimmed & lowercased) is a prosody directive.
/// Preserves VieNeu emotion tags (`[cười]`, `[thở dài]`, `[hắng giọng]`) inside speech text!
fn is_prosody_tag_inner(inner_lower: &str) -> bool {
    let s = inner_lower.trim();
    if s.is_empty() {
        return false;
    }
    if s == "/" || s.starts_with('/') {
        return true;
    }
    if s.starts_with("nghỉ")
        || s.starts_with("nghi")
        || s.starts_with("ngắt")
        || s.starts_with("ngat")
        || s.starts_with("pause")
        || s.starts_with("p:")
        || s.starts_with("p=")
    {
        return true;
    }
    if s.contains('=') && (s.contains("s=") || s.contains("v=") || s.contains("p=") || s.contains("rate=") || s.contains("vol=")) {
        return true;
    }
    matches!(
        s,
        "nhanh"
            | "hơi nhanh"
            | "rất nhanh"
            | "fast"
            | "chậm"
            | "cham"
            | "hơi chậm"
            | "rất chậm"
            | "slow"
            | "to"
            | "lớn"
            | "loud"
            | "nhỏ"
            | "nho"
            | "nhẹ"
            | "soft"
            | "thì thầm"
            | "thi tham"
            | "whisper"
            | "nhấn"
            | "nhan"
            | "nhấn mạnh"
            | "emphasis"
            | "vui"
            | "hào hứng"
            | "excited"
            | "trêu"
            | "treu"
            | "trêu ghẹo"
            | "kéo dài"
            | "keo dai"
            | "nũng nịu"
            | "tease"
            | "trầm"
            | "tram"
            | "low"
            | "cao"
            | "high"
            | "bình thường"
            | "normal"
    )
}

fn parse_sparkle_cue_tag(inner_lower: &str, seed_idx: usize) -> Option<&'static str> {
    match inner_lower.trim() {
        "khúc khích" | "khuc khich" | "cười nhẹ" | "cuoi nhe" | "fufu" | "hehe" => {
            if seed_idx % 2 == 0 {
                Some("chuckle_short.wav")
            } else {
                Some("giggle_fufu.wav")
            }
        }
        "cười tinh nghịch" | "cuoi tinh nghich" | "ehehe" => Some("giggle_ehehe.wav"),
        "ahaha" | "cười lớn" | "cuoi lon" => Some("giggle_ahaha.wav"),
        "cười" | "cuoi" => {
            if seed_idx % 2 == 0 {
                Some("giggle_fufu.wav")
            } else {
                Some("giggle_ehehe.wav")
            }
        }
        _ => None,
    }
}

fn is_nonverbal_cue_inner(inner_lower: &str) -> bool {
    let s = inner_lower.trim();
    parse_sparkle_cue_tag(s, 0).is_some()
        || matches!(s, "thở dài" | "tho dai" | "hắng giọng" | "hang giong")
}

fn parse_pause_ms(inner_lower: &str) -> Option<u32> {
    let s = inner_lower.trim();
    let val = if let Some(v) = s.strip_prefix("nghỉ:") {
        v
    } else if let Some(v) = s.strip_prefix("nghỉ=") {
        v
    } else if let Some(v) = s.strip_prefix("nghi:") {
        v
    } else if let Some(v) = s.strip_prefix("ngắt:") {
        v
    } else if let Some(v) = s.strip_prefix("ngat:") {
        v
    } else if let Some(v) = s.strip_prefix("pause:") {
        v
    } else if let Some(v) = s.strip_prefix("pause=") {
        v
    } else if let Some(v) = s.strip_prefix("p:") {
        v
    } else if let Some(v) = s.strip_prefix("p=") {
        v
    } else if matches!(s, "nghỉ" | "nghi" | "ngắt" | "ngat" | "pause") {
        "vừa"
    } else {
        return None;
    };

    let v = val.trim().trim_end_matches("ms");
    if let Ok(num) = v.parse::<f32>() {
        let ms = if num > 0.0 && num <= 3.0 && val.trim().ends_with('s') && !val.trim().ends_with("ms") {
            (num * 1000.0) as u32
        } else {
            num as u32
        };
        return Some(ms.clamp(70, 1200));
    }
    if let Some(secs) = val.trim().strip_suffix('s') {
        if let Ok(sf) = secs.trim().parse::<f32>() {
            return Some(((sf * 1000.0) as u32).clamp(70, 1200));
        }
    }

    match v {
        "rất ngắn" | "tiny" => Some(120),
        "ngắn" | "ngan" | "short" => Some(210),
        "vừa" | "vua" | "medium" | "mid" => Some(410),
        "dài" | "dai" | "long" => Some(680),
        "rất dài" | "extra" => Some(920),
        _ => Some(380),
    }
}

fn apply_tag_to_state(state: &mut ProsodyState, inner_lower: &str) {
    let s = inner_lower.trim();
    if s.contains('=') {
        for part in s.split([',', ';', ' ']) {
            let p = part.trim();
            if let Some((k, v)) = p.split_once('=') {
                let k = k.trim();
                let v = v.trim();
                match k {
                    "s" | "speed" | "rate" => match v {
                        "nhanh" | "fast" => state.rate = 1.22,
                        "rất nhanh" => state.rate = 1.32,
                        "chậm" | "cham" | "slow" => state.rate = 0.82,
                        "rất chậm" => state.rate = 0.74,
                        _ => {
                            if let Ok(f) = v.parse::<f32>() {
                                state.rate = f.clamp(0.72, 1.38);
                            }
                        }
                    },
                    "v" | "vol" | "volume" => match v {
                        "to" | "lớn" | "loud" => {
                            state.gain = 1.28;
                            state.style = ProsodyStyle::Excited;
                        }
                        "nhỏ" | "nho" | "soft" => {
                            state.gain = 0.62;
                            state.style = ProsodyStyle::Soft;
                        }
                        "thì thầm" | "whisper" => {
                            state.gain = 0.48;
                            state.pitch_st = (state.pitch_st - 0.6).clamp(-2.5, 2.5);
                            state.style = ProsodyStyle::Whisper;
                        }
                        _ => {
                            if let Ok(f) = v.parse::<f32>() {
                                state.gain = f.clamp(0.38, 1.40);
                            }
                        }
                    },
                    "p" | "pitch" => match v {
                        "cao" | "high" => state.pitch_st = 1.0,
                        "trầm" | "low" => state.pitch_st = -1.0,
                        _ => {
                            if let Ok(f) = v.parse::<f32>() {
                                state.pitch_st = f.clamp(-2.5, 2.5);
                            }
                        }
                    },
                    _ => {}
                }
            }
        }
        return;
    }

    match s {
        "nhanh" | "fast" => {
            state.rate = 1.22;
            state.temperature = 0.84;
        }
        "hơi nhanh" => {
            state.rate = 1.13;
        }
        "rất nhanh" => {
            state.rate = 1.32;
            state.temperature = 0.86;
        }
        "chậm" | "cham" | "slow" => {
            state.rate = 0.83;
            state.temperature = 0.75;
        }
        "hơi chậm" => {
            state.rate = 0.90;
        }
        "rất chậm" => {
            state.rate = 0.75;
            state.temperature = 0.72;
        }
        "to" | "lớn" | "loud" => {
            state.gain = 1.32;
            state.pitch_st = (state.pitch_st + 1.35).clamp(-2.8, 2.8);
            state.temperature = 0.88;
            state.style = ProsodyStyle::Excited;
        }
        "nhỏ" | "nho" | "nhẹ" | "soft" => {
            state.gain = 0.60;
            state.pitch_st = (state.pitch_st - 0.85).clamp(-2.8, 2.8);
            state.temperature = 0.74;
            state.style = ProsodyStyle::Soft;
        }
        "thì thầm" | "thi tham" | "whisper" => {
            state.gain = 0.46;
            state.rate = state.rate.min(0.90);
            state.pitch_st = (state.pitch_st - 1.45).clamp(-2.8, 2.8);
            state.temperature = 0.70;
            state.style = ProsodyStyle::Whisper;
        }
        "nhấn" | "nhan" | "nhấn mạnh" | "emphasis" => {
            state.rate = state.rate.min(0.89);
            state.gain = state.gain.max(1.25);
            state.pitch_st = (state.pitch_st + 1.25).clamp(-2.8, 2.8);
            state.temperature = 0.86;
            state.style = ProsodyStyle::Emphasis;
        }
        "vui" | "hào hứng" | "excited" => {
            state.rate = state.rate.max(1.16);
            state.gain = state.gain.max(1.22);
            state.pitch_st = (state.pitch_st + 1.55).clamp(-2.8, 2.8);
            state.tail_glide_st = 1.4;
            state.temperature = 0.88;
            state.style = ProsodyStyle::Excited;
        }
        "trêu" | "treu" | "trêu ghẹo" | "kéo dài" | "keo dai" | "nũng nịu" | "tease" => {
            state.rate = 0.88;
            state.gain = 1.04;
            state.pitch_st = (state.pitch_st + 0.55).clamp(-2.8, 2.8);
            state.tail_glide_st = 2.1;
            state.temperature = 0.85;
            state.style = ProsodyStyle::Teasing;
        }
        "trầm" | "tram" | "low" => {
            state.pitch_st = -1.45;
            state.rate = state.rate.min(0.90);
            state.style = ProsodyStyle::Soft;
        }
        "cao" | "high" => {
            state.pitch_st = 1.55;
        }
        "bình thường" | "normal" => {
            *state = ProsodyState::default();
        }
        _ => {}
    }
}

/// Removes all inline prosody & nonverbal cue tags so the chat bubble / subtitle displays spotless Vietnamese text.
pub fn strip_prosody_for_display(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(open) = rest.find('[') {
        out.push_str(&rest[..open]);
        let after_open = &rest[open + 1..];
        if let Some(close_rel) = after_open.find(']') {
            let inner = &after_open[..close_rel];
            let lower = inner.to_lowercase();
            if is_prosody_tag_inner(&lower) || is_nonverbal_cue_inner(&lower) {
                // Keep a single space boundary if needed so adjacent words never glue together
                if !out.ends_with(' ') && !out.ends_with('\n') && !out.is_empty() {
                    out.push(' ');
                }
            } else {
                out.push('[');
                out.push_str(inner);
                out.push(']');
            }
            rest = &after_open[close_rel + 1..];
        } else {
            out.push_str(&rest[open..]);
            rest = "";
            break;
        }
    }
    out.push_str(rest);

    // Collapse repeated spaces and fix space-before-punctuation
    let mut cleaned = String::with_capacity(out.len());
    for line in out.lines() {
        let mut line_clean = String::with_capacity(line.len());
        let mut prev_space = false;
        for ch in line.trim().chars() {
            if ch.is_whitespace() {
                if !prev_space && !line_clean.is_empty() {
                    line_clean.push(' ');
                    prev_space = true;
                }
            } else {
                if matches!(ch, '.' | ',' | '!' | '?' | ';' | ':' | '…') && line_clean.ends_with(' ') {
                    line_clean.pop();
                }
                line_clean.push(ch);
                prev_space = false;
            }
        }
        if !line_clean.is_empty() {
            if !cleaned.is_empty() {
                cleaned.push('\n');
            }
            cleaned.push_str(&line_clean);
        }
    }
    cleaned
}

fn has_any_keyword(haystack: &str, needles: &[&str]) -> bool {
    needles.iter().any(|n| haystack.contains(n))
}

fn push_tag(tags: &mut Vec<&'static str>, tag: &'static str) {
    if !tags.contains(&tag) {
        tags.push(tag);
    }
}

/// Bridges the Brain+Director JSON fields (`emotion` + English `style`) into the existing
/// inline prosody tag engine. TTS then reuses all rate/pitch/gain/whisper/pause processing.
/// When nothing distinctive is requested (e.g. the neutral fallback style), plain text is
/// returned so automatic punctuation-based prosody still applies.
pub fn build_styled_speech_script(text: &str, emotion: &str, style: &str) -> String {
    let text = text.trim();
    if text.is_empty() {
        return String::new();
    }
    let e = emotion.to_lowercase();
    let s = style.to_lowercase();
    let mut tags: Vec<&'static str> = Vec::new();

    // 1) Emotion sets the base delivery.
    if has_any_keyword(
        &e,
        &[
            "teas", "playful", "mischief", "smug", "sly", "wink", "flirt", "sarcas", "trêu",
            "tinh nghịch", "nũng nịu",
        ],
    ) {
        push_tag(&mut tags, "trêu");
    } else if has_any_keyword(
        &e,
        &[
            "surpris", "shock", "amaz", "astonish", "startl", "bất ngờ", "sửng sốt", "kinh ngạc",
        ],
    ) {
        push_tag(&mut tags, "vui");
        push_tag(&mut tags, "cao");
    } else if has_any_keyword(
        &e,
        &[
            "comfort", "sooth", "reassur", "gentle", "tender", "calm", "sad", "sympath", "an ủi",
            "dịu dàng", "đồng cảm", "buồn",
        ],
    ) {
        push_tag(&mut tags, "nhỏ");
        push_tag(&mut tags, "chậm");
    } else if has_any_keyword(&e, &["whisper", "hushed", "secret", "shy", "timid", "thì thầm"]) {
        push_tag(&mut tags, "thì thầm");
    } else if has_any_keyword(
        &e,
        &[
            "excit", "happy", "joy", "cheer", "delight", "energetic", "vui", "hào hứng",
            "phấn khích",
        ],
    ) {
        push_tag(&mut tags, "vui");
    } else if has_any_keyword(
        &e,
        &["angry", "serious", "firm", "determined", "strict", "nghiêm", "giận"],
    ) {
        push_tag(&mut tags, "nhấn");
        push_tag(&mut tags, "chậm");
    }

    // 2) English style refines tone, speed, volume and emphasis.
    if has_any_keyword(&s, &["whisper", "hushed", "breathy", "thì thầm"]) {
        push_tag(&mut tags, "thì thầm");
    }
    if has_any_keyword(
        &s,
        &[
            "soft", "gentle", "tender", "soothing", "reassur", "comfort", "nhỏ", "nhẹ", "dịu",
        ],
    ) {
        push_tag(&mut tags, "nhỏ");
    }
    if has_any_keyword(&s, &["slow", "relaxed", "leisurely", "measured", "chậm", "thong thả"]) {
        push_tag(&mut tags, "chậm");
    } else if has_any_keyword(
        &s,
        &["fast", "quick", "rapid", "brisk", "energetic", "nhanh", "dồn dập"],
    ) {
        push_tag(&mut tags, "nhanh");
    }
    if has_any_keyword(&s, &["loud", "bright", "booming", "projecting"]) {
        push_tag(&mut tags, "to");
    }
    if has_any_keyword(&s, &["emphasi", "stress", "punchy", "nhấn"]) {
        push_tag(&mut tags, "nhấn");
    }
    if has_any_keyword(&s, &["teas", "playful", "sly", "smug", "sing-song", "trêu"]) {
        push_tag(&mut tags, "trêu");
    }
    if has_any_keyword(&s, &["surpris", "astonish", "shock", "bất ngờ"]) {
        push_tag(&mut tags, "vui");
        push_tag(&mut tags, "cao");
    }
    if has_any_keyword(&s, &["comfort", "sooth", "reassur", "an ủi"]) {
        push_tag(&mut tags, "nhỏ");
        push_tag(&mut tags, "chậm");
    }
    if has_any_keyword(&s, &["high pitch", "high-pitched", "squeaky"]) {
        push_tag(&mut tags, "cao");
    }

    if tags.is_empty() {
        text.to_string()
    } else {
        format!("[{}] {} [/]", tags.join("] ["), text)
    }
}

fn default_pause_for_text(text: &str) -> u32 {
    let t = text.trim();
    if t.ends_with("...") || t.ends_with('…') || t.ends_with('—') || t.ends_with(" -") {
        500
    } else if t.ends_with('!') || t.ends_with('?') {
        360
    } else if t.ends_with('.') || t.ends_with(';') {
        320
    } else if t.ends_with(',') || t.ends_with(':') {
        175
    } else {
        110
    }
}

fn infer_tail_glide_st(text: &str, base_glide: f32) -> f32 {
    if base_glide.abs() > 0.05 {
        return base_glide;
    }
    let t = text.trim();
    if t.ends_with('?') || t.ends_with("~!") || t.ends_with("?~") {
        1.85
    } else if t.ends_with('~') {
        1.55
    } else if t.ends_with('!') && t.split_whitespace().count() <= 5 {
        1.20
    } else {
        0.0
    }
}

/// Applies subtle automatic human-like prosody to untagged Vietnamese clauses (length, punctuation, phrasing).
fn split_auto_prosody(text: &str, base: ProsodyState) -> Vec<SpeechSegment> {
    let mut clauses: Vec<String> = Vec::new();
    let mut cur = String::new();
    let chars: Vec<char> = text.chars().collect();
    let mut i = 0;

    while i < chars.len() {
        let ch = chars[i];
        cur.push(ch);
        let is_ellipsis = ch == '.' && i + 2 < chars.len() && chars[i + 1] == '.' && chars[i + 2] == '.';
        if is_ellipsis {
            cur.push('.');
            cur.push('.');
            i += 3;
            let trimmed = cur.trim();
            if !trimmed.is_empty() {
                clauses.push(trimmed.to_string());
            }
            cur.clear();
            continue;
        }
        if matches!(ch, '.' | '!' | '?' | ';' | '…' | '—' | '\n') {
            let trimmed = cur.trim();
            if !trimmed.is_empty() {
                clauses.push(trimmed.to_string());
            }
            cur.clear();
        } else if ch == ',' && cur.chars().count() >= 22 {
            // Break long sentences at commas to vary rhythm like a real speaker taking short breaths
            let trimmed = cur.trim();
            if !trimmed.is_empty() {
                clauses.push(trimmed.to_string());
            }
            cur.clear();
        }
        i += 1;
    }
    let rem = cur.trim();
    if !rem.is_empty() {
        clauses.push(rem.to_string());
    }

    let mut out = Vec::with_capacity(clauses.len());
    for (idx, cl) in clauses.into_iter().enumerate() {
        let mut st = base;
        let word_count = cl.split_whitespace().count();
        let pause_ms = default_pause_for_text(&cl);

        // Only apply gentle heuristic nudges when caller didn't override from default
        let is_default = (base.rate - 1.0).abs() < 0.02
            && (base.gain - 1.0).abs() < 0.02
            && base.pitch_st.abs() < 0.05
            && base.style == ProsodyStyle::Normal;

        if is_default {
            if cl.ends_with("...") || cl.ends_with('…') {
                st.rate = 0.91;
                st.gain = 0.86;
                st.pitch_st = -0.35;
                st.style = ProsodyStyle::Soft;
            } else if cl.ends_with('!') {
                st.rate = if word_count <= 4 { 1.12 } else { 1.05 };
                st.gain = 1.12;
                st.pitch_st = 0.50;
                st.temperature = 0.85;
                st.style = ProsodyStyle::Excited;
            } else if cl.ends_with('?') {
                st.rate = 1.04;
                st.gain = 1.05;
                st.pitch_st = 0.45;
                st.temperature = 0.84;
            } else if (cl.starts_with('(') && cl.ends_with(')'))
                || cl.to_lowercase().contains("nói nhỏ")
                || cl.to_lowercase().contains("bí mật")
            {
                st.rate = 0.92;
                st.gain = 0.68;
                st.pitch_st = -0.45;
                st.style = ProsodyStyle::Soft;
            } else if word_count <= 3 && idx == 0 {
                // Short playful opener ("Hì hì,", "Ơ kìa,", "Nè,")
                st.rate = 1.12;
                st.pitch_st = 0.35;
            } else if word_count >= 14 {
                // Longer narrative clause flows slightly brisker
                st.rate = 1.06;
            }
        }

        let tail_glide = infer_tail_glide_st(&cl, st.tail_glide_st);
        out.push(SpeechSegment {
            text: cl,
            rate: st.rate.clamp(0.72, 1.38),
            gain: st.gain.clamp(0.38, 1.40),
            pitch_st: st.pitch_st.clamp(-2.8, 2.8),
            tail_glide_st: tail_glide,
            pause_after_ms: pause_ms,
            temperature: st.temperature,
            style: st.style,
            cue_file: None,
        });
    }
    out
}

/// Parses a DeepSeek speech script (with optional inline prosody tags) into ordered `SpeechSegment`s.
pub fn parse_prosody_script(script: &str) -> Vec<SpeechSegment> {
    let mut segments: Vec<SpeechSegment> = Vec::new();
    let mut stack: Vec<ProsodyState> = vec![ProsodyState::default()];
    let mut buf = String::new();
    let mut cue_counter = 0usize;

    let flush_buf = |buf: &mut String, state: ProsodyState, segments: &mut Vec<SpeechSegment>| {
        let trimmed = buf.trim();
        if !trimmed.is_empty() {
            let has_explicit = (state.rate - 1.0).abs() >= 0.02
                || (state.gain - 1.0).abs() >= 0.02
                || state.pitch_st.abs() >= 0.05
                || state.style != ProsodyStyle::Normal;
            if has_explicit && trimmed.chars().count() <= 170 {
                segments.push(SpeechSegment {
                    text: trimmed.to_string(),
                    rate: state.rate.clamp(0.72, 1.38),
                    gain: state.gain.clamp(0.38, 1.40),
                    pitch_st: state.pitch_st.clamp(-2.8, 2.8),
                    tail_glide_st: infer_tail_glide_st(trimmed, state.tail_glide_st),
                    pause_after_ms: default_pause_for_text(trimmed),
                    temperature: state.temperature,
                    style: state.style,
                    cue_file: None,
                });
            } else {
                let mut auto = split_auto_prosody(trimmed, state);
                segments.append(&mut auto);
            }
        }
        buf.clear();
    };

    let mut rest = script;
    while let Some(open) = rest.find('[') {
        buf.push_str(&rest[..open]);
        let after_open = &rest[open + 1..];
        let Some(close_rel) = after_open.find(']') else {
            buf.push_str(&rest[open..]);
            rest = "";
            break;
        };
        let inner = &after_open[..close_rel];
        let lower = inner.to_lowercase();
        rest = &after_open[close_rel + 1..];

        if let Some(pause_ms) = parse_pause_ms(&lower) {
            let cur_state = *stack.last().unwrap();
            flush_buf(&mut buf, cur_state, &mut segments);
            if let Some(last_seg) = segments.last_mut() {
                last_seg.pause_after_ms = pause_ms;
            }
            continue;
        }

        if let Some(cue_wav) = parse_sparkle_cue_tag(&lower, cue_counter) {
            cue_counter += 1;
            let cur_state = *stack.last().unwrap();
            flush_buf(&mut buf, cur_state, &mut segments);
            if let Some(prev) = segments.last_mut() {
                prev.pause_after_ms = prev.pause_after_ms.min(90);
            }
            segments.push(SpeechSegment {
                text: String::new(),
                rate: 1.0,
                gain: 0.92,
                pitch_st: 0.0,
                tail_glide_st: 0.0,
                pause_after_ms: 160,
                temperature: 0.80,
                style: ProsodyStyle::Normal,
                cue_file: Some(cue_wav),
            });
            continue;
        }

        if is_prosody_tag_inner(&lower) {
            let cur_state = *stack.last().unwrap();
            flush_buf(&mut buf, cur_state, &mut segments);
            let trimmed_l = lower.trim();
            if trimmed_l == "/" || trimmed_l.starts_with('/') {
                if stack.len() > 1 {
                    stack.pop();
                } else {
                    stack[0] = ProsodyState::default();
                }
            } else {
                let mut next_state = cur_state;
                apply_tag_to_state(&mut next_state, trimmed_l);
                stack.push(next_state);
            }
            continue;
        }

        // Preserve VieNeu non-verbal cues (`[cười]`, `[thở dài]`, `[hắng giọng]`) or ordinary brackets
        buf.push('[');
        buf.push_str(inner);
        buf.push(']');
    }
    buf.push_str(rest);
    let final_state = *stack.last().unwrap();
    flush_buf(&mut buf, final_state, &mut segments);

    // Filter out segments that only contain punctuation with no speakable letters/digits (keep audio cues!)
    segments.retain(|seg| {
        seg.cue_file.is_some()
            || seg.text.chars().any(|c| c.is_alphanumeric())
            || seg.text.contains('[')
    });

    // Last segment needs no trailing silence pause
    if let Some(last) = segments.last_mut() {
        last.pause_after_ms = 0;
    }
    segments
}

/// High-quality pitch-preserving WSOLA (Waveform Similarity Overlap-Add) time-scale modification.
/// `rate > 1.0` speaks faster (shorter output), `rate < 1.0` speaks slower (longer output).
pub fn wsola_time_stretch(input: &[f32], sr: u32, rate: f32) -> Vec<f32> {
    let rate = rate.clamp(0.68, 1.45);
    if input.len() < (sr as usize / 10) || (rate - 1.0).abs() < 0.025 {
        return input.to_vec();
    }

    // 26ms Hann window, 50% overlap (hop_out = win/2), +-7ms similarity search radius
    let mut win_len = ((sr as f32) * 0.026).round() as usize;
    if win_len % 2 == 1 {
        win_len += 1;
    }
    win_len = win_len.clamp(256, 2048);
    let hop_out = win_len / 2;
    let search = (((sr as f32) * 0.007).round() as usize).clamp(32, hop_out);

    let out_len = ((input.len() as f64) / (rate as f64)).round() as usize;
    if out_len <= win_len || input.len() <= win_len + search {
        return input.to_vec();
    }

    let mut hann = vec![0.0f32; win_len];
    for i in 0..win_len {
        hann[i] = 0.5 * (1.0 - (2.0 * PI * (i as f32) / (win_len as f32)).cos());
    }

    let mut out = vec![0.0f32; out_len + win_len];
    let mut norm = vec![0.0f32; out_len + win_len];

    // Copy initial frame
    for i in 0..win_len {
        let w = hann[i];
        out[i] += input[i] * w;
        norm[i] += w;
    }

    let mut in_prev = 0usize;
    let mut out_pos = hop_out;
    // Subsample stride for fast cross-correlation on 48kHz while keeping exact alignment
    let corr_stride = if sr >= 40_000 { 4 } else { 2 };

    while out_pos + win_len <= out_len {
        let target_in = ((out_pos as f64) * (rate as f64)).round() as usize;
        // Natural continuation reference right after the previous analysis frame
        let ref_pos = (in_prev + hop_out).min(input.len() - win_len);

        let min_cand = target_in.saturating_sub(search);
        let max_cand = (target_in + search).min(input.len() - win_len);

        let mut best_pos = target_in.min(input.len() - win_len);
        let mut best_score = f32::NEG_INFINITY;

        if min_cand <= max_cand {
            for cand in (min_cand..=max_cand).step_by(corr_stride) {
                let mut dot = 0.0f32;
                let mut e_cand = 1e-8f32;
                let mut e_ref = 1e-8f32;
                for k in (0..hop_out).step_by(corr_stride) {
                    let a = input[cand + k];
                    let b = input[ref_pos + k];
                    dot += a * b;
                    e_cand += a * a;
                    e_ref += b * b;
                }
                let score = dot / (e_cand * e_ref).sqrt();
                if score > best_score {
                    best_score = score;
                    best_pos = cand;
                }
            }
        }

        for i in 0..win_len {
            let w = hann[i];
            out[out_pos + i] += input[best_pos + i] * w;
            norm[out_pos + i] += w;
        }
        in_prev = best_pos;
        out_pos += hop_out;
    }

    out.truncate(out_len);
    for i in 0..out_len {
        if norm[i] > 1e-5 {
            out[i] /= norm[i];
        }
    }
    out
}

/// Gentle duration-preserving pitch shift (used for pure VieNeu 48 kHz mode when DeepSeek requests pitch inflection).
pub fn pitch_shift_preserve_duration(input: &[f32], sr: u32, semitones: f32) -> Vec<f32> {
    let st = semitones.clamp(-2.5, 2.5);
    if input.len() < 400 || st.abs() < 0.22 {
        return input.to_vec();
    }
    let pitch_ratio = 2.0f32.powf(st / 12.0);
    // 1. WSOLA stretch by 1 / pitch_ratio so resampling back restores original duration
    let stretched = wsola_time_stretch(input, sr, 1.0 / pitch_ratio);
    // 2. Resample by pitch_ratio (linear/cubic interpolation on 48kHz audio is ultra clean for ±2st!)
    let target_len = input.len();
    let mut out = Vec::with_capacity(target_len);
    let max_idx = stretched.len().saturating_sub(2) as f64;
    let step = (stretched.len().saturating_sub(1) as f64) / (target_len.max(1) as f64);
    for i in 0..target_len {
        let pos = ((i as f64) * step).min(max_idx);
        let idx = pos as usize;
        let frac = (pos - idx as f64) as f32;
        out.push(stretched[idx] * (1.0 - frac) + stretched[idx + 1] * frac);
    }
    out
}

/// Applies segment-level human volume dynamics, whisper airy texture, warm soft-limiting, and click-free fades.
pub fn apply_segment_dynamics(samples: &mut [f32], sr: u32, gain: f32, style: ProsodyStyle) {
    if samples.is_empty() {
        return;
    }

    // Whisper / Soft style: gentle one-pole low-pass warmth + subtle speech-modulated breathiness for Whisper
    if style == ProsodyStyle::Whisper {
        let mut lp = 0.0f32;
        let alpha = 0.34f32; // softens harsh sibilants into intimate breathy tone
        let mut rng: u32 = 0x6D2B_79F5;
        let mut prev_n = 0.0f32;
        for s in samples.iter_mut() {
            let x = *s;
            lp += alpha * (x - lp);
            // High-passed whisper air modulated by instantaneous speech envelope
            rng = rng.wrapping_mul(1664525).wrapping_add(1013904223);
            let white = ((rng >> 9) as f32 / 4_194_304.0) - 1.0;
            let hp_air = (white - prev_n) * 0.5;
            prev_n = white;
            let env = x.abs().min(0.6);
            *s = lp * 0.88 + hp_air * env * 0.14;
        }
    } else if style == ProsodyStyle::Soft {
        let mut lp = 0.0f32;
        let alpha = 0.52f32;
        for s in samples.iter_mut() {
            lp += alpha * (*s - lp);
            *s = lp;
        }
    }

    // Apply target volume gain with smooth soft-knee tanh saturation (never hard-clips!)
    let g = gain.clamp(0.35, 1.45);
    for s in samples.iter_mut() {
        let v = *s * g;
        *s = if v.abs() > 0.85 {
            0.94 * (v / 0.94).tanh()
        } else {
            v
        };
    }

    // Click-free 12ms cosine fade-in / fade-out at segment boundaries
    let fade = ((sr as usize * 12) / 1000).min(samples.len() / 4);
    if fade > 1 {
        for i in 0..fade {
            let r = 0.5 * (1.0 - (PI * (i as f32) / ((fade - 1) as f32)).cos());
            samples[i] *= r;
            let end_i = samples.len() - 1 - i;
            samples[end_i] *= r;
        }
    }
}

/// Global final gentle peak guard so loud segments keep their dynamic contrast against soft/whisper segments.
pub fn apply_final_limiter(samples: &mut [f32]) {
    let peak = samples.iter().fold(0.0f32, |m, &x| m.max(x.abs()));
    if peak > 0.95 {
        let scale = 0.93 / peak;
        for s in samples.iter_mut() {
            *s *= scale;
        }
    }
}
