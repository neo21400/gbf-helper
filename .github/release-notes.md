Two builds of the same extension — pick one.

| | `gbf-helper-{{VERSION}}.zip` | `gbf-helper-{{VERSION}}-no-clicker.zip` |
|---|---|---|
| Loot Tracker, Evoker Calculator, Gacha Tracker, Arcarum Route | yes | yes |
| Auto-Clicker | yes | no |
| `debugger` permission | requested | not requested |
| “started debugging this browser” warning | while the clicker is attached | never |

The Auto-Clicker needs the `debugger` permission to dispatch mouse events. Chrome shows the debugging warning while the clicker is attached.

> [!WARNING]
> **Use the Auto-Clicker at your own risk.** Automating play violates Granblue Fantasy’s terms of service and can lead to account suspension or a permanent ban. Loot Tracker, Evoker Calculator, Gacha Tracker, and Arcarum Route only read game responses.

Both builds share the same extension storage, so switching builds preserves loot history, calculator progress, recorded macros, and window positions.

**Install** by unzipping the archive, opening `chrome://extensions`, enabling **Developer mode**, and choosing the unpacked `gbf-helper` folder under **Load unpacked**.

**Update** by extracting the new archive over the existing folder and clicking **Reload** on the extension card.
