# AmBox Menu, Modes, and Progress Guide

This guide documents the current menu flow and supported game modes. It describes implemented behavior rather than planned features.

## Main menu

- **Play** starts an offline session or connects to the global online service.
- **Mode** selects the session mode and mission list.
- **Karakter** selects the player character.
- **Garasi** selects the vehicle and its paint color.
- **Map & Dunia** selects one of the three maps or creates and manages a custom world.
- **Aktivitas** explains exploration, delivery, and driving activities.
- **Server** lists active worlds and supports joining by code.
- **Profil** manages the profile view and friend list.
- **Progres** summarizes local discovery, mission, and best-time records.
- **Settings** adjusts graphics quality, camera style, field of view, sensitivity, camera movement, crosshair visibility, and volume.

The tab controller only activates a panel when its matching element exists. The game canvas is non-interactive while the menu is open.

## Supported modes

| Mode ID | Display name | Behavior |
| --- | --- | --- |
| `free` | Free Roam | Uses the free-roam mission list and normal exploration/activity loop. |
| `storyline` | Storyline | Uses the ordered story mission list and dialogue prompts. |
| `sandbox` | Sandbox | Uses the sandbox mission list in a free-form world session. |
| `explore` | Explorer | Uses four location-only checkpoints aligned to each map's discovery route. |

The Mode tab selection is copied into the world builder. The world builder can override it; that change updates the selected mode card and Play summary. When a server room is joined, the server-returned map and mode become the active client selection. The backend only accepts the four supported mode IDs and falls back safely for unknown values.

Explorer checkpoints are location objectives. Mission completion is stored under a map-and-mode key, so progress in one map or mode does not overwrite another.

## Maps

- **Hillside Anime Town** — hillside district.
- **Railway Suburb** — railway neighborhood.
- **Downtown Metro** — dense city district.

Discovery progress is stored per map in browser storage. Mission completion is stored per map and mode. Driving and courier best times are stored per map. The Progres tab reads local records and does not claim to synchronize those records to an online account.

## Activities and requirements

- **Exploration discoveries** are found by approaching discovery points in the world. The minimap can show available points.
- **Driving Trial** can be started from the in-game quick-action button when playing offline and occupying a vehicle.
- **Courier Contract** can be started from the in-game quick-action button when playing offline and occupying a vehicle.
- Driving Trial and Courier Contract are mutually exclusive; finish or cancel one before starting the other.

The Aktivitas tab is an instruction panel. It does not expose launch buttons before the player has entered a game session.

## Multiplayer chat and friends

- Room chat is available only after joining an online room. Messages are limited to 180 characters and sent only to members of that room.
- The server keeps up to 30 recent messages per room in memory. History is not permanent and is cleared when the backend restarts or the room history is evicted.
- Chat text and names are rendered as plain text. The server applies a per-player cooldown and a rolling message limit.
- Use **Senyapkan** below a message to hide that account's future messages on this browser. **Buka senyap** clears the local mute list. This does not block the account from joining the room and does not notify moderators.
- Friend online status is shared only with authenticated users who have explicitly added/watched that friend code. It is no longer broadcast to every connected player.
- Abuse reporting and server-side moderation are not available yet. Do not share passwords, personal contact details, or sensitive information in room chat.

## Account sessions

- New account registration and login are confirmed by the backend. The server returns a random session token; the browser uses it to restore the profile after reconnect.
- The server stores only a SHA-256 digest of the session token, not the raw token. Sessions expire after 30 days and each profile keeps a bounded set of the five most recent sessions.
- Logout revokes the current session token. A revoked or expired token must be used with a fresh login, not treated as proof of identity.
- Passwords are not copied into the current-user cache for new sessions. Older locally-created accounts are migrated when the server verifies their legacy password; that account's local cached password is then removed.
- Registration and login need a connection to the online backend. Local game play remains available when the backend cannot be reached, but account authentication cannot be completed offline.

## Settings and saved data

Settings are stored in the browser under `ambox_settings_v1`. Values are validated when loaded:
- Quality: `low`, `medium`, or `high`.
- Camera style: `standard` or `bodycam`.
- Field of view, sensitivity, and volume are clamped to supported ranges.
- Toggle values must be booleans; invalid values use defaults.

Discovery, mission, driving-trial, and courier progress use separate browser-storage keys. Clearing browser site data removes local records.

## Technical references

- [Three.js documentation](https://threejs.org/docs/) — renderer, scene, camera, and 3D runtime APIs.
- [MDN Web Storage API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Storage_API) — browser-local settings and progress storage.
- [Socket.IO v4 documentation](https://socket.io/docs/v4/) — room state and client/server event transport.
- [Playwright documentation](https://playwright.dev/docs/intro) — automated browser regression testing.
- [Cloudflare Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/) — frontend static asset deployment.
