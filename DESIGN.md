---
name: Duet
description: One song. Same second.
colors:
  pink: "#fce4ec"
  maroon: "#3d0a1e"
  panel: "#4a1020"
  primary: "#e53935"
  danger: "#e5484d"
  muted: "#e8b4c0"
  white: "#ffffff"
  black: "#000000"
  disabled: "#ded8da"
  disabled-ink: "#51474b"
typography:
  display:
    fontFamily: "Georgia, Times New Roman, serif"
    fontWeight: 400
    lineHeight: 1.02
  body:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontWeight: 400
rounded:
  control: "12px"
  hero: "1.25rem"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.white}"
    rounded: "{rounded.control}"
    padding: ".625rem .75rem"
  button-secondary:
    backgroundColor: "{colors.white}"
    textColor: "{colors.maroon}"
    rounded: "{rounded.control}"
    padding: ".625rem .75rem"
---

# Duet design

Duet uses Pink Maroon. Soft pink surrounds maroon cards and panels. Red marks primary actions and destructive controls. Cards use white text with muted rose for supporting copy. The Duet mark is three black faders. Georgia is the display face and Manrope is the interface face.

The homepage retains the record-booth photography, centered account actions, and interactive sync demo. The lobby uses a collapsible desktop icon rail and a hideable mobile menu. A listening statistic shows actual history for the device. Community and public profiles use a single readable feed column. Rooms keep the activity rail, central player, and lyrics column. The mic opens a voice popover next to Play and Pause. The microphone starts off.

## Buttons

| Variant | Use |
| --- | --- |
| Primary | Create a room, save, submit, play, or confirm the main action |
| Secondary | Navigation, utility actions, choices, and icon controls |
| Danger | Leave, sign out, delete, clear, or end a room |

The shared button styles in `src/buttons.css` take palette values from `src/pinkMaroon.css`. Secondary buttons use white backgrounds on pink pages and white outlines on maroon cards. Controls use 12 px corners, 600 font weight, and a minimum height of 44 px. Disabled Save and Post controls show the reason. Use native buttons for actions and anchors for navigation.

## Account and Settings

Sign-in and signup have separate pages with email and Google entry options. The email flow asks for credentials on its next route. Ask for the display name when someone signs up, then offer an editable name, photo, and colour during listener setup. The photo crop dialog previews the circular image before the account saves it. After setup or sign-in, open the listening lobby. Room Settings opens the same listener editor.
