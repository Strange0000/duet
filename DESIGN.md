---
name: Duet
description: One song. Same second.
colors:
  amber: "#ffb768"
  amber-ink: "#25180c"
  charcoal: "#141517"
  panel: "#1d1e21"
  raised: "#26272a"
  divider: "#454345"
  cream: "#f8f2e8"
  sand: "#c4bbb1"
typography:
  display:
    fontFamily: "Georgia, Times New Roman, serif"
    fontWeight: 400
    lineHeight: 1.02
  body:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontWeight: 400
rounded:
  control: ".65rem"
  hero: "1.25rem"
components:
  button-primary:
    backgroundColor: "{colors.amber}"
    textColor: "{colors.amber-ink}"
    rounded: "{rounded.control}"
    padding: ".625rem .75rem"
  button-secondary:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.cream}"
    rounded: "{rounded.control}"
    padding: ".625rem .75rem"
---

# Duet design

Duet uses a charcoal listening-studio palette with amber for the primary action, warm cream text, and muted sand for supporting copy. Georgia gives the homepage slogan and room track title an editorial voice. Manrope is the interface face.

The homepage uses original record-booth photography with large, centered account actions. It also offers direct guest access and a short directory. Tracks, Live rooms, Sync demo, How it works, and Features have separate routes. The account pages use a split layout that puts the form first on phones. The listening room uses the same palette around playback, queue, chat, lobby, and lyrics. Existing room backdrops remain selectable.

## Buttons

| Variant | Use |
| --- | --- |
| Primary | Create a room, save, submit, play, or confirm the main action |
| Secondary | Navigation, utility actions, choices, and icon controls |
| Danger | Leave, sign out, delete, clear, or end a room |

The shared button styles in `src/buttons.css` pick up their surface colours from `src/studio.css`. Pressed and selected states are distinct, and a focus ring remains visible for keyboard users. Use native buttons for actions and anchors for navigation.

## Account and Settings

Sign-in and signup have separate pages with email and Google entry options. The email flow asks for credentials on its next route. Ask for the display name when someone signs up, then offer an editable name, photo, and colour during listener setup. After setup or sign-in, open the listening studio. Room Settings opens the same listener editor.
