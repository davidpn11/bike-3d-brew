import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BIKES_LIMITS, BIKES_SCHEMA, currentBike, loadBikeIndex, parseBikeIndex } from '../src/scene/bikes';
import { SCHEMA } from '../src/scene/schema';
import { withSceneParam } from '../src/scene/share';

const PAGE = 'https://shop.example/bike-3d-brew/app/?e2e';
const demo = { id: 'demo', name: 'Demo Road Bike', scene: 'scenes/demo/scene.bike.json', default: true };
const hook = { id: 'bombtrack-hook', name: 'Bombtrack Hook', scene: 'scenes/bombtrack-hook/scene.bike.json' };
const index = (bikes: unknown[]) => ({ schema: BIKES_SCHEMA, bikes });

describe('parseBikeIndex', () => {
  it('reads a valid index', () => {
    expect(parseBikeIndex(index([demo, hook]))).toEqual([demo, hook]);
  });

  it('rejects anything that is not a bike-scenes/1 index', () => {
    for (const raw of [null, 'x', [], {}, { schema: 'bike-scene/1', bikes: [] }]) expect(() => parseBikeIndex(raw)).toThrow(/bike-scenes\/1/);
    expect(() => parseBikeIndex({ schema: BIKES_SCHEMA, bikes: {} })).toThrow(/list/);
  });

  it('drops entries whose id, name or scene path is not allowed', () => {
    const bad = [
      null,
      7,
      { ...hook, id: 'Bad Id' },
      { ...hook, id: 42 },
      { ...hook, name: '   ' },
      { ...hook, name: 3 },
      { ...hook, scene: 'https://evil.example/scene.bike.json' },
      { ...hook, scene: '//evil.example/scenes/x/scene.bike.json' },
      { ...hook, scene: '/scenes/x/scene.bike.json' },
      { ...hook, scene: 'scenes/../secret.json' },
      { ...hook, scene: 'scenes/x/../../secret.json' },
      { ...hook, scene: 'scenes/x/scene.bike.json?x=1' },
      { ...hook, scene: 'scenes/x/model.glb' },
      { ...hook, scene: 'other/x/scene.bike.json' },
      { ...hook, scene: 'javascript:alert(1)//scenes/x/a.json' },
      { ...hook, scene: 7 },
    ];
    expect(parseBikeIndex(index([demo, ...bad]))).toEqual([demo]);
  });

  it('keeps the first of duplicate ids, trims and caps names', () => {
    const long = 'x'.repeat(200);
    const bikes = parseBikeIndex(index([{ ...hook, name: `  ${long}  ` }, { ...demo, id: 'bombtrack-hook' }]));
    expect(bikes).toHaveLength(1);
    expect(bikes[0].name).toBe(`${'x'.repeat(BIKES_LIMITS.name - 1)}…`);
    expect(parseBikeIndex(index([{ ...hook, name: 'y'.repeat(BIKES_LIMITS.name) }]))[0].name).toHaveLength(BIKES_LIMITS.name);
  });

  it('has exactly one default: the first flagged, else the first bike', () => {
    expect(parseBikeIndex(index([hook, demo, { ...hook, id: 'c', default: true }])).map((b) => b.default)).toEqual([undefined, true, undefined]);
    expect(parseBikeIndex(index([hook, { ...demo, default: 'yes' }])).map((b) => b.default)).toEqual([true, undefined]);
    expect(parseBikeIndex(index([]))).toEqual([]);
  });

  it('caps the number of bikes', () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ id: `b${i}`, name: `Bike ${i}`, scene: `scenes/b${i}/scene.bike.json` }));
    expect(parseBikeIndex(index(many))).toHaveLength(BIKES_LIMITS.bikes);
  });

  it('accepts the published index, every entry intact, the demo the default', () => {
    const raw = JSON.parse(readFileSync(new URL('../public/scenes/index.json', import.meta.url), 'utf8'));
    const bikes = parseBikeIndex(raw);
    expect(bikes).toHaveLength(raw.bikes.length);
    expect(bikes.find((b) => b.default)).toMatchObject({ id: 'demo', scene: 'scenes/demo/scene.bike.json' });
  });
});

describe('loadBikeIndex', () => {
  const respond = (body: unknown, status = 200) => async (url: string | URL | Request) => {
    expect(String(url)).toBe('https://shop.example/bike-3d-brew/app/scenes/index.json');
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };

  it('fetches scenes/index.json next to the page', async () => {
    expect(await loadBikeIndex(PAGE, respond(index([demo, hook])) as typeof fetch)).toHaveLength(2);
  });

  it('means no picker when the index is missing, broken or unreachable', async () => {
    expect(await loadBikeIndex(PAGE, respond('nope', 404) as typeof fetch)).toEqual([]);
    expect(await loadBikeIndex(PAGE, respond('{"schema"') as typeof fetch)).toEqual([]);
    expect(await loadBikeIndex(PAGE, respond({ schema: 'x' }) as typeof fetch)).toEqual([]);
    expect(await loadBikeIndex(PAGE, (() => Promise.reject(new TypeError('Failed to fetch'))) as typeof fetch)).toEqual([]);
  });
});

describe('currentBike', () => {
  const bikes = parseBikeIndex(index([demo, hook]));
  const scene = (id: string, format: 'demo' | 'glb' = 'glb') => ({ schema: SCHEMA, id, name: id, background: 'studio' as const, model: { url: format === 'demo' ? 'demo:road' : 'model.glb', format }, hotspots: [], annotations: [] });

  it('is the bike the open published scene came from, however its link spelled the path', () => {
    const open = scene('bombtrack-hook');
    expect(currentBike(bikes, { param: 'scenes/bombtrack-hook/scene.bike.json', scene: open }, open, PAGE)?.id).toBe('bombtrack-hook');
    expect(currentBike(bikes, { param: './scenes/bombtrack-hook/scene.bike.json', scene: open }, open, PAGE)?.id).toBe('bombtrack-hook');
    expect(currentBike(bikes, { param: 'https://shop.example/bike-3d-brew/app/scenes/bombtrack-hook/scene.bike.json', scene: open }, open, PAGE)?.id).toBe('bombtrack-hook');
  });

  it('is none for a published scene that is not in the index', () => {
    const open = scene('other');
    expect(currentBike(bikes, { param: 'scenes/other/scene.bike.json', scene: open }, open, PAGE)).toBeNull();
  });

  it('is the default for the built-in demo bike, none for a local scene', () => {
    expect(currentBike(bikes, null, scene('demo-road', 'demo'), PAGE)?.id).toBe('demo');
    expect(currentBike(bikes, null, scene('my-capture'), PAGE)).toBeNull();
    expect(currentBike([], null, scene('demo-road', 'demo'), PAGE)).toBeNull();
    // A file opened after the link: the published scene is no longer the one shown.
    expect(currentBike(bikes, { param: hook.scene, scene: scene('bombtrack-hook') }, scene('my-capture'), PAGE)).toBeNull();
  });
});

describe('withSceneParam', () => {
  it('swaps ?scene= for a readable path and keeps the other parameters', () => {
    expect(withSceneParam('https://shop.example/app/?e2e', 'scenes/demo/scene.bike.json')).toBe('https://shop.example/app/?scene=scenes/demo/scene.bike.json&e2e');
    expect(withSceneParam('https://shop.example/app/?scene=scenes/a/scene.bike.json&fresh&mode=present#x', 'scenes/b/scene.bike.json')).toBe(
      'https://shop.example/app/?scene=scenes/b/scene.bike.json&fresh&mode=present#x',
    );
    expect(withSceneParam('https://shop.example/app/', 'scenes/a b/x&y.json')).toBe('https://shop.example/app/?scene=scenes/a%20b/x%26y.json');
  });
});
