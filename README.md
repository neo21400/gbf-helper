# GBF Helper Extension

A browser extension for Granblue Fantasy bundling several independent tools:

* **Loot Tracker** — records raid drops automatically and shows them in a separate window (favorites, pinning, JSON export/import), and can backfill battles it missed — on mobile, say — from your own battle history.
* **Evoker Calculator** — tracks remaining materials for every Evoker crafting stage, with optional sync to a server.
* **Gacha Tracker** — records pulls automatically: periods, spark counter, dropped SSRs, weapon → character resolution, a banner saved as a picture, JSON export/import.
* **Arcarum Route** — plans a route through an Arcarum expedition (Allotropic Microcosm): the most guidebook-bonus spaces in the moves you have, with the shrinking miasma circle forecast move by move.
* **Auto-Clicker** *(optional)* — records and replays click macros with jitter, captcha/low-AP detection, and sound alerts.

## Screenshots

<details>
<summary>Show screenshots</summary>

| Loot Tracker | Evoker Calculator |
|---|---|
| [![Loot Tracker](docs/screenshots/loot-tracker.png)](docs/screenshots/loot-tracker.png) | [![Evoker Calculator](docs/screenshots/evoker-calc.png)](docs/screenshots/evoker-calc.png) |
| **Gacha Tracker** | **Popup menu** |
| [![Gacha Tracker](docs/screenshots/gacha-tracker.png)](docs/screenshots/gacha-tracker.png) | [![Popup menu](docs/screenshots/popup.png)](docs/screenshots/popup.png) |

**Auto-Clicker control panel**

[![Auto-Clicker panel](docs/screenshots/clicker-panel.png)](docs/screenshots/clicker-panel.png)

</details>

## Installation

Every [release](https://github.com/neo21400/gbf-helper/releases/latest) ships two archives. They are the same extension; the difference is the Auto-Clicker.

| | `gbf-helper-<version>.zip` | `gbf-helper-<version>-no-clicker.zip` |
|---|---|---|
| Loot Tracker, Evoker Calculator, Gacha Tracker | yes | yes |
| Auto-Clicker | yes | no |
| `debugger` permission | requested | not requested |
| "started debugging this browser" warning | while the clicker is attached | never |

The Auto-Clicker needs the `debugger` permission — that is what lets it dispatch real mouse events — and Chrome keeps the warning on screen the whole time it is attached. If you don't need the clicker, take the `no-clicker` build and the warning never appears.

> [!WARNING]
> **The Auto-Clicker is used at your own risk.** Automating play is against Granblue Fantasy's terms of service, and accounts get suspended or permanently banned for it. Nothing the clicker does — jitter, human-like cursor movement, captcha detection — makes that any less true; it dispatches input on your behalf and that is exactly what the rules forbid. Neither the author of this extension nor anyone else can appeal a ban for you. If you would rather not have the option on your machine at all, take the `no-clicker` build.
>
> The Loot Tracker, Evoker Calculator and Gacha Tracker don't automate anything — they only read responses the game sends to your own browser.

To install: unzip, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the unpacked `gbf-helper` folder.

Chrome treats the two builds as the same extension, so they share their data. You can move from one to the other — in any folder — without losing loot history, calculator progress, recorded macros or window positions.

## Usage

Click the extension icon in the toolbar — the popup menu opens the tool you need. Loot Tracker, Calculator and Gacha Tracker each open in their own window and remember their size and position; the Auto-Clicker gets a compact control panel.

The Loot and Gacha trackers need the game tab open — they read the game's own responses, so keep `game.granbluefantasy.jp` running while you play.

## Arcarum Route

Open the expedition map in the game, then **Arcarum Route** from the menu. The window follows the game on its own — every move, the miasma, your party's HP — and with **Recalculate after every move** on it always shows the best route from where you stand: the most battle, event and chest spaces (the ones that give guidebook effects) within the moves you plan for.

Once the miasma appears, the planner knows which space it will cover on which move, so it loots outside the circle while that is still safe, gets back in before the miasma arrives, and ends where the current stage can't reach. A move that ends in the miasma costs every party member a share of max HP — set in the window, 15% while stage 2 is shrinking and 30% after it closes as seen in play — and the planner weighs that against the spaces it gains. Routes that would wipe the party are never suggested.

The **Goal** at the top picks where the route has to end: anywhere (collect the most), inside the safe circle, at a space you click on the map, or at the nearest space of a type — healing, a shop, an event and so on. For the last two you set how many extra moves a detour may take; the route stops when it arrives. Moves are counted the way the game counts them: an event whose offer or fight you take costs two, and the planner may also walk through an event and leave it for one.

**Moves to plan** is on **Auto** by default. A run goes in phases of fixed length — 9 calm moves, 20 while the first circle shrinks, 9 while it stays closed, 20 for the second — and Auto plans for whatever is left of the current one, so you never have to type 9 or 20 yourself. Untick it to set the number by hand. Going to a space ignores the phase and plans the whole way there.

Every shop you walk into is remembered for the rest of the run — a shop's stock doesn't change, only its prices do. The **Shops** card lists them nearest first, with what is sold out, what your coins don't cover yet and a **Go** button that plans a route there; hovering a shop on the map shows the same list. Shops you haven't visited are listed too, so you know which ones are still a mystery.

Spaces that appear during the run — Cultists, the Cult Founder, area events after the first boss — show up when the map next loads, even on spaces you have already walked, and the planner treats them as new. Special spaces are worth nothing by default; give them points under **Spaces** if you want routes to pick them up.

Settings you rarely touch sit in tabs under the situation: **Search**, **Miasma** (damage per stage, how much HP a bonus space is worth), **Spaces** (points and moves per space type) and **Data** (loading a saved log, the miasma log).

Without **Recalculate after every move** the route stays on the map while you follow it: the part you've walked fades, and the window says when you've left the route or the miasma has moved in on the rest of it.

It only reads the game's responses and gives advice; you still make every move yourself. The circle model was worked out from one recorded run on one map, so if a forecast misses, export the **Miasma log** from the window and send it in.

## Pinned items in the Loot Tracker

Right-click any row of loot to pin it to one of the two rows above the list. Pins are kept per raid and travel with your account, so the things you actually farm a raid for stay in front of you instead of somewhere down the Blue Chests column.

A pin shows the total you've got, and next to a chest icon — **how many chests of the kind that item drops from have opened since it last dropped**. `Gold Brick x1 🔵36` means thirty-six blue chests have come and gone since the last one. It's counted in chests rather than kills on purpose: a kill that dropped no blue chest says nothing about a blue-chest item. The number turns amber when the drought is twice as long as that item's usual interval, and hovering the pin spells the whole thing out — total, how many of those chests contained it, and the average interval.

An item you pinned but never got is still shown, as `x0` — "none in 419 blue chests" is usually the reason for pinning it in the first place.

The same pins appear in every card of the **Favorites** tab, and right-clicking loot there pins to that card's raid.

## Updating

When a new version is released, the extension's toolbar icon gets a red **NEW** badge, and hovering it shows the version number. The badge stays until you update. Pin the extension to the toolbar (the puzzle-piece menu) so the badge is visible.

The popup shows the installed version at the bottom and checks for a newer one every time you open it. Nothing appears unless there is something to say: a line "New version X available" shows up under the version, and clicking it opens the release page. The icon next to the version re-checks on the spot — the automatic check answers from a cached result for a few hours, the manual one always asks GitHub.

It can't install the update for you — Chrome only updates extensions that came from the Web Store. So updating stays manual: unzip the new archive over the old folder and press **Reload** on the extension card in `chrome://extensions`.

## The calculator also has a standalone page

The Evoker Calculator exists both inside the extension and as a standalone web page at **https://gbf.keka312.com**. They work against the same account and the same server-side data — but on your machine they are two independent things.

Each keeps its own local copy of your progress, and you sign in to each one separately. Nothing crosses over locally: the two meet only on the server, so progress entered in one shows up in the other after a sync. The page syncs when it loads; the extension syncs once per browser session, after every change, and on demand via **Sync Now** in the popup.

## Credits

The Loot Tracker started from **[cajunwildcat/GBF-Loot-Extension](https://github.com/cajunwildcat/GBF-Loot-Extension)** — the way the game's battle results are read and turned into per-raid drop statistics comes from there. Everything since is rebuilt around it: the tracker lives in its own window, keeps favorites, pinned items with per-chest counters, server sync, and it ships as one part of a larger extension. Thanks to them for the original.

## License

GNU GPL v3 — see [LICENSE](LICENSE).
