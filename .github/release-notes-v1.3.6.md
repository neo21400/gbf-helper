---

### What's new in {{VERSION}}

**Fixed**

* **Loot is recorded faster** — about a second after the fight ends, rather
  than once the result screen has finished loading. Leaving that screen early
  no longer loses the drop. (If you leave before the game has even asked for
  the result, it never sends one — that battle is picked up later, see below.)
* **Battles are no longer dropped after the extension is reloaded** or the
  browser restarted. What ties a battle to its quest used to be forgotten then;
  it now survives for a week.
* **Battles that slipped through are picked up on their own.** If loot never
  arrived for a battle — you left the result screen too early, or collected the
  reward on another device — the tracker finds that battle in your history and
  imports it. Rewards you have not collected yet are never touched.
* **Battles fought on a phone are recorded too.** Open their result from the
  unclaimed-rewards list and the loot is filed under the right quest.
* **Sync no longer loses battles when you play on two machines.** Loot is now
  merged battle by battle: a second browser left open with an older copy used
  to replace the whole quest on the server, taking with it everything the other
  machine had recorded in the meantime.
* **New raids no longer wait for an update.** The tracker picks up raid names
  from the game itself, so a raid released after this version still shows up
  by name instead of a number. A later update gives it a short name and its
  place in the list.

**Added**

* **Prosperity Verboten: Belmervolk (Hard)** in the raid list.
