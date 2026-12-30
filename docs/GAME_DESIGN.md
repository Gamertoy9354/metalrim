# Game design - feel, systems, presentation

## 1. The fantasy
You own the night in Rim City. The core loop is: **drive fast, close and sideways -> chain risk into score -> earn nitro, cash and rep -> buy and build cars -> go faster.** Within ten seconds of pressing DRIVE the player must be weaving through traffic with the engine
screaming. Every system feeds adrenaline: speed sensation, near misses, drifts, crashes that make you laugh out loud. Nothing ever makes the player wait or stop.

## 2. Driving model (vehicles/*)
Real physics underneath, great feel on top. Raycast suspension with springs, bump/rebound damping, anti-roll bars, bump stops; combined-slip Pacejka-style tyres with load sensitivity, relaxation length, temperature; engine torque curve with inertia,
turbo lag, limiter; clutch, gearbox with shift time, open/LSD/locked differentials, AWD centre split; aero drag and downforce; brakes with bias, ABS; wheel spin, lock-up, weight transfer. 120 Hz rigid body, tyres and driveline sub-stepped.
* **Numbers that must come out right** (stock): 0-100 km/h D 8-9.5 s, C 6-7, B 5-6, A 4-5, S 3.2-3.9, X 2.3-2.9; top speed D ~185, C ~225, B ~250, A ~280, S ~325, X 380-420 km/h; braking 100-0 32-40 m; lateral grip 0.9-1.25 g; no speed wobble at vmax.
* **Drifting is the soul.** Any RWD car (and AWD with throttle) can be thrown in by handbrake, clutch kick, lift-off/Scandinavian flick, braking or power-over; once sideways it settles at 25-50 deg and is balanced with throttle and steering; long, smoking, linked
  drifts are easy to start, satisfying to hold, possible to ruin. Exits are clean, no snap-spin unless the player is greedy. Tyres screech with slip, smoke with heat, leave marks.
* **Assists** (settings: arcade / street / sim): speed-sensitive steering filter for keyboards, automatic counter-steer help (0..1), drift angle stabiliser, stability and traction control that do not kill drifts, ABS, auto gearbox that never hunts. On a keyboard the car must feel analogue.
* Surfaces matter (grass, gravel, wet). Slipstream. Air control gentle (pitch/roll) while jumping. Landing compresses hard but never explodes. Car resets itself if upside down for 2.5 s; `R` resets to the road.

## 3. Speed sensation
FOV widens 62 -> 88 deg, camera drops and drifts back, radial blur, vibration and shake rising with speed, wind roar, near objects whoosh past (positional whooshes on every pole, car and overpass), speed lines in the rain, light streaks at night, chromatic pulse on nitro, HUD trembles.

## 4. Traffic weaving
40+ cars around the player where hardware allows, realistic lanes, speeds, lane changes with indicators, signals at crossings, trucks and buses as moving walls. Drivers react: brake, swerve, honk, flash. Near miss < 1.1 m at > 15 m/s relative speed: whoosh, tick-slowmo of 60 ms at the closest pass,
popup, combo + nitro. Types: NEAR MISS, CLOSE SHAVE (< 0.45 m), THREADED (between two), ONCOMING (x2), SLIPSTREAM. Traffic density and mix vary by road, district and hour.

## 5. Crashes (gameplay/crash, vehicles/visual/damage, fx)
Contact is physical: momentum, spin, rolls, pile-ups. Every hit: deformation where it hit, sparks along scrapes, paint scratches, glass cracking then bursting, lamps dying, panels bending, loosening, flying off, wheels breaking away in the worst wrecks, leaking smoke, sometimes fire.
Hard impacts (dv > 9 m/s or rollover) trigger the **crash moment**: time drops to 0.18x, a cinematic camera finds the best angle and orbits, sound ducks into a low boom with ringing glass, debris hangs in the air, then speed ramps back and within 3 s the player is
rolling again on the road (hold to skip, or use *crashbreaker* once charged to blast surrounding cars). Traffic hit by the player is wrecked physically too; launching traffic into police is a TAKEDOWN. Damage is `visual` or `full` (engine misfire, bent steering); gas stations repair instantly.

## 6. Scoring, nitro, progression
Chain with multiplier up to x10, 3.5 s timer refilled by each trick, banked when the timer runs out cleanly, lost on a crash. Tricks: near miss, thread, drift (angle x speed x time), oncoming, slipstream, air time, top speed, prop smash, takedown, perfect landing, police escape. Banked points give cash and rep.
Nitro fills from tricks; blue-white flames, whoosh, FOV kick. Levels 1-50 unlock cars, parts, districts' event tiers. Starting money buys one of three starters; money comes fast; everything obtainable in a few hours; *Sandbox* setting unlocks everything at once.
**Activities**: circuit and sprint races vs 5 rivals with personalities, drift trials, touge time attack with ghost, drag races with a christmas tree, speed traps, speed zones, danger jumps, smash billboards, golden rims, deliveries under pressure (hot car), survival pursuit. Every one starts by driving to it, restart is instant.

## 7. Police
Heat 1-5: patrol cars, interceptors, SUVs, roadblocks, spike strips, helicopter with searchlight. They ram, box in, PIT, but lose you if you break line of sight and stay out of the search area. Busted = fine, evaded = big reward. Sirens and radio chatter (text captions).

## 8. Cameras
Chase (near/far) with spring arm, look-into-corner, drift offset, collision avoidance, landing dip; hood, bumper, wheel, cinematic (roadside + drone, auto-cut), top-down, orbit in garage, crash camera, photo mode (free camera, FOV, DoF, tilt, exposure, filters, time of day, hide HUD, save PNG).

## 9. Audio
Engine: AudioWorklet physical model (cylinder pulses, exhaust and intake waveguides, turbo, supercharger, gearbox whine, overrun pops, limiter stutter), distinct per engine type and per upgrade, exterior/interior filtering, Doppler for others. Tyres (scrub, screech, gravel), wind, rain, impacts by
material and size, glass, scrapes, whooshes, suspension thumps, tunnel reverb, city ambience, birds, surf, thunder, horns, sirens. Music: radio with several genres (phonk, synthwave, drum and bass, lo-fi, rock), ducked by crashes, beat available to the UI and underglow. Everything through a mixer with a limiter; never clip.

## 10. Garage and customisation
A real space (industrial loft with wet floor, tool walls, neon, lift) with an orbiting camera that flies to the part being edited; every change is visible instantly. Sections: Dealership, Paint (10 finishes, two-tone, flake, pearl flip, custom colour), Livery (stripes, graphics, numbers, text, free placement),
Wheels (30+ rims, size, width, colour, finish, lip, bolts, tyres with lettering, calipers), Stance (height, camber, track, rake), Body (front, skirts, rear, wing, hood, roof, fenders, canards, exhaust, mirrors), Glass and lights (tint, headlight colour, smoked tails, underglow modes), Smoke, flames, horn, plate text,
Performance (12 upgrade lines, engine swaps) with dyno-style power curve, Tuning sliders with plain-language explanations, stats and class index, save/load builds, randomise, photo.

## 11. Visual identity of the UI
Theme: **heat-tinted titanium**. When exhausts and rims get hot, bare metal turns straw, bronze, plum, cobalt, ice blue. That gradient is our signature accent, used sparingly on a graphite interface with warm off-white type, like machined parts and workshop labels.
* Graphite `#0E0F12`, gunmetal `#1B1E24`, steel `#8A939E`, bone `#EDEAE4`; heat gradient `#E8B04B -> #C7633C -> #8E3B7A -> #3F5BD8 -> #4FB6E8`; signal red `#FF3B30` only for redline, damage and police.
* Type: condensed, engineered, road-sign heritage (Barlow Condensed / Barlow family for text and numerals), one wide technical display face for titles; self-hosted open fonts. Numbers are tabular. Small engraved captions, hairline rules, tick marks, chamfered corners, no glassmorphism, no generic neon-gradient cards.
* Logo: METALRIM word mark whose "I" / counter is a wheel rim; drawn as SVG. Motion: mechanical, quick (120-220 ms), slight overshoot like a gauge needle; the tachometer is the centrepiece of the HUD.
* HUD: bottom right tach + speed + gear + nitro arc; bottom left round minimap with route; top right cash/rep and heat; centre-top event info; score chain near the car's upper third; everything readable at 1366 x 768, safe on ultrawide, fully usable by keyboard, mouse, gamepad and touch.
