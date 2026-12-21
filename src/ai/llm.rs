use crate::data::config::AppConfig;
use crate::data::db::{ChatMessage, MemoryItem};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::Mutex;
use std::time::Duration;

static AGENT: Mutex<Option<ureq::Agent>> = Mutex::new(None);

fn get_or_init_agent() -> ureq::Agent {
    let mut guard = AGENT.lock().unwrap();
    if let Some(ref a) = *guard {
        return a.clone();
    }
    let built = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(12))
        .timeout_read(Duration::from_secs(45))
        .max_idle_connections(1)
        .max_idle_connections_per_host(1)
        .build();
    *guard = Some(built.clone());
    built
}

/// Drops the TLS root-store, session cache, and idle keep-alive sockets back to the OS.
pub fn unload_agent() {
    if let Ok(mut guard) = AGENT.lock() {
        *guard = None;
    }
}

pub fn is_agent_loaded() -> bool {
    AGENT.lock().map(|g| g.is_some()).unwrap_or(false)
}

#[derive(Debug, Clone, Serialize)]
pub struct LlmReply {
    pub text: String,
    pub speech_text: String,
    pub expression: String,
    pub emotion: String,
    pub style: String,
    pub new_memories: Vec<String>,
}

pub const FALLBACK_EMOTION: &str = "neutral";
pub const FALLBACK_STYLE: &str = "Natural, warm conversational young female voice.";

/// Hard output contract appended to every system prompt so the Brain+Director pipeline stays
/// JSON-only even when the user has an older/customized persona prompt stored in config.json.
const DIRECTOR_JSON_PROMPT: &str = concat!(
    "\n\n[Định dạng đầu ra bắt buộc — Brain + Director JSON]:\n",
    "CHỈ trả về DUY NHẤT một đối tượng JSON hợp lệ, không bọc markdown, không giải thích thêm, với đúng 3 trường:\n",
    "{\"emotion\":\"...\",\"style\":\"...\",\"text\":\"...\"}\n",
    "- emotion: chọn ĐÚNG 1 trong 12 tư thế biểu cảm của nhân vật: neutral (bình thường), happy (vui vẻ ^D^), wink (nháy mắt), smug (tinh nghịch :3), starry (mắt sao), surprised (bất ngờ), shy (ngại ngùng), angry (giận dỗi), sad (buồn rưng rưng), mouth_a (khẩu hình A), mouth_ie (khẩu hình I/E), mouth_ou (khẩu hình O/U). Khi thật sự không tư thế nào phù hợp mới dùng từ cảm xúc ngắn khác (teasing, comforting, whisper...). Ưu tiên dùng đúng 12 tư thế trên để nhân vật phản ứng sống động theo lời thoại.\n",
    "- style: một cụm/câu tiếng Anh NGẮN GỌN mô tả ngữ điệu, tốc độ, độ to/nhỏ và nhấn nhá cho giọng đọc, ví dụ: \"Playful, teasing, slightly slow with a rising end.\", \"Bright, surprised, fast with emphasis.\", \"Gentle, soft, slow and reassuring.\"\n",
    "- text: lời thoại văn nói tiếng Việt tự nhiên, sạch sẽ để đọc thành tiếng; TUYỆT ĐỐI không markdown (*, **, #, `...`), không emoji, không mô tả hành động trong ngoặc như (cười) hay *nghiêng đầu*, không chứa nhãn [MEMORY], [EXP] hay bất kỳ thẻ điều khiển nào. Chỉ gồm câu nói thực sự sẽ phát ra loa, thường 1-3 câu ngắn, giữ đúng tính cách, danh xưng và cách xưng hô của nhân vật được mô tả trong phần tính cách phía trên.\n",
    "Ví dụ hợp lệ: {\"emotion\":\"smug\",\"style\":\"Playful, teasing, slightly slow with a rising end.\",\"text\":\"Ơ kìa, cậu dám thách mình cơ đấy? Vậy thì để xem ai mới là người đoán mò nhé~\"}"
);

#[derive(Debug, Serialize)]
struct ChatCompletionReq<'a> {
    model: &'a str,
    messages: Vec<Value>,
    temperature: f32,
    max_tokens: u32,
    response_format: ResponseFormat,
}

#[derive(Debug, Serialize)]
struct ResponseFormat {
    #[serde(rename = "type")]
    kind: &'static str,
}

const SCREENSHOT_CONTEXT_PROMPT: &str = concat!(
    "\n\n[Ngữ cảnh ảnh chụp màn hình]: Người dùng vừa gửi kèm ảnh chụp màn hình máy tính. ",
    "Hãy quan sát kỹ nội dung ảnh (cửa sổ ứng dụng, dòng chữ, trò chơi, thông báo lỗi, bố cục...) ",
    "rồi phản hồi thật hữu ích, tự nhiên bằng tiếng Việt theo đúng tính cách và cách xưng hô của nhân vật. ",
    "Nếu ảnh có chữ hoặc chi tiết cụ thể, hãy nhắc tới chúng để chứng tỏ bạn đã xem ảnh."
);

#[derive(Debug, Deserialize)]
struct ChatCompletionResp {
    choices: Vec<Choice>,
}

#[derive(Debug, Deserialize)]
struct Choice {
    message: ChoiceMsg,
}

#[derive(Debug, Deserialize)]
struct ChoiceMsg {
    content: Option<String>,
}

fn strip_code_fence(raw: &str) -> String {
    let mut s = raw.trim().trim_start_matches('\u{feff}').trim().to_string();
    if let Some(start) = s.find("```") {
        let mut after = &s[start + 3..];
        let head: String = after.chars().take(4).collect::<String>().to_ascii_lowercase();
        if head == "json" {
            after = &after[4..];
        }
        if let Some(nl) = after.find('\n') {
            if after[..nl].trim().is_empty() {
                after = &after[nl + 1..];
            }
        }
        if let Some(end) = after.find("```") {
            s = after[..end].trim().to_string();
        } else {
            s = after.trim().to_string();
        }
    }
    s
}

fn parse_json_object(raw: &str) -> Option<serde_json::Map<String, Value>> {
    if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(raw) {
        return Some(map);
    }
    // Tolerate stray prose around a JSON object.
    let start = raw.find('{')?;
    let end = raw.rfind('}')?;
    if end <= start {
        return None;
    }
    if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&raw[start..=end]) {
        return Some(map);
    }
    None
}

fn normalize_short_field(value: Option<&str>, default: &str, max_chars: usize) -> String {
    let raw = value.unwrap_or("").trim().trim_matches('"').trim();
    if raw.is_empty() {
        return default.to_string();
    }
    let collapsed = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    let clipped: String = collapsed.chars().take(max_chars).collect();
    let clipped = clipped.trim().to_string();
    if clipped.is_empty() {
        default.to_string()
    } else {
        clipped
    }
}

/// Maps free-form labels to the canonical 12-pose interaction set of the 2K Sparkle
/// Live2D rig: 8 facial expressions + neutral + 3 lip-sync vowel mouth shapes (A / I/E / O/U).
fn canonical_pose(raw: &str) -> Option<&'static str> {
    let e = raw.trim().to_lowercase();
    if e.is_empty() {
        return None;
    }
    // Compact form tolerates spaces, underscores, hyphens, slashes and dots
    // ("LipSync I/E", "mouth ie", "vowel-o", ":3" ...).
    let compact: String = e.chars().filter(|c| c.is_alphanumeric()).collect();
    match compact.as_str() {
        "neutral" | "binhthuong" | "bìnhthường" | "normal" | "calm" | "default" => Some("neutral"),
        "happy" | "happysmile" | "vuive" | "vuivẻ" | "vui" | "smile" | "joy" | "fun" => Some("happy"),
        "wink" | "foxwink" | "nhaymat" | "nháymắt" => Some("wink"),
        "smug" | "smugcat" | "tinhnghich" | "tinhnghịch" | "cat" | "3" | "cat3" => Some("smug"),
        "starry" | "matsao" | "mắtsao" | "star" | "excited" | "sparkle" => Some("starry"),
        "surprised" | "surprise" | "batngo" | "bấtngờ" | "shock" => Some("surprised"),
        "shy" | "ngaingung" | "ngạingùng" | "blush" | "embarrassed" => Some("shy"),
        "angry" | "giandoi" | "giậndỗi" | "gian" | "giận" | "doi" | "dỗi" | "mad" | "pout" => Some("angry"),
        "sad" | "buon" | "buồn" | "buonrungrung" | "buồnrưngrưng" | "teary" | "sorrow" | "cry" => Some("sad"),
        "moutha" | "lipa" | "lipsynca" | "vowela" | "khẩuhìnha" | "a" | "ah" => Some("mouth_a"),
        "mouthie" | "mouthi" | "mouthe" | "lipie" | "lipi" | "lipe" | "lipsyncie" | "lipsynci" | "vowelie" | "voweli" | "vowele" | "khẩuhìnhi" | "khẩuhìnhe" | "khẩuhìnhie" | "i" | "e" | "ie" => Some("mouth_ie"),
        "mouthou" | "moutho" | "mouthu" | "lipou" | "lipo" | "lipu" | "lipsyncou" | "lipsynco" | "lipsyncu" | "vowelou" | "vowelo" | "vowelu" | "khẩuhìnho" | "khẩuhìnhu" | "khẩuhìnhou" | "o" | "u" | "ou" => Some("mouth_ou"),
        _ => None,
    }
}

fn extract_legacy_tags(input: &str) -> (String, Vec<String>, Option<String>) {
    let mut text = input.to_string();
    let mut memories = Vec::new();
    let mut expression = None;

    loop {
        let Some(start) = text.find("[MEMORY:") else {
            break;
        };
        let Some(end_rel) = text[start..].find(']') else {
            break;
        };
        let end = start + end_rel;
        let mem = text[start + 8..end].trim().to_string();
        if !mem.is_empty() {
            memories.push(mem);
        }
        text.replace_range(start..=end, " ");
    }

    loop {
        let Some(start) = text.find("[EXP:") else {
            break;
        };
        let Some(end_rel) = text[start..].find(']') else {
            break;
        };
        let end = start + end_rel;
        let exp = text[start + 5..end].trim();
        if let Some(pose) = canonical_pose(exp) {
            expression = Some(pose.to_string());
        }
        text.replace_range(start..=end, " ");
    }

    (text, memories, expression)
}

fn find_char_from(chars: &[char], start: usize, target: char) -> Option<usize> {
    let mut i = start;
    while i < chars.len() {
        if chars[i] == target {
            return Some(i);
        }
        i += 1;
    }
    None
}

fn is_emoji_like(c: char) -> bool {
    let cp = c as u32;
    matches!(
        cp,
        0x1F000..=0x1FAFF
            | 0x2600..=0x27BF
            | 0x2B00..=0x2BFF
            | 0x2300..=0x23FF
            | 0xFE00..=0xFE0F
            | 0x200D
            | 0x20E3
            | 0xE0020..=0xE007F
    )
}

/// Cleans a spoken Vietnamese string: strips Markdown tokens, links, emoji, bracketed tags and
/// parenthesized stage directions, then collapses whitespace. Used for both JSON text and the
/// safe raw-text fallback so TTS never crashes on model formatting noise.
fn sanitize_spoken_text(raw: &str) -> String {
    let chars: Vec<char> = raw.chars().collect();
    let mut out = String::with_capacity(raw.len());
    let mut i = 0;

    while i < chars.len() {
        let c = chars[i];

        // Markdown code / emphasis / heading / quote tokens.
        if matches!(c, '`' | '*' | '#' | '_' | '>') {
            i += 1;
            continue;
        }
        // Image markdown prefix `![`.
        if c == '!' && i + 1 < chars.len() && chars[i + 1] == '[' {
            i += 1;
            continue;
        }
        // Markdown link `[label](url)` -> keep label; plain `[tag/action]` -> drop.
        if c == '[' || c == '【' {
            let closing = if c == '[' { ']' } else { '】' };
            if let Some(close) = find_char_from(&chars, i + 1, closing) {
                let is_link = c == '[' && close + 1 < chars.len() && chars[close + 1] == '(';
                if is_link {
                    for &lc in &chars[i + 1..close] {
                        if !is_emoji_like(lc) && !matches!(lc, '*' | '`' | '#' | '_') {
                            out.push(lc);
                        }
                    }
                    i = find_char_from(&chars, close + 2, ')')
                        .map(|p| p + 1)
                        .unwrap_or(close + 1);
                } else {
                    i = close + 1;
                }
                continue;
            }
        }
        // Parenthesized stage directions like (cười khúc khích).
        if c == '(' || c == '（' {
            let closing = if c == '(' { ')' } else { '）' };
            if let Some(close) = find_char_from(&chars, i + 1, closing) {
                i = close + 1;
                continue;
            }
        }
        if is_emoji_like(c) {
            i += 1;
            continue;
        }
        out.push(c);
        i += 1;
    }

    let mut cleaned = String::with_capacity(out.len());
    let mut prev_space = false;
    for ch in out.chars() {
        if ch.is_whitespace() {
            if !cleaned.is_empty() && !prev_space {
                cleaned.push(' ');
                prev_space = true;
            }
        } else {
            if matches!(ch, '.' | ',' | '!' | '?' | ';' | ':' | '…') && cleaned.ends_with(' ') {
                cleaned.pop();
            }
            cleaned.push(ch);
            prev_space = false;
        }
    }
    cleaned.trim().to_string()
}

fn expression_from_emotion(emotion: &str) -> String {
    let e = emotion.to_lowercase();
    if let Some(pose) = canonical_pose(&e) {
        return pose.to_string();
    }
    // Vowel mouth poses (LipSync A / I/E / O/U) from free-form emotion labels.
    if e.contains("mouth_a")
        || e.contains("lip_a")
        || e.contains("lipsync_a")
        || e.contains("vowel_a")
        || e.contains("khẩu hình a")
        || e.contains("khau hinh a")
    {
        return "mouth_a".to_string();
    } else if e.contains("mouth_ie")
        || e.contains("mouth_i")
        || e.contains("mouth_e")
        || e.contains("lip_ie")
        || e.contains("lip_i")
        || e.contains("lipsync_ie")
        || e.contains("vowel_ie")
        || e.contains("vowel_i")
        || e.contains("khẩu hình i")
        || e.contains("khẩu hình e")
        || e.contains("khau hinh i")
        || e.contains("khau hinh e")
    {
        return "mouth_ie".to_string();
    } else if e.contains("mouth_ou")
        || e.contains("mouth_o")
        || e.contains("mouth_u")
        || e.contains("lip_ou")
        || e.contains("lip_o")
        || e.contains("lipsync_ou")
        || e.contains("vowel_ou")
        || e.contains("vowel_o")
        || e.contains("khẩu hình o")
        || e.contains("khẩu hình u")
        || e.contains("khau hinh o")
        || e.contains("khau hinh u")
    {
        return "mouth_ou".to_string();
    }
    if e.contains("smug")
        || e.contains("mischief")
        || e.contains("cat")
        || e.contains("đắc ý")
        || e.contains("cà khịa")
        || e.contains("ranh mãnh")
    {
        "smug".to_string()
    } else if e.contains("teas")
        || e.contains("play")
        || e.contains("wink")
        || e.contains("flirt")
        || e.contains("trêu")
    {
        "wink".to_string()
    } else if e.contains("star")
        || e.contains("excit")
        || e.contains("hype")
        || e.contains("dazzl")
        || e.contains("hào hứng")
        || e.contains("mắt sao")
    {
        "starry".to_string()
    } else if e.contains("surpris")
        || e.contains("shock")
        || e.contains("amaz")
        || e.contains("startl")
        || e.contains("bất ngờ")
    {
        "surprised".to_string()
    } else if e.contains("shy")
        || e.contains("blush")
        || e.contains("embarrass")
        || e.contains("fluster")
        || e.contains("ngại")
        || e.contains("ngượng")
    {
        "shy".to_string()
    } else if e.contains("angr")
        || e.contains("mad")
        || e.contains("annoy")
        || e.contains("pout")
        || e.contains("giận")
        || e.contains("dỗi")
    {
        "angry".to_string()
    } else if e.contains("sad")
        || e.contains("sorrow")
        || e.contains("cry")
        || e.contains("tear")
        || e.contains("hurt")
        || e.contains("buồn")
        || e.contains("khóc")
    {
        "sad".to_string()
    } else if e.contains("happy")
        || e.contains("joy")
        || e.contains("cheer")
        || e.contains("smile")
        || e.contains("vui")
    {
        "happy".to_string()
    } else {
        String::new()
    }
}

fn finish_director_reply(
    emotion: String,
    style: String,
    raw_text: &str,
    fallback_expression: Option<String>,
    apply_style: bool,
) -> LlmReply {
    let (without_tags, memories, tag_expression) = extract_legacy_tags(raw_text);
    let clean_text = sanitize_spoken_text(&without_tags);
    let display_text = crate::ai::prosody::strip_prosody_for_display(&clean_text);
    let expression = tag_expression
        .or(fallback_expression)
        .unwrap_or_else(|| expression_from_emotion(&emotion));
    let speech_text = if apply_style && !display_text.is_empty() {
        crate::ai::prosody::build_styled_speech_script(&display_text, &emotion, &style)
    } else {
        display_text.clone()
    };
    LlmReply {
        text: display_text,
        speech_text,
        expression,
        emotion,
        style,
        new_memories: memories,
    }
}

fn parse_director_reply(raw: &str, apply_style: bool) -> LlmReply {
    let unfenced = strip_code_fence(raw);
    if let Some(obj) = parse_json_object(&unfenced) {
        let emotion = normalize_short_field(
            obj.get("emotion").and_then(Value::as_str),
            FALLBACK_EMOTION,
            60,
        );
        let style = normalize_short_field(
            obj.get("style").and_then(Value::as_str),
            FALLBACK_STYLE,
            220,
        );
        let raw_text = obj.get("text").and_then(Value::as_str).unwrap_or("");
        return finish_director_reply(emotion, style, raw_text, None, apply_style);
    }

    // Safe fallback: invalid JSON must never crash the speech loop.
    finish_director_reply(
        FALLBACK_EMOTION.to_string(),
        FALLBACK_STYLE.to_string(),
        &unfenced,
        None,
        apply_style,
    )
}

pub fn generate_reply(
    cfg: &AppConfig,
    history: &[ChatMessage],
    memories: &[MemoryItem],
    user_message: &str,
    images: &[String],
) -> Result<LlmReply, String> {
    let api_key = cfg.api_key.trim();
    if api_key.is_empty() {
        return Err("Chưa có API Key DeepSeek. Hãy mở Cài đặt (⚙) để dán API key.".to_string());
    }

    let apply_style = cfg.voice_enabled && cfg.ai_prosody_enabled;
    let mut sys = String::with_capacity(
        cfg.system_prompt.len()
            + memories.len() * 48
            + DIRECTOR_JSON_PROMPT.len()
            + SCREENSHOT_CONTEXT_PROMPT.len()
            + 64,
    );
    sys.push_str(&cfg.system_prompt);
    sys.push_str(DIRECTOR_JSON_PROMPT);
    if !memories.is_empty() {
        sys.push_str("\n\n[Trí nhớ dài hạn về người dùng]:\n");
        for m in memories.iter().take(20) {
            sys.push_str("- ");
            sys.push_str(&m.content);
            sys.push('\n');
        }
    }
    if !images.is_empty() {
        sys.push_str(SCREENSHOT_CONTEXT_PROMPT);
    }

    let recent_slice = if history.len() > 16 {
        &history[history.len() - 16..]
    } else {
        history
    };

    let mut messages = Vec::with_capacity(recent_slice.len() + 2);
    messages.push(serde_json::json!({
        "role": "system",
        "content": sys,
    }));

    for msg in recent_slice {
        if msg.role == "user" || msg.role == "assistant" {
            messages.push(serde_json::json!({
                "role": msg.role,
                "content": msg.content,
            }));
        }
    }

    if images.is_empty() {
        messages.push(serde_json::json!({
            "role": "user",
            "content": user_message,
        }));
    } else {
        // OpenAI-compatible multimodal content (N.E.K.O style image_url data-URL parts).
        let mut parts = Vec::with_capacity(images.len() + 1);
        parts.push(serde_json::json!({
            "type": "text",
            "text": user_message,
        }));
        for url in images {
            parts.push(serde_json::json!({
                "type": "image_url",
                "image_url": { "url": url },
            }));
        }
        messages.push(serde_json::json!({
            "role": "user",
            "content": parts,
        }));
    }

    let endpoint = format!("{}/chat/completions", cfg.api_base_url.trim_end_matches('/'));
    let body = ChatCompletionReq {
        model: &cfg.model,
        messages,
        temperature: 0.78,
        // Vision/reasoning models spend tokens on hidden reasoning before the visible reply;
        // give screenshot turns extra headroom so the final JSON content is not cut off.
        max_tokens: if images.is_empty() { 700 } else { 1000 },
        response_format: ResponseFormat { kind: "json_object" },
    };

    let resp = get_or_init_agent()
        .post(&endpoint)
        .set("Authorization", &format!("Bearer {api_key}"))
        .set("Content-Type", "application/json")
        .send_json(&body)
        .map_err(|e| match e {
            ureq::Error::Status(code, r) => {
                let err_txt = r.into_string().unwrap_or_default();
                let preview: String = err_txt.chars().take(180).collect();
                format!("Lỗi API ({code}): {preview}")
            }
            ureq::Error::Transport(t) => format!("Lỗi kết nối mạng: {t}"),
        })?;

    let parsed: ChatCompletionResp = resp
        .into_json()
        .map_err(|e| format!("Không đọc được phản hồi JSON từ LLM: {e}"))?;

    let raw = parsed
        .choices
        .into_iter()
        .next()
        .and_then(|c| c.message.content)
        .unwrap_or_default();

    let mut reply = parse_director_reply(&raw, apply_style);
    if reply.text.is_empty() {
        let who = cfg.character_name.trim();
        let who = if who.is_empty() { "Mình" } else { who };
        reply.text = format!("Hì hì, {who} nghe rồi nè! Cậu nói tiếp đi~");
        reply.speech_text = if apply_style {
            crate::ai::prosody::build_styled_speech_script(&reply.text, &reply.emotion, &reply.style)
        } else {
            reply.text.clone()
        };
    }
    Ok(reply)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_fenced_json_director_output() {
        let raw = "```json\n{\"emotion\":\"teasing\",\"style\":\"Playful, teasing.\",\"text\":\"Ơ kìa cậu~\"}\n```";
        let reply = parse_director_reply(raw, true);
        assert_eq!(reply.emotion, "teasing");
        assert_eq!(reply.style, "Playful, teasing.");
        assert_eq!(reply.text, "Ơ kìa cậu~");
        assert_eq!(reply.expression, "wink");
        assert!(reply.speech_text.starts_with("[trêu]"));
        assert!(reply.speech_text.ends_with("[/]"));
    }

    #[test]
    fn maps_all_twelve_poses_from_emotion_and_tags() {
        let cases = [
            ("neutral", "neutral"),
            ("happy", "happy"),
            ("wink", "wink"),
            ("smug", "smug"),
            ("starry", "starry"),
            ("surprised", "surprised"),
            ("shy", "shy"),
            ("angry", "angry"),
            ("sad", "sad"),
            ("mouth_a", "mouth_a"),
            ("mouth_ie", "mouth_ie"),
            ("mouth_ou", "mouth_ou"),
            ("LipSync A", "mouth_a"),
            ("LipSync I/E", "mouth_ie"),
            ("LipSync O/U", "mouth_ou"),
            ("lip_o", "mouth_ou"),
            ("vowel_i", "mouth_ie"),
            ("khẩu hình A", "mouth_a"),
            ("vowel o/u", "mouth_ou"),
        ];
        for (emo, expected) in cases {
            assert_eq!(expression_from_emotion(emo), expected, "emotion={emo}");
            let raw = format!("{{\"emotion\":\"{emo}\",\"style\":\"Neutral.\",\"text\":\"Ồ!\"}}");
            let reply = parse_director_reply(&raw, false);
            assert_eq!(reply.expression, expected, "reply emotion={emo}");
        }
        let tagged = parse_director_reply(
            "{\"emotion\":\"neutral\",\"style\":\"Neutral.\",\"text\":\"[EXP:mouth_ou] Ồ!\"}",
            false,
        );
        assert_eq!(tagged.expression, "mouth_ou");
        assert_eq!(tagged.text, "Ồ!");
        let tagged_ie = parse_director_reply(
            "{\"emotion\":\"happy\",\"style\":\"Neutral.\",\"text\":\"[EXP:lip_ie] Hì!\"}",
            false,
        );
        assert_eq!(tagged_ie.expression, "mouth_ie");
        assert_eq!(tagged_ie.text, "Hì!");
    }

    #[test]
    fn invalid_json_falls_back_and_sanitizes_markdown_emoji() {
        let raw = "```json\nnot json **chào** bạn 😊 (cười) [vui] nha~\n```";
        let reply = parse_director_reply(raw, true);
        assert_eq!(reply.emotion, "neutral");
        assert_eq!(reply.style, "Natural, warm conversational young female voice.");
        assert!(!reply.text.contains('*'));
        assert!(!reply.text.contains('😊'));
        assert!(!reply.text.contains("cười"));
        assert!(!reply.text.contains("[vui]"));
        assert!(reply.text.contains("chào"));
        assert!(reply.text.contains("nha~"));
        assert!(!reply.speech_text.is_empty());
    }
}
