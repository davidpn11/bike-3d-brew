// Types for the bike box so tests can import it.
type Vec3 = [number, number, number];
interface RecordingSample {
  file?: string;
  transform: number[];
  camera: { width: number; height: number; fx: number; fy: number; cx: number; cy: number };
  depth: { width: number; height: number };
}
export interface BikeBox {
  center: Vec3;
  size: Vec3;
  yawDegrees: number;
  ground: number;
  floorFound: boolean;
  lookAt: Vec3;
  tallPoints: number;
  points: number;
}

export const BIKE_BOX: { halfLength: number; halfWidth: number; height: number; clearance: number };
export function lookAtPoint(samples: { transform: number[] }[]): Vec3 | null;
export function depthPoints(
  sample: RecordingSample,
  depth: ArrayLike<number>,
  confidence: ArrayLike<number>,
  options: { minConfidence?: number; stride?: number; center: number[]; radius?: number },
  out?: number[],
): number[];
export function estimateBikeBox(samples: { transform: number[] }[], points: number[], options?: Partial<typeof BIKE_BOX>): BikeBox | null;
export function obbArgument(box: Pick<BikeBox, 'center' | 'size' | 'yawDegrees'>): string;
export function recordingBikeBox(stage: string, posesFile?: string): BikeBox | null;
