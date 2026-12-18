import { ARENAS } from '../data/fighters';
import { ArenaId, FighterId, SpriteEntry, SpriteManifest } from '../types';

export interface LoadedAssets {
  manifest: SpriteManifest;
  sprites: Record<FighterId, Record<string, HTMLImageElement>>;
  vfx: Record<string, HTMLImageElement>;
  arenas: Record<ArenaId, HTMLImageElement>;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${src}`));
    img.src = src;
  });
}

export async function loadAllAssets(): Promise<LoadedAssets> {
  const res = await fetch('./assets/sprites/manifest.json');
  if (!res.ok) {
    throw new Error(`Failed to load sprite manifest: ${res.status}`);
  }
  const manifest = (await res.json()) as SpriteManifest;

  const sprites: Record<FighterId, Record<string, HTMLImageElement>> = {
    kenji: {},
    kuro: {},
    lula: {},
    goku: {},
    khazan: {},
    vegeta: {},
    orlando: {},
  };
  const vfx: Record<string, HTMLImageElement> = {};

  const promises: Promise<void>[] = [];

  for (const fighterId of ['kenji', 'kuro', 'lula', 'goku', 'khazan', 'vegeta', 'orlando'] as FighterId[]) {
    const entries = manifest[fighterId] || {};
    for (const [pose, entry] of Object.entries(entries) as [string, SpriteEntry][]) {
      promises.push(
        loadImage(entry.src).then((img) => {
          sprites[fighterId][pose] = img;
        })
      );
    }
  }

  if (manifest.vfx) {
    for (const [name, entry] of Object.entries(manifest.vfx) as [string, SpriteEntry][]) {
      promises.push(
        loadImage(entry.src).then((img) => {
          vfx[name] = img;
        })
      );
    }
  }

  const arenas = {} as Record<ArenaId, HTMLImageElement>;
  for (const arena of ARENAS) {
    promises.push(
      loadImage(arena.src).then((img) => {
        arenas[arena.id] = img;
      })
    );
  }

  await Promise.all(promises);

  return { manifest, sprites, vfx, arenas };
}
