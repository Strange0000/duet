# Duet two-device sync test (manual, needs Sumit)

Setup: Windows app v0.3.0 + phone browser (or second PC), same room, headphones on both.

1. Host creates room on desktop, guest joins from phone with invite link/code.
2. Add 3 songs (YouTube). Play. Note both screens' timestamps at 0:30, 1:30, end of song.
3. Pass if drift stays under ~1 second and both advance to next song together.
4. Pause on host, resume; seek to middle; skip next/previous. Guest should follow within ~2s.
5. Guest (full control on) pauses/skips; host should follow.
6. Turn phone Wi-Fi off 20s, back on: guest should resync, not restart song.
7. Minimize desktop app while playing: mini-player PiP appears; pause/next from PiP works; restore returns to room.
8. Record: device models, network, drift numbers, any stuck buffering. Send to Diana.
