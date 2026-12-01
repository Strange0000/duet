# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Duet is for people who discover, share, and talk about music with friends or other listeners. Some come to see what people are playing, share a track, or start a conversation. Others come to host or join a listening session. Guests can open an invite and listen without an account.

## Product Purpose

Duet is a social network for music. The everyday experience is discovering songs through people, sharing what you’re listening to, and connecting through posts, profiles, and messages. Listening rooms turn those connections into shared sessions where everyone hears the same song at the same time.

A listener should be able to discover a song in Community, see who shared it, follow or message them, and start a room with the track. The public site introduces this experience and offers a sync demo. Studio also gives guests and hosts a direct way to start or join a room.

## Routes and capabilities

| Area | What listeners can do |
| --- | --- |
| Public site | Discover what Duet offers for sharing and listening, try the interactive sync demo, browse Community, sign in, create an account, or enter as a guest. |
| Accounts | Use email and a password or Google. Email signup asks for a display name. Google can prefill the name and the listener can edit it. New listeners choose a preset or crop a photo before saving. Returning listeners keep their session across reloads and can recover access. |
| Studio | Use dedicated pages for the lobby, creating a room, joining by code, live rooms, scheduled rooms, trending tracks, listening history, monthly recap, Profile, and Settings. |
| Listening room | Listen in sync, play, pause, seek, and resync. Follow synced lyrics when available. Add and import tracks, reorder or remove tracks, vote, take turns as DJ, chat, react, use voice, set a sleep timer, and manage invitations and join requests. Leaving a room returns the listener to the lobby. |
| Community | Discover music from other listeners and share what is playing. Publish text, photo, and song posts. Like, comment, share, follow, and mute. Open public profiles, view post grids or feeds, and see follower and following lists. |
| Profiles and social | Edit the display name, picture, colour, bio, and genres. Share a public profile. Guests can edit their local room profile. Signed-in listeners can send private messages and read notifications for follows, likes, and comments. |

## Brand Commitments

Duet’s headline is “One song. Same second.” Keep the sense of a shared listening session in the imagery and interface. The redesign selects a fresh palette and a coherent icon system for the whole product. Use the same visual language from the landing page through Studio, Community, and the player.

## Constraints

- Guests can still start or join rooms. Account-only actions are clear and recoverable.
- Preset avatars work for everyone. Signed-in avatar uploads are JPG, PNG, or WebP under 2 MB. The editor supports cropping and previewing the visible area. Saved avatars are square 512 × 512 WebP files.
- Preserve existing routes, deep links, backend contracts, and saved data during the frontend rebuild. Inventory current features before replacing screens.
- Community, public profiles, private messages, and notifications are present in the combined local preview. Include them in the redesign inventory. Verify availability on the working branch and against a backend with the Community migrations applied. Clearly identify local auth fixtures when reporting verification.

## Accessibility & Inclusion

Support keyboards, visible focus, meaningful accessible names, reduced motion, and readable light and dark modes. Keep interactive controls at least 44 × 44 CSS pixels where users tap them. Check guest and signed-in flows at desktop width and around 390 px, including loading, empty, busy, and error states.
