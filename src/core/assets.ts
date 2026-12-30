// Asset loading with caching and progress. All paths are relative to public/ (e.g. 'assets/cars/kaze.glb').
import { LoadingManager, RepeatWrapping, SRGBColorSpace, NoColorSpace, Texture, TextureLoader } from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
export const url = (p: string): string => new URL(p.replace(/^\//, ''), globalThis.document?.baseURI ?? 'http://localhost/').href;
class Assets {
  manager = new LoadingManager(); private gltf: GLTFLoader | null = null; private tex = new TextureLoader(this.manager);
  private cache = new Map<string, Promise<any>>();
  private memo<T>(k: string, f: () => Promise<T>): Promise<T> { let p = this.cache.get(k); if (!p) { p = f().catch((e) => { this.cache.delete(k); throw e; }); this.cache.set(k, p); } return p; }
  glb(path: string): Promise<GLTF> { return this.memo('g:' + path, () => { if (!this.gltf) { this.gltf = new GLTFLoader(this.manager); this.gltf.setMeshoptDecoder(MeshoptDecoder); } return this.gltf.loadAsync(url(path)); }); }
  json<T = any>(path: string): Promise<T> { return this.memo('j:' + path, async () => { const r = await fetch(url(path)); if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`); return r.json(); }); }
  bin(path: string): Promise<ArrayBuffer> { return this.memo('b:' + path, async () => { const r = await fetch(url(path)); if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`); return r.arrayBuffer(); }); }
  /** Uncached fetch for big one-shot buffers. */
  async raw(path: string, onProgress?: (f: number) => void): Promise<ArrayBuffer> {
    const r = await fetch(url(path)); if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`); const total = Number(r.headers.get('content-length') || 0);
    if (!onProgress || !total || !r.body) return r.arrayBuffer(); const rd = r.body.getReader(); const parts: Uint8Array[] = []; let n = 0; for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; onProgress(Math.min(1, n / total)); }
    const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out.buffer;
  }
  texture(path: string, o: { srgb?: boolean; repeat?: boolean; aniso?: number; flipY?: boolean } = {}): Promise<Texture> {
    return this.memo('t:' + path + JSON.stringify(o), async () => { const t = await this.tex.loadAsync(url(path)); t.colorSpace = o.srgb === false ? NoColorSpace : SRGBColorSpace; if (o.repeat) t.wrapS = t.wrapT = RepeatWrapping; if (o.aniso) t.anisotropy = o.aniso; if (o.flipY !== undefined) t.flipY = o.flipY; t.needsUpdate = true; return t; });
  }
  drop(prefix: string): void { for (const k of [...this.cache.keys()]) if (k.slice(2).startsWith(prefix)) this.cache.delete(k); }
}
export const assets = new Assets();
