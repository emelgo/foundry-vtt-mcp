## Unreleased

### Internal

- **`formatItemDetails` adapter hook** (#133) — a system adapter can add system-specific fields to each item in `get-character`, such as skill ratings or weapon damage, so callers don't need a `get-character-entity` call per item. No built-in adapter uses it yet. An item's own id, name and type can't be overwritten, and an adapter error only drops that item's extra fields.

- **Windows installer build** (#134) — the bundled Node.js is now unpacked with Windows' built-in `tar`, after a GitHub runner image update broke `Expand-Archive` under Windows PowerShell 5.1

## 0.8.6-emelgo.7

### Security
- `call-module-api`: the method path can no longer leave the module API. Segments such as `constructor`, `__proto__`,
  `prototype`, `call`, `apply` or `bind`, private `_x` members, properties inherited from `Object.prototype` /
  `Function.prototype`, and the `Function` constructor or `eval` are rejected (reported by the homelab admin).

## 0.8.6-emelgo.6

### Added
- `list-module-apis`: discover the active modules, their API methods (with parameter names) and short usage guides.
- `call-module-api`: call any method of an active module's API (documents as `{"$uuid": …}`; results summarised). Requires Allow Write Operations.
- `manage-documents`: get/list/create/update/delete any document, including embedded scene documents (walls, lights, notes, tiles, regions, sounds, tokens) — for preparing sessions.
- `fateforge-rules`: Fateforge optional rules (corruption, horror and madness, wounds, canker gifts, party status) through the fateforge-es module API.
- `plutonium-import`: import a 5etools entry with Plutonium into the world or a compendium.

## v0.8.6-emelgo.5 (2026-12-01) — emelgo fork

Two new tools (74 in total).

### New Features

- **`transfer-item`** — moves a physical item (or part of a stack) and/or coins between actors or scene tokens: a trade, a theft the GM has resolved, loot. Tokens of the current scene are matched first, so an unlinked NPC token gives from its own inventory. The item arrives unequipped and unattuned and stacks onto an identical item the target already has. Features, spells and natural weapons cannot be moved. Write operation (`transferItem`).
- **`manage-calendar`** — `get` returns the current date (1-based month and day, month name) and calendar; `set-date` jumps to a date, forwards or backwards, counting days with the calendar's own months and leap years (it does not rely on `componentsToTime`, whose meaning differs between Foundry's calendar and Mini Calendar's); `set-calendar` validates a calendar with Foundry's `CalendarData` and loads it into Mini Calendar (`wgtgm-mini-calendar`, which must be active), with its preset notes. Clients reload to see a new calendar. Write operations (`advanceTime`, `manageCalendar`).

## v0.8.6-emelgo.4 (2026-12-01) — emelgo fork

Generic wording and defaults for the image tools (72 tools, unchanged).

### Changes

- **`create-scene-from-image` no longer uses a default folder** — scenes go to the root of the Scenes directory unless `folder` is given; that folder is created if it does not exist.
- **Clearer descriptions for the image tools** — paths are described as a path inside Foundry's data (`worlds/<world>/...` or `assets/...`).
- **`generate-map`, `check-map-status` and `cancel-map-job` reply** "Map generation is not available. Upload the map image to Foundry and use create-scene-from-image."

## v0.8.6-emelgo.3 (2026-12-01) — emelgo fork

Tools to use images already in Foundry's data, and `run-macro` limited to GM macros (71 → 72 tools in total).

### New Features

- **Image tools**, to use maps, portraits, tokens and illustrations that are already in Foundry's data (`worlds/<world>/...` or `assets/...`). They only point world documents at existing files: nothing is uploaded or downloaded, and none needs the canvas.
  - **`create-scene-from-image`** — a scene from a map image, with name, size (defaults to the image's own), grid size and distance, padding, folder and optional activation. Defaults: square grid of 70 px = 5 ft, black at 20%, padding 0.25, token vision and fog on, no global light, players observe, inactive. On Foundry 14 it gets its first Level the way the UI creates one (`defaultLevel0000`, the localized default name, background image and colour, `initialLevel`).
  - **`set-actor-image`** — the actor's portrait and, optionally, its prototype token image and the tokens of that actor already placed on scenes.
  - **`add-journal-image`** — an image page at the end of a journal or quest journal, with an optional caption.
  - **`set-item-image`** — the image of a world item or of an item an actor owns.
  - **Paths:** only images inside Foundry data, `worlds/<this world>/...` or `assets/...`, relative, with no URL, scheme, `..`, `.` or query (also when URL-encoded); the module also checks that Foundry serves the file before using it. New write permission `setDocumentImage` (behind *Allow Write Operations*).

### Changes

- **`generate-map`, `check-map-status` and `cancel-map-job` are no longer announced** — there is no ComfyUI next to the server in this fork. If a client still calls them, they answer that map generation is not available and to use `create-scene-from-image`. The ComfyUI code itself is untouched.

- **`run-macro` only runs macros created by a GM, and only by id** — it takes the macro id (or `Macro.<id>` uuid) from `list-macros`; a name is refused with the matching id. A macro made by a player, or by a deleted user, never runs with the bridge's GM authority. `list-macros` now shows each macro's author and `runnable`, and its search also matches an exact id.

## v0.8.6-emelgo.2 (2026-12-01) — emelgo fork

Game loop, combat, scene and Campaign Codex tools for an AI GM (63 → 71 tools in total).

### New Features

- **Game loop tools**, for an AI GM that runs the session and not only prepares it:
  - **`get-chat-log`** — recent chat as plain text, oldest first, with whispers and each roll's formula, total and dice; `sinceId` reads only newer messages.
  - **`wait-for-events`** — waits until something happens at the table (chat and rolls, combat start/turn/end, a player moving a token, a player connecting) and returns it at once; otherwise returns empty after the wait, which is capped below the server's query timeout. Events are buffered on the GM client.
  - **`roll-dice`** — GM rolls with any Foundry formula, public, GM-only, blind or self (`messageMode` on v14, `rollMode` on v13), with an optional speaker name.
  - **`show-to-players`** — show an image, a journal or one journal page to everyone or to chosen players.
  - **`list-macros`** / **`run-macro`** — run existing world macros with arguments; never runs code sent by the caller.
- **Combat tools**:
  - **`get-combat-state`** — turn order, round, whose turn, initiative, HP, AC, conditions, NPC/hidden/defeated.
  - **`manage-combat`** — create (given tokens or the whole scene), add/remove, roll initiative (all, NPCs or tokens), start, next/previous turn, next round, set defeated, end (needs `confirm: true`).
  - **`apply-damage`** — in D&D 5e through `Actor#applyDamage` with a damage type, so resistances, immunities, vulnerabilities, temporary HP and healing apply, with a multiplier for halved damage; other systems change HP directly.
- **Scene and ambience tools**:
  - **`get-scene-environment`** — darkness, global light, lights (on/off, radius, Tagger tags), doors (open/closed/locked, secret) and the world time with the calendar date.
  - **`set-scene-lighting`** — darkness, global light, and lights on/off by id, all, or Tagger tag.
  - **`manage-doors`** — open, close or lock doors by id or all.
  - **`advance-time`** — move the world clock forward (up to a year).
  - **`draw-roll-table`** — draw from a roll table and post it public, GM-only, blind or self.
- **Campaign Codex tools** (need the `campaign-codex` module): **`codex-list`**, **`codex-get`** (description, links by name, shop inventory), **`codex-create`** (npc, location, shop, region, group, quest; an NPC can link an actor; HTML or Markdown description), **`codex-set-description`**, **`codex-link`** (two-way links through Campaign Codex's own functions; group members) and **`codex-shop-add-items`** (items by compendium uuid or world name, quantities, price markup).
- **`FOUNDRY_DEFAULT_ROLL_VISIBILITY`** (`public` / `private`) — `request-player-rolls` uses it when the call leaves visibility out, instead of requiring the AI to ask a human; unset keeps the original behaviour.

## v0.8.6-emelgo.1 (2026-12-01) — emelgo fork

First release of the `emelgo/foundry-vtt-mcp` fork, based on upstream v0.8.6 (commit `004e715`). Built for an unattended GM browser with the game canvas disabled.

### New Features

- **`create-journal`** — create a plain journal entry (lore, NPC notes, handouts): optional folder (created if missing), text pages in HTML or Markdown, and default player access (GM only unless asked). Markdown is converted with Foundry's own converter, since Foundry only converts it in the page editor.
- **`create-chat-message` narration** — pass `alias` instead of an actor or token to post a line under a free speaker name (the GM as narrator).
- **`list-journals`** reports each journal's folder path and the modules that flag it, and filters with `folder` / `excludeFolders`.
- **Users Without Canvas** world setting — when a listed user (an unattended GM in a server browser) loads the world, the bridge turns on core "Disable Game Canvas" in that browser and reloads once.
- **Preload Compendium Indexes** world setting (on by default) — the GM loads every compendium search index in the background after the world loads.
- **`FOUNDRY_QUERY_TIMEOUT`** — MCP server per-query timeout (default 10 s, as before).

### Fixes

- **`move-token` / `update-token` "level must exist" on Foundry v14** — a token whose `level` is not one of its scene's Levels is created without error but cannot move. It happens when token data built without the scene (defaulting to `defaultLevel0000`) lands on a scene whose levels have other ids. Moving now puts such a token back on the scene's initial level (reported as `levelRepaired`); tokens the bridge places always get a valid level.
- **The bridge works with the canvas disabled (core `noCanvas`)** — the current scene falls back to the viewed or active scene, so `get-current-scene`, token tools and placing tokens on actor creation work without a canvas; a speech bubble becomes a chat-log line. Without a GPU the canvas blocks the browser ~1.5 s per event and made most queries time out.
- **`search-compendium` timed out on cold indexes** — pack indexes load in parallel within a 7 s budget; packs not ready yet are returned in `skippedPacks` with a note to retry.
- **`manage-playlists` create always failed on v14** — it called `createDocuments` on the world collection; it now uses `Playlist.createDocuments`.

## v0.8.6 (2026-11-04)

### New Features

- **`create-chat-message`** (#114) — speak an in-character line as an actor, or as a specific token when several share one actor: a speech bubble over the token (the default), a chat-log message, or a whisper to named players. Supports Polyglot languages when that module is active. The line is always plain text, every whisper target must match exactly one user, and it needs Allow Write Operations.

- **DSA5 character import from JSON** (#92) — `import-dsa5-actor-from-json` creates a DSA5 actor from a Dark Aid export, an Optolith-style or custom DSA5 JSON, or a raw Foundry actor export, passed inline or as a `.json` / `.tdc` file (10 MB limit). Re-importing with `updateExisting` updates the existing actor, its items and effects instead of creating a duplicate. Item matching against compendiums currently works in German-language worlds only. DSA5 worlds only.

### Fixes

- **`toggle-token-condition` and `get-available-conditions` in PF2e and dnd5e** (#88, fixed in #130) — PF2e replaces Foundry's status effect list with an object, so both tools threw in PF2e worlds; and even past that, adding a PF2e condition did nothing because PF2e conditions are Items. On dnd5e, removing a condition deleted any effect that merely included it, so removing Incapacitated also deleted a Paralyzed effect. Conditions are now added and removed through Foundry's own `toggleStatusEffect`, which each system implements correctly. DSA5 behaves as before.

- **Enhanced Creature Index skipped packs with non-Latin1 labels** (#127) — the pack checksum used `btoa()`, which throws on characters such as Cyrillic or CJK, so any Actor pack with a localized label (e.g. `# Чудовища том 1`) was silently left out of the index and the persisted index was never considered valid. The label is now UTF-8 encoded before hashing.

- **dnd5e `size` filter in `list-creatures-by-criteria` never matched** (#127) — the index stores dnd5e's short size keys (`sm`, `med`, `lg`, `grg`) while the tool accepts full words; both sides are now normalized before comparing. Results from the index also report the creature's real size instead of always `medium`.

- **Windows installer didn't configure Claude Desktop in third-party mode** (#124, fixed in #129) — Claude Desktop set up to use Claude through AWS Bedrock or Google Vertex AI reads its config from `%APPDATA%\Claude-3p\`, which the installer never wrote. It now also configures that folder when it exists; standard installs are unaffected.

## v0.8.5 (2026-10-17)

### New Features

- **`manage-world-items` gains `get`** (#116, fixed in #119) — read one world-level Item in full (description, system data, rules) by id or exact name. World items could previously be created, listed and updated but never read back. An ambiguous name is refused with the candidate ids rather than guessed.

- **`get-character` can read an unlinked token's own state** (#111, #113) — pass a token ID or token UUID to get that token's effective stats and effects, such as a summon or one copy of a shared NPC, rather than the base actor's

- **PF2e languages in `get-character`** (#112) — `stats.languages` lists the actor's language slugs plus the sheet's free-text note; omitted when the actor has none

### Fixes

- **Security: bridge queries are only accepted from GM users** (#121) — the GM check on the module's query handlers now applies to the user who sent the request, not only to the client running it. Updating is recommended.

- **PF2e rule elements and ActiveEffect changes were missing their `key`** (#119) — the data sanitizer stripped every field named `key`, so rule element types (such as `FlatModifier`) and effect change paths were absent from `get-character`, `get-character-entity` and `get-compendium-entry-full`

- **dnd5e Activity save configuration and Advancement data were dropped** from detailed item and compendium reads (#110)

### Docs

- **Manual install config instructions corrected** (#120) — add the `foundry-mcp` entry inside an existing `mcpServers` object rather than pasting a second top-level block, and `FOUNDRY_HOST` / `FOUNDRY_PORT` are no longer shown, since the host is unused and the port must match the bridge's

## v0.8.4 (2026-09-12)

### New Features

- **Scene music tools** (Closes #93)
  - `get-current-scene` and `list-scenes` now include each scene's music binding (`playlist` / `playlistSound` with ids + names)
  - `update-scene-music`: set or clear the binding by id or unique name; writes through `scene.update()` with the core `playlist` / `playlistSound` fields so it syncs to connected clients without a reload. Validates both ids exist before writing; a sound cannot be bound without its parent playlist.

- **Playlist management + playback tools**
  - `manage-playlists` (`create` | `update` | `delete` | `describe`): playlist CRUD on any system; `create` accepts sounds inline (`path` required, plus `name`, `volume`, `repeat`, `fade`); `update` patches playlist fields and/or individual sounds matched by exact id or unique path/name within the playlist; `delete` matches by exact id or name only, never partial; `describe` with no identifier lists all playlists compactly, with an identifier returns the full document including every sound
  - `control-playlist`: `play` (playAll), `stop` (stopAll), `cycle-mode` (sequential -> shuffle -> soundboard), plus per-sound `play-sound` / `stop-sound` - all through the client Playlist API so the server and every connected client stay in sync
  - Both are GM-only (same silent GM validation as every other bridge tool) and system-agnostic

- **ActiveEffect management** (#102)
  - `manage-effects` (`create` | `update` | `delete`): works on effects owned by an actor or by one of its items, with the parent scoped so an effect cannot be mutated through the wrong one
  - `search-character-items` with `type: "effect"` now covers item-owned effects as well as actor-owned ones, each tagged with `scope`, `parentItemId` and `parentItemName`
  - `get-character-entity` resolves items, actor-owned effects and item-owned effects, returning the complete document
  - Items are serialised from `item.toObject()`, so dnd5e Activity data is preserved rather than dropped

- **DSA5 system support** (#81)
  - DSA5 adapter with `normalizePayload` / `describeActorSchema`, plus system detection
  - New `replace-journal-page` tool

- **`manage-actors` gains `place`** (#85) — place existing world actors onto the current scene, rather than only newly created ones

- **Information notifications setting** (#99) — Foundry-side notifications can now be turned off; on by default

### Fixes

- **`use-item` failed outright on Foundry V13/V14** (#105) — it called `game.user.updateTokenTargets`, which is not a supported public API on those versions, so passing `targets` (including `"self"`) aborted the whole operation. Targeting now goes through `Token#setTarget()`, resolves token ids, token names and actor names, and no longer aborts item use when a target cannot be applied — the result reports what succeeded.

- **Windows installer could destroy an existing ComfyUI install on upgrade** (#103) — upgrades now detect a prior installation via `InstallLocation`, a legacy `UninstallString`, or the historical default path; reuse that directory; skip the directory page; and leave an existing ComfyUI directory untouched. `DisplayVersion` is derived from the build rather than hardcoded, and `UninstallString` is written quoted.

- **Large responses timed out over WebRTC** (#89, fixed in #101) — the data channel was created with `maxRetransmits`, making it only partially reliable, so a dropped chunk left the receiver waiting forever for something that would never arrive. The channel is now fully reliable, chunks are paced against the send buffer instead of being dumped into SCTP at once, and a failed reassembly now rejects the waiting query instead of surfacing as a generic timeout.

- **Five defects in `dnd5e-add-feature`** (#91) — stale skill and ability defaults among them

- **Journal page rename** (#95, fixed in #100)

- **`list-dsa5-archetypes` returned nothing** (#77, fixed in #83) — the tool called a `getPackIndex` query that was never registered on the module, and each failure was swallowed, so it reported success with an empty list

- **Scene background lost after `generate-map`** (#79)

- **Map job deduplication ignored the scene name** (#80, fixed in #84) — two jobs differing only by scene name collapsed into one

- **WebSocket loopback regression** (#74, fixed in #82) — `ws://` is used for loopback hosts even on HTTPS pages

- **Module settings CSS leaked** (#97) — `.form-footer` rules are now scoped to the module's own settings forms

### Internal

- Version consistency is now checked in CI across all five manifests (#72), guarding against the drift behind #69
- Release-notes tool count and system list corrected (#71)

## v0.8.3 (2026-08-09)

### New Features

- **Mongoose Traveller 2e (mgt2e) System Support**
  - `list-creatures-by-criteria` now works on mgt2e worlds: filters by hit points, psionics, creature type, and actor type; indexed metadata includes characteristic DMs (STR/DEX/etc.)
  - `search-compendium` extracts mgt2e-relevant stats (hits, behaviour, species, tonnage) from search results
  - `manage-world-items` gains a new `describe` action that returns a live enum reference for mgt2e item fields (weapon traits, scales, armour forms, hardware system discriminators, software classes, etc.) — call it before creating items to get valid keys

- **`manage-actors` — generic actor CRUD tool** (works on any game system)
  - `create`: create one or more actors of any type with arbitrary `system` data; mgt2e convenience: accepts skill shorthands (`{ pilot: 2 }`), lowercase characteristic keys, and `system.details` remapped to `system.sophont`
  - `update`: patch existing actors by ID; mgt2e skill shorthands normalised server-side (avoids Electron module-cache issue that prevented browser-side normalisation)
  - `delete`: delete actors by ID
  - `update-items`: update embedded items on an actor by item ID
  - `delete-items`: delete embedded items from an actor by item ID

### Fixes

- `getIndex()` now uses the return value rather than `pack.indexed` state, fixing compendium indexing on Foundry v13 where `pack.indexed` behaviour changed

---

## v0.8.2 (2026-06-07)

### New Features

- **D&D 5e NPC Creation Suite** (PR #41 by @LManfre)
  - `dnd5e-create-npc` — build a full NPC stat block from scratch (abilities, saves, skills, senses, AC/HP, CR)
  - `dnd5e-add-feature` — one tool with modes: `passive`, `save`, `attack`, `attack-with-save`, `aura`, `spellcasting`, `spells`
  - `dnd5e-add-features-from-compendium` — bulk-import features/spells from compendium packs
  - Targets the dnd5e activities data model (4.x/5.x)

- **WFRP4e (Warhammer Fantasy Roleplay 4e) System Support** (PR #53 by @nyoung)
  - Character extraction: 10 characteristics, wounds, fate/fortune, resilience/resolve, corruption, career/species/class, skills, and arcane/divine spellcasting
  - `get-character` / `list-characters` / `search-character-items` now work on WFRP4e worlds

### Fixes

- **macOS installer** (PR #54): the Claude Desktop config is now merged rather than overwritten, preserving any other configured MCP servers; more robust logged-in-user detection; postinstall scripts no longer abort on a non-critical failure; additional Foundry data-dir locations probed
- **Node 26 install failure** (Issue #51, reported by @frankyh75): removed the unused `better-sqlite3` dependency, which failed to build against Node 26's V8 ABI

---

## v0.6.2 (2025-12-03)

### New Features

- **Spellcasting Data Extraction** (Issue #14)
  - `get-character` now returns full spellcasting entries with spell lists
  - PF2e: Spellcasting entries with traditions, DC, attack, slots, prepared/expended status
  - D&D 5e: Class-based spellcasting with spell slots and prepared spells
  - DSA5: Zauber (spells), Liturgien, Zeremonien, Rituale with AsP/KaP tracking
  - **Spell Targeting Info**: Each spell now includes `range`, `target`, and `area` fields
    - D&D 5e: Range (Self/Touch/60 ft), target type (1 creature/self/area), area template
    - PF2e: Range, descriptive target, area type (emanation/cone/burst)
    - DSA5: Reichweite, Zielkategorie, Wirkungsbereich

- **Use Item Tool** (`use-item`)
  - Cast spells, use abilities, activate features, consume items
  - Works across systems: D&D 5e, PF2e, DSA5
  - Supports spell upcasting (D&D 5e)
  - Proper resource consumption (spell slots, charges, consumables)
  - GM-only with character targeting
  - **Target Selection**: Specify targets by name or use `["self"]` to target caster
    - Example: "Have Clark cast Magic Missile on the Goblin"
    - Example: "Have Vitch use a healing potion on himself"
    - Targets set via Foundry's targeting system before item use

- **Search Character Items Tool** (`search-character-items`)
  - Token-efficient item search within a character's inventory
  - Filter by type (weapon, spell, feat, equipment, etc.)
  - Filter by category (items, spells, features, all)
  - Text search across item names and descriptions
  - Returns compact results without full descriptions

---

## v0.6.1 (2025-12-03)

### New Features

- **DSA5 System Support** (PR #12 by @frankyh75)
  - Full SystemAdapter implementation for Das Schwarze Auge 5
  - Supports all 8 Eigenschaften (MU/KL/IN/CH/FF/GE/KO/KK)
  - LeP, AsP, KaP resource tracking
  - DSA5-specific filters: level, species, culture, size, hasSpells
  - DSA5IndexBuilder for creature compendium indexing
  - DSA5 character creation from archetypes

- **Token Manipulation Tools** (PR #13)
  - `move-token` - Move tokens with optional animation
  - `update-token` - Update visibility, disposition, size, rotation, elevation
  - `delete-tokens` - Bulk token deletion
  - `get-token-details` - Detailed token info with linked actor data
  - `toggle-token-condition` - Apply/remove status effects (prone, poisoned, etc.)
  - `get-available-conditions` - List system-specific status effects

- **Character API Optimization** (PR #9)
  - Lazy-loading: `get-character` now returns minimal item metadata (no descriptions)
  - New `get-character-entity` tool for on-demand full entity details
  - Removed 20-item limit - now returns ALL items
  - ~37% token reduction per character
  - PF2e: traits, rarity, level, actionType
  - D&D 5e: attunement status

### Improvements

- **Documentation** (PR #8)
  - Clarified search-compendium limitations (name-only search, heuristic filters)
  - Directed users to list-creatures-by-criteria for accurate filtering

---

## v0.4.17 (2025-09-09)

- Wrapper/backend architecture: convert MCP entry to a thin stdio wrapper that proxies to a singleton backend over `127.0.0.1:31414`.
- Backend singleton + lock: backend binds Foundry connector on `31415` and creates `%TEMP%\foundry-mcp-backend.lock`.
- Startup race fix: resolves Claude Desktop duplicate-start race by keeping wrappers alive and ensuring only one backend owns ports.
- Runtime stability: backend now bundled (`dist/backend.bundle.cjs`) and preferred by wrapper for reliable startup in installer environments.
- Shared package now emits JS + d.ts, ensuring runtime availability for both dev and installer.
- Logging: wrapper writes to `%TEMP%\foundry-mcp-server\wrapper.log`; backend logs to `%TEMP%\foundry-mcp-server\mcp-server.log`.
- Installer: enhanced staging to include full server `dist`, bundled wrapper `index.cjs`, bundled backend, and `node_modules/@foundry-mcp/shared`.
- Build scripts: added root convenience scripts (`build:release`, `bundle:server`, `installer:stage`); NSIS script accepts `--skip-download` and `--skip-nsis` for staging-only runs.

Notes

- No changes needed for CI; existing workflows continue to build bundles and the installer.
- Foundry MCP Bridge port remains `31415`. Control channel is `31414` (internal wrapper↔backend only).
