# MetalRim polish checklist

This is a proposed release standard for a single-player browser racer on Caldera Island. Police are intentionally excluded. The 100 checks below are test specifications. The playtest log at the end records evidence separately so untested items never look finished.

## What to budget

| Area | Proposed minimum for this build | How to tell it is ready |
| --- | --- | --- |
| Fleet | 4 distinct, fully usable cars before expanding | 4 cars × 3 road conditions × 5 maneuvers = 60 handling runs |
| Events | 16 complete routes plus 6 radar locations | 16 × 4 cars × 2 weather states = 128 finishes, plus cancellation, wrong-way and retry on each route |
| Balance | At least 3 rival skill settings, 3 medal levels, 1 personal best per event | Compare a novice, regular and expert run. Revisit targets that nobody can reach or that everybody wins immediately |
| First session | Drive within 2 menu selections, reach first race within 3, earn a useful purchase within 15 minutes | Watch 5 new players without coaching. Aim for at least 4 to finish the first event and find the garage |
| Presentation | 3 input types × 4 display shapes × 5 key screens = 60 layout checks | Title, race, map, results and workshop at 844×390, 390×844, 1366×768 and 1920×1080 |
| Audio | Separate engine, effects, music, ambience and menu levels plus master | Compare all 4 cars at idle, launch, upshift, lift, redline and collision, then test mute and resume |
| Performance | Aim for 60 fps desktop and a steady 30 on constrained devices | Frame budgets are 16.7 and 33.3 ms. Sample 60 seconds per scene, report median, 95th and 99th percentile frame times, cold boot and worst hitch |
| Reliability | Zero lost saves, duplicate purchases, blocked finishes or stuck controls | 20 retries, 10 garage visits, a 30-minute drive, 3 reloads and 1 storage-denied session |

These are MetalRim planning targets, not industry minimums. At two minutes per finish, the 128 race runs alone take 4 h 16 min before resets, setup and investigation. A browser simulation can cover repeatable rules. Human drives are still needed to judge steering feel, comfort, race balance and sound.

## Research and design choices

- Give players independent control of braking help, transmission and other assists. A line that explains a corner can teach a skill while leaving the steering to the player. [Gran Turismo 7 assistance settings](https://www.gran-turismo.com/us/gt7/manual/drivingoption/03)
- Make practice measurable. A reference run helps a player identify where time was gained or lost. Start with split comparisons and consider a ghost once playback is accurate. [Gran Turismo 7 display settings](https://www.gran-turismo.com/us/gt7/manual/drivingoption/05)
- Put comfort controls and difficulty within reach before driving. [Forza Horizon 5 accessibility support](https://support.forza.net/hc/en-us/articles/4409280058259-Forza-Horizon-5-Accessibility-Support)
- Pair critical race information with at least two channels and avoid relying on colour alone. [Xbox Accessibility Guideline 103](https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/103)
- Give engines and upgrades an audible identity, including throttle transitions. [Forza audio development](https://forza.net/news/forza-horizon-5-road-to-mexico-july-update)
- Investigate slow frames even when the average looks good. [Browser rendering budgets](https://web.dev/articles/speed-rendering?hl=en)

## 100 acceptance checks

P0 blocks release. P1 affects the quality of everyday play. P2 adds depth after the essentials hold up. Each numbered line is one check.

### 01 • Start, controls and comfort
01. P0 Cold boot reaches a useful screen or gives a recovery action if asset loading fails.
02. P0 A first press starts one action and unlocks sound without an extra click.
03. P0 Losing focus releases pedals and steering, pauses driving and silences sustained sounds.
04. P0 Touch can steer, accelerate and boost together, even if a finger slides off the button.
05. P0 All menus work by keyboard and controller, including confirmation and cancellation.
06. P1 Device hints follow the most recent input and show the correct recovery button.
07. P1 Dead zones and steering sensitivity can be tuned without editing files.
08. P1 Flash, blur, shake and collision camera settings can be reduced independently.
09. P1 Input bindings survive reload and conflicting mappings are explained.
10. P2 A skippable first drive teaches steering, braking, boost and finding a race.

### 02 • Car feel
11. P0 Launch remains straight on a flat road and the wheels rotate at a believable speed.
12. P0 Compare 0–100 km/h and 100–0 distances at 30, 60 and 120 fps.
13. P0 Braking through zero transitions cleanly to reverse and back to first.
14. P0 Changing gear gives one shift per press and protects against impossible downshifts.
15. P0 Leaving a menu never leaves a stuck throttle, brake or handbrake.
16. P1 Distinguish drive layouts by corner exit, throttle lift and wheelspin.
17. P1 Check wet, dry and loose surfaces with the same tires and entry speed.
18. P1 Turning on ABS, traction or stability assistance has an observable effect.
19. P1 A handbrake slide can be caught and straightened without an abrupt snap.
20. P2 Check suspension compression, pitch, steering lock and wheel clearance on slopes.

### 03 • Racing and opponents
21. P0 Each grid and finish is on a connected, driveable road at the right elevation.
22. P0 Holding either pedal through countdown cannot move the car or spend boost.
23. P0 Checkpoint crossings work at low frame rates, on banked roads and over bridges.
24. P0 Driving backward or cutting a gate cannot earn progress or a finish.
25. P0 Reset costs are consistent and the car returns facing the next valid gate.
26. P0 Settle the winner by crossing order, including two cars crossing within one frame.
27. P0 Each event pays once. A cancellation never awards a finish.
28. P1 Rivals negotiate corners and recover without spawning on top of another driver.
29. P1 Difficulty changes driving pace and is visible before starting.
30. P1 A finished rival clears the racing line or becomes non-blocking.

### 04 • Timing, learning and replay
31. P0 Clock formatting carries rounded hundredths into the next minute correctly.
32. P0 Pause freezes countdown, timer, penalty clocks and rival motion.
33. P0 Restart clears previous lap, checkpoint, drift and penalty state.
34. P0 Timed events prefer smaller values. Drift and speed events prefer larger ones.
35. P1 Before entering, show route shape, length, field size, goal and reward.
36. P1 Display a useful braking warning before a sharp turn and let the player hide it.
37. P1 Compare checkpoint times against the same route's saved best run.
38. P1 Show the final margin to the previous best and explain any time penalty.
39. P1 Give the player a one-action retry and a clear way back to free drive.
40. P2 An optional ghost can be hidden and never collides with the player.

### 05 • World, map and traffic
41. P0 Check route continuity at tunnels, bridges, highway ramps and one-way roads.
42. P0 A missed turn reroutes without sending the player to a parallel deck.
43. P0 Map zoom, pan and marker selection agree with the actual road position.
44. P0 Arrival, cancellation and starting a race clear obsolete directions.
45. P1 Distinguish fuel, workshop, race, view and radar markers by shapes or labels.
46. P1 Guide the next turn separately from the total remaining distance.
47. P1 Density controls remove existing cars and people when set to zero.
48. P1 Parked vehicles fit the curb and walkers stay on the sidewalk around junctions.
49. P1 Traffic signals, brake lights and lane changes give time to react.
50. P2 Vary activity with district, hour and weather without visible spawning nearby.

### 06 • Camera, graphics and surface detail
51. P0 Chase, cockpit and bumper views stay clear of walls and the car body.
52. P0 Reset, photo mode and crash camera restore the intended driving view.
53. P0 Changing quality leaves a valid scene, including after reload.
54. P1 Check near and distant models for sudden jumps, floating tires and missing windows.
55. P1 Test headlights, brake lights, reversing lamps and visibility at night.
56. P1 Tire marks follow each contact patch and stop over jumps or after a warp.
57. P1 Loose surfaces throw dust, wet tires spray and hard braking on dry roads smokes.
58. P1 Sparks follow impact direction, dissipate and respect flash settings.
59. P1 Rain, reflections, wet grip and spray transition together without rain indoors.
60. P2 Photo export preserves framing and excludes controls and HUD.

### 07 • Sound and feedback
61. P0 Master mute works on every sound, including menu, crash and radio.
62. P0 Pausing, changing cars or restarting never duplicates a music or engine voice.
63. P0 Countdown and finish remain understandable with audio muted.
64. P1 Idle, acceleration, coast, gear changes and limiter are distinguishable by ear.
65. P1 Tire squeal follows slip, road noise follows surface and wind follows speed.
66. P1 A scrape, a minor bump and a major hit have different attacks and decay.
67. P1 Traffic approaches from the right direction and fades naturally after passing.
68. P1 A checkpoint cue can be heard over music without overpowering the engine.
69. P1 Station changes show the new name and the off setting survives reload.
70. P2 Test cockpit filtering, tunnel reverb and audible intake and exhaust upgrades.

### 08 • HUD, language and legibility
71. P0 Speed, distance, goals and results all respect the selected unit system.
72. P0 A hidden HUD stays hidden across menus and events. Critical starts still have cues.
73. P0 Check for clipped values, overlapping buttons and inaccessible rows in portrait.
74. P0 On-road event prompts can actually be activated with the current device.
75. P1 Gate feedback and penalties never obscure the approaching road.
76. P1 Rising revs, shift warning and boost fill remain distinct in sun and darkness.
77. P1 Wrong-way, missed checkpoint and off-road prompts explain how to recover.
78. P1 Selection stays visible after changing a value, returning and switching devices.
79. P1 Distinguish an unset record from a valid score of zero.
80. P2 Include a readable personal history of event medals and driving statistics.

### 09 • Garage, progression and saves
81. P0 Clearly distinguish a temporary loaner from an owned or sandbox car.
82. P0 Show total cost, required level and missing credits before taking payment.
83. P0 Discard changes without modifying the driven build or career balance.
84. P0 Reinstall an owned part free and prevent repeated purchases on double click.
85. P0 Switching sandbox off restores the career car and installed configuration.
86. P0 Reload preserves credits, medals, settings and the most recent saved build.
87. P0 Explain a failed save and avoid silently overwriting an unreadable profile.
88. P1 A first win points to an achievable next race or upgrade.
89. P1 Preview horsepower, mass and performance changes before committing.
90. P2 Compare two saved builds on the same route and tire compound.

### 10 • Performance and recovery
91. P0 Production startup succeeds without the development server or a console command.
92. P0 Test a route with no network after loading and handle missing optional audio.
93. P0 No uncaught browser, shader or physics errors during a 30-minute drive.
94. P0 Recovery from water, an upside-down car and a missed gate always works.
95. P0 Race exit releases rivals, restores normal traffic and leaves the player controllable.
96. P1 Record frame percentiles on a bridge, downtown at rush hour and a wet night race.
97. P1 Warm restart never leaves a second render loop or overlapping input listeners.
98. P1 Compare memory after 20 retries and 10 wheel swaps with the warmed baseline.
99. P1 Test a reduced quality fallback after graphics context loss.
100. P1 Repeat the critical path on a physical phone and controller before claiming support.

## Playtest log

### What changed

| Finding | Change | Evidence |
| --- | --- | --- |
| The clock could roll to 0:60.00 and timing depended on the rendered frame | Round total hundredths before formatting. Compare the fraction of the physics step at which each car crosses the finish plane | 584 gates checked for legal, backwards, out-of-bounds and wrong-deck passages, including the finish |
| The simulated driver was too fast over hills, especially on Crater Slide | Account for crests, downhill braking and throttle while turning. Give an optional audible and visual braking cue | All four stock cars cleared Crater Slide with zero recoveries. A staged 35 m/s approach on Kurogane Climb produced a visible 43 mph advisory |
| The Rim had an abrupt lane offset and uneven highway transitions at flat junctions | Smooth lane offsets and blend highway heights into intersection decks in both physics and rendering | The Rim went from all four stock cars needing a recovery to none |
| Players lacked a way to compare attempts | Store checkpoint times with the best timed finish. Show a live difference, personal best and penalty summary | Two keyboard-driven Vulcan Quarter Mile wins at Expert pace. First run 12.9511 s, retry 11.9942 s with nitro. First gate 0.61 s ahead and finish 0.96 s faster |
| Race choice and progression were difficult to judge | Course diagram, field size, event medals, three rival paces, driver record and next challenge | Checked the event card, replay, saved split array, payouts of 9,200 and 6,200 CR, race exit and statistics screen |
| Some controls existed only in the simulator | Expose manual shifting, ABS, traction, stability, countersteer, brake guidance, vibration and split feedback. Add touch shift buttons | Up and down shifts with E and Q verified in Chrome. Physical gamepad feedback still needs a hardware check |

### What the numbers mean

The dry physics sweep uses the four stock specifications on all sixteen routes at a 120 Hz physics step. The driver starts on the centreline. It uses road ground sampling and a single automated driver. It excludes streamed obstacles, contact between vehicles, manual steering, rain and scoring objectives. Completing a drift route geometrically does not demonstrate earning its gold score. The initial sweep had 15 runs with recoveries or missed gates. The final sweep had 64 finishes, zero recoveries and zero missed gates. The independent gate test checks geometry separately from the drive.

The browser test uses keyboard throttle in headless Chrome on the production build, low quality at 1280×720. It uses a controlled placement for the mountain braking check. Screenshots are in `shots/finalrun-*.jpg`. The detailed dry sweep is in `shots/roads.log`. The tests exercise a fresh browser profile.

### Repeat this pass

Run from the repository root, one command at a time. The last command expects an active production preview.

```powershell
npm run typecheck
node tools/gameplay/timing.mjs
node tools/heavy.mjs --label gameplay node tools/gameplay/test.mjs
node tools/heavy.mjs --label courses node tools/gameplay/course-drive.mjs
npm run build
node tools/shot.mjs --base http://127.0.0.1:5181 --url "/?dev&q=low&hour=16" --out shots/finalrun.jpg --script tools/gameplay/polish.mjs
```

### Next tests in priority order

1. Drive the full mixed-weather matrix in the world with collisions. Include rival traffic on circuits, a disputed photo finish, and repeated attempts at the drift targets.
2. Stress profile persistence through storage denial, corrupted data and switching between sandbox and owned builds.
3. Measure p95 and p99 frame time over sustained gameplay and watch for memory growth during retry and garage loops.
4. Check manual touch shifting, haptics, braking cue audibility and UI readability on real devices. Recruit new drivers for difficulty and assist tuning.
