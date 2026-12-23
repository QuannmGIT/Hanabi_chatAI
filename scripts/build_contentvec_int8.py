# -*- coding: utf-8 -*-
"""Build `contentvec.int8.onnx` (INT8 dynamic quantization of MatMul weights).

The RVC sidecar prefers `models/contentvec.int8.onnx` when it exists and falls
back to the original `contentvec.onnx` (which is never overwritten).

Usage:
    python scripts/build_contentvec_int8.py [--models-dir <dir>] [--force]

Requires `onnx` + `onnxruntime` (pip install onnx onnxruntime).
A/B results on 4 sample sentences (RTX 3050 6GB + Ryzen 5 7640HS):
  - size: 378.6 MB -> 122.5 MB
  - sidecar RSS after load: ~1656 MB -> ~1365 MB (~290 MB lower)
  - warm RVC latency: ~1.0-1.8 s -> ~0.72-0.98 s
  - output vs original: log-spectrum distance ~1.2-1.3 dB, which is BELOW the
    run-to-run nondeterminism noise floor (~4.3 dB on identical repeated calls).
"""
import argparse
import os
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_MODELS_DIR = os.path.join(
    ROOT, "assets", "voice", "Sparkle_RVC_Rust_Pack", "sparkle-rvc-rust", "models"
)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--models-dir", default=DEFAULT_MODELS_DIR)
    ap.add_argument("--force", action="store_true", help="overwrite existing contentvec.int8.onnx")
    args = ap.parse_args()

    try:
        import onnx  # noqa: F401
        from onnxruntime.quantization import QuantType, quantize_dynamic
    except Exception as ex:  # pragma: no cover
        sys.exit("Missing dependencies (pip install onnx onnxruntime): %r" % (ex,))

    src = os.path.join(args.models_dir, "contentvec.onnx")
    dst = os.path.join(args.models_dir, "contentvec.int8.onnx")
    if not os.path.isfile(src):
        sys.exit("Missing source model: %s" % src)
    if os.path.exists(dst) and not args.force:
        print("Already exists (use --force to rebuild): %s" % dst)
        return

    t0 = time.time()
    quantize_dynamic(
        src,
        dst,
        op_types_to_quantize=["MatMul"],
        per_channel=True,
        reduce_range=False,
        weight_type=QuantType.QInt8,
    )
    print(
        "OK %s: %.1f MB -> %.1f MB in %.1f s"
        % (dst, os.path.getsize(src) / 1e6, os.path.getsize(dst) / 1e6, time.time() - t0)
    )


if __name__ == "__main__":
    main()
