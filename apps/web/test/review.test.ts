import { describe, expect, it } from 'vitest';
import {
  type BikeReview,
  REVIEW_SCHEMA,
  type ReviewMark,
  isReviewJson,
  loadMarks,
  markPins,
  mergeMarks,
  newMark,
  parseReview,
  reviewCopiedMessage,
  reviewFileName,
  reviewLoadedMessage,
  reviewOf,
  saveReview,
} from '../src/scene/review';
import { SceneValidationError } from '../src/scene/schema';
import type { KeyValueStorage } from '../src/scene/store';

const view = { position: [1, 1, 2] as [number, number, number], target: [0, 0.5, 0] as [number, number, number] };
const mark = (id: string, text = 'A lump on the seat stay'): ReviewMark => ({ id, position: [0.1, 0.6, 0.02], normal: [0, 0, 1], view, text });
const review = (marks: ReviewMark[] = [mark('mark-1')]): BikeReview => ({
  schema: REVIEW_SCHEMA,
  scene: { id: 'hook-v4', name: 'Hook v4', model: 'hook.glb', triangles: 300767, page: 'https://example.test/app/?scene=scenes/hook-v4/scene.bike.json' },
  createdAt: '2026-12-17T10:00:00.000Z',
  marks,
});

class MemoryStorage implements KeyValueStorage {
  data = new Map<string, string>();
  getItem = (k: string) => this.data.get(k) ?? null;
  setItem = (k: string, v: string) => void this.data.set(k, v);
}

describe('parseReview', () => {
  it('round-trips what the viewer writes', () => {
    const r = review([mark('mark-1'), mark('mark-2', 'Frame blue on the tyre')]);
    expect(parseReview(JSON.parse(JSON.stringify(r)))).toEqual(r);
  });

  it('fills safe defaults and drops what it does not know', () => {
    const r = parseReview({ schema: REVIEW_SCHEMA, scene: { id: 'b1', triangles: 'many', page: 7 }, marks: [{ id: 'm', position: [0, 0, 0], view, normal: [1, 2], extra: true }] });
    expect(r.scene).toEqual({ id: 'b1', name: 'b1', model: '' });
    expect(r.createdAt).toBe(new Date(0).toISOString());
    expect(r.marks).toEqual([{ id: 'm', position: [0, 0, 0], view, text: '' }]);
    expect(parseReview({ schema: REVIEW_SCHEMA, scene: { id: 'b1', triangles: Infinity }, marks: [] }).scene.triangles).toBeUndefined();
  });

  it.each([
    ['not an object', [], 'review: expected object'],
    ['another schema', { schema: 'bike-scene/1' }, 'review.schema: expected "bike-review/1", got "bike-scene/1"'],
    ['no scene', { schema: REVIEW_SCHEMA, marks: [] }, 'review.scene.id: expected string'],
    ['no scene id', { schema: REVIEW_SCHEMA, scene: { name: 'x' }, marks: [] }, 'review.scene.id: expected string'],
    ['no marks', { schema: REVIEW_SCHEMA, scene: { id: 'b1' } }, 'review.marks: expected array'],
    ['a mark that is not an object', { ...review(), marks: ['x'] }, 'review.marks[0]: expected {id, position, view, text}'],
    ['a mark without an id', { ...review(), marks: [{ ...mark('m'), id: 3 }] }, 'review.marks[0]: expected {id, position, view, text}'],
    ['two marks with one id', { ...review(), marks: [mark('m'), mark('m')] }, 'review.marks[1].id: duplicate "m"'],
    ['a position that is not three numbers', { ...review(), marks: [{ ...mark('m'), position: [0, NaN, 1] }] }, 'review.marks[0].position: expected [x,y,z]'],
    ['no saved view', { ...review(), marks: [{ ...mark('m'), view: undefined }] }, 'review.marks[0].view: expected object'],
    ['a view without a target', { ...review(), marks: [{ ...mark('m'), view: { position: [0, 0, 1] } }] }, 'review.marks[0].view.target: expected [x,y,z]'],
  ])('rejects %s', (_what, input, message) => {
    expect(() => parseReview(input)).toThrow(SceneValidationError);
    expect(() => parseReview(input)).toThrow(message);
  });

  it('tells a review from a scene by its schema', () => {
    expect(isReviewJson(review())).toBe(true);
    expect(isReviewJson({ schema: 'bike-scene/1' })).toBe(false);
    expect(isReviewJson(null)).toBe(false);
  });
});

describe('reviewOf', () => {
  const scene = { id: 'hook-v4', name: 'Hook v4', model: { url: 'hook.glb', format: 'glb' as const } };

  it('names the scene, the model and what the viewer had loaded', () => {
    const r = reviewOf(scene, [mark('m')], { triangles: 300767, page: 'https://example.test/app/' }, new Date('2026-12-17T10:00:00Z'));
    expect(r).toEqual({ schema: REVIEW_SCHEMA, scene: { id: 'hook-v4', name: 'Hook v4', model: 'hook.glb', triangles: 300767, page: 'https://example.test/app/' }, createdAt: '2026-12-17T10:00:00.000Z', marks: [mark('m')] });
  });

  it('leaves out a triangle count of 0 (no model loaded) and a missing page', () => {
    expect(reviewOf(scene, [], { triangles: 0 }).scene).toEqual({ id: 'hook-v4', name: 'Hook v4', model: 'hook.glb' });
    expect(Date.parse(reviewOf(scene, []).createdAt)).not.toBeNaN();
  });
});

describe('newMark', () => {
  it('rounds to 0.1 mm and keeps the view', () => {
    const m = newMark({ position: [0.123456, -0.00001, 1], normal: [0.70710678, 0, 0.70710678] }, { position: [2.19423, 1.26404, 3.07188], target: [0, 0.496, 0] }, 'Ribbons next to the rotor');
    expect(m.id).toMatch(/^mark-/);
    expect(JSON.parse(JSON.stringify(m))).toEqual({ id: m.id, position: [0.1235, 0, 1], normal: [0.7071, 0, 0.7071], view: { position: [2.1942, 1.264, 3.0719], target: [0, 0.496, 0] }, text: 'Ribbons next to the rotor' });
  });

  it('has no normal when the hit gave none (a point cloud)', () => {
    expect('normal' in newMark({ position: [0, 0, 0] }, view, 'x')).toBe(false);
  });
});

describe('mergeMarks', () => {
  it('replaces a known mark in place and appends new ones', () => {
    const merged = mergeMarks([mark('a'), mark('b')], [mark('c', 'new'), mark('a', 'edited')]);
    expect(merged.map((m) => [m.id, m.text])).toEqual([['a', 'edited'], ['b', 'A lump on the seat stay'], ['c', 'new']]);
  });

  it('changes nothing when the same file is loaded twice', () => {
    const marks = [mark('a'), mark('b')];
    expect(mergeMarks(mergeMarks([], marks), marks)).toEqual(marks);
  });
});

describe('markPins', () => {
  it('gives the pin layer an annotation per mark, with the text as its title', () => {
    expect(markPins([mark('a', 'Smeared logo')])).toEqual([{ id: 'a', position: [0.1, 0.6, 0.02], normal: [0, 0, 1], title: 'Smeared logo', body: '', kind: 'note', createdAt: '' }]);
  });
});

describe('review storage', () => {
  it('keeps the marks per scene', () => {
    const storage = new MemoryStorage();
    expect(saveReview(storage, review())).toBe(true);
    expect([...storage.data.keys()]).toEqual(['bike-review:hook-v4']);
    expect(loadMarks(storage, 'hook-v4')).toEqual([mark('mark-1')]);
    expect(loadMarks(storage, 'another-bike')).toEqual([]);
  });

  it('reads nothing from corrupt or foreign data', () => {
    const storage = new MemoryStorage();
    storage.setItem('bike-review:hook-v4', '{nope');
    expect(loadMarks(storage, 'hook-v4')).toEqual([]);
    storage.setItem('bike-review:hook-v4', JSON.stringify({ schema: REVIEW_SCHEMA, scene: { id: 'hook-v4' }, marks: [{ id: 'm' }] }));
    expect(loadMarks(storage, 'hook-v4')).toEqual([]);
  });

  it('says so when the browser cannot keep them', () => {
    expect(saveReview(null, review())).toBe(false);
    expect(loadMarks(null, 'hook-v4')).toEqual([]);
    const full: KeyValueStorage = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('quota'); } };
    expect(saveReview(full, review())).toBe(false);
    expect(loadMarks(full, 'hook-v4')).toEqual([]);
  });
});

describe('review messages', () => {
  it('counts the loaded marks and warns when they were made on another model', () => {
    expect(reviewLoadedMessage(review(), 'hook-v4')).toBe('Loaded 1 mark.');
    expect(reviewLoadedMessage(review([mark('a'), mark('b')]), 'hook-v4')).toBe('Loaded 2 marks.');
    expect(reviewLoadedMessage(review(), 'hook-v5')).toBe('Loaded 1 mark made on “Hook v4”, which is another model. Check that each one sits on the right spot.');
  });

  it('names the copy and the file', () => {
    expect(reviewCopiedMessage(3)).toBe('Copied 3 marks as JSON. Paste it into the chat.');
    expect(reviewFileName('Bombtrack Hook v4 (alpha.7 recording)')).toBe('bombtrack-hook-v4-alpha-7-recording.review.json');
  });
});
