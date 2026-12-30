// Renders any voice to WAV exactly as the game plays it: controls at 60 Hz, audio in 128-sample blocks.
//   node tools/audio/engine/render.mjs <id,id|types|cars|traffic|all> [--sc idle,sweep,pull,overrun,limiter,launch,start|all] [--out dir]
//        [--up exhaust:3,intake:2] [--view interior] [--side 1] [--facing 1] [--distance 6] [--lite] [--solo exhaust+intake] [--fs 44100] [--seed 2] [--rpm 4000] [--seconds 5] [--sheet]
// --sheet also draws one spectrogram picture per voice next to the WAV files.
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { args, db, mono, spectrogramSheet, writeWav } from './lib.mjs';
import { basics } from './metrics.mjs';
import { SCENARIOS } from '../../../src/audio/engine/demo-drive.ts';
import { expand, render, source, upgrades } from './sources.mjs';

const a = args(); if (!a._.length) { console.log('usage: node tools/audio/engine/render.mjs <id,id|types|cars|traffic|all> [--sc idle,pull,...] [--out dir] [--sheet]'); process.exit(1); }
const out = a.out ?? join(tmpdir(), 'metalrim-engine'), sc = a.sc === 'all' ? SCENARIOS : (a.sc ?? 'idle,sweep,pull,overrun,limiter,launch,start').split(','), fs = Number(a.fs ?? 48000);
const input = {}; if (a.view === 'interior') input.interior = 1; for (const k of ['side', 'facing', 'distance']) if (a[k] !== undefined) input[k] = Number(a[k]);
for (const id of expand(a._[0])) {
  const src = await source(id), up = upgrades(a.up), panels = [];
  for (const s of sc) {
    const t0 = performance.now(), r = render(src, s, { fs, up, input, lite: !!a.lite, solo: a.solo, seed: Number(a.seed ?? 1), rpm: a.rpm && Number(a.rpm), seconds: a.seconds && Number(a.seconds) }), ms = performance.now() - t0, b = basics(r.L, r.R, fs), file = join(out, `${id}-${s}${a.tag ? '-' + a.tag : ''}.wav`);
    writeWav(file, [r.L, r.R], fs); panels.push({ title: `${id} ${s}`, x: mono([r.L, r.R]), fs, fmax: Number(a.fmax ?? 8000), rpm: r.rpmAt });
    console.log(`${file}  ${(r.L.length / fs).toFixed(1)} s  ${b.lufs.toFixed(1)} LUFS  peak ${b.peak.toFixed(1)} dB  crest ${b.crest.toFixed(1)}  dc ${db(Math.abs(b.dc)).toFixed(0)} dB  rendered ${(r.L.length / fs / (ms / 1000)).toFixed(1)}x real time`);
  }
  if (a.sheet) console.log(await spectrogramSheet(join(out, `${id}.png`), panels, { cols: Math.min(3, panels.length), height: 280 }));
}
