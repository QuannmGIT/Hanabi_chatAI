#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Audits Sparkle's fixed-line voice bank and the named voice sets.

Runs offline (maintainer/CI tool; the desktop app never runs Python):
  1. Re-extracts every fixed line from live sources (outfit, auto_chat, characters,
     RPS, Guess Hand, Fools Roulette, Wager) and compares against catalog.json and
     every sets/<id>/catalog.json -> fails if a line was added/edited/removed without
     regenerating the catalog (blocks merge before rendering).
  2. Verifies no placeholder `{token}` lines are stored in the fixed-line catalog and
     that RPS / Guess Hand / Wager no longer call LLM `/api/chat` for dialogue.
  3. Verifies top-level manifest.json (version 2, packs, entries) matches the per-set
     manifests/catalogs, every entry file lives under sets/<id>/wav/<fnv>.wav, the key
     equals FNV-1a 64-bit of the whitespace-normalized text, and each WAV is a valid
     48 kHz mono 16-bit PCM file present on disk.

Usage:
  python scripts/audit_sparkle_voice_sets.py [--json]
"""
from __future__ import annotations

import argparse
import json
import re
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_sparkle_prebuilt_catalog as catmod  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
PRE = ROOT / "assets" / "voice" / "sparkle_prebuilt"
JS_DIR = ROOT / "assets" / "web" / "js"
CATALOG = PRE / "catalog.json"
MANIFEST = PRE / "manifest.json"

GAME_NO_LLM = {
    "rps_game.js": "04_tro_choi_rps",
    "guess_hand_game.js": "05_tro_choi_doan_tay",
    "fools_roulette_game.js": "06_tro_choi_fools_roulette",
    "wager_engine.js": "07_tro_choi_wager",
}


def norm(text: str) -> str:
    return " ".join(str(text or "").split())


def fnv1a64_hex(text: str) -> str:
    h = 0xCBF29CE484222325
    for b in text.encode("utf-8"):
        h ^= b
        h = (h * 0x100000001B3) & 0xFFFFFFFFFFFFFFFF
    return f"{h:016x}"


def is_valid_wav_48k_mono16(path: Path) -> tuple[bool, str]:
    try:
        raw = path.read_bytes()
    except OSError as exc:
        return False, f"unreadable: {exc}"
    if len(raw) < 44 or raw[:4] != b"RIFF" or raw[8:12] != b"WAVE":
        return False, "not a RIFF/WAVE file"
    pos = 12
    fmt = None
    while pos + 8 <= len(raw):
        cid = raw[pos : pos + 4]
        size = struct.unpack_from("<I", raw, pos + 4)[0]
        if cid == b"fmt " and pos + 8 + 16 <= len(raw):
            fmt = struct.unpack_from("<HHIIHH", raw, pos + 8)
            break
        pos += 8 + size + (size & 1)
    if not fmt:
        return False, "missing fmt chunk"
    audio_fmt, channels, rate, _byte_rate, _align, bits = fmt
    if audio_fmt != 1 or channels != 1 or rate != 48000 or bits != 16:
        return False, f"expected pcm s16le 48k mono, got fmt={audio_fmt} ch={channels} sr={rate} bits={bits}"
    return True, ""


def check_catalog_fresh() -> list[str]:
    """Re-extracts fixed lines from live sources and verifies catalog.json + set catalogs."""
    errors: list[str] = []
    live_items, _ = catmod.collect_items()
    live_by_text = {it["text"]: it for it in live_items}

    if not CATALOG.is_file():
        return [f"missing {CATALOG}"]
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    cat_items = catalog.get("items") or []
    cat_by_text = {it["text"]: it for it in cat_items}

    if catalog.get("version") != 2:
        errors.append(f"catalog.json version={catalog.get('version')} (expected 2 with sets[])")
    declared_sets = catalog.get("sets") or []
    expected_ids = [s["id"] for s in catmod.SETS]
    got_ids = [s.get("id") for s in declared_sets]
    if got_ids != expected_ids:
        errors.append(f"catalog sets mismatch: got {got_ids}, expected {expected_ids}")

    live_texts = set(live_by_text)
    cat_texts = set(cat_by_text)
    missing_in_catalog = sorted(live_texts - cat_texts)
    stale_in_catalog = sorted(cat_texts - live_texts)
    if missing_in_catalog:
        errors.append(
            f"catalog stale: {len(missing_in_catalog)} live fixed line(s) missing from catalog.json "
            f"(re-run build_sparkle_prebuilt_catalog.py), e.g. {missing_in_catalog[:3]}"
        )
    if stale_in_catalog:
        errors.append(
            f"catalog stale: {len(stale_in_catalog)} line(s) no longer present in sources, "
            f"e.g. {stale_in_catalog[:3]}"
        )

    for text, it in live_by_text.items():
        if catmod.PLACEHOLDER.search(text):
            errors.append(f"placeholder line in fixed-line sources: {text!r}")
        if not catmod.VIET.search(text):
            errors.append(f"non-Vietnamese fixed line extracted: {text!r}")
        cit = cat_by_text.get(text)
        if cit is None:
            continue
        for key in ("emotion", "preset", "source", "set"):
            if cit.get(key) != it.get(key):
                errors.append(
                    f"catalog metadata mismatch for {text[:60]!r}: {key}="
                    f"{cit.get(key)!r} != live {it.get(key)!r}"
                )

    # Per-set catalog files must equal the slice of top-level items.
    for sdef in catmod.SETS:
        sid = sdef["id"]
        spath = PRE / "sets" / sid / "catalog.json"
        if not spath.is_file():
            errors.append(f"missing per-set catalog {spath}")
            continue
        scat = json.loads(spath.read_text(encoding="utf-8"))
        expected = [it for it in live_items if it["set"] == sid]
        got = scat.get("items") or []
        exp_texts = [it["text"] for it in expected]
        got_texts = [it["text"] for it in got]
        if exp_texts != got_texts:
            only_exp = sorted(set(exp_texts) - set(got_texts))
            only_got = sorted(set(got_texts) - set(exp_texts))
            errors.append(
                f"set {sid} catalog out of sync: missing={len(only_exp)} extra={len(only_got)} "
                f"e.g. {(only_exp or only_got)[:2]}"
            )
        if scat.get("count") != len(got):
            errors.append(f"set {sid} catalog count={scat.get('count')} != items {len(got)}")

    # Mini-games must be local-only: no LLM /api/chat call and no placeholder local line.
    for fn, sid in GAME_NO_LLM.items():
        fpath = JS_DIR / fn
        if not fpath.is_file():
            errors.append(f"missing game source {fpath}")
            continue
        src = fpath.read_text(encoding="utf-8")
        # Ignore comments so explanatory mentions of /api/chat don't trip the audit.
        src_nc = re.sub(r"/\*.*?\*/", "", src, flags=re.S)
        src_nc = re.sub(r"//[^\n]*", "", src_nc)
        if re.search(r"fetch\s*\(\s*['\"`]/api/chat", src_nc) or "/api/chat" in src_nc:
            errors.append(f"{fn}: still references /api/chat (mini-game dialogue must be local-only)")
        for m in re.finditer(r"\{\s*t\s*:\s*", src_nc):
            p = catmod.parse_js_string(src_nc, m.end())
            if p and catmod.PLACEHOLDER.search(p[0]):
                errors.append(f"{fn}: placeholder line in game pool: {p[0]!r}")
        # Every local line in this game's set must be in the merged manifest later.
        if not any(it["source"] == fn for it in live_items):
            errors.append(f"{fn}: no fixed lines were extracted for set {sid}")
    return errors


def check_manifest() -> tuple[list[str], dict]:
    """Verifies top-level manifest + per-set manifests + WAV files."""
    errors: list[str] = []
    stats: dict = {}
    if not MANIFEST.is_file():
        return [f"missing {MANIFEST}"], stats
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    if manifest.get("version") != 2:
        errors.append(f"manifest.json version={manifest.get('version')} (expected 2)")
    entries = manifest.get("entries") or {}
    packs = manifest.get("packs") or []
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    cat_items = catalog.get("items") or []
    cat_by_key = {fnv1a64_hex(norm(it["text"])): it for it in cat_items}

    if len(cat_by_key) != len(cat_items):
        errors.append("catalog.json has duplicate normalized texts")
    if set(entries) != set(cat_by_key):
        missing = sorted(set(cat_by_key) - set(entries))
        extra = sorted(set(entries) - set(cat_by_key))
        errors.append(
            f"manifest entries != catalog keys: missing={len(missing)} extra={len(extra)} "
            f"e.g. {(missing or extra)[:3]}"
        )

    expected_ids = [s["id"] for s in catmod.SETS]
    if [p.get("id") for p in packs] != expected_ids:
        errors.append(f"manifest packs mismatch: got {[p.get('id') for p in packs]}, expected {expected_ids}")
    pack_by_id = {p["id"]: p for p in packs}

    for p in packs:
        sid = p["id"]
        sdir = PRE / "sets" / sid
        if p.get("wav_dir") != f"sets/{sid}/wav":
            errors.append(f"pack {sid}: unexpected wav_dir {p.get('wav_dir')!r}")
        if p.get("manifest") != f"sets/{sid}/manifest.json":
            errors.append(f"pack {sid}: unexpected manifest path {p.get('manifest')!r}")
        sm_path = sdir / "manifest.json"
        if not sm_path.is_file():
            errors.append(f"pack {sid}: missing per-set manifest {sm_path}")
            continue
        sm = json.loads(sm_path.read_text(encoding="utf-8"))
        sm_entries = sm.get("entries") or {}
        s_cat = json.loads((sdir / "catalog.json").read_text(encoding="utf-8"))
        s_keys = {fnv1a64_hex(norm(it["text"])) for it in s_cat.get("items", [])}
        if set(sm_entries) != s_keys:
            errors.append(
                f"pack {sid}: per-set manifest keys != set catalog "
                f"(missing={len(s_keys - set(sm_entries))}, extra={len(set(sm_entries) - s_keys)})"
            )
        if p.get("count") != len(sm_entries):
            errors.append(f"pack {sid}: pack count={p.get('count')} != manifest entries {len(sm_entries)}")

    wav_checked = 0
    for key, ent in entries.items():
        text = ent.get("text", "")
        ntext = norm(text)
        if fnv1a64_hex(ntext) != key:
            errors.append(f"entry {key}: key != FNV64(normalized text {ntext[:40]!r})")
        cit = cat_by_key.get(key)
        if cit is None:
            continue
        if ent.get("text") != cit.get("text"):
            errors.append(f"entry {key}: text differs from catalog")
        sid = cit.get("set")
        if ent.get("set") != sid:
            errors.append(f"entry {key}: set={ent.get('set')!r} != catalog set {sid!r}")
        if ent.get("set_name") != cit.get("set_name"):
            errors.append(f"entry {key}: set_name={ent.get('set_name')!r} != catalog")
        if ent.get("preset") != cit.get("preset"):
            errors.append(f"entry {key}: preset={ent.get('preset')!r} != catalog {cit.get('preset')!r}")
        if ent.get("f0_up_key") != -1 and not (-2 <= int(ent.get("f0_up_key", 99)) <= 0):
            errors.append(f"entry {key}: f0_up_key out of [-2..0]: {ent.get('f0_up_key')}")
        if float(ent.get("index_rate", -1)) != 1.0:
            errors.append(f"entry {key}: index_rate != 1.0")
        if float(ent.get("protect", -1)) != 0.0:
            errors.append(f"entry {key}: protect != 0.0")
        exp_file = f"sets/{sid}/wav/{key}.wav"
        if ent.get("file") != exp_file:
            errors.append(f"entry {key}: file={ent.get('file')!r} != {exp_file!r}")
        wav_path = PRE / exp_file
        if not wav_path.is_file():
            errors.append(f"entry {key}: missing WAV {exp_file}")
            continue
        ok, why = is_valid_wav_48k_mono16(wav_path)
        if not ok:
            errors.append(f"entry {key}: invalid WAV {exp_file}: {why}")
        wav_checked += 1

    # Set folder must not keep stray WAVs not referenced by its manifest.
    for p in packs:
        sid = p["id"]
        wav_dir = PRE / "sets" / sid / "wav"
        if not wav_dir.is_dir():
            errors.append(f"pack {sid}: missing wav dir {wav_dir}")
            continue
        declared = {
            f"{key}.wav"
            for key, ent in entries.items()
            if ent.get("set") == sid and ent.get("file") == f"sets/{sid}/wav/{key}.wav"
        }
        on_disk = {f.name for f in wav_dir.glob("*.wav")}
        stray = sorted(on_disk - declared)
        if stray:
            errors.append(f"pack {sid}: {len(stray)} stray WAV(s) not in manifest, e.g. {stray[:3]}")

    stats = {
        "packs": len(packs),
        "entries": len(entries),
        "catalog_items": len(cat_items),
        "wav_checked": wav_checked,
        "pack_counts": {p["id"]: p.get("count") for p in packs},
        "pack_names": {p["id"]: p.get("name") for p in packs},
    }
    return errors, stats


def run_audit(as_json: bool = False) -> tuple[list[str], dict]:
    errors = check_catalog_fresh()
    man_errors, stats = check_manifest()
    errors.extend(man_errors)
    if as_json:
        print(json.dumps({"ok": not errors, "errors": errors, "stats": stats}, ensure_ascii=False, indent=2))
    else:
        print(f"[audit] packs={stats.get('packs')} entries={stats.get('entries')} "
              f"catalog_items={stats.get('catalog_items')} wavs_checked={stats.get('wav_checked')}")
        for sid, name in (stats.get("pack_names") or {}).items():
            print(f"  {sid}: {name} -> {stats['pack_counts'].get(sid)} câu")
        if errors:
            print(f"[audit] FAILED with {len(errors)} error(s):", file=sys.stderr)
            for e in errors[:60]:
                print(f"  - {e}", file=sys.stderr)
            if len(errors) > 60:
                print(f"  ... +{len(errors) - 60} more", file=sys.stderr)
        else:
            print("[audit] PASS: 0 missing, 0 placeholder, all named sets + 48k WAVs valid")
    return errors, stats


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", action="store_true", help="emit machine-readable JSON")
    args = ap.parse_args()
    errors, _ = run_audit(as_json=args.json)
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
