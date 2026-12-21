//! Pure 100% Rust Vietnamese Grapheme-to-Phoneme (G2P) matching `espeak-ng` Vietnamese (`vi`)
//! IPA conventions for `vi_VN-vais1000-medium.onnx` (Piper VITS2). Zero external DLLs or Python!

use std::collections::HashMap;
use std::path::Path;

const PRONUNCIATION_MAP: &[(&str, &str)] = &[
    ("star rail", "sờ ta rêu"),
    ("sparkle", "xờ pác cồ"),
    ("hanabi", "ha na bi"),
    ("n.e.k.o.", "nê kô"),
    ("n.e.k.o", "nê kô"),
    ("neko", "nê kô"),
    ("live2d", "lai hai đê"),
    ("honkai", "hon kai"),
    ("vtuber", "vi tu bơ"),
    ("waifu", "oai phu"),
    ("gacha", "ga cha"),
    ("gamer", "ghêm mơ"),
    ("game", "ghêm"),
    ("stream", "sờ trim"),
    ("steam", "sờ tim"),
    ("discord", "đít cót"),
    ("youtube", "diu túp"),
    ("laptop", "láp tóp"),
    ("server", "sơ vơ"),
    ("video", "vi đê ô"),
    ("combo", "com bô"),
    ("level", "le vồ"),
    ("crush", "cờ rớt"),
    ("hello", "hê lô"),
    ("sorry", "so ri"),
    ("chill", "chiu"),
    ("wifi", "oai phai"),
    ("skin", "sờ kin"),
    ("boss", "bót"),
    ("chat", "chát"),
    ("okay", "ô kê"),
    ("rust", "rớt"),
    ("app", "áp"),
    ("bug", "bắc"),
    ("lag", "lác"),
    ("bro", "bờ rô"),
    ("bye", "bai"),
    ("oke", "ô kê"),
    ("ok", "ô kê"),
    ("pc", "pi xi"),
];

pub struct PiperPhonemeEncoder {
    id_map: HashMap<String, Vec<i64>>,
}

impl PiperPhonemeEncoder {
    pub fn from_json_file(path: &Path) -> Result<Self, String> {
        let raw = std::fs::read_to_string(path)
            .map_err(|e| format!("Cannot read Piper JSON {}: {e}", path.display()))?;
        let val: serde_json::Value =
            serde_json::from_str(&raw).map_err(|e| format!("Invalid Piper JSON: {e}"))?;
        let mut id_map = HashMap::new();
        if let Some(obj) = val.get("phoneme_id_map").and_then(|v| v.as_object()) {
            for (k, v) in obj {
                if let Some(arr) = v.as_array() {
                    let ids: Vec<i64> = arr.iter().filter_map(|x| x.as_i64()).collect();
                    if !ids.is_empty() {
                        id_map.insert(k.clone(), ids);
                    }
                }
            }
        }
        if id_map.is_empty() {
            return Err("Empty phoneme_id_map in Piper JSON".to_string());
        }
        Ok(Self { id_map })
    }

    pub fn text_to_phoneme_ids(&self, text: &str) -> Vec<i64> {
        let ipa = vietnamese_text_to_ipa(text);
        let mut ids = Vec::with_capacity(ipa.len() * 2 + 4);
        // BOS '^' = 1, pad '_' = 0, EOS '$' = 2
        ids.push(1);
        ids.push(0);

        let chars: Vec<char> = ipa.chars().collect();
        let mut i = 0;
        while i < chars.len() {
            // Check 2-char ligature in id_map first (e.g. aɪ, aʊ, ɔɪ, eɪ, oʊ)
            if i + 1 < chars.len() {
                let mut pair = String::with_capacity(6);
                pair.push(chars[i]);
                pair.push(chars[i + 1]);
                if let Some(mapped) = self.id_map.get(&pair) {
                    for &id in mapped {
                        ids.push(id);
                        ids.push(0);
                    }
                    i += 2;
                    continue;
                }
            }
            let single = chars[i].to_string();
            if let Some(mapped) = self.id_map.get(&single) {
                for &id in mapped {
                    ids.push(id);
                    ids.push(0);
                }
            }
            i += 1;
        }
        ids.push(2);
        ids
    }
}

pub fn clean_for_speech(text: &str) -> String {
    // Remove URLs, *stage actions*, emojis, markdown symbols
    let mut out = String::with_capacity(text.len());
    let mut in_star = false;
    for ch in text.chars() {
        if ch == '*' {
            in_star = !in_star;
            continue;
        }
        if in_star {
            continue;
        }
        let code = ch as u32;
        if (0x1F300..=0x1FAFF).contains(&code) || (0x2600..=0x27BF).contains(&code) {
            out.push(' ');
            continue;
        }
        if matches!(ch, '_' | '`' | '#' | '>' | '[' | ']' | '~' | '♪' | '♫' | '★' | '☆' | '♥' | '♡') {
            out.push(' ');
            continue;
        }
        if ch == '…' {
            out.push_str(", ");
            continue;
        }
        out.push(ch);
    }

    // Remove http(s)://... tokens
    let mut words_clean = Vec::new();
    for tok in out.split_whitespace() {
        if tok.starts_with("http://") || tok.starts_with("https://") {
            continue;
        }
        words_clean.push(tok);
    }
    let mut s = words_clean.join(" ");

    // Replace common English/gaming words with natural Vietnamese phonetics
    let lower = s.to_lowercase();
    for &(src, dst) in PRONUNCIATION_MAP {
        if lower.contains(src) {
            s = replace_word_ci(&s, src, dst);
        }
    }

    // Expand standalone integers 0..9999 into Vietnamese words
    expand_numbers_vi(&s)
}

fn replace_word_ci(input: &str, needle: &str, replacement: &str) -> String {
    let mut result = String::with_capacity(input.len() + 16);
    let chars: Vec<char> = input.chars().collect();
    let needle_chars: Vec<char> = needle.chars().collect();
    let nlen = needle_chars.len();
    let mut i = 0;
    while i < chars.len() {
        let boundary_before = i == 0 || !chars[i - 1].is_alphanumeric();
        let boundary_after = i + nlen >= chars.len() || !chars[i + nlen].is_alphanumeric();
        if boundary_before && boundary_after && i + nlen <= chars.len() {
            let mut matched = true;
            for j in 0..nlen {
                let lc = chars[i + j].to_lowercase().next().unwrap_or(chars[i + j]);
                if lc != needle_chars[j] {
                    matched = false;
                    break;
                }
            }
            if matched {
                result.push_str(replacement);
                i += nlen;
                continue;
            }
        }
        result.push(chars[i]);
        i += 1;
    }
    result
}

fn number_to_vi(n: u32) -> String {
    const DIGITS: [&str; 10] = [
        "không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín",
    ];
    if n < 10 {
        return DIGITS[n as usize].to_string();
    }
    if n < 20 {
        let u = n % 10;
        return match u {
            0 => "mười".to_string(),
            5 => "mười lăm".to_string(),
            _ => format!("mười {}", DIGITS[u as usize]),
        };
    }
    if n < 100 {
        let t = n / 10;
        let u = n % 10;
        return match u {
            0 => format!("{} mươi", DIGITS[t as usize]),
            1 => format!("{} mươi mốt", DIGITS[t as usize]),
            5 => format!("{} mươi lăm", DIGITS[t as usize]),
            _ => format!("{} mươi {}", DIGITS[t as usize], DIGITS[u as usize]),
        };
    }
    if n < 1000 {
        let h = n / 100;
        let rem = n % 100;
        if rem == 0 {
            format!("{} trăm", DIGITS[h as usize])
        } else if rem < 10 {
            format!("{} trăm linh {}", DIGITS[h as usize], DIGITS[rem as usize])
        } else {
            format!("{} trăm {}", DIGITS[h as usize], number_to_vi(rem))
        }
    } else if n < 10000 {
        let th = n / 1000;
        let rem = n % 1000;
        if rem == 0 {
            format!("{} nghìn", DIGITS[th as usize])
        } else if rem < 100 {
            format!("{} nghìn không trăm {}", DIGITS[th as usize], number_to_vi(rem))
        } else {
            format!("{} nghìn {}", DIGITS[th as usize], number_to_vi(rem))
        }
    } else {
        n.to_string()
            .chars()
            .filter_map(|c| c.to_digit(10).map(|d| DIGITS[d as usize]))
            .collect::<Vec<_>>()
            .join(" ")
    }
}

fn expand_numbers_vi(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 16);
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i].is_ascii_digit() {
            let start = i;
            while i < chars.len() && chars[i].is_ascii_digit() {
                i += 1;
            }
            let slice: String = chars[start..i].iter().collect();
            if let Ok(num) = slice.parse::<u32>() {
                out.push_str(&number_to_vi(num));
            } else {
                out.push_str(&slice);
            }
        } else {
            out.push(chars[i]);
            i += 1;
        }
    }
    out
}

/// Tone codes matching `espeak-ng` Vietnamese (`vi`):
/// 0 = ngang (""), 1 = huyền ("2"), 2 = hỏi ("4"), 3 = ngã ("5"), 4 = sắc ("ɜ"), 5 = nặng ("6")
#[derive(Clone, Copy, PartialEq, Eq)]
enum Tone {
    Ngang,
    Huyen,
    Hoi,
    Nga,
    Sac,
    Nang,
}

impl Tone {
    fn ipa(self) -> &'static str {
        match self {
            Tone::Ngang => "",
            Tone::Huyen => "2",
            Tone::Hoi => "4",
            Tone::Nga => "5",
            Tone::Sac => "ɜ",
            Tone::Nang => "6",
        }
    }
}

fn strip_tone_char(c: char) -> (char, Option<Tone>) {
    match c {
        'à' => ('a', Some(Tone::Huyen)),
        'ả' => ('a', Some(Tone::Hoi)),
        'ã' => ('a', Some(Tone::Nga)),
        'á' => ('a', Some(Tone::Sac)),
        'ạ' => ('a', Some(Tone::Nang)),

        'ằ' => ('ă', Some(Tone::Huyen)),
        'ẳ' => ('ă', Some(Tone::Hoi)),
        'ẵ' => ('ă', Some(Tone::Nga)),
        'ắ' => ('ă', Some(Tone::Sac)),
        'ặ' => ('ă', Some(Tone::Nang)),

        'ầ' => ('â', Some(Tone::Huyen)),
        'ẩ' => ('â', Some(Tone::Hoi)),
        'ẫ' => ('â', Some(Tone::Nga)),
        'ấ' => ('â', Some(Tone::Sac)),
        'ậ' => ('â', Some(Tone::Nang)),

        'è' => ('e', Some(Tone::Huyen)),
        'ẻ' => ('e', Some(Tone::Hoi)),
        'ẽ' => ('e', Some(Tone::Nga)),
        'é' => ('e', Some(Tone::Sac)),
        'ẹ' => ('e', Some(Tone::Nang)),

        'ề' => ('ê', Some(Tone::Huyen)),
        'ể' => ('ê', Some(Tone::Hoi)),
        'ễ' => ('ê', Some(Tone::Nga)),
        'ế' => ('ê', Some(Tone::Sac)),
        'ệ' => ('ê', Some(Tone::Nang)),

        'ì' => ('i', Some(Tone::Huyen)),
        'ỉ' => ('i', Some(Tone::Hoi)),
        'ĩ' => ('i', Some(Tone::Nga)),
        'í' => ('i', Some(Tone::Sac)),
        'ị' => ('i', Some(Tone::Nang)),

        'ò' => ('o', Some(Tone::Huyen)),
        'ỏ' => ('o', Some(Tone::Hoi)),
        'õ' => ('o', Some(Tone::Nga)),
        'ó' => ('o', Some(Tone::Sac)),
        'ọ' => ('o', Some(Tone::Nang)),

        'ồ' => ('ô', Some(Tone::Huyen)),
        'ổ' => ('ô', Some(Tone::Hoi)),
        'ỗ' => ('ô', Some(Tone::Nga)),
        'ố' => ('ô', Some(Tone::Sac)),
        'ộ' => ('ô', Some(Tone::Nang)),

        'ờ' => ('ơ', Some(Tone::Huyen)),
        'ở' => ('ơ', Some(Tone::Hoi)),
        'ỡ' => ('ơ', Some(Tone::Nga)),
        'ớ' => ('ơ', Some(Tone::Sac)),
        'ợ' => ('ơ', Some(Tone::Nang)),

        'ù' => ('u', Some(Tone::Huyen)),
        'ủ' => ('u', Some(Tone::Hoi)),
        'ũ' => ('u', Some(Tone::Nga)),
        'ú' => ('u', Some(Tone::Sac)),
        'ụ' => ('u', Some(Tone::Nang)),

        'ừ' => ('ư', Some(Tone::Huyen)),
        'ử' => ('ư', Some(Tone::Hoi)),
        'ữ' => ('ư', Some(Tone::Nga)),
        'ứ' => ('ư', Some(Tone::Sac)),
        'ự' => ('ư', Some(Tone::Nang)),

        'ỳ' => ('y', Some(Tone::Huyen)),
        'ỷ' => ('y', Some(Tone::Hoi)),
        'ỹ' => ('y', Some(Tone::Nga)),
        'ý' => ('y', Some(Tone::Sac)),
        'ỵ' => ('y', Some(Tone::Nang)),

        other => (other, None),
    }
}

fn is_vi_vowel(c: char) -> bool {
    matches!(c, 'a' | 'ă' | 'â' | 'e' | 'ê' | 'i' | 'o' | 'ô' | 'ơ' | 'u' | 'ư' | 'y')
}

fn syllable_to_ipa(raw: &str) -> String {
    let lower = raw.to_lowercase();
    let mut base = String::with_capacity(lower.len());
    let mut tone = Tone::Ngang;
    for ch in lower.chars() {
        let (b, t) = strip_tone_char(ch);
        if let Some(tt) = t {
            tone = tt;
        }
        base.push(b);
    }
    if base.is_empty() {
        return String::new();
    }

    // 1. Parse Vietnamese onset
    let (onset_ipa, mut rest): (&str, &str) = if let Some(r) = base.strip_prefix("ngh") {
        ("ŋ", r)
    } else if let Some(r) = base.strip_prefix("ng") {
        ("ŋ", r)
    } else if let Some(r) = base.strip_prefix("nh") {
        ("ɲ", r)
    } else if let Some(r) = base.strip_prefix("ch") {
        ("tʃ", r)
    } else if let Some(r) = base.strip_prefix("tr") {
        ("tʃ", r)
    } else if let Some(r) = base.strip_prefix("th") {
        ("t", r)
    } else if let Some(r) = base.strip_prefix("ph") {
        ("f", r)
    } else if let Some(r) = base.strip_prefix("kh") {
        ("x", r)
    } else if let Some(r) = base.strip_prefix("gh") {
        ("ɣ", r)
    } else if let Some(r) = base.strip_prefix("qu") {
        if r.is_empty() { ("kw", "a") } else { ("kw", r) }
    } else if let Some(r) = base.strip_prefix("gi") {
        // "gi" + vowel (gia, giờ, giữ, giết) vs "gi" + coda/empty (gì, gìn, giếng)
        if r.chars().next().map(is_vi_vowel).unwrap_or(false) {
            if r.starts_with('ê') {
                ("z", &base[1..]) // giêng -> z + iêng
            } else {
                ("z", r)
            }
        } else {
            ("z", &base[1..]) // gì -> z + i
        }
    } else if let Some(r) = base.strip_prefix('đ') {
        ("ɗ", r)
    } else if let Some(r) = base.strip_prefix('b') {
        ("b", r)
    } else if let Some(r) = base.strip_prefix('c') {
        ("k", r)
    } else if let Some(r) = base.strip_prefix('k') {
        ("k", r)
    } else if let Some(r) = base.strip_prefix('d') {
        ("z", r)
    } else if let Some(r) = base.strip_prefix('g') {
        ("ɣ", r)
    } else if let Some(r) = base.strip_prefix('h') {
        ("h", r)
    } else if let Some(r) = base.strip_prefix('l') {
        ("l", r)
    } else if let Some(r) = base.strip_prefix('m') {
        ("m", r)
    } else if let Some(r) = base.strip_prefix('n') {
        ("n", r)
    } else if let Some(r) = base.strip_prefix('p') {
        ("p", r)
    } else if let Some(r) = base.strip_prefix('r') {
        ("z", r)
    } else if let Some(r) = base.strip_prefix('s') {
        ("s", r)
    } else if let Some(r) = base.strip_prefix('t') {
        ("t̪", r)
    } else if let Some(r) = base.strip_prefix('v') {
        ("v", r)
    } else if let Some(r) = base.strip_prefix('x') {
        ("s", r)
    } else {
        ("", base.as_str())
    };

    if rest.is_empty() {
        return format!("{onset_ipa}ˈaː{}", tone.ipa());
    }

    // 2. Parse optional labiovelar medial /w/ (oa, oă, oe, uê, uy, uâ, uyê...)
    let mut medial = "";
    if onset_ipa != "kw" {
        if rest.starts_with("oa")
            || rest.starts_with("oă")
            || rest.starts_with("oe")
            || rest.starts_with("uê")
            || rest.starts_with("uâ")
            || rest.starts_with("uy")
            || rest.starts_with("uơ")
        {
            medial = "w";
            rest = &rest[1..]; // 'o' and 'u' are 1 byte ASCII
        }
    }

    // 3. Parse coda from end of rhyme (distinguish "ch" from "c" for exact ach -> e-c!)
    let ended_ch = rest.ends_with("ch");
    let (vowel_part, coda_ipa): (&str, &str) = if let Some(v) = rest.strip_suffix("ng") {
        (v, "ŋ")
    } else if let Some(v) = rest.strip_suffix("nh") {
        (v, "ɲ")
    } else if let Some(v) = rest.strip_suffix("ch") {
        (v, "c")
    } else if let Some(v) = rest.strip_suffix('m') {
        (v, "m")
    } else if let Some(v) = rest.strip_suffix('n') {
        (v, "n")
    } else if let Some(v) = rest.strip_suffix('p') {
        (v, "p")
    } else if let Some(v) = rest.strip_suffix('t') {
        (v, "t̪")
    } else if let Some(v) = rest.strip_suffix('c') {
        (v, "c")
    } else if rest.len() > 1 && rest.ends_with('i') && !matches!(rest, "ai" | "oi" | "ui" | "ôi" | "ơi" | "ưi" | "uôi" | "ươi") {
        (rest, "")
    } else if matches!(rest, "ai" | "oi" | "ui" | "ôi" | "ơi" | "ưi" | "uôi" | "ươi") {
        (&rest[..rest.len() - 1], "j")
    } else if matches!(rest, "ay" | "ây") {
        (&rest[..rest.len() - 1], "j")
    } else if matches!(rest, "ao" | "eo" | "au" | "âu" | "iu" | "ưu" | "iêu" | "yêu" | "ươu") {
        (&rest[..rest.len() - 1], "w")
    } else {
        (rest, "")
    };

    // 4. Special espeak-vi / sea-g2p vowel+coda pairings
    let (nuc_ipa, final_coda): (&str, &str) = match (vowel_part, coda_ipa) {
        ("a", "ɲ") => ("e-", "ɲ"),
        ("a", "c") if ended_ch => ("e-", "c"),
        ("a", "c") => ("aː", "c"),
        ("a", "k") => ("aː", "k"),
        ("ă", "c") => ("a", "c"),
        ("o", "c") => ("ɔ", "k"),
        ("ô", "c") => ("o", "k"),
        ("e", "c") => ("ɛ", "k"),
        ("i", "c") => ("ɪ", "k"),
        ("a", "j") if rest.ends_with('y') => ("a", "j"), // ay
        ("a", "w") if rest.ends_with('u') => ("a", "w"), // au
        ("a", "") => ("aː", ""),
        ("a", c) => ("aː", c),
        ("ă", c) => ("a", c),
        ("â", "j") => ("əɪ", ""),
        ("â", c) => ("ə", c),
        ("e", c) => ("ɛ", c),
        ("ê", c) => ("e", c),
        ("i", c) | ("y", c) => ("i", c),
        ("o", c) => ("ɔ", c),
        ("ô", c) => ("o", c),
        ("ơ", c) => ("əː", c),
        ("u", c) => ("u", c),
        ("ư", c) => ("y", c),
        ("ia", c) | ("ya", c) => ("iə", c),
        ("iê", c) | ("yê", c) => ("iɛ", c),
        ("ưa", c) | ("ươ", c) => ("yə", c),
        ("ua", c) | ("uô", c) => ("uə", c),
        _ => {
            // Fallback: map first vowel
            let first_v = vowel_part.chars().next().unwrap_or('a');
            let v_ipa = match first_v {
                'a' => "aː",
                'ă' => "a",
                'â' => "ə",
                'e' => "ɛ",
                'ê' => "e",
                'i' | 'y' => "i",
                'o' => "ɔ",
                'ô' => "o",
                'ơ' => "əː",
                'u' => "u",
                'ư' => "y",
                _ => "a",
            };
            (v_ipa, coda_ipa)
        }
    };

    let stress = if tone == Tone::Huyen && final_coda.is_empty() {
        "ˌ"
    } else {
        "ˈ"
    };

    format!("{onset_ipa}{medial}{stress}{nuc_ipa}{}{final_coda}", tone.ipa())
}

pub fn vietnamese_text_to_ipa(text: &str) -> String {
    let cleaned = clean_for_speech(text);
    let mut out = String::with_capacity(cleaned.len() * 2);
    let chars: Vec<char> = cleaned.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if ch.is_alphabetic() {
            let start = i;
            while i < chars.len() && chars[i].is_alphabetic() {
                i += 1;
            }
            let word: String = chars[start..i].iter().collect();
            if !out.is_empty() && !out.ends_with(' ') {
                out.push(' ');
            }
            out.push_str(&syllable_to_ipa(&word));
        } else if matches!(ch, ',' | '.' | '!' | '?' | ';' | ':') {
            out.push(ch);
            i += 1;
        } else if ch.is_whitespace() {
            if !out.is_empty() && !out.ends_with(' ') {
                out.push(' ');
            }
            i += 1;
        } else {
            i += 1;
        }
    }
    out.trim().to_string()
}

/// Converts Vietnamese text (with optional `[cười]`, `[thở dài]`, `[hắng giọng]` emotion tags)
/// into `sea-g2p` compatible IPA phonemes with `punc_norm` terminal punctuation for VieNeu v3 Turbo.
pub fn vietnamese_text_to_vieneu_phonemes(text: &str) -> String {
    // Map inline bracketed emotion cues before cleaning brackets
    let mut tagged = text.to_string();
    for (pat, tok) in [
        ("[cười]", " EMODATMOT "),
        ("[chuckle]", " EMODATMOT "),
        ("[thở dài]", " EMODATHAI "),
        ("[sigh]", " EMODATHAI "),
        ("[hắng giọng]", " EMODATBA "),
        ("[clear throat]", " EMODATBA "),
    ] {
        if tagged.to_lowercase().contains(pat) {
            tagged = replace_word_ci(&tagged, pat, tok);
        }
    }

    let cleaned = clean_for_speech(&tagged);
    let mut out = String::with_capacity(cleaned.len() * 2 + 8);
    let chars: Vec<char> = cleaned.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if ch.is_alphabetic() {
            let start = i;
            while i < chars.len() && chars[i].is_alphabetic() {
                i += 1;
            }
            let word: String = chars[start..i].iter().collect();
            if !out.is_empty() && !out.ends_with(' ') {
                out.push(' ');
            }
            match word.as_str() {
                "EMODATMOT" => out.push_str("<|emotion_1|>"),
                "EMODATHAI" => out.push_str("<|emotion_2|>"),
                "EMODATBA" => out.push_str("<|emotion_3|>"),
                _ => out.push_str(&syllable_to_ipa(&word)),
            }
        } else if matches!(ch, ',' | '.' | '!' | '?' | ';' | ':') {
            out.push(ch);
            i += 1;
        } else if ch.is_whitespace() {
            if !out.is_empty() && !out.ends_with(' ') {
                out.push(' ');
            }
            i += 1;
        } else {
            i += 1;
        }
    }

    let mut res = out.trim().to_string();
    if !res.is_empty() && !res.ends_with(['.', '!', '?']) {
        if res.ends_with([',', ';', ':']) {
            res.pop();
        }
        res.push('.');
    }
    res
}
