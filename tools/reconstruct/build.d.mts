import type { CapturePoses } from '../../apps/web/src/scene/capture';

export function mapMacPoses(poses: CapturePoses, browserNames: Map<string, string>): CapturePoses;
export function buildVerdict(
  model: { triangles: number; vertices: number; sizeMeters: number[]; textures: number } | undefined,
  warnings: string[],
  error?: string,
): string;
export function reconstructionSettings(options: Record<string, string | boolean | undefined>, recording: boolean): {
  detail: string;
  custom: Record<'max-polygons' | 'texture-size' | 'texture-maps', string> | null;
  depthConfidence: string | null;
  args: string[];
};
