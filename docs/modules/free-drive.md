# Free drive

The main entry point serves as the integration lab. Title mode tracks a moving car on the island, with the adjacent lane kept clear for the camera. Drive takes over the rolling car or restores a saved location. A new selection is a session loaner. It does not buy a vehicle, change the current career car or persist after reload.

- `src/ui/ui.ts` implements `UiApi`. The current screens are title, starter (car choice), controls, credits, settings, pause, map and photo. The flow system owns pause state and input context. Menu input runs after the flow update so a single Esc cannot open and close the menu in one frame.
- `src/ui/hud.ts` reads engine limits, rpm, speed, gear, nitro, level, cash and reputation. The score and combo events update the chain. Settings persist via the existing Settings class.
- `src/ui/map.ts` builds a 2048 px map from the packed island. The minimap updates at up to 20 Hz. The full map is a north-up overview. The cyan arrow marks the player, gold roads are highways.
- `src/ui/touch.ts` captures each pedal or steering pointer independently. Blur and transitions release held controls.
- `src/world/core/data.ts` provides road edge records for scoring using shared views of the packed sample arrays. Bank angles are zero because the island file omits them. Other unimplemented parts of WorldData still need adapters.
- Run `node tools/cars/index.mjs` after adding a validated car. It generates the model list and credits from the shipped sidecars.

With a running game in the browser console, the following opens the map and then resumes.

```js
const flow = window.__game.get('flow');
flow.pause(true, 'map');
flow.pause(false);
```

## Checks from the project root

```powershell
npm run typecheck
node tools/heavy.mjs --label build node node_modules/vite/bin/vite.js build
node tools/heavy.mjs --label gameplay node tools/gameplay/test.mjs
node tools/heavy.mjs --label cars node tools/cars/validate.mjs --all
node tools/shot.mjs --url "/?dev&q=low" --size 1366x768 --script tools/gameplay/free-drive.mjs --out shots/free-drive.jpg
node tools/shot.mjs --mobile --size 844x390 --url "/?q=low&dev" --script tools/gameplay/touch.mjs --out shots/free-touch.jpg
```

The desktop test selects each loaner, checks the profile, drives past the 70 km/h wrong-way scoring threshold, changes units, checks the pause clock and exits map and photo mode. The touch test uses two simultaneous contacts. Pass `--base http://127.0.0.1:5181` to target a running production preview.

## Limits

Photo mode offers orbit and zoom. The map has no waypoint selection. Touch mode hides the minimap and balance to leave room for pedals. A physical gamepad and phone still need testing. The current validator flags a missing reverse-light material on the Goblin and 19% dark paint vertices on the RS-VII. Both models pass required checks.
