#!/usr/bin/env python3
"""Generate Duet's signature Android notification sound.

Identity: the existing Duet plum chime (Windows/web, PR #105,
src/desktop/desktop.js playNotificationChime) — A4 -> C#5 -> E5.
This renders the same three notes as a soft marimba/pluck "duet":
two voices answering each other (voice 1: A4, voice 2: C#5, both
together on E5 with a quiet A4 harmony underneath), faint octave
shimmer partials and a gentle generated-reverb tail. ~0.95 s,
pleasant at low volume, peak-normalised, no clipping.

Outputs:
  android/app/src/main/res/raw/duet_chime.wav   (channel sound)
  preview mp3 path from argv[1] if given (needs ffmpeg)

Run: python3 scripts/generate-notification-sound.py [preview.mp3]
"""
import math
import os
import struct
import subprocess
import sys
import wave

SR = 44100
DURATION = 0.95
# (start_s, freq_hz, gain, pan -1..1, decay_tau_s)
NOTES = [
    (0.00, 440.00, 0.85, -0.25, 0.16),   # A4  voice 1
    (0.11, 554.37, 0.80, 0.25, 0.16),    # C#5 voice 2 answers
    (0.22, 659.25, 0.95, 0.0, 0.24),     # E5  both together
    (0.22, 440.00, 0.28, -0.1, 0.24),    # A4 harmony under E5
    (0.33, 1318.51, 0.10, 0.15, 0.30),   # E6 shimmer sparkle
]
# Marimba/pluck partials: (multiple, gain, decay scale)
PARTIALS = [(1.0, 1.0, 1.0), (2.0, 0.22, 0.55), (3.0, 0.07, 0.35), (4.2, 0.035, 0.25)]


def render():
    n = int(SR * DURATION)
    left = [0.0] * n
    right = [0.0] * n
    for start, freq, gain, pan, tau in NOTES:
        start_i = int(start * SR)
        lgain = gain * math.sqrt((1 - pan) / 2) * math.sqrt(2)
        rgain = gain * math.sqrt((1 + pan) / 2) * math.sqrt(2)
        for i in range(start_i, n):
            t = (i - start_i) / SR
            attack = min(1.0, t / 0.005)  # 5 ms soft attack, no click
            sample = 0.0
            for mult, pgain, dscale in PARTIALS:
                env = attack * math.exp(-t / (tau * dscale))
                if env < 0.0005:
                    continue
                sample += pgain * env * math.sin(2 * math.pi * freq * mult * t)
            if sample == 0.0 and t > tau * 6:
                break
            left[i] += sample * lgain
            right[i] += sample * rgain
    # Gentle shimmer reverb: a few decaying stereo echo taps.
    for delay_s, wet, swap in [(0.07, 0.16, True), (0.13, 0.11, False),
                               (0.21, 0.07, True), (0.32, 0.045, False)]:
        d = int(delay_s * SR)
        src_l, src_r = list(left), list(right)
        for i in range(d, n):
            left[i] += wet * (src_r[i - d] if swap else src_l[i - d])
            right[i] += wet * (src_l[i - d] if swap else src_r[i - d])
    # Fade the tail to silence, then peak-normalise (no clipping).
    fade = int(0.09 * SR)
    for i in range(fade):
        k = 1 - i / fade
        left[n - fade + i] *= k
        right[n - fade + i] *= k
    peak = max(max(abs(v) for v in left), max(abs(v) for v in right), 1e-9)
    scale = 0.89 / peak
    return [(l * scale, r * scale) for l, r in zip(left, right)]


def write_wav(path, frames):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with wave.open(path, "wb") as wav:
        wav.setnchannels(2)
        wav.setsampwidth(2)
        wav.setframerate(SR)
        wav.writeframes(b"".join(
            struct.pack("<hh", int(max(-1, min(1, l)) * 32767),
                        int(max(-1, min(1, r)) * 32767))
            for l, r in frames))


def main():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    wav_path = os.path.join(
        root, "android/app/src/main/res/raw/duet_chime.wav")
    frames = render()
    write_wav(wav_path, frames)
    print(f"wrote {wav_path} ({len(frames) / SR:.2f}s, peak 0.89)")
    if len(sys.argv) > 1:
        preview = sys.argv[1]
        os.makedirs(os.path.dirname(os.path.abspath(preview)), exist_ok=True)
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-i", wav_path,
             "-codec:a", "libmp3lame", "-q:a", "2", preview],
            check=True)
        print(f"wrote {preview}")


if __name__ == "__main__":
    main()
