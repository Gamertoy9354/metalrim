# MetalRim

Drive Caldera Island in a browser, customize four cars and compete across 16 routes. The game runs on the client. Progress and settings are stored in the current browser for each site address.

## Play locally

Install Node.js 24 and npm. On Windows, double-click **Play MetalRim.cmd**. Keep its terminal open during play. The launcher installs dependencies and builds the game if needed.

For a fresh build on any platform, run the following commands.

```sh
npm ci
npm run build
npm run preview
```

Open [the local game](http://127.0.0.1:5181/). Use `npm run dev` for development on port 5180.

| Action | Keyboard |
| --- | --- |
| Drive and steer | W A S D or arrow keys |
| Handbrake and nitro | Space and Shift |
| Camera and rear view | C and B |
| Map and pause | M and Esc |
| Garage or nearby event | G or Enter |
| Reset to road | R |
| Radio and headlights | T and L |
| Manual shift down and up | Q and E |

## Deploy on Vercel

In [Vercel New Project](https://vercel.com/new), import **Gamertoy9354/metalrim** from GitHub. Keep the repository root as the project directory. The included configuration builds Vite and serves `dist`. No application secrets, database or separate game server are needed.

The runtime assets in `public/assets` are ready to serve. The optional asset-generation tools may require original source files or desktop software outside this repository.

## Checks and credits

Run `npm run typecheck` and `node tools/gameplay/timing.mjs`. See the [playtest checklist](docs/POLISH.md) for more extensive checks.

The [car credits](docs/credits/cars.json) list the original models, authors and source links. The models were adapted for the game with material, part and detail-level changes under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
