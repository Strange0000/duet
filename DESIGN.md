# Duet design

Duet pairs an ivory homepage and a serif headline with Midnight listening rooms. Manrope is the interface face. Keep the existing brand mark, hero film, and room appearance controls.

## Buttons

| Variant | Use |
| --- | --- |
| Primary | Create a room, save, submit, play, or confirm the main action |
| Secondary | Navigation, utility actions, choices, and icon controls |
| Danger | Leave, sign out, delete, clear, or end a room |

The button system in `src/buttons.css` owns colour, minimum size, corner radius, padding, weight, and interaction states. Peach fills the primary action on ivory. Violet fills it on Midnight. Destructive actions use the existing peach and warm dark ink. Pressed and selected states are distinct, and a focus ring remains visible for keyboard users. Use native buttons for actions and anchors for navigation.

## Account and Settings

Use one page for sign-in, signup, and password recovery. Ask for the display name when someone signs up, then offer an editable name, photo, and colour during listener setup. Preview a selected photo before saving and keep the draft when a save fails. Room Settings opens the same listener editor.
