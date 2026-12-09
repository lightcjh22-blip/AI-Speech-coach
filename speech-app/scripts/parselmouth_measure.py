#!/usr/bin/env python3
"""Praat/Parselmouth acoustics for speech-coach takes.

Reads a mono PCM WAV path (argv[1]) and optional JSON context on stdin:
  { "speechStart": float, "speechEnd": float, "vowelHint": "ㅏ"|null }

Prints one JSON object to stdout (no secrets). Exit 0 on success, 2 if
parselmouth missing, 1 on measurement failure.
"""

from __future__ import annotations

import json
import math
import sys


def main() -> int:
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "reason": "wav path required"}, ensure_ascii=False))
        return 1
    wav_path = sys.argv[1]
    ctx = {}
    try:
        raw = sys.stdin.read()
        if raw.strip():
            ctx = json.loads(raw)
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"ok": False, "reason": f"context json: {exc}"}, ensure_ascii=False))
        return 1

    try:
        import parselmouth  # type: ignore
        from parselmouth.praat import call  # type: ignore
    except Exception as exc:  # noqa: BLE001
        print(
            json.dumps(
                {
                    "ok": False,
                    "reason": f"Parselmouth 미설치: {exc}",
                    "engine": None,
                },
                ensure_ascii=False,
            )
        )
        return 2

    try:
        snd = parselmouth.Sound(wav_path)
        duration = float(snd.get_total_duration())
        t0 = float(ctx.get("speechStart") or 0.0)
        t1 = float(ctx.get("speechEnd") or duration)
        if not (t1 > t0):
            t0, t1 = 0.0, duration
        t0 = max(0.0, min(t0, duration))
        t1 = max(t0 + 0.01, min(t1, duration))

        pitch = snd.to_pitch(time_step=0.01, pitch_floor=75, pitch_ceiling=500)
        intensity = snd.to_intensity(minimum_pitch=75)

        f0_vals = []
        times = []
        t = t0
        while t <= t1:
            v = pitch.get_value_at_time(t)
            if v is not None and not math.isnan(v) and v > 0:
                f0_vals.append(float(v))
                times.append(t)
            t += 0.01

        inten_vals = []
        t = t0
        while t <= t1:
            v = intensity.get_value(t)
            if v is not None and not math.isnan(v):
                inten_vals.append(float(v))
            t += 0.01

        def stats(xs: list[float]) -> dict:
            if not xs:
                return {"mean": None, "min": None, "max": None, "n": 0}
            return {
                "mean": round(sum(xs) / len(xs), 3),
                "min": round(min(xs), 3),
                "max": round(max(xs), 3),
                "n": len(xs),
            }

        f0_start = None
        f0_end = None
        if len(f0_vals) >= 4:
            head = f0_vals[: max(1, len(f0_vals) // 5)]
            tail = f0_vals[-max(1, len(f0_vals) // 5) :]
            f0_start = sum(head) / len(head)
            f0_end = sum(tail) / len(tail)

        pitch_out = {
            "status": "valid" if f0_vals else "held",
            "unit": "Hz",
            "spanSec": {"start": round(t0, 3), "end": round(t1, 3)},
            "f0": stats(f0_vals),
            "f0StartHz": round(f0_start, 2) if f0_start else None,
            "f0EndHz": round(f0_end, 2) if f0_end else None,
            "endDeltaHz": round(f0_end - f0_start, 2) if f0_start and f0_end else None,
            "reason": None if f0_vals else "유성 구간에서 F0 미검출",
            "engine": "parselmouth",
        }

        intensity_out = {
            "status": "valid" if inten_vals else "held",
            "unit": "dB",
            "spanSec": {"start": round(t0, 3), "end": round(t1, 3)},
            "intensity": stats(inten_vals),
            "reason": None if inten_vals else "세기 곡선 비어 있음",
            "engine": "parselmouth",
        }

        # Formants — whole speech span mean (vowel-labeled unlock stays separate)
        formant = call(snd, "To Formant (burg)", 0.0, 5, 5500, 0.025, 50)
        f1 = call(formant, "Get mean", 1, t0, t1, "Hertz")
        f2 = call(formant, "Get mean", 2, t0, t1, "Hertz")
        formants_out = {
            "status": "held",
            "reason": "모음 경계 미확정 — 구간 평균 F1·F2는 참고용(축 해금 미사용)",
            "engine": "parselmouth",
            "spanSec": {"start": round(t0, 3), "end": round(t1, 3)},
            "unit": "Hz",
            "vowels": [],
        }
        if isinstance(f1, (int, float)) and isinstance(f2, (int, float)) and f1 > 0 and f2 > 0:
            formants_out["vowels"] = [
                {
                    "vowel": ctx.get("vowelHint"),
                    "f1": round(float(f1), 1),
                    "f2": round(float(f2), 1),
                    "approximate": True,
                    "note": "speech span mean",
                }
            ]
            # If caller marked an explicit 아 probe, promote to valid vowel measure payload
            if ctx.get("vowelHint") in ("ㅏ", "아", "a"):
                formants_out["status"] = "valid"
                formants_out["reason"] = None
                formants_out["vowels"][0]["vowel"] = "ㅏ"
                formants_out["vowels"][0]["approximate"] = False

        out = {
            "ok": True,
            "engine": "parselmouth",
            "durationSec": round(duration, 3),
            "pitch": pitch_out,
            "intensity": intensity_out,
            "formants": formants_out,
        }
        print(json.dumps(out, ensure_ascii=False))
        return 0
    except Exception as exc:  # noqa: BLE001
        print(
            json.dumps(
                {"ok": False, "reason": f"측정 실패: {exc}", "engine": "parselmouth"},
                ensure_ascii=False,
            )
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
