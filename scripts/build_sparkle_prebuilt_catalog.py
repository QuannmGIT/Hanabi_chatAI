#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Builds the offline catalog of fixed Sparkle dialogue lines.

This script is a maintainer/offline tool only. The desktop app never runs Python:
the catalog is consumed by `sparkle-rvc-rust --prerender`, which renders every fixed
line through the Pure-Rust pipeline (VieNeu-TTS-Rust -> Sparkle RVC v2) into
`assets/voice/sparkle_prebuilt/sets/<set>/wav/*.wav` + per-set `manifest.json`,
then merged into the top-level `manifest.json` by `merge_sparkle_voice_sets.py`.

Sources scanned (all in assets/web/js):
  - outfit_reactions.js  (all L('...', expr) pools)
  - outfit_commands.js   (all L('...', expr) pools, skips `{placeholder}` templates)
  - auto_chat.js         (all L('...', expr) local idle-chat pools)
  - rps_game.js          ({ t: '...', e: '...' } local fallback pools)
  - guess_hand_game.js   ({ t: '...', e: '...' } local fallback pools)
  - wager_engine.js      (FALLBACK_LINES pools, skips `{placeholder}` templates)
  - characters_ui.js     (FALLBACK_REACTIONS + Evanescia greeting/reactions)
  - src/data/characters.rs (built-in Sparkle greeting/reactions)
  - %LOCALAPPDATA%/SparkleRust/characters.json (currently active character cards)
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
JS_DIR = ROOT / "assets" / "web" / "js"

VIET = re.compile(
    r"[ăâđêôơưáàảãạắằẳẵặấầẩẫậéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ]",
    re.I,
)
PLACEHOLDER = re.compile(r"\{[A-Za-z_][A-Za-z0-9_]*\}")

# Each voice "set" is stored in its own folder under assets/voice/sparkle_prebuilt/sets/<id>/
# (catalog.json + manifest.json + wav/*.wav) so individual sets can be edited/re-rendered
# without touching the others. The top-level manifest.json is the merged index used by the app.
SETS: list[dict] = [
    {
        "id": "01_giao_tiep_co_ban",
        "name": "Giao tiếp cơ bản",
        "description": "Lời chào, phản ứng nhân vật và câu mặc định khi mở ứng dụng",
        "sources": ["characters_ui.js", "characters.rs", "characters.json"],
    },
    {
        "id": "02_trang_phuc",
        "name": "Phản ứng trang phục",
        "description": "Câu thoại khi thay đổi/mặc/tháo trang phục và phụ kiện",
        "sources": ["outfit_reactions.js", "outfit_commands.js"],
    },
    {
        "id": "03_tro_chuyen_tu_dong",
        "name": "Trò chuyện tự động",
        "description": "Câu thoại tự bắt chuyện khi người dùng im lặng",
        "sources": ["auto_chat.js"],
    },
    {
        "id": "04_tro_choi_rps",
        "name": "Trò chơi Oẳn Tù Tì",
        "description": "Câu thoại local của mini-game Oẳn Tù Tì (đã tắt LLM thoại game)",
        "sources": ["rps_game.js"],
    },
    {
        "id": "05_tro_choi_doan_tay",
        "name": "Trò chơi Đoán Tay",
        "description": "Câu thoại local của mini-game Đoán Tay (đã tắt LLM thoại game)",
        "sources": ["guess_hand_game.js"],
    },
    {
        "id": "06_tro_choi_fools_roulette",
        "name": "Trò chơi Fools Roulette",
        "description": "Toàn bộ câu thoại local của mini-game Fools Roulette",
        "sources": ["fools_roulette_game.js"],
    },
    {
        "id": "07_tro_choi_wager",
        "name": "Trò chơi Cược Đồ",
        "description": "Câu thoại local của Wager/Cược Đồ (đã tắt LLM thoại game)",
        "sources": ["wager_engine.js"],
    },
]
SOURCE_TO_SET: dict[str, dict] = {}
for _s in SETS:
    for _src in _s["sources"]:
        SOURCE_TO_SET[_src] = _s


def set_for_source(source: str) -> dict:
    return SOURCE_TO_SET.get(source) or SETS[0]


def unescape_js(s: str) -> str:
    out = []
    i = 0
    n = len(s)
    while i < n:
        c = s[i]
        if c == "\\" and i + 1 < n:
            nxt = s[i + 1]
            mp = {"n": "\n", "r": "\r", "t": "\t", "\\": "\\", "'": "'", '"': '"', "`": "`"}
            if nxt in mp:
                out.append(mp[nxt])
                i += 2
                continue
            if nxt == "u" and i + 5 < n:
                try:
                    out.append(chr(int(s[i + 2 : i + 6], 16)))
                    i += 6
                    continue
                except Exception:
                    pass
            out.append(nxt)
            i += 2
            continue
        out.append(c)
        i += 1
    return "".join(out)


def parse_js_string(src: str, pos: int):
    """Parse a JS quoted string at `pos`; returns (value, end_index_after_quote) or None."""
    if pos >= len(src) or src[pos] not in "'\"`":
        return None
    q = src[pos]
    j = pos + 1
    buf = []
    while j < len(src):
        c = src[j]
        if c == "\\":
            buf.append(c)
            if j + 1 < len(src):
                buf.append(src[j + 1])
                j += 2
            else:
                j += 1
            continue
        if c == q:
            return unescape_js("".join(buf)), j + 1
        if q != "`" and c == "\n":
            return None
        buf.append(c)
        j += 1
    return None


def iter_js_strings(src: str):
    """Yield (start, value) for all quoted JS string literals (skips comments)."""
    i = 0
    n = len(src)
    while i < n:
        c = src[i]
        if c == "/" and i + 1 < n and src[i + 1] == "/":
            j = src.find("\n", i)
            i = n if j < 0 else j + 1
            continue
        if c == "/" and i + 1 < n and src[i + 1] == "*":
            j = src.find("*/", i + 2)
            i = n if j < 0 else j + 2
            continue
        if c in "'\"`":
            parsed = parse_js_string(src, i)
            if parsed is not None:
                val, end = parsed
                yield i, val
                i = end
                continue
        i += 1


def norm_text(text: str) -> str:
    return re.sub(r"\s+", " ", str(text or "").strip())


def preset_for(raw: str | None) -> str:
    """Mirror of src/voice/sparkle_rvc.rs `emotion_for_preset` for offline rendering."""
    s = str(raw or "").strip().lower()
    if s in ("default_playful", "teasing_smug", "excited_win", "shy_blush", "calm_mysterious"):
        return s
    if not s:
        return "default_playful"
    if (
        any(k in s for k in ("smug", "teas", "winktease", "tongue", "trick", "proud", "smirk"))
        or "trêu" in s
        or s == "tinhnghich"
    ):
        return "teasing_smug"
    if (
        any(
            k in s
            for k in (
                "excited",
                "starry",
                "laugh",
                "sparkle",
                "victory",
                "celebrat",
                "cheer",
            )
        )
        or ("win" in s and "wink" not in s)
        or "vui" in s
        or "phấn" in s
    ):
        return "excited_win"
    if any(
        k in s
        for k in ("shy", "blush", "pout", "embarrass", "timid", "bashful", "kiss")
    ) or "ngượng" in s or "thẹn" in s:
        return "shy_blush"
    if any(
        k in s
        for k in ("calm", "mysterious", "serious", "angry", "surpris", "sad")
    ) or "bí ẩn" in s or "nghiêm" in s:
        return "calm_mysterious"
    return "default_playful"


def add(items: list[dict], seen: set[str], text: str, emotion: str = "happy", source: str = ""):
    if not isinstance(text, str):
        return
    t = norm_text(text)
    if len(t) < 2 or t in seen:
        return
    if not VIET.search(t):
        return
    if PLACEHOLDER.search(t):
        return
    seen.add(t)
    sdef = set_for_source(source)
    items.append(
        {
            "text": t,
            "emotion": str(emotion or "happy").strip() or "happy",
            "preset": preset_for(emotion),
            "source": source,
            "set": sdef["id"],
            "set_name": sdef["name"],
        }
    )


def extract_L_calls(src: str, items: list[dict], seen: set[str], source: str):
    for m in re.finditer(r"(?<![\w$.])L\s*\(\s*", src):
        p = parse_js_string(src, m.end())
        if not p:
            continue
        text, end = p
        emotion = "happy"
        # Optional second argument: L('...', 'expression')
        after = src[end:]
        m2 = re.match(r"\s*,\s*", after)
        if m2:
            p2 = parse_js_string(src, end + m2.end())
            if p2:
                emotion = p2[0] or "happy"
        add(items, seen, text, emotion, source)


def extract_t_entries(src: str, items: list[dict], seen: set[str], source: str):
    for m in re.finditer(r"\{\s*t\s*:\s*", src):
        p = parse_js_string(src, m.end())
        if not p:
            continue
        text, end = p
        emotion = "happy"
        tail = src[end : end + 160]
        me = re.search(r"\be\s*:\s*", tail)
        if me:
            p2 = parse_js_string(src, end + me.end())
            if p2:
                emotion = p2[0] or "happy"
        add(items, seen, text, emotion, source)


def extract_fools_entries(src: str, items: list[dict], seen: set[str], source: str):
    """fools_roulette_game.js: `var LINES = { kind: [ { t: '...', e: '...', emo: 'preset' } ] }`.

    `emo` is the RVC emotion preset actually passed to sayLine by the game, so it takes
    priority over the pose expression `e` when choosing the pre-render preset.
    """
    m = re.search(r"var\s+LINES\s*=\s*\{(.*?)\n\s*\};", src, re.S)
    if not m:
        return
    block = m.group(1)
    for tm in re.finditer(r"\{\s*t\s*:\s*", block):
        p = parse_js_string(block, tm.end())
        if not p:
            continue
        text, end = p
        tail = block[end : end + 220]
        close = tail.find("}")
        if close >= 0:
            tail = tail[:close]
        emotion = "happy"
        for key in ("emo", "e"):
            me = re.search(r"\b" + key + r"\s*:\s*", tail)
            if me:
                p2 = parse_js_string(tail, me.end())
                if p2 and p2[0]:
                    emotion = p2[0]
                    break
        add(items, seen, text, emotion, source)


def parse_string_array(src: str, start: int, end: int) -> list[str]:
    out = []
    for pos, val in iter_js_strings(src[start:end]):
        out.append(val)
    return out


def collect_items() -> tuple[list[dict], dict[str, int]]:
    """Scans every fixed-line source and returns (unique items, per-source counts).

    Shared by the catalog builder and `audit_sparkle_voice_sets.py` so the audit
    re-extracts from live JS/Rust sources and fails if catalog/manifest are stale.
    """
    items: list[dict] = []
    seen: set[str] = set()
    per_source: dict[str, int] = {}

    def run_file(fn: str, fn_extract, label: str | None = None):
        src = (JS_DIR / fn).read_text(encoding="utf-8")
        before = len(items)
        fn_extract(src, items, seen, fn)
        per_source[label or fn] = len(items) - before

    for fn in ("outfit_reactions.js", "outfit_commands.js", "auto_chat.js"):
        run_file(fn, lambda src, it, sn, name: extract_L_calls(src, it, sn, name))

    for fn in ("rps_game.js", "guess_hand_game.js"):
        run_file(fn, lambda src, it, sn, name: extract_t_entries(src, it, sn, name))

    # fools_roulette_game.js: LINES pools ({ t, e, emo })
    run_file("fools_roulette_game.js", lambda src, it, sn, name: extract_fools_entries(src, it, sn, name))

    # wager_engine.js: top-level FALLBACK_LINES pools
    wager_src = (JS_DIR / "wager_engine.js").read_text(encoding="utf-8")
    before = len(items)
    m = re.search(r"var\s+FALLBACK_LINES\s*=\s*\{(.*?)\n\s*\};", wager_src, re.S)
    if m:
        block = m.group(1)
        key_expr = {
            "proposal": "smug",
            "decline": "smug",
            "accept": "happy",
            "char_win_double": "starry",
            "char_win_reequip_two": "happy",
            "char_win_reequip_one": "happy",
            "player_win_items": "shy",
            "player_win_no_items": "smug",
        }
        for km in re.finditer(r"([A-Za-z_][A-Za-z0-9_]*)\s*:\s*\[(.*?)\]\s*,?", block, re.S):
            key = km.group(1)
            for val in parse_string_array(km.group(2), 0, len(km.group(2))):
                add(items, seen, val, key_expr.get(key, "happy"), "wager_engine.js")
    per_source["wager_engine.js"] = len(items) - before

    # characters_ui.js: FALLBACK_REACTIONS + Evanescia card greeting/reactions
    cu_src = (JS_DIR / "characters_ui.js").read_text(encoding="utf-8")
    before = len(items)
    m = re.search(r"const\s+FALLBACK_REACTIONS\s*=\s*\[(.*?)\];", cu_src, re.S)
    if m:
        for val in parse_string_array(m.group(1), 0, len(m.group(1))):
            add(items, seen, val, "happy", "characters_ui.js")
    m = re.search(r"const\s+EVANESCIA_CARD\s*=\s*\{(.*?)\n\s*\};", cu_src, re.S)
    if m:
        card_block = m.group(1)
        mg = re.search(r"greeting\s*:\s*", card_block)
        if mg:
            p = parse_js_string(card_block, mg.end())
            if p:
                add(items, seen, p[0], "happy", "characters_ui.js")
        mr = re.search(r"reaction_lines\s*:\s*\[(.*?)\]", card_block, re.S)
        if mr:
            for val in parse_string_array(mr.group(1), 0, len(mr.group(1))):
                add(items, seen, val, "happy", "characters_ui.js")
    per_source["characters_ui.js"] = len(items) - before

    # src/data/characters.rs: built-in Sparkle defaults only (not tests / char editor copy)
    cr_path = ROOT / "src" / "data" / "characters.rs"
    before = len(items)
    if cr_path.is_file():
        cr_full = cr_path.read_text(encoding="utf-8")
        start = cr_full.find("fn seeded_sparkle")
        end = cr_full.find("impl CharacterStore", start if start >= 0 else 0)
        cr = cr_full[start:end] if start >= 0 and end > start else ""
        for m in re.finditer(r'greeting\s*:\s*"((?:\\.|[^"\\])*)"', cr):
            try:
                val = json.loads('"' + m.group(1) + '"')
            except Exception:
                val = m.group(1)
            add(items, seen, val, "happy", "characters.rs")
        for m in re.finditer(r"reaction_lines\s*:\s*vec!\[(.*?)\]", cr, re.S):
            for sm in re.finditer(r'"((?:\\.|[^"\\])*)"', m.group(1)):
                try:
                    val = json.loads('"' + sm.group(1) + '"')
                except Exception:
                    val = sm.group(1)
                add(items, seen, val, "happy", "characters.rs")
    per_source["characters.rs"] = len(items) - before

    # Active character cards (%LOCALAPPDATA%/SparkleRust/characters.json)
    before = len(items)
    local_app = os.environ.get("LOCALAPPDATA")
    if local_app:
        cj = Path(local_app) / "SparkleRust" / "characters.json"
        if cj.is_file():
            try:
                data = json.loads(cj.read_text(encoding="utf-8"))
                for ch in data.get("characters") or []:
                    add(items, seen, ch.get("greeting") or "", "happy", "characters.json")
                    for line in ch.get("reaction_lines") or []:
                        add(items, seen, line, "happy", "characters.json")
            except Exception as exc:
                print(f"[catalog] skip characters.json: {exc}", file=sys.stderr)
    per_source["characters.json"] = len(items) - before

    return items, per_source


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument(
        "--out",
        default=str(ROOT / "assets" / "voice" / "sparkle_prebuilt" / "catalog.json"),
        help="Output catalog JSON path",
    )
    args = ap.parse_args()

    items, per_source = collect_items()

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    sets_dir = out_path.parent / "sets"
    per_set_counts: dict[str, int] = {}
    for sdef in SETS:
        sid = sdef["id"]
        set_items = [it for it in items if it.get("set") == sid]
        sdir = sets_dir / sid
        sdir.mkdir(parents=True, exist_ok=True)
        set_payload = {
            "version": 1,
            "set": sid,
            "set_name": sdef["name"],
            "description": sdef["description"],
            "character": "Sparkle",
            "sources": sdef["sources"],
            "note": "Catalog riêng của bộ giọng này. Render bằng: sparkle-rvc-rust --prerender --catalog <file> --out <folder>",
            "count": len(set_items),
            "items": set_items,
        }
        (sdir / "catalog.json").write_text(
            json.dumps(set_payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        per_set_counts[sid] = len(set_items)

    payload = {
        "version": 2,
        "character": "Sparkle",
        "note": "Fixed dialogue catalog for offline pre-rendering (no placeholders, deduplicated by normalized text). Per-set catalogs live in sets/<set>/catalog.json.",
        "counts": per_source,
        "set_counts": per_set_counts,
        "sets": [
            {
                "id": s["id"],
                "name": s["name"],
                "description": s["description"],
                "sources": s["sources"],
                "catalog": f"sets/{s['id']}/catalog.json",
                "manifest": f"sets/{s['id']}/manifest.json",
                "wav_dir": f"sets/{s['id']}/wav",
                "count": per_set_counts.get(s["id"], 0),
            }
            for s in SETS
        ],
        "items": items,
    }
    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[catalog] wrote {len(items)} unique lines -> {out_path}")
    for k, v in per_source.items():
        print(f"  {k}: +{v}")
    for s in SETS:
        print(f"  set {s['id']} ({s['name']}): {per_set_counts.get(s['id'], 0)} lines")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
