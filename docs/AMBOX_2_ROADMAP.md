# AmBox 2.0 — Product & Engineering Roadmap

**Product direction:** Hybrid open-world + arcade/tactical FPS + driving.
**Platforms:** Desktop browsers and mobile browsers.
**Delivery rule:** Ship tested vertical slices. A feature is not complete because its UI exists; it must work, persist where required, recover from failure, and meet the device budget.

## Current repository audit (2026-12-27)

- Frontend: `public/index.html`, `public/main.js` (~4,030 lines), `public/style.css`.
- Rendering: Three.js r160, procedural environments, custom shader atmosphere/cloud/particle effects, desktop High post-processing.
- Existing gameplay systems include multiple map builders, character rig and movement, viewmodel, weapons, vehicles, NPCs, ragdolls, pickups, missions, wanted/police behavior, weather effects, minimap, touch controls and HUD.
- Existing account/profile/friend/room features are implemented across frontend storage and Express/Socket.IO backend; they need protocol, persistence and reconnect testing before expansion.
- Backend: `server/server.js`, Express + Socket.IO, JSON persistence directory configurable through `AMBOX_DATA_DIR`.
- Deployment config: Cloudflare static assets via `wrangler.toml`; backend documented for Railway.
- Asset inventory: no GLB/GLTF/FBX or environment texture library currently tracked; the visual pipeline is primarily procedural.
- Automated repository CI was not present at audit time.
- The old 360-degree preview is not treated as a gameplay surface. The game canvas must only be created/activated for gameplay and must never intercept menu interaction.

## Recent implementation note — menu and mode overhaul

The menu now separates session launch, mode selection, character/garage selection, world setup, activity guidance, server browsing, profile, and progress. Explorer is a dedicated location-checkpoint mode shared by offline sessions and custom online worlds. The world builder and server validate the same four mode IDs. Browser regression coverage checks menu navigation, touch layout, mode selection, settings normalization, and server-side mode acceptance.

See [AMBOX_MENU_MODES_GUIDE.md](AMBOX_MENU_MODES_GUIDE.md) for the user-facing flow and external technical references. Per-device performance still requires manual testing on representative Android hardware.

## Product pillars

1. **One coherent hybrid game:** shared character, inventory, vehicles, world and progression across Free Roam, Story and FPS match modes.
2. **Living city:** a polished district first, then expansion; interiors, traffic, ambient NPC schedules, weather and day/night.
3. **Responsive controls:** keyboard/mouse, controller-ready input abstraction, and touch layout with adjustable positions and sensitivity.
4. **Scalable visuals:** procedural geometry + PBR materials; atmosphere/clouds/particles/post effects scale by device capability, with a reliable Low preset.
5. **Online continuity:** server-authoritative identity, room membership, progression validation, reconnect and rate limits.
6. **Production quality:** no blocking errors, measurable performance budgets, accessibility, save migration and documented deployment.

## Phased delivery

### Phase 0 — Stabilize and measure (first)
- Add CI syntax checks and backend health/readiness smoke tests.
- Fix runtime exceptions, duplicate event listeners, menu/canvas layering, and mobile viewport/control regressions.
- Add a graphics capability profile and a single settings source of truth.
- Add debug telemetry (frame time, draw calls, geometries/textures, network RTT) behind a development-only toggle.
**Acceptance:** CI passes; menu is clickable before/after gameplay; no 360 preview overlay; game can start, pause, resume and return to menu; Low preset works on mobile.

### Phase 1 — Rendering and performance
- Centralize renderer/post-processing lifecycle and dispose resources on return/restart.
- Add procedural material library for asphalt, concrete, glass, painted metal, foliage and wet surfaces.
- Improve shadow cascades/coverage, tone mapping, ambient occlusion approximation and reflection probes/selected planar surfaces.
- Keep expensive effects desktop High only; provide reduced-motion and low-power behavior.
- Establish performance targets: stable 30 FPS mobile baseline and 60 FPS desktop target on representative devices; adapt resolution/effects when frame time rises.
**Acceptance:** no unbounded GPU resource growth after repeated starts; visual settings actually change renderer behavior; frame-time profile recorded on desktop and mobile.

### Phase 2 — Living City vertical slice
- Build one dense, readable district with roads, sidewalks, landmarks, alleys and a small number of enterable interiors.
- Use deterministic seeded procedural generation and spatial chunking/visibility culling.
- Add traffic lanes, simple vehicle AI, pedestrian navigation, ambient events and time/weather transitions.
**Acceptance:** district loads deterministically; NPC/traffic counts are budgeted; no major collision holes; mobile retains usable frame rate.

### Phase 3 — Character, camera and vehicle feel
- Unify input and movement states; improve acceleration, braking, slopes and camera transitions.
- Add layered animation states, foot placement, interaction poses and camera presets.
- Improve vehicle suspension/handling, cockpit view, lights and damage visuals.
**Acceptance:** no input lock after switching modes; camera does not clip through nearby geometry excessively; touch and keyboard controls cover the same essential actions.

### Phase 4 — Gameplay modes and progression
- Free Roam: exploration, vehicle activities, discovery and saved world state.
- Story: mission graph, dialogue, checkpoints and recoverable mission state.
- FPS matches: round flow, objective scoring, team/bot practice, spectator and match summary.
- Add inventory/loadout UI and fictional arcade weapon handling without real-world weapon construction guidance.
**Acceptance:** each mode has a complete start-to-finish loop, clear objectives, pause/exit path and saved progression.

### Phase 5 — Multiplayer and social
- Audit Socket.IO event schemas and validate all client input server-side.
- Add authoritative room state, join/leave/reconnect, rate limiting, input validation and bounded broadcasts.
- Add friend invites, private rooms, server browser, presence and chat moderation/reporting controls.
**Acceptance:** two or more clients can join/leave/reconnect without ghost players or state corruption; server rejects malformed/unauthorized state changes.

### Phase 6 — Release hardening
- Add automated smoke tests, save migration tests, browser tests for menu/settings/modes, and multiplayer integration tests.
- Verify Cloudflare and Railway deployment independently; expose build/version information.
- Test desktop Chrome and at least one Android browser profile; document known limits.
**Acceptance:** release checklist passes; rollback path exists; no claim of 100% compatibility without device coverage.

## Technical guardrails

- Keep rendering features behind capability/quality gates; never assume WebGL extensions exist.
- Prefer deterministic procedural assets and instancing for repeated props.
- Use object pooling for transient effects and dispose GPU resources explicitly.
- Keep menu DOM above canvas; disable canvas pointer events outside gameplay.
- Do not store passwords or trust progression values in client-only storage for online accounts.
- Avoid shipping unlicensed third-party models, textures, audio or copied game assets.
- Every phase must include a test note, measured result and known limitation before merging.

## Multiplayer hardening update

- Room chat is text-only, restricted to current room members, validated to 1–180 Unicode characters, stripped of control characters, rate-limited per socket, and backed by a bounded in-memory history (30 messages per room, 100 room histories).
- The client renders names and message bodies through DOM text nodes, supports local mute by authenticated friend code, and keeps chat hidden outside an active online room.
- Friend presence is no longer broadcast globally. Clients must authenticate and explicitly subscribe to a friend code; subscriptions are removed when a socket disconnects.
- Chat history is ephemeral and is not an account-synced archive. Local mute preferences remain on the current browser only.
- Automated backend coverage includes room isolation, history delivery, message size/cooldown, unauthenticated sends, targeted friend presence, and offline notifications. Browser coverage verifies literal-text rendering against HTML-like payloads.
- Abuse reporting and staffed moderation are not implemented yet; local mute is a user-side hiding control, not a server ban or report workflow.

## Account session and profile persistence update

- New account registrations and logins receive a cryptographically random, 256-bit session token. The server stores only its SHA-256 digest, with a 30-day expiry and a bounded maximum of five sessions per profile.
- Reconnects restore the authenticated profile with the session token; logout removes that token from the server profile. A revoked or expired token cannot resume the account.
- Client profile storage no longer writes passwords into the current-user record. Existing legacy local accounts can be migrated once when the user reconnects and the server verifies the prior password; the matching local password cache is then removed.
- New registrations and ordinary logins require a live backend connection and are server-authoritative. The local profile record remains a convenience cache, not proof of identity.
- Profile save failures are surfaced to the client and in-memory changes are rolled back rather than returning a false success.
- Backend integration coverage verifies token issuance, digest-only persistence, reconnect, save authorization, and logout revocation.
- Existing local progress keys (discovery, missions, and driving records) remain browser-local. This update does not claim that those records are synchronized to the account.

## Immediate next implementation slice

1. Verify account resume and logout across two independent browser sessions in production.
2. Complete end-to-end multiplayer integration tests with two real devices.
3. Continue camera/vehicle feel, configurable controls, and world interaction work after the account baseline is stable.
