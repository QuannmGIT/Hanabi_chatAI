#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Merges the per-set voice packs under assets/voice/sparkle_prebuilt/sets/<id>/
into the top-level manifest.json consumed by the desktop app.

Maintainer/offline tool only. Each set folder contains:
  catalog.json   - fixed dialogue lines belonging to that set (built by build_sparkle_prebuilt_catalog.py)
  manifest.json  - rendered entries (written by `sparkle-rvc-rust --prerender`)
  wav/<key>.wav  - rendered 48 kHz mono WAVs

Run after rendering one or more sets:
  python scripts/merge_sparkle_voice_sets.py
"""
from __future__ import annotations

import json
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PRE = ROOT / "assets" / "voice" / "sparkle_prebuilt"
CATALOG = PRE / "catalog.json"
MANIFEST = PRE / "manifest.json"


def norm(text: str) -> str:
    return " ".join(str(text or "").split())


def fnv1a64_hex(text: str) -> str:
    h = 0xCBF29CE484222325
    for b in text.encode("utf-8"):
        h ^= b
        h = (h * 0x100000001B3) & 0xFFFFFFFFFFFFFFFF
    return f"{h:016x}"


def wav_ok(path: Path) -> bool:
    try:
        raw = path.read_bytes()
    except OSError:
        return False
    if len(raw) < 44 or raw[:4] != b"RIFF" or raw[8:12] != b"WAVE":
        return False
    pos = 12
    fmt = None
    while pos + 8 <= len(raw):
        cid = raw[pos : pos + 4]
        size = struct.unpack_from("<I", raw, pos + 4)[0]
        if cid == b"fmt ":
            fmt = struct.unpack_from("<HHIIHH", raw, pos + 8)
            break
        pos += 8 + size + (size & 1)
    return bool(fmt and fmt[0] == 1 and fmt[1] == 1 and fmt[2] == 48000 and fmt[5] == 16)


def main() -> int:
    # Block the merge when fixed-line sources changed without regenerating catalogs
    # (or when a mini-game still references LLM /api/chat / placeholder lines).
    import audit_sparkle_voice_sets as audit

    pre_errors = audit.check_catalog_fresh()
    if pre_errors:
        for e in pre_errors[:30]:
            print("AUDIT ERROR:", e, file=sys.stderr)
        print(f"FAILED: {len(pre_errors)} catalog audit error(s); run build_sparkle_prebuilt_catalog.py first", file=sys.stderr)
        return 4

    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    sets = catalog.get("sets") or []
    if not sets:
        print("ERROR: catalog.json has no sets[]; run build_sparkle_prebuilt_catalog.py first", file=sys.stderr)
        return 2

    merged_entries: dict[str, dict] = {}
    packs = []
    errors: list[str] = []
    for s in sets:
        sid = s["id"]
        sdir = PRE / "sets" / sid
        s_cat = json.loads((sdir / "catalog.json").read_text(encoding="utf-8"))
        s_man_path = sdir / "manifest.json"
        if not s_man_path.is_file():
            errors.append(f"{sid}: missing manifest {s_man_path}")
            continue
        s_man = json.loads(s_man_path.read_text(encoding="utf-8"))
        entries = s_man.get("entries") or {}
        expected_keys = {fnv1a64_hex(norm(it["text"])) for it in s_cat.get("items", [])}
        missing = sorted(expected_keys - set(entries.keys()))
        extra = sorted(set(entries.keys()) - expected_keys)
        if missing:
            errors.append(f"{sid}: missing {len(missing)} rendered entries (e.g. {missing[:3]})")
        if extra:
            errors.append(f"{sid}: {len(extra)} extra entries not in set catalog")
        for key, ent in entries.items():
            rel = f"sets/{sid}/wav/{key}.wav"
            wav_path = PRE / rel
            if not wav_ok(wav_path):
                errors.append(f"{sid}: missing/invalid 48k mono 16-bit WAV {wav_path}")
                continue
            e = dict(ent)
            e["file"] = rel
            e["set"] = sid
            e["set_name"] = s["name"]
            merged_entries[key] = e
        packs.append(
            {
                "id": sid,
                "name": s["name"],
                "description": s["description"],
                "manifest": f"sets/{sid}/manifest.json",
                "wav_dir": f"sets/{sid}/wav",
                "count": len(entries),
            }
        )
        print(f"  {sid}: {s['name']} -> {len(entries)} entries")

    if errors:
        for e in errors[:30]:
            print("ERROR:", e, file=sys.stderr)
        print(f"FAILED: {len(errors)} error(s)", file=sys.stderr)
        return 3

    defaults = {
        "f0_up_key_min": -2,
        "f0_up_key_max": 0,
        "index_rate": 1.0,
        "protect": 0.0,
        "sample_rate": 48000,
    }
    merged = {
        "version": 2,
        "character": catalog.get("character", "Sparkle"),
        "generator": "sparkle-rvc-rust --prerender (Pure-Rust VieNeu-TTS-Rust + RVC v2)",
        "note": "Merged index of all named voice packs. Per-pack files live in sets/<id>/ (catalog.json + manifest.json + wav/*.wav).",
        "defaults": defaults,
        "packs": packs,
        "entries": merged_entries,
    }
    tmp = MANIFEST.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(merged, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(MANIFEST)
    total = sum(p["count"] for p in packs)
    print(f"[merge] wrote {len(merged_entries)} entries / {total} pack entries across {len(packs)} packs -> {MANIFEST}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
