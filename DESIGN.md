---
name: Duet
description: "Duet is a social network for music. One song. Same second."
colors:
  paper: "#f3f2ea"
  atlantic: "#102439"
  panel: "#1c354b"
  mist: "#bed5df"
  action: "#274fca"
  action-hover: "#193da7"
  on-dark: "#fffdf6"
  disabled: "#cbd2d5"
  disabled-ink: "#425362"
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
    backgroundColor: "{colors.action}"
    textColor: "{colors.on-dark}"
    rounded: "{rounded.control}"
    padding: ".625rem .75rem"
  button-secondary:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.on-dark}"
    rounded: "{rounded.control}"
    padding: ".625rem .75rem"
---

# Duet design

## Product hierarchy

Show Duet as a social network for music from the first screen. Give Community, Profile, Messages, and Notifications clear places in the app shell. Make it easy to move from a shared song to the listener who posted it, a conversation, or a synced room. Keep the direct Create room and Join by code paths easy to find for guests and returning listeners.

## Palette and visual direction

Atlantic blue anchors the listening room and frames the artwork. Warm paper keeps long feeds readable in daylight. Cobalt marks actions across the landing page, Community, and playback. The landing composition uses opposing photographic sleeves around a centred invitation. Community pairs a reading column with discovery links on wide screens.

Build light and dark versions of the chosen palette. Define page, panel, raised, text, muted text, divider, action, focus, and status roles. Apply those roles to the actual UI, including navigation, forms, menus, overlays, player controls, and the install prompt. Check contrast on photographs and glass surfaces as well as solid backgrounds. Glass is an optional appearance layer for the full Studio and room layouts and is enabled by default for a fresh preference.

Use one type system with a distinct editorial headline and a readable interface face. Use different music imagery on the landing page, sign-in, sign-up, and feature descriptions. If motion is used in the hero, animate the subject and keep titles readable through the entire loop. Honour reduced motion and make looping motion pausable.

## Icons and branding

Design the full icon system together with the palette. Use a single family for interface icons, with consistent stroke, weight, size, alignment, and state treatment. Review the entire inventory: brand mark, favicon and install icons, navigation rail, account menu, theme controls, notifications, queue, transport, lyrics, chat, voice, Community, sharing, and settings.

Reuse a symbol for the same action everywhere. Pair icons with text in expanded navigation and wherever the action would be ambiguous. In a collapsed rail or dense toolbar, give icon-only controls an accessible name, visible focus, and a tooltip where useful. Keep reactions expressive and the sleep timer recognisable by its sleepy emoji.

## Layout by surface

| Surface | Layout requirements |
| --- | --- |
| Landing | Lead with Duet’s slogan, strong music imagery, and prominent Sign in and Sign up actions grouped at the centre of the hero. Keep guest entry visible. Make music discovery, sharing, and listening together visible in the hero copy and feature sections. Follow with the sync demo, how it works, and footer. Link to Community and Studio. Keep the room directory and track library on dedicated routes. |
| Sign-in and sign-up | Use separate full pages with the Duet mark above the form and distinct artwork. Centre and clearly label the form. Separate account method selection, credentials, and avatar setup. Keep the session, retry, and recovery states legible. |
| Studio | Use a fixed left rail with the brand mark first, the collapse control beside it, and icons still available when closed. Show the wordmark in the expanded rail. Keep the profile menu on the right. Use separate pages for each tool. Keep Profile and Settings distinct. |
| Room | Keep the room identity and appearance controls in the navbar. Place transport and reactions by the player, with the mic accessible beside playback and off initially. Use a compact voice popover. Put Add song and Import playlist beside the Queue heading. Keep each queue row compact, with clear song and artist text plus full titles available. Give lyrics a dedicated, readable viewport. On phones, make Player, Queue, Chat, and Lobby easy to switch between. |
| Community and profiles | Make music discovery the centre of the feed. Use a clear composer and give song posts a visible track, artist, and Listen Together action when the song is playable. Give profiles a header, follower and following counts, and grid and feed views of posts. Give Messages and Notifications their own views with clear unread states. Use Instagram-style interaction patterns where useful and keep Duet’s own app identity. |

## Controls and states

Use three button variants across the app: primary, secondary, and danger. Keep a shared height, padding, radius, and font weight. Make hover, pressed, keyboard-focus, disabled, and busy states distinguishable. Use native links for navigation and buttons for actions.

Check the guest and signed-in paths at desktop and around 390 px. Inspect long labels, empty states, failed uploads, and dialogs over the real surfaces. Settings and Notifications need labelled close buttons and outside-click dismissal. Join approval needs a clear waiting or declined state and a Back action that cancels the pending request. Check the real browser result before calling a screen finished.
