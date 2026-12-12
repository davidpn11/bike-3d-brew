// Types for optimize-glb.mjs so TypeScript tests can import it.
import type { Document, NodeIO, Texture } from '@gltf-transform/core';

export interface TextureStat { name: string; mimeType: string; width: number; height: number; bytes: number; gpuBytes: number }
export interface OptimizeStats {
  inBytes: number; outBytes: number; trianglesIn: number; trianglesOut: number; verticesIn: number; verticesOut: number;
  gpuBytes: number; textures: TextureStat[];
}
export function optimizeGlb(
  input: Uint8Array,
  options?: { compress?: 'meshopt' | 'draco' | 'none'; simplify?: number; error?: number; textures?: 'keep' | 'webp' | 'ktx2'; maxTexture?: number; log?: (msg: string) => void },
): Promise<{ bytes: Uint8Array; stats: OptimizeStats }>;
export function createIO(): Promise<NodeIO>;
export function ktx2Args(slot: 'color' | 'normal' | 'data'): string[];
export function textureSlots(doc: Document): Map<Texture, 'color' | 'normal' | 'data'>;
export function ktx2Info(bytes: Uint8Array): { width: number; height: number; vkFormat: number; etc1s: boolean } | null;
export function textureGpuBytes(t: { width: number; height: number; mimeType: string; etc1s?: boolean; vkFormat?: number }): number;
