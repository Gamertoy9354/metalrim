// System 'progress': cash, rep, levels, ownership, medals, finds and records. The only place that changes the profile (save.p) apart from
// flow.ts (position, play time). Listens to what happens on the road, pays for it, and is asked by the garage what things cost.
import type { GameEvents } from '../core/contracts/events.ts';
import type { Game, GameSystem } from '../core/contracts/game.ts';
import type { ActivitiesApi, VehiclesApi } from '../core/contracts/systems.ts';
import type { CarClass, CarConfig, CarSpec, VehicleState } from '../core/contracts/vehicle.ts';
import type { DistrictKind } from '../core/contracts/world.ts';
import type { Profile } from '../core/save.ts';
import { CAR_ITEMS, carItem, itemOf, itemsOf, loadParts, loadRims, perfItem, swapItem, type CarItem, type Item, type PerfId } from './catalogue.ts';
import { ACTIVITY, activityReward, COLLECT, collectReward, DISTRICT_VISIT, escapeReward, fineFor, isBetter, levelBonus, levelScale, nice, repairCost, RESALE, tierOfClass, type Medal, type Reward } from './economy.ts';
import { noBests, type Bests, type ScoreSystem } from './scoring.ts';
import { DEALS, eventLevel, levelForRep, levelProgress, MAX_LEVEL, rankOf, repForLevel, unlockLabels, unlocksAt, type Rank } from './unlocks.ts';

/** Fields we keep in the profile besides those of core/save.ts (unknown fields survive loading, export and import). */
interface Extra { best?: Partial<Bests>; fresh?: string[]; career?: { current: string; cars: Record<string, CarConfig> }; play?: { current: string; cars: Record<string, CarConfig> } }
type P = Profile & Extra;

export interface QuoteItem extends Item { locked: boolean }                                     // locked = the level is still too low
export interface Quote { items: QuoteItem[]; total: number; level: number; ok: boolean; why: 'level' | 'cash' | null; short: number } // level = highest level needed, short = missing cash
export type Deal = { ok: true; paid: number } | { ok: false; why: 'level' | 'cash' | 'owned' | 'last' | 'unknown'; need: number }; // need = level or cash, by `why`
export interface EventResult { id: string; kind: string; label: string; medal: Medal; before: Medal; value: number; best: number; record: boolean; tier: number; cash: number; rep: number; place?: number }

export class ProgressSystem implements GameSystem {
  readonly name = 'progress';
  /** Result of the last finished activity, complete when the UI hears the same `activity` event. */
  last: EventResult | null = null;
  private game!: Game; private readonly offs: (() => void)[] = []; private readonly specs = new Map<string, CarSpec>(); private available: Set<string> | null = null; private factory: ((spec: CarSpec) => CarConfig) | null = null;
  private repeatId = ''; private repeats = 0; private chase = 0; private dirty = 0; private seenLevel = 1;
  private readonly hurt: VehicleState['damage'] = { body: 0, engine: 0, steer: 0, susp: 0 };       // damage as of the previous frame: a repair event comes after the fact
  private readonly pay: Reward = { cash: 0, rep: 0 };
  private readonly eCash: GameEvents['cash'] = { delta: 0, total: 0, reason: '' }; private readonly eRep: GameEvents['rep'] = { delta: 0, total: 0, level: 1 };

  private get p(): P { return this.game.save.p; }                                                // never cached: wiping or importing a profile replaces the object
  async init(game: Game): Promise<void> {
    this.game = game; const ev = game.events; this.seenLevel = this.p.level = levelForRep(this.p.rep);
    this.offs.push(
      ev.on('comboBank', (e) => { const s = this.p.stats; if (e.points > s.bestCombo) s.bestCombo = e.points; this.earn(e.cash, 'chain', e.rep); }),
      ev.on('nearMiss', (e) => { if (e.otherId >= 0) this.p.stats.nearMiss++; }), ev.on('propHit', () => { this.p.stats.props++; }), ev.on('takedown', () => { this.p.stats.takedowns++; this.mark(); }),
      ev.on('crash', (e) => { if (e.id === game.player?.id) { this.p.stats.crashes++; this.mark(); } }), ev.on('driftEnd', (e) => { const s = this.p.stats; if (e.score > s.bestDrift) { s.bestDrift = e.score; this.mark(); } }),
      ev.on('pursuit', (e) => this.pursuit(e)), ev.on('activity', (e) => { if (e.state === 'finish') this.finish(e); }), ev.on('district', (e) => this.visit(e)),
      ev.on('repaired', (e) => { if (e.how === 'gas') this.repairAtGas(this.hurt); }),
    );
    this.offs.push(game.settings.onChange((k, v) => { if (k === 'sandbox') this.sandboxChanged(!!v); }));
    if (!this.sandbox && this.p.career) this.sandboxChanged(false);                              // settings were reset while the sandbox garage was open
    const score = game.get<ScoreSystem>('score'); if (score) { score.bests = { ...noBests(), ...this.p.best }; this.p.best = score.bests; }
    await this.loadLibraries();
  }
  dispose(): void { for (const f of this.offs) f(); this.offs.length = 0; }
  private async loadLibraries(): Promise<void> {                                                  // optional files: prices fall back to the series tables
    const base = globalThis.document?.baseURI; if (!base) return;
    const get = async (path: string, use: (json: unknown) => number): Promise<void> => { try { const r = await fetch(new URL(path, base)); if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) use(await r.json()); } catch { /* not built yet */ } };
    await Promise.all([get('assets/rims/rims.json', loadRims), get('assets/parts/parts.json', loadParts)]);
  }
  /** Tell the shop which cars exist (CARS of vehicles/specs.ts) and how they leave the factory (defaultConfig of vehicles/config.ts). */
  useCars(specs: Iterable<CarSpec>, factory?: (spec: CarSpec) => CarConfig): void { this.specs.clear(); for (const s of specs) this.specs.set(s.id, s); this.available = this.specs.size ? new Set(this.specs.keys()) : null; this.factory = factory ?? this.factory; }

  /* ------------------------------------------------ level ------------------------------------------------ */
  get sandbox(): boolean { return this.game.settings.v.sandbox; }
  get level(): number { return this.p.level; }
  get cash(): number { return this.p.cash; }
  get rank(): Rank { return rankOf(this.p.level); }
  /** 0..1 inside the level; rep still missing for the next one. */
  get levelT(): number { return levelProgress(this.p.rep); }
  get repToNext(): number { return this.p.level >= MAX_LEVEL ? 0 : repForLevel(this.p.level + 1) - this.p.rep; }
  /** Ids unlocked since the player last looked (for NEW badges); clearFresh() when the garage closes. */
  get fresh(): readonly string[] { return this.p.fresh ?? []; }
  clearFresh(): void { this.p.fresh = []; this.mark(); }
  unlocks(level: number): ReturnType<typeof unlocksAt> { return unlocksAt(level, this.available ?? undefined); }
  allowed(level: number): boolean { return this.sandbox || this.p.level >= level; }
  /** Level an event needs, from its class and district. */
  eventLevel(cls: string, district?: DistrictKind): number { return this.sandbox ? 1 : eventLevel(cls, district); }

  /* ------------------------------------------------ money ------------------------------------------------ */
  earn(cash: number, reason: string, rep = 0): void {
    if (cash > 0) { cash = Math.round(cash); this.p.cash += cash; this.sendCash(cash, reason); }
    if (rep > 0) this.addRep(rep); this.mark();
  }
  /** False, and nothing happens, when there is not enough. Everything is free in the sandbox. */
  spend(cost: number, reason: string): boolean {
    if (cost <= 0 || this.sandbox) return true; const p = this.p; if (p.cash < cost) return false; p.cash -= cost; p.stats.spent += cost; this.sendCash(-cost, reason); this.mark(); return true;
  }
  addRep(n: number): void {
    const p = this.p; n = Math.round(n); if (!(n > 0)) return; p.rep += n; const to = levelForRep(p.rep), e = this.eRep, up = to > p.level; const from = p.level; if (up) p.level = to;
    e.delta = n; e.total = p.rep; e.level = p.level; this.game.events.emit('rep', e); if (up) for (let l = from + 1; l <= to; l++) this.reach(l); this.mark();
  }
  private reach(level: number): void {
    const p = this.p, list = this.unlocks(level), ev = this.game.events, bonus = levelBonus(level); this.seenLevel = level; p.fresh = [...new Set([...(p.fresh ?? []), ...list.map((u) => (u.kind === 'car' ? 'car:' + u.id : u.id))])].slice(-80);
    p.cash += bonus; ev.emit('levelUp', { level, unlocks: unlockLabels(level, this.available ?? undefined) }); this.sendCash(bonus, 'level'); for (const u of list) ev.emit('unlock', { kind: u.kind, id: u.id, label: u.label });
  }
  private sendCash(delta: number, reason: string): void { const e = this.eCash; e.delta = delta; e.total = this.p.cash; e.reason = reason; this.game.events.emit('cash', e); }
  private mark(): void { this.dirty = Math.max(this.dirty, 1); }
  private deal(k: 'events' | 'repair' | 'fine' | 'parts' | 'resale'): number { let v = k === 'resale' ? RESALE : 1; for (const d of DEALS) if (this.p.level >= d.level && d[k] !== undefined) v = k === 'events' ? v + d[k] : k === 'resale' ? Math.max(v, d[k]) : v * d[k]; return v; }

  /* ------------------------------------------------ cars ------------------------------------------------ */
  /** Shop window: every car that exists, cheapest first. */
  cars(): (CarItem & { owned: boolean; locked: boolean })[] {
    const ids = this.available ? [...this.available] : Object.values(CAR_ITEMS).filter((c) => c.wave === 1).map((c) => c.id);
    return ids.map((id) => { const c = carItem(id, this.specs.get(id)); return { ...c, owned: this.owns(id), locked: !this.allowed(c.level) }; }).sort((a, b) => a.price - b.price);
  }
  owns(carId: string): boolean { return this.p.owned.includes(carId); }
  canDrive(carId: string): boolean { return this.sandbox || this.owns(carId); }
  price(carId: string): number { return this.sandbox ? 0 : carItem(carId, this.specs.get(carId)).price; }
  /** Buys a car and makes it the current one. Spawning it is up to the caller: vehicles.changePlayerCar(progress.config(id)). */
  buyCar(carId: string): Deal {
    const p = this.p, c = carItem(carId, this.specs.get(carId)); if (this.owns(carId)) return { ok: false, why: 'owned', need: 0 }; if (this.sandbox) { this.selectCar(carId); return { ok: true, paid: 0 }; }
    if (this.available && !this.available.has(carId)) return { ok: false, why: 'unknown', need: 0 };
    if (p.level < c.level && !(p.owned.length === 0 && c.starter)) return { ok: false, why: 'level', need: c.level }; if (!this.spend(c.price, 'car')) return { ok: false, why: 'cash', need: c.price - p.cash };
    p.owned.push(carId); p.current = carId; if (p.fresh) p.fresh = p.fresh.filter((k) => k !== c.key); this.game.save.touch(); return { ok: true, paid: c.price };
  }
  /** What the dealer pays for the car with everything that was bolted on; 0 when it is not owned or the last one. */
  resale(carId: string): number {
    const p = this.p; if (!this.owns(carId) || p.owned.length < 2) return 0; const c = carItem(carId, this.specs.get(carId)); let parts = 0;
    for (const key of p.parts) { const [kind, id, what, stage] = key.split(':'); if (id !== carId) continue; if (kind === 'perf') for (let s = 1; s <= Number(stage); s++) parts += perfItem(carId, c.cls, what as PerfId, s).price; else if (kind === 'swap') parts += swapItem(what!).price; }
    return nice((c.price + parts * 0.7) * this.deal('resale'));
  }
  sellCar(carId: string): Deal {
    const p = this.p, value = this.resale(carId); if (this.sandbox || !this.owns(carId)) return { ok: false, why: 'unknown', need: 0 }; if (p.owned.length < 2) return { ok: false, why: 'last', need: 0 };
    p.owned = p.owned.filter((c) => c !== carId); p.parts = p.parts.filter((k) => k.split(':')[1] !== carId || !/^(perf|swap):/.test(k)); delete p.cars[carId]; if (p.current === carId) p.current = p.owned[p.owned.length - 1]!; this.earn(value, 'sale'); this.game.save.touch(); return { ok: true, paid: -value };
  }
  selectCar(carId: string): boolean { if (!this.canDrive(carId)) return false; this.p.current = carId; this.game.save.touch(); return true; }
  /** Saved configuration of a car, or the factory one (undefined when the vehicle module has not registered itself with useCars). */
  config(carId = this.p.current): CarConfig | undefined { const c = this.p.cars[carId]; if (c) return c; const s = this.specs.get(carId); return s && this.factory ? this.factory(s) : undefined; }

  /* ------------------------------------------------ parts ------------------------------------------------ */
  private stage(carId: string, line: string): number { const head = `perf:${carId}:${line}:`; for (const k of this.p.parts) if (k.startsWith(head)) return Number(k.slice(head.length)) || 0; return 0; }
  /** Paid for (or free). Cosmetic parts fit every car once they are bought; stages and engines belong to one car. */
  has(item: Pick<Item, 'key' | 'price' | 'kind' | 'id'>): boolean {
    if (this.sandbox || item.price <= 0) return true; if (item.kind === 'car') return this.owns(item.id);
    if (item.kind === 'perf') { const [, carId, line, stage] = item.key.split(':'); return this.stage(carId!, line!) >= Number(stage); } return this.p.parts.includes(item.key);
  }
  private cls(carId: string): CarClass { return this.specs.get(carId)?.cls ?? carItem(carId).cls; }
  private electric(carId: string): boolean { const s = this.specs.get(carId); return s ? s.engine.type === 'EV' : carId.startsWith('axiom-'); }
  private cut(i: Item): Item { const f = i.kind === 'perf' || i.kind === 'swap' ? this.deal('parts') : 1; return f === 1 ? i : { ...i, price: nice(i.price * f) }; }
  /** One performance stage of a car, with its price and level. */
  perf(carId: string, line: PerfId, stage: number): QuoteItem & { owned: boolean } { const i = this.cut(perfItem(carId, this.cls(carId), line, stage, this.electric(carId))); return { ...i, locked: !this.allowed(i.level), owned: this.has(i) }; }
  /** Price tag for a single thing in the garage lists, e.g. tag('rim', 'mesh-9') or tag('kit', 'gt-swan', 'wing'). */
  tag(kind: Parameters<typeof itemOf>[0], id: string, slot?: Parameters<typeof itemOf>[2]): QuoteItem & { owned: boolean } { const i = itemOf(kind, id, slot); return { ...i, locked: !this.allowed(i.level), owned: this.has(i) }; }
  swap(carId: string, id: string): QuoteItem & { owned: boolean } { const s = swapItem(id), i = this.cut({ key: `swap:${carId}:${id}`, kind: 'swap', id, name: s.name, price: s.price, level: s.level }); return { ...i, locked: !this.allowed(i.level), owned: this.has(i) }; }
  /** Everything in this configuration that still has to be paid for. */
  quote(c: CarConfig): Quote {
    const spec = this.specs.get(c.carId), stock = spec && this.factory ? new Set(itemsOf(this.factory(spec), spec.cls).map((i) => i.key)) : null;    // what the car came with is free on that car
    const items = itemsOf(c, this.cls(c.carId), this.electric(c.carId)).filter((i) => !this.has(i) && !stock?.has(i.key)).map((i): QuoteItem => ({ ...this.cut(i), locked: !this.allowed(i.level) }));
    let total = 0, level = 1; for (const i of items) { total += i.price; if (i.level > level) level = i.level; } const short = Math.max(0, total - this.p.cash), why = !this.allowed(level) ? 'level' : short > 0 ? 'cash' : null; return { items, total, level, short, why, ok: why === null };
  }
  /** Pays for what is missing and stores the configuration. All or nothing. */
  purchase(c: CarConfig): Deal {
    const p = this.p, q = this.quote(c); if (!this.canDrive(c.carId)) return { ok: false, why: 'unknown', need: 0 }; if (q.why) return { ok: false, why: q.why, need: q.why === 'level' ? q.level : q.short };
    if (q.total > 0) { this.spend(q.total, 'parts'); for (const i of q.items) if (i.kind === 'perf') { const head = i.key.slice(0, i.key.lastIndexOf(':') + 1); p.parts = p.parts.filter((k) => !k.startsWith(head)); p.parts.push(i.key); } else p.parts.push(i.key); }
    p.cars[c.carId] = structuredClone(c); this.game.save.touch(); return { ok: true, paid: q.total };
  }

  /* ------------------------------------------------ on the road ------------------------------------------------ */
  /** What an activity would pay, for the card at its start. */
  preview(id: string, kind: string, cls: string | number, medal: Medal = 3): Reward { const before = (this.p.events[id]?.medal ?? 0) as Medal, r = activityReward(kind, medal, typeof cls === 'number' ? cls : tierOfClass(cls), { previous: before, repeats: this.repeatId === id ? this.repeats + 1 : 0 }); r.cash = nice(r.cash * this.deal('events')); return r; }
  private finish(e: GameEvents['activity']): void {
    const p = this.p, medal = (e.medal ?? 0) as Medal, old = p.events[e.id], before = (old?.medal ?? 0) as Medal, value = e.value ?? 0, info = this.game.get<ActivitiesApi>('activities')?.all?.find((a) => a.id === e.id), tier = e.tier ?? tierOfClass(info?.cls ?? this.game.player?.spec?.cls);
    this.repeats = this.repeatId === e.id ? this.repeats + 1 : 0; this.repeatId = e.id; if (!(e.kind in ACTIVITY)) { this.last = null; return; }
    const once = e.kind === 'prologue' && old, r = activityReward(e.kind, medal, tier, { previous: before, repeats: this.repeats }, this.pay); if (once) r.cash = r.rep = 0; r.cash = nice(r.cash * this.deal('events'));
    const record = e.value !== undefined && isBetter(e.kind, value, old?.best); p.events[e.id] = { best: record ? value : old?.best ?? value, medal: Math.max(before, medal), plays: (old?.plays ?? 0) + 1, ...(old?.splits&&!record?{splits:old.splits}:{}) };
    this.last = { id: e.id, kind: e.kind, label: e.label, medal, before, value, best: p.events[e.id]!.best, record: record && !!old, tier, cash: r.cash, rep: r.rep, place: e.place }; this.earn(r.cash, 'event', r.rep);
  }
  /** Billboards ('smash'), golden rims ('rim'), viewpoints ('view'). False when this one was found before. */
  collect(kind: string, index: number): boolean {
    const p = this.p, list = (p.found[kind] ??= []); if (list.includes(index)) return false; list.push(index);
    const placed = this.game.world?.data?.pois?.reduce((n, q) => n + (q.kind === kind ? 1 : 0), 0), total = placed || COLLECT[kind]?.total || list.length, all = list.length >= total, r = collectReward(kind, p.level, all, this.pay);
    this.game.events.emit('collect', { kind, index, found: list.length, total }); this.earn(r.cash, 'find', r.rep); if (all) this.game.events.emit('toast', { text: `All ${COLLECT[kind]?.name.toLowerCase() ?? 'items'} found`, sub: `${total} of ${total}`, icon: 'medal', ms: 5000 }); return true;
  }
  found(kind: string): number { return this.p.found[kind]?.length ?? 0; }
  private visit(e: GameEvents['district']): void {
    const p = this.p, m = this.game.mode; if (!e.id || (m !== 'drive' && m !== 'event') || p.visited.includes(e.id)) return; p.visited.push(e.id);
    const cash = nice(DISTRICT_VISIT.cash * levelScale(p.level)); this.game.events.emit('toast', { text: `${e.name} discovered`, sub: `+${cash.toLocaleString('en-US')} CR`, icon: 'map', ms: 3500 }); this.earn(cash, 'discovery', DISTRICT_VISIT.rep);
  }
  private pursuit(e: GameEvents['pursuit']): void {
    const p = this.p; if (e.state === 'start') { this.chase = 0; return; }
    if (e.state === 'evaded') { p.stats.evaded++; const r = escapeReward(e.heat, this.chase, p.level, this.pay); this.earn(r.cash, 'escape', r.rep); }
    else if (e.state === 'busted') { p.stats.busted++; const fine = nice(fineFor(e.heat, p.level, p.cash) * this.deal('fine')); if (fine > 0) this.spend(Math.min(fine, p.cash), 'fine'); this.mark(); }
  }
  /** Price of a repair at a gas station right now (0 with the fuel card, in the sandbox, or without damage). The own garage is always free. */
  repairPrice(damage: VehicleState['damage'] | undefined = this.game.player?.state.damage): number { return !damage || this.sandbox ? 0 : repairCost(damage, carItem(this.game.player?.spec?.id ?? this.p.current, this.game.player?.spec).price, this.p.cash) * this.deal('repair'); }
  private repairAtGas(d: VehicleState['damage']): void { const cost = this.repairPrice(d); if (cost > 0) this.spend(cost, 'repair'); d.body = d.engine = d.steer = d.susp = 0; }

  update(dt: number, real: number): void {
    const g = this.game, p = this.p, s = g.player?.state, m = g.mode; if (p.level !== this.seenLevel) this.seenLevel = p.level = levelForRep(p.rep);   // profile was wiped or imported
    if (s && dt > 0 && (m === 'drive' || m === 'event' || m === 'crash')) {
      const st = p.stats, d = s.damage, h = this.hurt, v = Math.sqrt(s.vel.x * s.vel.x + s.vel.z * s.vel.z), km = (v * dt) / 1000; st.km += km; this.chase += dt; if (v > st.topSpeed && s.grounded > 1) st.topSpeed = v;
      if (Math.abs(s.slipAngle) > 0.24 && v > 7.5 && s.grounded > 1 && s.vLong > 0) st.drift += km; if (s.grounded === 0) st.airTime += dt; h.body = d.body; h.engine = d.engine; h.steer = d.steer; h.susp = d.susp;
    }
    if (this.dirty > 0 && (this.dirty += real) > 3) { this.dirty = 0; g.save.touch(); }              // at most one write every couple of seconds: the whole profile is serialised
  }

  /* ------------------------------------------------ sandbox ------------------------------------------------ */
  /** The sandbox has a garage of its own; the career garage is put aside and comes back untouched. Earnings go on as usual. */
  private sandboxChanged(on: boolean): void {
    const p = this.p; if (on === !!p.career) return;
    if (on) { p.career = { current: p.current, cars: p.cars }; p.cars = structuredClone(p.play?.cars ?? p.cars); if (p.play?.current) p.current = p.play.current; }
    else { p.play = { current: p.current, cars: p.cars }; p.cars = p.career!.cars; p.current = p.career!.current; delete p.career; const v=this.game.get<VehiclesApi>('vehicles'),player=this.game.player;
      const c=this.config(p.current||player?.spec.id);
      if(c&&player){
        if(c.carId===player.spec.id)void player.setConfig?.(structuredClone(c));
        else if(v?.changePlayerCar)void v.changePlayerCar(c);
      }
    }
    this.game.save.touch(); this.game.events.emit('toast', { text: on ? 'Sandbox on' : 'Sandbox off', sub: on ? 'Everything is unlocked and free' : 'Back to your own garage', icon: 'garage', ms: 3500 });
  }
}
