import type { CapturePoses } from '../../apps/web/src/scene/capture';

export function mapMacPoses(poses: CapturePoses, browserNames: Map<string, string>): CapturePoses;
export function buildVerdict(
  model: { triangles: number; vertices: number; sizeMeters: number[]; textures: number } | undefined,
  warnings: string[],
  error?: string,
): string;
