// Trick detection. Looks at the player's car after every physics step (120 Hz), together with the cars around it, and decides what
// the driver has just pulled off. It knows nothing about chains, money or the HUD: finished tricks go to a TrickSink (scoring.ts)
// and out as events. Headless and allocation-free: per-step state lives in typed arrays and plain fields, event payloads are reused.
import type { EventBus } from '../core/events.ts';
import type { GameEvents } from '../core/contracts/events.ts';
import type { TrafficCarView, VehicleHandle, WorldApi } from '../core/contracts/game.ts';
import type { CarClass, ImpactInfo, VehicleParams, VehicleState } from '../core/contracts/vehicle.ts';
import type { RoadClass, RoadHit } from '../core/contracts/world.ts';
import { clamp, hypot2, sat, smoothstep, TAU } from '../core/math.ts';

/* ------------------------------------------------ the trick table ------------------------------------------------ */
export type Tier = 0 | 1 | 2 | 3;
export interface TrickDef {
  id: string;                                  // `kind` of the score event
  /** Popup texts per tier (0 decent, 1 good, 2 great, 3 outrageous). The first text of a tier is its plain name and comes up most often. */
  words: readonly (readonly string[])[];
  step: number;                                // multiplier gained by one execution
  refill: number;                              // share of the chain timer it restores, 0..1
  nitro: number;                               // share of the nitro tank it fills
  fade: number;                                // anti-farming: payout factor per recent repetition ...
  floor: number;                               // ... which never falls below this
  recover: number;                             // seconds after which one repetition is forgotten
  /** Continuous tricks, while they run: multiplier per second, nitro per second, and how far they slow the chain timer (1 = it stands still). */
  run?: { mult: number; nitro: number; hold: number };
  index: number;                               // slot in the live arrays, assigned on registration
}
const W = (...tiers: string[]): string[][] => tiers.map((t) => t.split('|'));
const D = (id: string, step: number, refill: number, nitro: number, fade: number, floor: number, recover: number, words: string[][], run?: TrickDef['run']): TrickDef => ({ id, step, refill, nitro, fade, floor, recover, words, run, index: -1 });

export const TRICKS = {
  /* traffic */
  nearMiss: D('nearMiss', 0.3, 1, 0.07, 0.965, 0.4, 12, W('NEAR MISS|CLOSE CALL|SKIMMED|SLIPPED BY|TIGHT LINE|THAT CLOSE|EXCUSE ME|COMING THROUGH', 'TOO CLOSE|KNIFE EDGE|BREATHE IN|MIND THE GAP|INSIDE LINE|NO BRAKES|WIND CHILL', 'COLD BLOODED|FEATHERWEIGHT|LANE GHOST|BLINK AND MISS|SPLIT SECOND', 'UNREAL|TELEPORTED|TIME STOOD STILL')),
  closeShave: D('closeShave', 0.4, 1, 0.11, 0.97, 0.45, 12, W('CLOSE SHAVE|PAPER THIN|WHISKER|HAIRLINE|COAT OF PAINT|MIRROR CHECK', 'RAZOR CUT|MIRROR TO MIRROR|CLEARCOAT KISS|CREDIT CARD GAP|SKIN DEEP', 'ZERO DAYLIGHT|SURGICAL|POLISHED THEIR DOOR|STATIC SHOCK', 'ATOM WIDE|PHYSICS BLINKED|IMPOSSIBLE')),
  thread: D('thread', 0.6, 1, 0.15, 0.95, 0.45, 12, W('THREADED|SPLIT THEM|BETWEEN TWO|RIGHT THROUGH', 'EYE OF THE NEEDLE|SANDWICHED|LANE THREE OF TWO|ZIPPED UP', 'TAILOR MADE|STITCHED|KEYHOLE', 'COUTURE|SEAMLESS|ONE CAR WIDE')),
  oncoming: D('oncoming', 0.5, 1, 0.12, 0.965, 0.45, 12, W('ONCOMING|WRONG SIDE|HIGH BEAMS|HEAD-ON DODGE', 'THEY BLINKED|STARE-DOWN|FACE TO FACE|CHICKEN DINNER', 'MATADOR|NOT TODAY|SAW THEIR EYES', 'ICE IN THE VEINS|DEATH TOOK NOTES|UNTOUCHABLE')),
  wreckDodge: D('wreckDodge', 0.4, 1, 0.1, 0.95, 0.4, 12, W('WRECK DODGED|SCRAP SLALOM|DEBRIS DANCE', 'THROUGH THE CHAOS|SPARED', 'EYE OF THE STORM|WALKED THROUGH FIRE', 'CHARMED LIFE|SCRIPTED')),
  skim: D('skim', 0.12, 0.6, 0.03, 0.86, 0.15, 8, W('SKIMMED IT|CLOSE TO THE EDGE|THIN AIR', 'INCHES|SCENERY CHECK', 'MILLIMETRES|PAINTED ON', 'MOLECULES')),
  wrongWay: D('wrongWay', 0.15, 0.6, 0, 0.9, 0.35, 20, W('WRONG WAY|AGAINST THE FLOW|UPSTREAM', 'SALMON RUN|WRONG AND STRONG', 'RIVER OF HEADLIGHTS|SIGNS ARE ADVICE', 'ONE-WAY LEGEND|RULE OF ONE'), { mult: 0.12, nitro: 0.02, hold: 0.6 }),
  overtake: D('overtake', 0.05, 0.35, 0.012, 0.97, 0.3, 10, W('CLEAN PASS|OVERTAKE', 'TRAFFIC SURFER|LEFT LANE LIFE', 'THROUGH THE FIELD|RUSH HOUR IS OVER', 'NOBODY AHEAD|TRAFFIC? WHERE')),
  rivalPass: D('rivalPass', 0.4, 1, 0.08, 0.9, 0.3, 20, W('RIVAL PASSED|PLACE TAKEN|MOVE OVER', 'SEE YOU LATER|TAIL LIGHTS FOR YOU', 'EATEN ALIVE|SCHOOL IS IN', 'NOT EVEN CLOSE')),
  leapfrog: D('leapfrog', 0.6, 1, 0.12, 0.85, 0.3, 20, W('LEAPFROG|OVER THE TOP', 'ROOF INSPECTION|SKIPPED THE QUEUE', 'AIR TRAFFIC', 'FLYOVER STATE')),
  limbo: D('limbo', 0.6, 1, 0.12, 0.85, 0.3, 20, W('LIMBO|HEADS DOWN', 'UNDER THE WRECK|LOW BRIDGE', 'CARPORT', 'MOVIE POSTER')),
  /* wake */
  slipstream: D('slipstream', 0.1, 0.6, 0, 0.93, 0.35, 15, W('SLIPSTREAM|TUCKED IN|FREE SPEED|IN THE DRAFT', 'VACUUM PACKED|HITCHED A RIDE|SHADOWED', 'WIND THIEF|DIRTY AIR', 'NO DRAG AT ALL|TOW TICKET'), { mult: 0.1, nitro: 0.045, hold: 0.6 }),
  slingshot: D('slingshot', 0.3, 1, 0.06, 0.92, 0.4, 15, W('SLINGSHOT|SPAT OUT', 'CATAPULT|OFF THE LEASH', 'RAILGUN|LAUNCH CODES', 'ESCAPE VELOCITY')),
  /* sideways */
  drift: D('drift', 0.2, 1, 0, 0.97, 0.55, 15, W('DRIFT|SIDEWAYS|TAIL OUT|SLIDE', 'BIG ANGLE|OPPOSITE LOCK|SMOKE SHOW|LONG SLIDE|SIDE WINDOW VIEW', 'TYRE MURDER|RUBBER TAX|CLOUD MAKER|PENDULUM', 'TOUGE ROYALTY|SIDEWAYS SAINT|MOUNTAIN LEGEND|GRIP IS OPTIONAL'), { mult: 0.09, nitro: 0.05, hold: 1 }),
  link: D('link', 0.14, 1, 0.02, 0.97, 0.4, 10, W('LINKED|FLICKED|SWITCHBACK', 'MANJI|METRONOME', 'PENDULUM SWING|LIKE WATER', 'CHOREOGRAPHED')),
  cleanExit: D('cleanExit', 0.1, 1, 0.03, 0.95, 0.4, 15, W('CLEAN EXIT|HOOKED UP|TIDY', 'NO CORRECTION|INK STROKE', 'TEXTBOOK|SIGNATURE', 'FRAMED')),
  wallTap: D('wallTap', 0.35, 1, 0.05, 0.85, 0.25, 12, W('WALL TAP|TAIL KISS', 'RUBBED THE WALL|BUMPER POLISH|CHALK LINE', 'WALL WHISPERER|LEFT A SIGNATURE', 'THE WALL SAID THANKS')),
  donut: D('donut', 0.2, 0.8, 0.03, 0.72, 0, 45, W('DONUT|ROUND WE GO', 'GLAZED|SPIN CYCLE', 'BAKERY OPEN|COMPASS BROKEN', 'BAKERS DOZEN')),
  burnout: D('burnout', 0.1, 0.5, 0.02, 0.55, 0, 40, W('BURNOUT|COOKING', 'SMOKE SIGNAL|TYRE SACRIFICE', 'BONFIRE|CORDS SHOWING', 'FIRE ALARM'), { mult: 0, nitro: 0.01, hold: 0.5 }),
  spin180: D('spin180', 0.35, 1, 0.06, 0.7, 0.1, 40, W('180|ABOUT TURN|HANDBRAKE TURN', 'U-TURN NO SIGNAL|CHANGED MY MIND', 'STUNT DOUBLE', 'ONE TAKE')),
  jTurn: D('jTurn', 0.5, 1, 0.08, 0.7, 0.1, 40, W('J-TURN|GETAWAY', 'REVERSE LOGIC|STUNT DRIVER', 'WITNESS PROTECTION', 'HIRED ON THE SPOT')),
  spin360: D('spin360', 0.5, 1, 0.08, 0.7, 0.1, 40, W('360|FULL CIRCLE', 'MEANT TO DO THAT|PIROUETTE', 'BALLET', 'GYROSCOPE')),
  /* off the ground */
  air: D('air', 0.3, 1, 0.04, 0.9, 0.3, 20, W('AIRTIME|LIFT-OFF|ALL FOUR UP', 'BIG AIR|HANG TIME|FREQUENT FLYER', 'NO-FLY ZONE|FLIGHT PLAN FILED|WINDOW SEAT', 'ORBITAL|LOW EARTH ORBIT|CABIN CREW SEATED'), { mult: 0.1, nitro: 0.04, hold: 1 }),
  landing: D('landing', 0.25, 1, 0.06, 0.9, 0.3, 20, W('PERFECT LANDING|FOUR ON THE FLOOR|BUTTER', 'SILK|TOUCHDOWN', 'TEN OUT OF TEN|LIKE A CAT', 'GRAVITY APPROVED')),
  roll: D('roll', 0.8, 1, 0.15, 0.8, 0.3, 30, W('BARREL ROLL|CORKSCREW', 'WASHING MACHINE|RIFLED', 'DOUBLE ROLL', 'ROTISSERIE')),
  flip: D('flip', 1, 1, 0.18, 0.8, 0.3, 30, W('FLIP|SOMERSAULT', 'HEAD OVER WHEELS', 'DOUBLE FLIP', 'ACROBAT')),
  airSpin: D('airSpin', 0.5, 1, 0.1, 0.8, 0.3, 30, W('FLAT SPIN|FRISBEE', 'HELICOPTER', 'SYCAMORE SEED', 'GALACTIC')),
  twoWheels: D('twoWheels', 0.5, 1, 0.06, 0.75, 0.15, 30, W('TWO WHEELS|TIPTOE', 'BALANCING ACT|HALF PRICE TYRES', 'TIGHTROPE|SIDEWALK SKI', 'CIRCUS CONTRACT'), { mult: 0.15, nitro: 0.05, hold: 1 }),
  /* speed */
  flatOut: D('flatOut', 0.1, 0.6, 0, 0.85, 0.15, 25, W('FLAT OUT|PEDAL DOWN|KEEP IT PINNED', 'V-MAX|REDLINE PRAYER', 'TERMINAL VELOCITY|WARP LANE', 'AERO SAYS NO|SOUND BARRIER SOON'), { mult: 0.06, nitro: 0.015, hold: 0.6 }),
  milestone: D('milestone', 0.2, 1, 0.04, 0.7, 0.15, 40, W('SPEED MARK')),
  /* mayhem */
  smash: D('smash', 0.06, 0.45, 0.012, 0.985, 0.3, 10, W('SMASHED|BONK|CITY PROPERTY|OOPS', 'STREET SWEEPER|DEMOLITION|REDECORATING', 'WRECKING BALL|URBAN RENEWAL|BILL THE CITY', 'NATURAL DISASTER|INSURANCE FRAUD|ACT OF GOD')),
  takedown: D('takedown', 1, 1, 0.35, 0.93, 0.4, 25, W('TAKEDOWN|PUNTED|WIPED OUT', 'SCRAPPED|RETURN TO SENDER|RECYCLED', 'WRITTEN OFF|DELETED', 'EXTINCT|CLOSED CASKET')),
  copDown: D('copDown', 1.2, 1, 0.45, 0.95, 0.5, 25, W('UNIT DOWN|BADGE BENT', 'PATROL RETIRED|OFF DUTY', 'PENSION PLAN', 'PRECINCT CLOSED')),
  rivalDown: D('rivalDown', 1.2, 1, 0.4, 0.9, 0.4, 25, W('RIVAL DOWN|GRUDGE SETTLED', 'DID NOT FINISH|SIT DOWN', 'CAREER BREAK', 'RETIRED EARLY')),
  escape: D('escape', 1.5, 1, 0.5, 1, 1, 1, W('ESCAPED|LOST THEM|GHOST', 'COLD CASE|NO WITNESSES', 'VANISHED|FOLDER CLOSED', 'NEVER EXISTED|URBAN MYTH')),
  /* nitro */
  perfectBoost: D('perfectBoost', 0.2, 0.6, 0, 0.93, 0.3, 15, W('PERFECT BOOST|SECOND STAGE|ON THE BEAT', 'THIRD STAGE|AFTERBURNER', 'IGNITION SEQUENCE', 'ROCKET SCIENCE')),
  overdrive: D('overdrive', 0.3, 0.6, 0, 0.9, 0.4, 20, W('OVERDRIVE|FULL PRESSURE', 'OVERPRESSURE|ALL OF IT', 'VALVES OPEN', 'BOTTLE ROCKET')),
} satisfies Record<string, TrickDef>;
export type TrickId = keyof typeof TRICKS;
Object.values(TRICKS).forEach((d, i) => { d.index = i; });
const T = TRICKS;
/** Popup texts for things that are not cars, by what was missed. */
const SKIM_WORDS: Record<string, readonly string[]> = {
  pole: ['POLE POSITION', 'LAMPPOST LIMBO', 'POST CARD'], tree: ['BARK NO BITE', 'LEAFED THROUGH', 'KNOCK ON WOOD'], wall: ['WALL SKIM', 'CONCRETE WHISPER', 'WALL TO WALL'],
  barrier: ['RAIL SKIM', 'GUARD OF HONOUR', 'ON THE RAIL'], building: ['DOORBELL RUN', 'WINDOW SHOPPING', 'FACADE SKIM'], prop: ['CURB APPEAL', 'STREET FURNITURE', 'CLOSE TO HOME'],
};
const MULTI_WORDS = ['', '', 'DOUBLE TAKEDOWN', 'TRIPLE TAKEDOWN', 'QUAD TAKEDOWN', 'MASS TAKEDOWN'];
const PASS_WORDS: Record<number, string> = { 3: '3 CLEAN PASSES', 5: '5 CLEAN PASSES', 10: '10 CLEAN PASSES', 15: '15 CLEAN PASSES', 20: '20 CLEAN PASSES', 30: '30 CLEAN PASSES', 40: '40 CLEAN PASSES' };
const SMASH_WORDS: Record<number, string> = { 3: 'SMASH x3', 6: 'SMASH x6', 10: 'SMASH x10', 15: 'SMASH x15', 20: 'SMASH x20', 30: 'SMASH x30', 40: 'SMASH x40' };

/** Receiver of the results; implemented by ScoreSystem. */
export interface TrickSink {
  /** A finished trick. `points` before anti-farming and multiplier. `quiet` adds to the chain without a popup. Returns the points really added. */
  award(def: TrickDef, points: number, tier: Tier, label?: string, quiet?: boolean): number;
  readonly chain: { readonly active: boolean };
  /** Continuous tricks write their running value here every step (index = def.index) and are "on" while their quality is above 0. Typed arrays: no boxing. */
  readonly livePoints: Float64Array; readonly liveQuality: Float64Array;
}

/* ------------------------------------------------ what it is worth ------------------------------------------------ */
/** Base values before quality, pace, anti-farming and multiplier. The economy simulation (tools/gameplay/careers.mjs) plays with the same numbers. */
export const POINTS = {
  pass: 160, shave: 1.5, oncoming: 2,           // near miss; factors for a close shave and for a car that comes towards us
  thread: 420, leap: 260, skim: 70, overtake: 14, rival: 150,
  slipstream: 60, slingshot: 120, wrongWay: 50, // slipstream and wrong way per second
  drift: 3, link: 40, wallTap: 130,           // drift: per second and m/s at 35 degrees
  donut: 110, burnout: 26, spin180: 170, jTurn: 260, spin360: 240,
  air: 150, metre: 1.2, landing: 90, roll: 700, flip: 900, airSpin: 140, twoWheels: 120, // air: x seconds squared, + metres flown
  flatOut: 42, takedown: 500, copDown: 1000, rivalDown: 900, escape: 700,
} as const;
export const passPoints = (gap: number, rel: number, oncoming: boolean): number => POINTS.pass * (0.7 + 0.8 * (1 - gap / PASS.near)) * (0.5 + rel / 40) * (gap < PASS.shave ? POINTS.shave : 1) * (oncoming ? POINTS.oncoming : 1);
/** sum = both gaps together. */
export const threadPoints = (sum: number, rel: number, oncoming: boolean): number => POINTS.thread * (1.5 - sum / 3) * (0.5 + rel / 40) * (oncoming ? 1.5 : 1);
/** Points per second at a drift angle (rad): nothing below 10 degrees, full value at 35, x1.45 at 65, falling to 0 when the car is about to spin. */
export const driftRate = (angle: number, v: number): number => POINTS.drift * smoothstep(0.16, 0.6, angle) * (1 + 0.45 * smoothstep(0.52, 1.13, angle)) * (1 - smoothstep(1.4, 1.9, angle)) * (v < 75 ? v : 75);
/** Grows inside a drift: with every change of side and with time. */
export const driftMult = (links: number, time: number): number => 1 + 0.15 * (links < 6 ? links : 6) + 0.06 * (time < 10 ? time : 10);

/* ------------------------------------------------ one step of driving ------------------------------------------------ */
/** What every detector needs to know about this step, computed once. Also handed to detectors registered by other modules. */
export class TrickFrame {
  t = 0; dt = 1 / 120; n = 0;                   // seconds of driving, step length, step counter
  s!: VehicleState; p!: VehicleParams; cls: CarClass = 'C'; mph = false;
  speed = 0; vx = 0; vz = 0;                    // horizontal velocity, m/s
  fx = 0; fz = 1;                               // horizontal heading; the car's left is (fz, -fx)
  beta = 0; slip = 0;                           // drift angle in rad: signed (+ = nose left of travel) and absolute; 0 when almost standing
  slide = 0;                                    // fastest rubber on the ground, m/s
  sinceHit = 99;                                // s since the last contact that was more than a kiss
  /** 1 .. 0: falls while the car keeps doing tricks on the same few square metres, comes back when it moves on. */
  spot = 1;
  private spotTime = 0; private ax = 0; private az = 0;

  begin(dt: number, v: VehicleHandle, mph: boolean): void {
    const s = v.state; this.s = s; this.p = v.params; this.cls = v.spec?.cls ?? 'C'; this.mph = mph;
    this.dt = dt; this.t += dt; this.n++; this.sinceHit += dt;
    this.vx = s.vel.x; this.vz = s.vel.z; this.speed = Math.sqrt(this.vx * this.vx + this.vz * this.vz);
    const l = Math.sqrt(s.fwd.x * s.fwd.x + s.fwd.z * s.fwd.z); if (l > 0.05) { this.fx = s.fwd.x / l; this.fz = s.fwd.z / l; }
    this.beta = this.speed > 2 ? s.slipAngle : 0; this.slip = Math.abs(this.beta);
    let slide = 0; const w = s.wheels; for (let i = 0; i < w.length; i++) if (w[i].grounded && w[i].slide > slide) slide = w[i].slide; this.slide = slide;
    const busy = (this.slip > 0.24 && this.speed > 2) || Math.abs(s.yawRate) > 1 || (slide > 5 && this.speed < 4), x = s.pos.x, z = s.pos.z;
    if (busy) this.spotTime += dt; else this.spotTime = Math.max(0, this.spotTime - dt * 0.3);
    if ((x - this.ax) * (x - this.ax) + (z - this.az) * (z - this.az) > 45 * 45) { this.ax = x; this.az = z; this.spotTime = 0; }
    this.spot = this.spotTime < 14 ? 1 : Math.exp((14 - this.spotTime) / 9);
  }
}

/* ------------------------------------------------ gap between two moving cars ------------------------------------------------ */
// Registers of the solver. Numbers handed to (or returned from) a function that V8 does not inline are boxed on the heap; going through
// typed arrays keeps the 120 Hz path free of garbage no matter what the compiler decides. For the same reason Math.min and Math.max (real calls
// in V8's middle tier, with boxed arguments) are written out as comparisons wherever code runs once per car.
const G = new Float64Array(12);                 // 0,1 other - player (x,z) | 2,3 player's heading | 4,5 other's heading | 6,7 player's half width, length | 8,9 other's | 10 = resulting gap | 11 time
const A = new Float64Array(6), B = new Float64Array(6); // G[0..5] at the start and at the end of the step
/** Distance between two oriented boxes seen from above; <= 0 when they overlap. */
function boxGap(): void {
  const px = G[2], pz = G[3], ox = G[4], oz = G[5], hw = G[6], hl = G[7], ow = G[8], ol = G[9];
  const x = G[0] * pz - G[1] * px, z = G[0] * px + G[1] * pz;                  // offset in the player's frame (x = left, z = ahead)
  const s = ox * pz - oz * px, c = ox * px + oz * pz, as = Math.abs(s), ac = Math.abs(c);
  const u = x * c - z * s, w = x * s + z * c;                                   // the same offset in the other car's frame
  // Separating axes first: boxes that cross like a plus sign have no corner inside each other.
  const s0 = Math.abs(x) - hw - ow * ac - ol * as, s1 = Math.abs(z) - hl - ow * as - ol * ac, s2 = Math.abs(u) - ow - hw * ac - hl * as, s3 = Math.abs(w) - ol - hw * as - hl * ac;
  const s01 = s0 > s1 ? s0 : s1, s23 = s2 > s3 ? s2 : s3, sep = s01 > s23 ? s01 : s23;
  if (sep <= 0) { G[10] = sep; return; }
  let best = 1e9;                                                               // otherwise the closest feature is a corner of one of them
  for (let i = -1; i <= 1; i += 2) for (let j = -1; j <= 1; j += 2) {
    const ax = Math.abs(x + i * ow * c + j * ol * s) - hw, az = Math.abs(z - i * ow * s + j * ol * c) - hl, bx = Math.abs(u + i * hw * c - j * hl * s) - ow, bz = Math.abs(w + i * hw * s + j * hl * c) - ol;
    const d = (ax > 0 ? ax * ax : 0) + (az > 0 ? az * az : 0), e = (bx > 0 ? bx * bx : 0) + (bz > 0 ? bz * bz : 0);
    if (d < best) best = d; if (e < best) best = e;
  }
  G[10] = Math.sqrt(best);
}
function gapAtTime(): void { const t = G[11]; for (let i = 0; i < 6; i++) G[i] = A[i] + (B[i] - A[i]) * t; boxGap(); }
/** Smallest gap while both cars move from pose A to pose B. The distance of convex shapes in straight relative motion is a convex function of
 *  time, so a golden-section search finds the true minimum between two physics steps (12 cm of travel -> about 2 mm of gap at 150 m/s). */
function closestGap(): void {
  let lo = 0, hi = 1, a = 0.381966, b = 0.618034; G[11] = a; gapAtTime(); let ga = G[10]; G[11] = b; gapAtTime(); let gb = G[10];
  for (let i = 0; i < 6; i++) {
    if (ga <= gb) { hi = b; b = a; gb = ga; a = lo + 0.381966 * (hi - lo); G[11] = a; gapAtTime(); ga = G[10]; }
    else { lo = a; a = b; ga = gb; b = lo + 0.618034 * (hi - lo); G[11] = b; gapAtTime(); gb = G[10]; }
  }
  G[10] = ga < gb ? ga : gb;
}

/* ------------------------------------------------ passing other cars ------------------------------------------------ */
export const PASS = {
  near: 1.1, shave: 0.45,                       // m
  rel: 15, speed: 10,                           // m/s: relative speed, and the player must really be driving (a parked car collects nothing)
  again: 1.5,                                   // s before the same car can count again
  range: 4.5,                                   // m: passes are followed from here on, for overtakes and threading
  threadWindow: 0.35, threadGap: 1.7, threadSum: 3, // s, m per side, m in total. Two centred cars around a normal 3.5 m lane leave 3.3 m: that is driving, not threading.
} as const;
const SLOTS = 64, IDLE = 0, PASSING = 1, DONE = 2;
const X = 0, Z = 1, FX = 2, FZ = 3, GAP = 4, MIN = 5, REL = 6, SPD = 7, SIDE = 8, COOL = 9, LEAP = 10, COLS = 11; // columns of the car table
const TOUCHED = 1, ONCOMING = 2, AHEAD = 4, WITH = 8, WRECK = 16, RIVAL = 32;                                   // flags of a pass
const O = new Float64Array(9);                  // the car being looked at: x, y, z, vx, vz, yaw, half width, half length, half height
const VEHICLE_KEY = 1 << 20;                    // keeps ids of simulated cars (rivals, police) apart from traffic ids

/** Near misses, threading, overtakes; also finds the wake we are in and the traffic coming at us, because it looks at every car anyway. */
export class Passes {
  /** Best slipstream this step (0..1) and the key of the car that gives it. */
  wake = 0; lead = -1;
  /** Time a car was last seen coming towards us within 240 m, and one that was in our own lane. */
  facingAt = -99; inLaneAt = -99;
  /** The car passed last, for the slingshot. */
  passedKey = -1; passedAt = -99;
  overtakes = 0;                                // clean ones in a row
  private readonly key = new Int32Array(SLOTS).fill(-1); private readonly seen = new Int32Array(SLOTS).fill(-9);
  private readonly phase = new Uint8Array(SLOTS); private readonly flags = new Uint8Array(SLOTS); private readonly c = new Float64Array(SLOTS * COLS);
  // last close pass on the left [0] and on the right [1]
  private readonly sideAt = new Float64Array(2).fill(-99); private readonly sideGap = new Float64Array(2); private readonly sideKey = new Int32Array(2).fill(-1);
  private threadSum = 0; private overtakeAt = -99;
  private px = 0; private pz = 0; private qx = 0; private qz = 0; private qfx = 0; private qfz = 1; private last = -9; private jumped = true;
  private readonly miss: GameEvents['nearMiss'] = { gap: 0, speed: 0, relSpeed: 0, oncoming: false, otherId: -1, side: 1 };
  private readonly threadEvent: GameEvents['thread'] = { gap: 0, speed: 0 };
  private readonly sink: TrickSink; private readonly bus: EventBus;
  constructor(sink: TrickSink, bus: EventBus) { this.sink = sink; this.bus = bus; }

  reset(): void { this.phase.fill(IDLE); this.seen.fill(-9); this.last = -9; this.overtakes = 0; this.sideAt.fill(-99); this.wake = 0; this.lead = -1; this.passedAt = this.facingAt = this.inLaneAt = -99; }

  step(f: TrickFrame, views: readonly TrafficCarView[] | undefined, others: readonly VehicleHandle[] | undefined): void {
    const s = f.s, bc = f.p.boxCentre, h = f.p.halfExtents;
    this.px = s.pos.x + f.fz * bc[0] + f.fx * bc[2]; this.pz = s.pos.z - f.fx * bc[0] + f.fz * bc[2];
    this.jumped = this.last !== f.n - 1 || Math.abs(this.px - this.qx) + Math.abs(this.pz - this.qz) > 1.5 + f.speed * f.dt * 2.2; this.last = f.n;
    G[6] = h[0]; G[7] = h[2]; this.wake = 0; this.lead = -1;
    if (views) for (let i = 0; i < views.length; i++) {
      const v = views[i], p = v.pos, u = v.vel, e = v.half;
      O[0] = p.x; O[1] = p.y; O[2] = p.z; O[3] = u.x; O[4] = u.z; O[5] = v.yaw; O[6] = e[0]; O[7] = e[2]; O[8] = e[1]; this.look(f, v.id, v.wrecked ? WRECK : 0);
    }
    if (others) for (let i = 0; i < others.length; i++) {
      const v = others[i]; if (v.kind === 'player') continue; const q = v.state, e = v.params.halfExtents, b = v.params.boxCentre;
      O[0] = q.pos.x + q.left.x * b[0] + q.fwd.x * b[2]; O[1] = q.pos.y; O[2] = q.pos.z + q.left.z * b[0] + q.fwd.z * b[2]; O[3] = q.vel.x; O[4] = q.vel.z; O[5] = q.yaw; O[6] = e[0]; O[7] = e[2]; O[8] = e[1];
      this.look(f, v.id + VEHICLE_KEY, v.kind === 'rival' ? RIVAL : 0);
    }
    this.qx = this.px; this.qz = this.pz; this.qfx = f.fx; this.qfz = f.fz;
  }

  /** The physics reports a contact with this car: whatever happens in this pass, it is no near miss. */
  touch(id: number, simulated: boolean): void { const key = simulated ? id + VEHICLE_KEY : id; for (let k = 0; k < SLOTS; k++) if (this.key[k] === key) this.flags[k] |= TOUCHED; }

  /** Slot of a car close by; recycles the one that has been away for the longest time. */
  private slot(key: number): number {
    const keys = this.key, seen = this.seen; let old = 0;
    for (let k = 0; k < SLOTS; k++) { if (keys[k] === key) return k; if (seen[k] < seen[old]) old = k; }
    keys[old] = key; seen[old] = -9; this.phase[old] = IDLE; this.flags[old] = 0; this.c[old * COLS + COOL] = this.c[old * COLS + LEAP] = -1; return old;
  }

  private look(f: TrickFrame, key: number, kind: number): void {
    const rx = O[0] - this.px, rz = O[2] - this.pz, ahead = rx * f.fx + rz * f.fz, left = rx * f.fz - rz * f.fx, dy = O[1] - f.s.pos.y, level = Math.abs(dy);
    if (level > 6 + 0.1 * Math.abs(ahead)) return;                               // on another deck of the expressway
    const along = O[3] * f.fx + O[4] * f.fz;                                     // its speed in our direction
    if (along < -6 && ahead > 0 && ahead < 240 && left < 9 && left > -9) { this.facingAt = f.t; if (left < 2.4 && left > -2.4 && ahead < 140) this.inLaneAt = f.t; }
    if (along > 13.9 && ahead > 3 && ahead < 70 && level < 2.6 + 0.1 * ahead) {  // its wake: a cone that is longer and wider behind something big
      const bulk = (O[6] * O[8]) / 0.65, size = bulk < 0.85 ? 0.85 : bulk > 1.9 ? 1.9 : bulk, length = (16 + 0.35 * (f.speed > 27 ? f.speed - 27 : 0)) * size, back = ahead - G[7] - O[7], half = O[6] + 0.3 + 0.06 * back;
      if (back > 0.2 && back < length && left < half && left > -half) { const pull = 0.6 + 0.5 * size, w = (1 - back / length) * (1 - (left / half) * (left / half)) * (pull > 1.35 ? 1.35 : pull) * 1.35; if (w > this.wake) { this.wake = w > 1 ? 1 : w; this.lead = key; } }
    }
    const reach = G[6] + G[7] + O[6] + O[7] + PASS.range; if (rx * rx + rz * rz > reach * reach) return;

    // Close enough to matter: measure the gap at the end of the step and, when it is small, its minimum inside the step.
    const k = this.slot(key), c = this.c, b = k * COLS, vx = O[3] - f.vx, vz = O[4] - f.vz, rel = Math.sqrt(vx * vx + vz * vz), moved = rel * f.dt;
    const fresh = this.jumped || this.seen[k] !== f.n - 1 || Math.abs(O[0] - c[b + X]) + Math.abs(O[2] - c[b + Z]) > 1.5 + (Math.abs(O[3]) + Math.abs(O[4])) * f.dt * 2.2; // new, respawned or teleported
    this.seen[k] = f.n; if (fresh) c[b + GAP] = 99;
    G[0] = B[0] = rx; G[1] = B[1] = rz; G[2] = B[2] = f.fx; G[3] = B[3] = f.fz; G[4] = B[4] = Math.sin(O[5]); G[5] = B[5] = Math.cos(O[5]); G[8] = O[6]; G[9] = O[7];
    boxGap(); const end = G[10], before = c[b + GAP]; let gap = end; if (fresh) this.phase[k] = end < 2 ? DONE : IDLE;   // popped up right next to us: we have not seen it come, so it is no achievement
    if (!fresh && moved > 0.03 && (before < PASS.near + moved || end < PASS.near + moved)) {
      A[0] = c[b + X] - this.qx; A[1] = c[b + Z] - this.qz; A[2] = this.qfx; A[3] = this.qfz; A[4] = c[b + FX]; A[5] = c[b + FZ];
      closestGap(); if (G[10] < gap) gap = G[10];
    }
    c[b + X] = O[0]; c[b + Z] = O[2]; c[b + FX] = B[4]; c[b + FZ] = B[5]; c[b + GAP] = end;

    if (gap <= 0 && ((dy < -1.1 && f.s.grounded === 0) || (dy > 1.4 && (kind & WRECK) !== 0))) { // one flies over the other
      if (f.t >= c[b + LEAP]) { c[b + LEAP] = f.t + 4; this.sink.award(dy < 0 ? T.leapfrog : T.limbo, POINTS.leap + 6 * rel, rel > 45 ? 2 : rel > 25 ? 1 : 0); }
      this.phase[k] = DONE; return;
    }
    if (level > 2.6) { this.phase[k] = IDLE; return; }

    let phase = this.phase[k]; const closing = rx * vx + rz * vz < 0;            // centres still approaching each other
    if (phase === DONE) { if (end < 3 || f.t < c[b + COOL]) return; phase = this.phase[k] = IDLE; }
    if (phase === IDLE) {
      if (gap > PASS.range || rel < 5 || f.speed < 5 || !closing) return;
      this.phase[k] = PASSING; c[b + MIN] = 1e9; this.flags[k] = kind | (ahead > 0 ? AHEAD : 0);
    }
    if (gap <= 0) this.flags[k] |= TOUCHED;
    if (gap < c[b + MIN]) {
      c[b + MIN] = gap; c[b + REL] = rel; c[b + SPD] = f.speed; c[b + SIDE] = left >= 0 ? 1 : -1;
      const other = Math.sqrt(O[3] * O[3] + O[4] * O[4]), dot = O[3] * f.vx + O[4] * f.vz, both = other * f.speed;
      this.flags[k] = (this.flags[k] & ~(ONCOMING | WITH)) | (other > 3 && dot < -0.5 * both ? ONCOMING : 0) | (other > 3 && dot > 0.7 * both ? WITH : 0);
    }
    // The closest point is behind us when the gap opens again. Side by side it stays constant for a while: then the moment both centres are level counts.
    if (end > c[b + MIN] + (closing ? 0.35 : 0.05) || (!closing && before - end < 0.0015)) this.passed(f, k);
  }

  private passed(f: TrickFrame, k: number): void {
    const c = this.c, b = k * COLS, flags = this.flags[k], gap = c[b + MIN], rel = c[b + REL], key = this.key[k]; this.phase[k] = DONE;
    if (flags & TOUCHED) return;                                                  // they traded paint; the impact event deals with that
    if (flags & AHEAD && flags & WITH) { this.passedKey = key; this.passedAt = f.t; }
    const fast = rel > PASS.rel && c[b + SPD] > PASS.speed && f.t >= c[b + COOL], near = fast && gap < PASS.near, onto = (flags & ONCOMING) !== 0, side = c[b + SIDE] > 0 ? 1 : -1;
    const threaded = fast && gap < PASS.threadGap && this.pairUp(f, side > 0 ? 0 : 1, gap, key);
    if (near) {
      c[b + COOL] = f.t + PASS.again; const e = this.miss;
      e.gap = gap; e.speed = c[b + SPD]; e.relSpeed = rel; e.oncoming = onto; e.otherId = key >= VEHICLE_KEY ? key - VEHICLE_KEY : key; e.side = side; this.bus.emit('nearMiss', e);
    }
    if (threaded) {
      const sum = this.threadSum; this.threadEvent.gap = sum; this.threadEvent.speed = c[b + SPD]; this.bus.emit('thread', this.threadEvent);
      this.sink.award(T.thread, threadPoints(sum, rel, onto), sum < 0.8 ? 3 : sum < 1.4 ? 2 : sum < 2.2 ? 1 : 0); return;   // includes the near miss that completed it
    }
    if (near) {
      const shave = gap < PASS.shave, points = passPoints(gap, rel, onto);
      if (onto) { const t = (rel > 100 ? 3 : rel > 80 ? 2 : rel > 60 ? 1 : 0) + (shave ? 1 : 0); this.sink.award(T.oncoming, points, (t > 3 ? 3 : t) as Tier); }
      else if (shave) { const t = (gap < 0.09 ? 3 : gap < 0.18 ? 2 : gap < 0.3 ? 1 : 0) + (rel > 55 ? 1 : 0); this.sink.award(T.closeShave, points, (t > 3 ? 3 : t) as Tier); }
      else this.sink.award(flags & WRECK ? T.wreckDodge : T.nearMiss, points, ((gap < 0.65 ? 1 : 0) + (rel > 55 ? 1 : 0)) as Tier);
      return;
    }
    if (flags & AHEAD && flags & WITH && f.speed > 18 && (O[3] - f.vx) * f.fx + (O[4] - f.vz) * f.fz < -4) this.overtook(f, flags);
  }

  private overtook(f: TrickFrame, flags: number): void {
    if (flags & RIVAL) { this.sink.award(T.rivalPass, POINTS.rival + 2 * f.speed, f.speed > 70 ? 2 : f.speed > 45 ? 1 : 0); return; }
    // Passing one car is just driving. It adds a little to a running chain; only a series of them gets a popup and starts a chain of its own.
    const n = f.t - this.overtakeAt < 6 ? ++this.overtakes : (this.overtakes = 1), word = PASS_WORDS[n]; this.overtakeAt = f.t; if (!word && !this.sink.chain.active) return;
    this.sink.award(T.overtake, POINTS.overtake + 0.45 * f.speed, n >= 20 ? 3 : n >= 10 ? 2 : n >= 5 ? 1 : 0, word, !word);
  }

  /** Two different things missed on the left and on the right within a moment = threaded. Each one can only be used once. */
  private pairUp(f: TrickFrame, s: 0 | 1, gap: number, key: number): boolean {
    const o = 1 - s, sum = gap + this.sideGap[o];
    if (f.t - this.sideAt[o] <= PASS.threadWindow + 1e-6 && this.sideKey[o] !== key && sum < PASS.threadSum) { this.sideAt[0] = this.sideAt[1] = -99; this.threadSum = sum; return true; }
    this.sideAt[s] = f.t; this.sideGap[s] = gap; this.sideKey[s] = key; return false;
  }

  /** Something solid was missed (nearMiss event with otherId < 0, sent by whoever knows the scenery). */
  scenery(f: TrickFrame, e: GameEvents['nearMiss']): void {
    if (e.speed < PASS.speed || e.gap > PASS.near || e.gap < 0) return;
    if (this.pairUp(f, e.side > 0 ? 0 : 1, e.gap, -2)) { const sum = this.threadSum; this.threadEvent.gap = sum; this.threadEvent.speed = e.speed; this.bus.emit('thread', this.threadEvent); this.sink.award(T.thread, 0.85 * threadPoints(sum, e.speed, false), sum < 1 ? 2 : sum < 1.8 ? 1 : 0); return; }
    const words = SKIM_WORDS[e.what ?? 'prop'] ?? SKIM_WORDS.prop, q = 1 - e.gap / PASS.near;
    this.sink.award(T.skim, POINTS.skim * (0.6 + 0.9 * q) * (0.4 + e.speed / 45), e.gap < 0.15 ? 2 : e.gap < 0.45 ? 1 : 0, words[(f.n >> 3) % words.length]);
  }
}

/* ------------------------------------------------ slipstream ------------------------------------------------ */
export class Slipstream {
  /** 0..1, builds up in the wake of another car: what the vehicle simulation uses to cut drag. */
  amount = 0; on = false;
  private points = 0; private time = 0; private lead = -1; private leadAt = -99; private beat = 0; private readonly event: GameEvents['slipstream'] = { on: false, amount: 0 };
  private readonly sink: TrickSink; private readonly bus: EventBus;
  constructor(sink: TrickSink, bus: EventBus) { this.sink = sink; this.bus = bus; }
  reset(): void { if (this.on) { this.on = false; this.send(); } this.amount = this.points = this.time = 0; this.leadAt = -99; this.sink.liveQuality[T.slipstream.index] = 0; }
  private send(): void { this.event.on = this.on; this.event.amount = this.on ? this.amount : 0; this.bus.emit('slipstream', this.event); this.beat = 12; }

  step(f: TrickFrame, passes: Passes): void {
    const target = f.speed > 27.8 && f.s.grounded > 1 ? passes.wake : 0, i = T.slipstream.index;       // 100 km/h
    this.amount = target > this.amount ? Math.min(target, this.amount + f.dt * 1.1) : Math.max(target, this.amount - f.dt * 0.9);
    if (target > 0 && this.amount > 0.35) { this.lead = passes.lead; this.leadAt = f.t; }
    if (this.on) {
      if (target > 0) { this.time += f.dt; this.points += (POINTS.slipstream * this.amount * f.speed * 0.025 * f.dt) / (1 + Math.max(0, this.time - 8) / 5); } // sitting there for ages is not a trick
      this.sink.livePoints[i] = this.points; this.sink.liveQuality[i] = target > 0 ? this.amount / (1 + Math.max(0, this.time - 8) / 5) : 0.01;
      if (this.amount < 0.06) { this.on = false; this.send(); if (this.time > 0.9 && this.points > 15) this.sink.award(T.slipstream, this.points, this.time > 7 ? 2 : this.time > 3.5 ? 1 : 0); else this.sink.liveQuality[i] = 0; this.points = this.time = 0; }
      else if (--this.beat <= 0) this.send();
    } else if (this.amount > 0.18) { this.on = true; this.points = this.time = 0; this.send(); }
    if (passes.passedAt === f.t && passes.passedKey === this.lead && f.t - this.leadAt < 1.5) { this.leadAt = -99; this.sink.award(T.slingshot, POINTS.slingshot + 2 * f.speed, f.speed > 85 ? 2 : f.speed > 60 ? 1 : 0); }
  }
}

/* ------------------------------------------------ against the flow ------------------------------------------------ */
const NO_FLOW: Partial<Record<RoadClass, true>> = { track: true, runway: true, pier: true, dirt: true };       // roads without a direction worth breaking
export class WrongWay {
  active = false; time = 0;
  private readonly hit: RoadHit = { edge: -1, dist: 0, along: 0, lateral: 0, x: 0, y: 0, z: 0, heading: 0, onRoad: false };
  private wrong = false; private clock = 0; private points = 0; private grace = 0; private arm = 0; private readonly sink: TrickSink;
  constructor(sink: TrickSink) { this.sink = sink; }
  reset(): void { this.active = this.wrong = false; this.arm = this.grace = this.points = this.time = 0; this.sink.liveQuality[T.wrongWay.index] = 0; }

  private look(f: TrickFrame, world: WorldApi | null, passes: Passes): boolean {
    if (f.speed < 19.4 || f.s.grounded < 2 || f.slip > 1) return false;          // 70 km/h
    const roads = world?.roads, data = world?.data, h = this.hit, p = f.s.pos;
    if (!roads || !data) return f.t - passes.inLaneAt < 0.6;                      // no map (labs): in the lane of cars that come at us
    if (!roads.nearest(p.x, p.z, 16, h, p.y) || !h.onRoad) return false;
    const edge = data.edges[h.edge], road = edge && data.profiles[edge.profile]; if (!road || NO_FLOW[road.cls]) return false;
    const along = (f.vx * Math.sin(h.heading) + f.vz * Math.cos(h.heading)) / f.speed; if (along > -0.75 && along < 0.75) return false; // crossing it
    if (edge.oneway || road.lanesB === 0) return along < 0;
    return (along > 0 ? h.lateral : -h.lateral) > road.median * 0.5 + 0.6;        // left of the middle, seen in our direction = their lanes
  }

  step(f: TrickFrame, world: WorldApi | null, passes: Passes): void {
    if (--this.clock <= 0) { this.clock = 12; this.wrong = this.look(f, world, passes); }                       // the road query runs at 10 Hz
    const i = T.wrongWay.index;
    if (!this.active) { this.arm = this.wrong ? this.arm + f.dt : 0; if (this.arm < 0.6) return; this.active = true; this.time = this.arm; this.points = 0; }
    if (this.wrong) {
      const risk = f.t - passes.facingAt < 3 ? 1 : 0.35;                          // an empty road is no challenge
      this.grace = 0; this.time += f.dt; this.points += (POINTS.wrongWay * risk * f.speed * 0.0286 * f.dt) / (1 + Math.max(0, this.time - 12) / 8); this.sink.liveQuality[i] = risk;
    } else { this.grace += f.dt; this.sink.liveQuality[i] = 0.01; }
    this.sink.livePoints[i] = this.points;
    if (this.grace > 0.6) { this.active = false; this.arm = 0; if (this.time > 1.4 && this.points > 25) this.sink.award(T.wrongWay, this.points, this.time > 14 ? 3 : this.time > 8 ? 2 : this.time > 4 ? 1 : 0); else this.sink.liveQuality[i] = 0; this.grace = 0; }
  }
}

/* ------------------------------------------------ drifting ------------------------------------------------ */
/** Sideways at speed. A drift starts when the driver puts the car at an angle (not when a hit does), survives short grip phases so that left and
 *  right slides link up, and ends when the car has been straight for a moment. Spinning out keeps 40 %, a crash nothing, a tidy exit pays extra. */
export class Drift {
  active = false; angle = 0; maxAngle = 0; score = 0; time = 0; links = 0; mult = 1; // angle signed in rad, + = nose left of travel; time = seconds sideways
  private arm = 0; private armScore = 0; private grace = 0; private spun = 0; private side = 0; private sideTime = 0; private other = 0; private travel = 0; private beat = 0; private tapAt = -99;
  private readonly sink: TrickSink; private readonly bus: EventBus;
  private readonly live: GameEvents['drift'] = { angle: 0, score: 0, mult: 1 }; private readonly done: GameEvents['driftEnd'] = { score: 0, time: 0, maxAngle: 0, crashed: false }; private readonly none: GameEvents['driftStart'] = {};
  constructor(sink: TrickSink, bus: EventBus) { this.sink = sink; this.bus = bus; }

  step(f: TrickFrame): void {
    const a = f.slip, v = f.speed, dt = f.dt, sliding = f.s.grounded >= 2 && v > 7.5 && a > 0.24 && a < 2;
    this.angle = f.beta;
    const rate = sliding ? driftRate(a, v) * f.spot : 0;
    if (!this.active) {
      if (!sliding || a > 1.6) { this.arm = this.armScore = 0; return; }
      this.arm += dt; this.armScore += rate * dt;
      if (this.arm < (f.sinceHit < 0.6 + this.arm ? 0.7 : 0.15)) return;         // knocked sideways: hold it for a while to prove that it is a drift
      this.active = true; this.score = this.armScore; this.time = this.arm; this.grace = this.spun = this.sideTime = this.other = 0; this.links = 0; this.mult = 1; this.maxAngle = a; this.travel = v * this.arm; this.side = f.beta > 0 ? 1 : -1; this.beat = 0;
      this.bus.emit('driftStart', this.none);
    }
    if (sliding) {
      this.grace = 0; this.time += dt; this.travel += v * dt; if (a > this.maxAngle && a < 1.75) this.maxAngle = a;
      if (f.beta > 0 === this.side > 0) { this.sideTime += dt; this.other = 0; }
      else if ((this.other += dt) > 0.12) {                                        // settled on the other side: a transition, unless it is only wobbling
        if (this.sideTime > 0.35) { this.links++; this.sink.award(T.link, POINTS.link + 25 * Math.min(this.links, 8), this.links > 7 ? 3 : this.links > 4 ? 2 : this.links > 2 ? 1 : 0); }
        this.side = -this.side; this.sideTime = this.other; this.other = 0;
      }
      this.mult = driftMult(this.links, this.time); this.score += rate * this.mult * dt;
    } else this.grace += dt;
    if (a >= 2 && v > 4 && f.s.grounded >= 2) this.spun += dt; else this.spun = 0;
    const i = T.drift.index; this.sink.livePoints[i] = this.score; this.sink.liveQuality[i] = Math.max(0.01, this.grace > 0 ? 0.2 : sat(rate / (POINTS.drift * 22)) * (0.35 + 0.65 * f.spot));
    if (--this.beat <= 0) { this.beat = 12; this.live.angle = f.beta; this.live.score = Math.round(this.score); this.live.mult = this.mult; this.bus.emit('drift', this.live); }
    if (this.spun > 0.15) this.end(f, 1); else if (this.grace > 0.75 || v < 4) this.end(f, 0);
  }

  /** how: 0 = over, 1 = spun out, 2 = crashed or aborted */
  end(f: TrickFrame | null, how: 0 | 1 | 2): void {
    if (!this.active) return; this.active = false; this.arm = this.armScore = 0;
    const points = how === 2 ? 0 : how === 1 ? this.score * 0.4 : this.score, e = this.done; e.score = Math.round(points); e.time = this.time; e.maxAngle = this.maxAngle; e.crashed = how === 2; this.bus.emit('driftEnd', e);
    if (points >= 40) this.sink.award(T.drift, points, points > 2700 ? 3 : points > 1000 ? 2 : points > 350 ? 1 : 0); else { this.sink.liveQuality[T.drift.index] = 0; this.sink.livePoints[T.drift.index] = 0; }
    // clean: straightened up at speed, on its wheels, without touching anything
    if (f && how === 0 && points > 210 && f.sinceHit > 0.9 && f.s.grounded >= 3 && f.speed > 0.55 * (this.travel / Math.max(0.1, this.time))) this.sink.award(T.cleanExit, Math.min(340, points * 0.12), points > 2100 ? 2 : points > 750 ? 1 : 0);
  }
  /** Tail against the wall, gently, in the middle of a slide: style, not a mistake. Returns true when the contact is forgiven. */
  tap(f: TrickFrame, dv: number, localZ: number, against: ImpactInfo['against']): boolean {
    if (!this.active || dv > 2.6 || localZ > -0.25 * f.p.halfExtents[2] || (against !== 'barrier' && against !== 'world')) return false;
    if (f.t - this.tapAt > 1.1) { this.tapAt = f.t; this.sink.award(T.wallTap, POINTS.wallTap + 90 * (1 - dv / 2.6) + 2 * f.speed, dv < 0.7 ? 2 : dv < 1.5 ? 1 : 0); }
    return true;
  }
}

/* ------------------------------------------------ spinning on purpose ------------------------------------------------ */
/** 180, J-turn, 360, donuts and burnouts. */
export class Spins {
  donuts = 0;
  private on = false; private turned = 0; private time = 0; private quiet = 0; private dx = 0; private dz = 0; private v0 = 0; private back = false; private hit = false; // one fast rotation, direction of travel when it began
  private wait = 0; private waitJ = false;                                         // turned round; still has to drive off
  private round = 0; private still = 0; private ox = 0; private oz = 0;             // donut in progress
  private burn = 0; private burnPoints = 0; private readonly sink: TrickSink;
  constructor(sink: TrickSink) { this.sink = sink; }
  reset(): void { this.on = false; this.wait = this.round = this.still = this.burn = this.burnPoints = this.donuts = 0; this.sink.liveQuality[T.burnout.index] = 0; }

  step(f: TrickFrame): void {
    const s = f.s, w = s.yawRate, aw = Math.abs(w), dt = f.dt;
    if (!this.on) {
      if (aw > 1.2 && s.grounded >= 2 && f.speed > 5) { this.on = true; this.turned = this.time = this.quiet = 0; this.v0 = f.speed; this.dx = f.vx / f.speed; this.dz = f.vz / f.speed; this.back = s.vLong < -4; this.hit = f.sinceHit < 0.5; }
    } else {
      this.turned += w * dt; this.time += dt; this.quiet = aw < 0.5 ? this.quiet + dt : 0; if (f.sinceHit <= dt) this.hit = true;
      if (this.quiet > 0.1 || this.time > 4.5) { this.on = false; this.judge(f); }
    }
    if (this.wait > 0) {
      this.wait -= dt; const along = f.vx * this.dx + f.vz * this.dz;
      if (f.sinceHit <= dt) this.wait = 0;
      else if (this.waitJ ? s.vLong > 3 && along > 3 : s.vLong > 3.5 && along < -2.5) { this.wait = 0; this.sink.award(this.waitJ ? T.jTurn : T.spin180, (this.waitJ ? POINTS.jTurn : POINTS.spin180) + 8 * this.v0, this.v0 > 28 ? 2 : this.v0 > 18 ? 1 : 0); }
    }
    // Donuts: full turns of the car in one place with the tyres sliding.
    if (aw > 0.7 && f.speed > 1.5 && f.speed < 13 && s.grounded >= 2 && (f.slip > 0.2 || f.slide > 2.5)) {
      if (this.round === 0 || this.round > 0 !== w > 0) { this.round = 0; this.ox = s.pos.x; this.oz = s.pos.z; }
      this.round += w * dt; this.still = 0;
      if (Math.abs(this.round) >= TAU) {
        const there = hypot2(s.pos.x - this.ox, s.pos.z - this.oz) < 14; this.round = 0;
        if (there) { const n = ++this.donuts; this.sink.award(T.donut, POINTS.donut * (0.35 + 0.65 * f.spot), n > 12 ? 3 : n > 5 ? 2 : n > 2 ? 1 : 0, n === 2 ? 'DOUBLE DONUT' : n === 3 ? 'TRIPLE DONUT' : undefined); }
      }
    } else if ((this.still += dt) > 0.5) { this.round = 0; this.donuts = 0; }
    // Burnout: standing (almost) still with the driven wheels boiling.
    if (f.speed < 3.5 && s.throttle > 0.55 && f.slide > 5) {
      this.burn += dt; if (this.burn > 0.8) { this.burnPoints += POINTS.burnout * f.spot * dt; this.sink.livePoints[T.burnout.index] = this.burnPoints; this.sink.liveQuality[T.burnout.index] = f.spot; }
    } else if (this.burn > 0) {
      if (this.burn > 1.3 && this.burnPoints > 8) this.sink.award(T.burnout, this.burnPoints, this.burn > 9 ? 2 : this.burn > 4 ? 1 : 0); else this.sink.liveQuality[T.burnout.index] = 0;
      this.burn = this.burnPoints = 0;
    }
  }
  private judge(f: TrickFrame): void {
    if (this.hit) return;
    const a = Math.abs(this.turned), along = f.vx * this.dx + f.vz * this.dz, facing = f.fx * this.dx + f.fz * this.dz;
    if (this.back) { if (a > 2.3 && a < 4.1 && this.v0 > 6) { this.wait = 1.2; this.waitJ = true; } return; }
    // The nose points back to where we came from while the car still slides the old way: that separates a 180 from a hairpin taken sideways.
    if (this.v0 > 9 && a > 2.4 && a < 4 && facing < -0.6 && along > -2) { this.wait = 2.5; this.waitJ = false; }
    else if (this.v0 > 11 && a > 5.4 && a < 7.2 && f.slip < 0.45 && along > 0.5 * this.v0) this.sink.award(T.spin360, POINTS.spin360 + 9 * this.v0, this.v0 > 40 ? 2 : this.v0 > 25 ? 1 : 0);
  }
}

/* ------------------------------------------------ off the ground ------------------------------------------------ */
export class Air {
  active = false; time = 0; height = 0;                                            // height above the take-off point, m
  private x = 0; private y = 0; private z = 0; private v0 = 0; private roll = 0; private pitch = 0; private yaw = 0; private hard = 0; private hardAt = -99;
  private landing = -1; private flown = 0; private clean = true; private dead = false; private level = 0; private readonly sink: TrickSink;
  constructor(sink: TrickSink) { this.sink = sink; }
  reset(): void { this.active = false; this.landing = -1; this.time = 0; this.sink.liveQuality[T.air.index] = 0; }
  /** The bodywork hit something: this is no flight any more but an accident. Nothing counts until the car is back on its wheels. */
  spoil(): void { if (this.active) { this.dead = true; this.sink.liveQuality[T.air.index] = 0; } }
  /** Touchdown hardness from the vehicle's own `land` event. */
  landed(f: TrickFrame, hard: number): void { this.hard = hard; this.hardAt = f.t; }

  step(f: TrickFrame): void {
    const s = f.s, dt = f.dt, i = T.air.index;
    if (s.grounded === 0) {
      this.level = Math.abs(s.vel.y) < 0.6 ? this.level + dt : 0; if (this.level > 0.3 && this.active) this.spoil();   // no wheel on the ground, but not falling either: lying on the roof or on something
      if (!this.active) {
        this.active = true; if (this.landing >= 0) this.clean = false; else { this.time = this.height = this.roll = this.pitch = this.yaw = 0; this.x = s.pos.x; this.y = s.pos.y; this.z = s.pos.z; this.v0 = f.speed; this.clean = true; this.dead = false; }  // a bounce belongs to the same jump
        this.landing = -1;
      }
      if (this.dead) return; this.time += dt; if (s.pos.y - this.y > this.height) this.height = s.pos.y - this.y; const w = s.angVel;
      this.roll += (w.x * s.fwd.x + w.y * s.fwd.y + w.z * s.fwd.z) * dt; this.pitch += (w.x * s.left.x + w.y * s.left.y + w.z * s.left.z) * dt; this.yaw += (w.x * s.up.x + w.y * s.up.y + w.z * s.up.z) * dt;
      if (this.time > 0.35) { this.sink.livePoints[i] = POINTS.air * this.time * this.time; this.sink.liveQuality[i] = 1; }
      return;
    }
    if (this.active) { this.active = false; if (this.time > 0.45 && !this.dead) { this.landing = 0; this.flown = hypot2(s.pos.x - this.x, s.pos.z - this.z); } else { this.sink.liveQuality[i] = 0; return; } }
    if (this.landing < 0) return;
    this.landing += dt; if (s.grounded < 4 && this.landing < 0.35) return;          // wait until all four are down
    const quick = s.grounded === 4 && this.landing < 0.12, t = this.time; this.landing = -1;
    if (s.up.y < 0.55 || f.sinceHit < 0.3) { this.sink.liveQuality[i] = 0; return; }   // on the roof or into a wall: no applause
    this.sink.award(T.air, POINTS.air * t * t + this.flown * POINTS.metre, t > 2.6 ? 3 : t > 1.7 ? 2 : t > 1 ? 1 : 0);
    const r = Math.abs(this.roll), p = Math.abs(this.pitch), y = Math.abs(this.yaw);
    if (r > 5.2) this.sink.award(T.roll, POINTS.roll * Math.round(r / TAU), r > 11 ? 2 : 0); if (p > 5.2) this.sink.award(T.flip, POINTS.flip * Math.round(p / TAU), p > 11 ? 2 : 0); if (y > 2.6 && r < 2.5 && p < 2.5) this.sink.award(T.airSpin, POINTS.airSpin * y, y > 5.6 ? 1 : 0);
    if (quick && this.clean && f.slip < 0.14 && f.speed > 0.75 * this.v0 && !(f.t - this.hardAt < 0.3 && this.hard > 0.8)) this.sink.award(T.landing, POINTS.landing * (1 + t), t > 2.2 ? 2 : t > 1.2 ? 1 : 0);
  }
}

/** Driving on the two wheels of one side. */
export class TwoWheels {
  time = 0; private grace = 0; private points = 0; private readonly sink: TrickSink;
  constructor(sink: TrickSink) { this.sink = sink; }
  reset(): void { this.time = this.grace = this.points = 0; this.sink.liveQuality[T.twoWheels.index] = 0; }
  step(f: TrickFrame): void {
    const s = f.s, w = s.wheels, i = T.twoWheels.index; if (w.length < 4) return;
    const l = w[0].grounded || w[2].grounded, r = w[1].grounded || w[3].grounded, lean = Math.abs(s.left.y);
    if (l !== r && lean > 0.21 && lean < 0.95 && s.up.y > 0.1 && f.speed > 7) {
      this.time += f.dt; this.grace = 0; this.points += (POINTS.twoWheels + 4 * f.speed) * f.dt; if (this.time > 0.4) { this.sink.livePoints[i] = this.points; this.sink.liveQuality[i] = 1; }
    } else if (this.time > 0 && ((this.grace += f.dt) > 0.4 || s.upside)) {
      if (this.time > 0.7 && s.up.y > 0.8 && f.speed > 4) this.sink.award(T.twoWheels, this.points, this.time > 5 ? 3 : this.time > 3 ? 2 : this.time > 1.5 ? 1 : 0); else this.sink.liveQuality[i] = 0;
      this.time = this.grace = this.points = 0;
    }
  }
}

/* ------------------------------------------------ sheer speed ------------------------------------------------ */
/** Top speed a stock car of each class is good for (GAME_DESIGN section 2), km/h: "flat out" means something different in a Hachi and in an Ion. */
export const CLASS_VMAX: Record<CarClass, number> = { D: 185, C: 225, B: 250, A: 280, S: 325, X: 390 };
const MARKS_KMH = [200, 250, 300, 350, 400], MARKS_MPH = [120, 150, 180, 210, 240], MARK_POINTS = [120, 220, 420, 700, 1100], MARK_TIER: readonly Tier[] = [0, 1, 2, 2, 3];
const MARK_WORDS_KMH = ['200 KM/H', '250 KM/H', '300 KM/H CLUB', '350 KM/H', '400 KM/H'], MARK_WORDS_MPH = ['120 MPH', '150 MPH', '180 MPH CLUB', '210 MPH', '240 MPH'];
export class TopSpeed {
  active = false; private readonly ready = new Uint8Array(5).fill(1); private time = 0; private arm = 0; private grace = 0; private points = 0; private laps = 0; private readonly sink: TrickSink;
  constructor(sink: TrickSink) { this.sink = sink; }
  reset(): void { this.active = false; this.arm = this.grace = this.points = this.time = this.laps = 0; this.sink.liveQuality[T.flatOut.index] = 0; }
  step(f: TrickFrame): void {
    const kmh = f.speed * 3.6, v = f.mph ? f.speed * 2.23694 : kmh, marks = f.mph ? MARKS_MPH : MARKS_KMH, down = f.s.grounded >= 2;
    for (let i = 0; i < 5; i++) {
      if (this.ready[i]) { if (v >= marks[i] && down) { this.ready[i] = 0; this.sink.award(T.milestone, MARK_POINTS[i], MARK_TIER[i], (f.mph ? MARK_WORDS_MPH : MARK_WORDS_KMH)[i]); } }
      else if (v < marks[i] * 0.72) this.ready[i] = 1;
    }
    const top = CLASS_VMAX[f.cls], flat = down && kmh > (this.active ? 0.85 : 0.9) * top, k = T.flatOut.index;
    if (!this.active) { this.arm = flat ? this.arm + f.dt : 0; if (this.arm < 1) return; this.active = true; this.time = this.points = this.grace = this.laps = 0; }
    if (flat) {
      // Holding the throttle on an empty road gets boring quickly, and so does the pay.
      const q = 1 / (1 + this.time / 9); this.grace = 0; this.time += f.dt; this.points += POINTS.flatOut * (kmh / top) * q * f.dt; this.sink.livePoints[k] = this.points; this.sink.liveQuality[k] = this.time > 14 ? 0.01 : q;
    } else this.grace += f.dt;
    if (this.points > 0 && this.time > (this.laps + 1) * 5) { this.laps++; this.sink.award(T.flatOut, this.points, kmh > 1.12 * top ? 3 : kmh > 1.02 * top ? 2 : this.laps > 1 ? 1 : 0); this.points = 0; }
    if (this.grace > 1.5) { if (this.points > 30 && this.time > 2) this.sink.award(T.flatOut, this.points, 0); this.reset(); }
  }
}

/* ------------------------------------------------ everything together ------------------------------------------------ */
export type TrickDetector = (f: TrickFrame) => void;
export class Tricks {
  readonly frame = new TrickFrame(); readonly passes: Passes; readonly slip: Slipstream; readonly wrongWay: WrongWay; readonly drift: Drift; readonly spins: Spins; readonly air: Air; readonly twoWheels: TwoWheels; readonly topSpeed: TopSpeed;
  smashes = 0;                                                                      // props hit in a row
  private smashAt = -99; private downs = 0; private downAt = -99; private readonly extra: TrickDetector[] = []; private readonly sink: TrickSink;
  constructor(sink: TrickSink, bus: EventBus) {
    this.sink = sink; this.passes = new Passes(sink, bus); this.slip = new Slipstream(sink, bus); this.wrongWay = new WrongWay(sink); this.drift = new Drift(sink, bus);
    this.spins = new Spins(sink); this.air = new Air(sink); this.twoWheels = new TwoWheels(sink); this.topSpeed = new TopSpeed(sink);
  }
  addDetector(d: TrickDetector): void { this.extra.push(d); }

  /** Run once after every physics step. `views` = active traffic, `others` = fully simulated cars (rivals, police; the player is skipped). */
  step(dt: number, player: VehicleHandle, views: readonly TrafficCarView[] | undefined, others: readonly VehicleHandle[] | undefined, world: WorldApi | null, mph: boolean): void {
    const f = this.frame; f.begin(dt, player, mph);
    this.passes.step(f, views, others); this.slip.step(f, this.passes); this.wrongWay.step(f, world, this.passes); this.drift.step(f); this.spins.step(f); this.air.step(f); this.twoWheels.step(f); this.topSpeed.step(f);
    for (let i = 0; i < this.extra.length; i++) this.extra[i](f);
  }

  /** Drops everything in progress: crash, teleport, end of driving. */
  reset(crashed = false): void { this.drift.end(null, 2); this.passes.reset(); this.slip.reset(); this.wrongWay.reset(); this.spins.reset(); this.air.reset(); this.twoWheels.reset(); this.topSpeed.reset(); if (crashed) this.frame.sinceHit = 0; }
  chainEnded(): void { this.smashes = 0; }

  /** Contact of the player's car. Returns true when it was part of a trick and must not cost anything. */
  impact(i: ImpactInfo): boolean {
    const f = this.frame; if (!f.s) return false;
    if (i.otherId >= 0 && (i.against === 'traffic' || i.against === 'police' || i.against === 'rival')) this.passes.touch(i.otherId, i.against !== 'traffic');
    if (i.dv > 1.2) this.air.spoil(); if (this.drift.tap(f, i.dv, i.local.z, i.against)) return true;
    if (i.dv > 1.2 && i.against !== 'ground') f.sinceHit = 0;
    return false;
  }
  scrape(e: GameEvents['scrape']): void {
    const f = this.frame; if (!f.s || !this.drift.active) return; const p = f.s.pos;
    this.drift.tap(f, 0.8, (e.point.x - p.x) * f.fx + (e.point.z - p.z) * f.fz, e.against);
  }
  propHit(e: GameEvents['propHit']): void {
    const f = this.frame; if (e.speed < 3) return; this.smashes = f.t - this.smashAt < 1.8 ? this.smashes + 1 : 1; this.smashAt = f.t;
    const n = this.smashes, word = SMASH_WORDS[n]; this.sink.award(T.smash, clamp(8 + (0.9 * Math.sqrt(Math.max(1, e.mass)) * e.speed) / 15, 8, 90), n >= 20 ? 3 : n >= 10 ? 2 : n >= 3 ? 1 : 0, word, n > 1 && !word);
  }
  takedown(e: GameEvents['takedown']): void {
    const f = this.frame; this.downs = f.t - this.downAt < 4 ? this.downs + 1 : 1; this.downAt = f.t; const n = this.downs, many = n > 1 ? MULTI_WORDS[Math.min(n, 5)] : undefined, factor = 1 + 0.4 * Math.min(4, n - 1);
    const def = e.kind === 'police' ? T.copDown : e.kind === 'rival' ? T.rivalDown : T.takedown, base = e.kind === 'police' ? POINTS.copDown : e.kind === 'rival' ? POINTS.rivalDown : POINTS.takedown;
    this.sink.award(def, (base + 6 * e.speed) * factor, n > 3 ? 3 : n > 2 ? 2 : n > 1 || e.speed > 45 ? 1 : 0, many);
  }
  escaped(heat: number): void { const h = clamp(heat, 1, 5); this.sink.award(T.escape, POINTS.escape * h * Math.sqrt(h), h > 4 ? 3 : h > 3 ? 2 : h > 1 ? 1 : 0); }
}
