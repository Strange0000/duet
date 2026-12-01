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

The homepage uses original record-booth photography with centered account actions, an interactive sync demo, and distinct artwork for each listening feature. The lobby, sign-in, sign-up, room creation, and join pages each have their own image. The listening lobby uses a collapsible desktop icon rail and a hideable mobile menu, with dedicated Profile and Settings pages. The Duet mark stays at the left edge before the sidebar button. The wordmark appears when the sidebar is expanded. The toolbar offers a personal backdrop and Glass mode alongside the light and dark toggle. Listening rooms use an activity rail, a central player, and a lyrics column. The Add Song and Import Playlist icons sit beside the Queue heading. Reactions, the sleeping emoji, and skip voting sit below the playback controls. The room navbar contains the light and dark toggle, shared backdrop picker, and mic. The mic opens a compact voice popover.

## Buttons

| Variant | Use |
| --- | --- |
| Primary | Create a room, save, submit, play, or confirm the main action |
| Secondary | Navigation, utility actions, choices, and icon controls |
| Danger | Leave, sign out, delete, clear, or end a room |

The shared button styles in `src/buttons.css` pick up their surface colours from `src/studio.css`. Pressed and selected states are distinct, and a focus ring remains visible for keyboard users. Use native buttons for actions and anchors for navigation.

## Account and Settings

Sign-in and signup have separate pages with email and Google entry options. The email flow asks for credentials on its next route. Ask for the display name when someone signs up, then offer an editable name, photo, and colour during listener setup. The photo crop dialog previews the circular image before the account saves it. After setup or sign-in, open the listening lobby. Room Settings opens the same listener editor.
