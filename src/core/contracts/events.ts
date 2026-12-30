// Every cross-module event with its payload. Emit through game.events. Payload objects may be reused by the
// emitter: copy what you need, never keep a reference to a Vector3 from a payload.
import type { Vector3 } from 'three';
import type { ImpactInfo } from './vehicle.ts';

export interface GameEvents {
  /* physics -> everyone (player car only unless `id` says otherwise) */
  impact: { id: number; info: ImpactInfo };                                 // any contact with dv > 0.3 m/s, rate-limited
  scrape: { id: number; point: Vector3; normal: Vector3; speed: number; against: ImpactInfo['against'] }; // continuous sliding contact, per fixed step
  crash: { id: number; info: ImpactInfo; severity: number };                // severity 0..1+, only for proper wrecks (see gameplay/crash)
  land: { speed: number; airTime: number; hard: number };                   // vertical speed at touchdown, 0..1 hardness
  airborne: { speed: number };
  shift: { gear: number; up: boolean; rpm: number };
  backfire: { strength: number };                                           // flames + bang at the exhausts
  blowoff: { strength: number };
  nitro: { on: boolean };
  nitroEmpty: Record<string, never>;
  wheelOff: { wheel: number };
  partOff: { panel: string; pos: Vector3; vel: Vector3 };                   // body panel torn off
  glassBreak: { pos: Vector3; amount: number };
  repaired: { how: 'garage' | 'gas' | 'reset' };
  reset: { pos: Vector3; yaw: number };                                     // player was put back on the road / teleported

  /* scoring */
  nearMiss: { gap: number; speed: number; relSpeed: number; oncoming: boolean; otherId: number; side: -1 | 1; what?: 'pole' | 'tree' | 'wall' | 'barrier' | 'building' | 'prop' }; // side +1 = on the player's left. Cars: sent by scoring. Scenery: anybody who knows it may send it with otherId -1 and `what`
  thread: { gap: number; speed: number };                                   // slipped between two vehicles
  driftStart: Record<string, never>;
  driftEnd: { score: number; time: number; maxAngle: number; crashed: boolean };
  drift: { angle: number; score: number; mult: number };                    // while drifting, ~10 Hz
  slipstream: { on: boolean; amount: number };
  propHit: { type: string; pos: Vector3; speed: number; mass: number };
  takedown: { otherId: number; kind: 'traffic' | 'police' | 'rival'; pos: Vector3; speed: number };
  score: { kind: string; label: string; points: number; tier: 0 | 1 | 2 | 3 }; // popup + chain
  combo: { points: number; mult: number; time: number };                    // current unbanked chain, time 0..1 left
  comboBank: { points: number; cash: number; rep: number; mult?: number; count?: number };   // mult, count = final multiplier and number of tricks
  comboLost: { points: number };

  /* progression */
  cash: { delta: number; total: number; reason: string };
  rep: { delta: number; total: number; level: number };
  levelUp: { level: number; unlocks: string[] };
  unlock: { kind: 'car' | 'part' | 'event' | 'district'; id: string; label: string };
  collect: { kind: string; index: number; found: number; total: number };
  carChanged: { carId: string };
  configChanged: { carId: string; what: string };                          // garage edited the current car

  /* police */
  heat: { level: number; progress: number };
  pursuit: { state: 'start' | 'search' | 'evaded' | 'busted'; heat: number; units: number };

  /* activities */
  activity: { state: 'offer' | 'start' | 'checkpoint' | 'lap' | 'finish' | 'fail' | 'cancel'; id: string; kind: string; label: string; value?: number; medal?: 0 | 1 | 2 | 3; place?: number; tier?: number };   // tier 0..5 = D..X, decides the reward
  countdown: { n: number };                                                 // 3,2,1,0 = GO

  /* world + presentation */
  district: { id: string; name: string; kind: string };
  weather: { kind: string };
  hour: { hour: number };
  camera: { mode: string };
  toast: { text: string; sub?: string; icon?: string; ms?: number };
  ui: { screen: string; open: boolean };                                    // garage, map, pause, settings, photo ...
  horn: { id: number; on: boolean };
  slowmo: { scale: number; ms: number; reason: string };                    // request a time-scale dip; core/loop applies the strongest one
  shake: { strength: number; ms: number; pos?: Vector3 };                   // camera trauma request 0..1
  rumble: { low: number; high: number; ms: number };                        // gamepad
  quality: { preset: string };
}
