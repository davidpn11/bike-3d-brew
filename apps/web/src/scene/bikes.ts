import type { BikeScene } from './schema';
import { type Published, isPackageId } from './share';

// The published bikes the editor's Bike picker offers: `scenes/index.json` (`bike-scenes/1`), next to
// the `scenes/<id>/` folders it points at. Fetched from the site, so validated like any untrusted JSON.

export const BIKES_SCHEMA = 'bike-scenes/1' as const;
export const BIKES_INDEX = 'scenes/index.json';
/** `name` keeps the picker on one phone-width row. */
export const BIKES_LIMITS = { bikes: 50, name: 40 };
/** Relative to the page, under scenes/: exactly `scenes/<folder>/<file>.json`, so no `..`, scheme, host or query. */
const SCENE_PATH = /^scenes\/[a-z0-9][a-z0-9-]{0,63}\/[a-z0-9][a-z0-9._-]{0,80}\.json$/;

export interface PublishedBike {
  id: string;
  name: string;
  /** The `?scene=` value that opens it. */
  scene: string;
  /** Exactly one bike is the default: the one shown when the page has no `?scene=`. */
  default?: true;
}

/**
 * Validates an untrusted index. A wrong schema throws; bad or duplicate entries are dropped so one
 * typo can't hide the others. The first `default: true` wins; without one the first bike is the default.
 */
export function parseBikeIndex(raw: unknown): PublishedBike[] {
  const index = raw as { schema?: unknown; bikes?: unknown } | null;
  if (!index || typeof index !== 'object' || index.schema !== BIKES_SCHEMA) throw new Error(`Expected schema "${BIKES_SCHEMA}".`);
  if (!Array.isArray(index.bikes)) throw new Error('"bikes" must be a list.');
  const bikes: PublishedBike[] = [];
  for (const entry of index.bikes as unknown[]) {
    if (bikes.length === BIKES_LIMITS.bikes) break;
    const { id, name, scene, default: def } = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    const full = typeof name === 'string' ? name.trim() : '';
    const label = full.length > BIKES_LIMITS.name ? `${full.slice(0, BIKES_LIMITS.name - 1).trimEnd()}…` : full;
    if (typeof id !== 'string' || !isPackageId(id) || bikes.some((b) => b.id === id) || typeof scene !== 'string' || !SCENE_PATH.test(scene) || !label) continue;
    bikes.push(def === true && !bikes.some((b) => b.default) ? { id, name: label, scene, default: true } : { id, name: label, scene });
  }
  if (bikes.length && !bikes.some((b) => b.default)) bikes[0].default = true;
  return bikes;
}

/** The site's published bikes, or none when it has no valid index (the picker then stays hidden). */
export async function loadBikeIndex(pageHref: string, fetchFn: typeof fetch = fetch): Promise<PublishedBike[]> {
  try {
    const res = await fetchFn(new URL(BIKES_INDEX, pageHref).href);
    return res.ok ? parseBikeIndex(await res.json()) : [];
  } catch {
    return [];
  }
}

/**
 * The bike the picker shows as chosen: the one the page's published scene came from (while that scene
 * is still open), the default for the built-in demo bike, else none (a local capture or another link).
 */
export function currentBike(bikes: readonly PublishedBike[], published: Published | null, scene: Pick<BikeScene, 'id' | 'model'>, pageHref: string): PublishedBike | null {
  if (published && published.scene.id === scene.id) {
    const href = new URL(published.param, pageHref).href;
    return bikes.find((b) => new URL(b.scene, pageHref).href === href) ?? null;
  }
  return scene.model.format === 'demo' ? (bikes.find((b) => b.default) ?? null) : null;
}
