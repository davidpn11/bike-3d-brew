// Types for web-model.mjs so TypeScript tests can import it.
type Vec3 = [number, number, number];

export const USAGE: string;
export const SPOKE_DEFAULTS: Record<'count' | 'cross' | 'flangeRadius' | 'thickness' | 'phase', [number, number, number]>;
export interface SpokeWheel {
  hub: Vec3; axis: Vec3; rim: number; count: number; cross: number; flanges: [number, number]; flangeRadius: number; thickness: number; phase: number;
}
export function spokeMesh(wheels: SpokeWheel[], origin?: number[], sides?: number): { positions: Float32Array; normals: Float32Array; indices: Uint32Array };
export function addSpokes(glb: Uint8Array, wheels: SpokeWheel[], origin: number[]): Promise<Uint8Array>;
export const GROUND_CLEANUP: Record<'cell' | 'band' | 'slope' | 'rise' | 'up', [number, number, number]>;
export interface WebModelOptions {
  input: string; output: string; params?: string; triangles: number; textures: 'ktx2' | 'png';
  colorSize: number; normalSize: number; aoSize: number; work?: string; blender?: string;
}
export function webModelOptions(argv: string[]): WebModelOptions;
export interface BakeJob {
  in: string; out: string; workDir: string;
  transform: { R: Vec3[]; t: Vec3 } | null;
  box: { min: Vec3; max: Vec3 } | null;
  remove: { min: Vec3; max: Vec3 }[];
  ground: number | null;
  keepNear: { points: string; distance: number } | null;
  groundCleanup: { cell: number; band: number; slope: number; rise: number; up: number } | null;
  minComponent: number; triangles: number; colorSize: number; normalSize: number; aoSize: number;
  aoDistance: number; aoSamples: number; cage: number; rayDistance: number; margin: number; roughness: number;
  spokes: SpokeWheel[];
  hollow: ({ hub: Vec3; axis: Vec3; inner: number; outer: number } & ({ half: number } | { flanges: number[]; flangeRadius: number; rim: number }))[];
  tyres: { hub: Vec3; axis: Vec3; rim: number }[];
}
export function bakeJob(options: WebModelOptions, params: Record<string, unknown>, paths: { work: string; refPoints?: string }): BakeJob;
export function glbPositions(bytes: Uint8Array): Promise<Float32Array>;
export function attachMaps(lowGlb: Uint8Array, maps: { color: Uint8Array; normal: Uint8Array; ao: Uint8Array }, roughness?: number): Promise<Uint8Array>;
