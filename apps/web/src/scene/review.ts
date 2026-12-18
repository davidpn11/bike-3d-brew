// bike-review/1: spots the owner marks on a model to say what is wrong there, handed to the agent
// as JSON. Kept apart from bike-scene/1 on purpose: a mark never enters the scene, its export or a
// share link, so a customer cannot see one.

import { slugify } from './helpers';
import { type Annotation, type BikeScene, type CameraView, type Vec3, fail, isObj, isStr, isVec3, newId, parseView } from './schema';
import type { KeyValueStorage } from './store';

export const REVIEW_SCHEMA = 'bike-review/1' as const;

export interface ReviewMark {
  id: string;
  /** Point on the model surface, in model-root space. */
  position: Vec3;
  normal?: Vec3;
  /** The camera the owner had when marking, in model-root space like a hotspot view. */
  view: CameraView;
  text: string;
}

/** The scene and the model version the marks were made on. */
export interface ReviewScene {
  id: string;
  name: string;
  /** The scene's `model.url`. */
  model: string;
  /** Triangles of the loaded model: a rebuilt model under the same scene id shows as another count. */
  triangles?: number;
  /** The page the marks were made on (the live site, a PR preview or a local build). */
  page?: string;
}

export interface BikeReview {
  schema: typeof REVIEW_SCHEMA;
  scene: ReviewScene;
  /** When this JSON was written. */
  createdAt: string;
  marks: ReviewMark[];
}

export const REVIEW_MODE_TOAST = 'Review mode. Tap what looks wrong.';
export const REVIEW_HINT = 'Tap a spot that looks wrong and say what you see. Marks stay in this browser. Copy them to paste into the chat, or download the file.';
export const REVIEW_LOAD_HINT = 'To load marks from a file, use Open… or drop the file on the bike.';
export const REVIEW_NOT_SAVED = 'This browser could not save the marks. Copy or download them before you close the page.';
export const REVIEW_COPY_BLOCKED = 'This browser blocked copying. Use Download.';

const count = (n: number) => `${n} mark${n === 1 ? '' : 's'}`;
export const reviewCopiedMessage = (n: number) => `Copied ${count(n)} as JSON. Paste it into the chat.`;
export const reviewFileName = (sceneName: string) => `${slugify(sceneName)}.review.json`;

/** The toast after a review file loaded; marks made on another scene may sit on the wrong spot. */
export function reviewLoadedMessage(review: BikeReview, sceneId: string): string {
  const n = count(review.marks.length);
  return review.scene.id === sceneId ? `Loaded ${n}.` : `Loaded ${n} made on “${review.scene.name}”, which is another model. Check that each one sits on the right spot.`;
}

export const isReviewJson = (v: unknown): boolean => isObj(v) && v.schema === REVIEW_SCHEMA;

/** Validates untrusted JSON (a dropped file, browser storage) into a BikeReview. */
export function parseReview(input: unknown): BikeReview {
  if (!isObj(input)) fail('review', 'expected object');
  if (input.schema !== REVIEW_SCHEMA) fail('review.schema', `expected "${REVIEW_SCHEMA}", got ${JSON.stringify(input.schema)}`);
  const s = input.scene;
  if (!isObj(s) || !isStr(s.id)) fail('review.scene.id', 'expected string');
  const scene: ReviewScene = { id: s.id, name: isStr(s.name) ? s.name : s.id, model: isStr(s.model) ? s.model : '' };
  if (typeof s.triangles === 'number' && Number.isFinite(s.triangles)) scene.triangles = s.triangles;
  if (isStr(s.page)) scene.page = s.page;
  if (!Array.isArray(input.marks)) fail('review.marks', 'expected array');
  const ids = new Set<string>();
  const marks = input.marks.map((m, i): ReviewMark => {
    const p = `review.marks[${i}]`;
    if (!isObj(m) || !isStr(m.id)) fail(p, 'expected {id, position, view, text}');
    // Pins and list rows are keyed by id.
    if (ids.has(m.id)) fail(`${p}.id`, `duplicate ${JSON.stringify(m.id)}`);
    ids.add(m.id);
    if (!isVec3(m.position)) fail(`${p}.position`, 'expected [x,y,z]');
    return { id: m.id, position: m.position, ...(isVec3(m.normal) ? { normal: m.normal } : {}), view: parseView(m.view, `${p}.view`), text: isStr(m.text) ? m.text : '' };
  });
  return { schema: REVIEW_SCHEMA, scene, createdAt: isStr(input.createdAt) ? input.createdAt : new Date(0).toISOString(), marks };
}

/** The review of a scene's marks, as stored and exported. `seen` is what the viewer had loaded. */
export function reviewOf(scene: Pick<BikeScene, 'id' | 'name' | 'model'>, marks: ReviewMark[], seen: { triangles?: number; page?: string } = {}, now = new Date()): BikeReview {
  const out: ReviewScene = { id: scene.id, name: scene.name, model: scene.model.url };
  if (seen.triangles) out.triangles = seen.triangles;
  if (seen.page) out.page = seen.page;
  return { schema: REVIEW_SCHEMA, scene: out, createdAt: now.toISOString(), marks };
}

const round = (v: Vec3): Vec3 => v.map((n) => Math.round(n * 1e4) / 1e4) as Vec3;

/** A new mark at a picked point. Numbers are rounded to 0.1 mm so the JSON stays short enough to paste. */
export function newMark(hit: { position: Vec3; normal?: Vec3 }, view: CameraView, text: string): ReviewMark {
  return { id: newId('mark'), position: round(hit.position), ...(hit.normal ? { normal: round(hit.normal) } : {}), view: { position: round(view.position), target: round(view.target) }, text };
}

/** Adds marks to the ones already here; a mark with a known id is replaced in place, so loading a file twice changes nothing. */
export function mergeMarks(current: ReviewMark[], incoming: ReviewMark[]): ReviewMark[] {
  const byId = new Map(incoming.map((m) => [m.id, m]));
  const known = new Set(current.map((m) => m.id));
  return [...current.map((m) => byId.get(m.id) ?? m), ...incoming.filter((m) => !known.has(m.id))];
}

/** Marks in the shape the pin layer draws (it takes annotations). */
export function markPins(marks: ReviewMark[]): Annotation[] {
  return marks.map((m) => ({ id: m.id, position: m.position, normal: m.normal, title: m.text, body: '', kind: 'note', createdAt: '' }));
}

const storageKey = (sceneId: string) => `bike-review:${sceneId}`;

/** The marks this browser keeps for a scene, validated like an import; none when storage is missing or corrupt. */
export function loadMarks(storage: KeyValueStorage | null, sceneId: string): ReviewMark[] {
  try {
    const raw = storage?.getItem(storageKey(sceneId));
    return raw ? parseReview(JSON.parse(raw)).marks : [];
  } catch {
    return [];
  }
}

/** False when the review could not be kept (private mode, full quota), so the caller can tell the owner to export. */
export function saveReview(storage: KeyValueStorage | null, review: BikeReview): boolean {
  try {
    storage?.setItem(storageKey(review.scene.id), JSON.stringify(review));
    return !!storage;
  } catch {
    return false;
  }
}
