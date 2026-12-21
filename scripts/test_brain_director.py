#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""End-to-end test for Sparkle's Brain + Director (LLM JSON) -> TTS pipeline.

Sends 3 user utterances (teasing / surprised / comforting) to the running Sparkle app
(`/api/chat`), prints the JSON returned by DeepSeek, then sends the generated speech script
to `/api/tts` and validates the saved WAV files.

Usage:
    python scripts/test_brain_director.py [output_dir]
"""

import json
import os
import sys
import tempfile
import time
import urllib.error
import urllib.request
import wave

BASE_URL = os.environ.get("SPARKLE_BASE_URL", "http://127.0.0.1:48931").rstrip("/")

CASES = [
    (
        "teasing",
        "Này Sparkle, trêu mình một câu thật tinh nghịch xem nào!",
    ),
    (
        "surprised",
        "Lúc này cậu đang cực kỳ bất ngờ (emotion: surprised) đấy! "
        "Ôi trời ơi, tự nhiên mình nhìn thấy một con ma thật sự đang bay lơ lửng trong phòng! "
        "Hãy phản ứng thật bất ngờ trước chuyện này đi!",
    ),
    (
        "comforting",
        "Hôm nay mình mệt mỏi và buồn quá, mọi việc đều không suôn sẻ. "
        "Cậu an ủi mình vài câu được không?",
    ),
]


def post_json(path, payload, timeout):
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        BASE_URL + path,
        data=data,
        method="POST",
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.status, resp.read()


def check_wav(path):
    with open(path, "rb") as f:
        header = f.read(12)
    if header[:4] != b"RIFF" or header[8:12] != b"WAVE":
        raise RuntimeError(f"Not a RIFF/WAVE file: {path}")
    with wave.open(path, "rb") as w:
        channels = w.getnchannels()
        sampwidth = w.getsampwidth()
        framerate = w.getframerate()
        nframes = w.getnframes()
    duration = nframes / float(framerate) if framerate else 0.0
    size = os.path.getsize(path)
    if size < 10_000 or duration < 0.3:
        raise RuntimeError(
            f"Audio too small/short: size={size} duration={duration:.2f}s ({path})"
        )
    return {
        "path": path,
        "bytes": size,
        "channels": channels,
        "sample_width": sampwidth,
        "sample_rate": framerate,
        "duration_sec": round(duration, 2),
    }


def main():
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

    out_dir = (
        sys.argv[1]
        if len(sys.argv) > 1
        else os.path.join(tempfile.gettempdir(), "sparkle_director_test")
    )
    os.makedirs(out_dir, exist_ok=True)
    print(f"Base URL: {BASE_URL}")
    print(f"Audio output dir: {out_dir}\n")

    results = []
    for index, (label, prompt) in enumerate(CASES, start=1):
        print(f"=== [{index}/3] {label.upper()} ===")
        print(f"User: {prompt}")
        t0 = time.time()
        status, body = post_json("/api/chat", {"message": prompt}, timeout=180)
        chat_secs = time.time() - t0
        if status != 200:
            raise RuntimeError(f"/api/chat HTTP {status}: {body[:300]!r}")
        data = json.loads(body.decode("utf-8"))
        if not data.get("ok"):
            raise RuntimeError(f"/api/chat error: {data}")

        director_json = {
            "emotion": data.get("emotion", ""),
            "style": data.get("style", ""),
            "text": data.get("reply", ""),
        }
        print(f"DeepSeek JSON ({chat_secs:.1f}s):")
        print(json.dumps(director_json, ensure_ascii=False, indent=2))
        print(f"speech_text -> TTS: {data.get('speech_text', '')}")
        print(f"expression: {data.get('expression', '')}")

        missing = [k for k, v in director_json.items() if not str(v).strip()]
        if missing:
            raise RuntimeError(f"Missing director fields: {missing}")

        script = data.get("speech_text") or data.get("reply")
        t1 = time.time()
        status, wav_bytes = post_json("/api/tts", {"text": script}, timeout=240)
        tts_secs = time.time() - t1
        if status != 200:
            raise RuntimeError(f"/api/tts HTTP {status}: {wav_bytes[:300]!r}")
        wav_path = os.path.join(out_dir, f"{index}_{label}.wav")
        with open(wav_path, "wb") as f:
            f.write(wav_bytes)
        info = check_wav(wav_path)
        print(
            f"TTS OK ({tts_secs:.1f}s): {info['path']} | {info['bytes']} bytes | "
            f"{info['sample_rate']} Hz | {info['channels']} ch | {info['duration_sec']}s\n"
        )
        results.append({"case": label, "director": director_json, "audio": info})

    print("ALL 3 CASES PASSED")
    print(json.dumps(results, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")
        print(f"HTTP ERROR {exc.code}: {detail}", file=sys.stderr)
        sys.exit(1)
    except Exception as exc:
        print(f"TEST FAILED: {exc}", file=sys.stderr)
        sys.exit(1)
