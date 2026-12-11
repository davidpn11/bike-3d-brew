export interface Candidate {
  index: number;
  time: number;
  sharpness: number;
  thumbnail: Uint8Array;
}

interface Sharpness {
  min: number;
  max: number;
  mean: number;
}

interface Dropped {
  blurry: number;
  nearDuplicate: number;
  timeWindow: number;
  limited?: number;
}

interface SelectionOptions {
  target?: number;
  minSharpness?: number;
  minDifference?: number;
}

interface Coverage {
  azimuthDegrees: number;
  largestGapDegrees: number;
  samples: number;
}

interface InputReport {
  input: string;
  candidates: number;
  kept: number;
  dropped: Dropped;
  sharpness: Sharpness | null;
  warnings: string[];
}

interface PhotoFrame {
  source: string;
  file: string;
}

type ReportEntry = InputReport & (
  | { kind: 'photos'; frames: PhotoFrame[] }
  | { kind: 'recording'; frames: (PhotoFrame & { time: number; sharpness: number })[]; metadata: { manifest: string; poses: string }; angularCoverage: Coverage | null; depthFrames: number }
  | { kind: 'bundle'; frames: PhotoFrame[]; metadata: { manifest: string; poses: string | null; photos?: string }; angularCoverage: Coverage | null }
  | {
    kind: 'video';
    video: { duration: number | null; fps: number | null; rotation: number; width: number; height: number };
    frames: { time: number; sharpness: number; file: string }[];
  }
);

export function clampTarget(target?: number): number;
export function laplacianVariance(gray: Uint8Array, width: number, height: number): number;
export function thumbnail(gray: Uint8Array, width: number, height: number): Uint8Array;
export function meanDifference(a: Uint8Array, b: Uint8Array): number;
export function selectFrames(candidates: Candidate[], options?: SelectionOptions): {
  kept: Candidate[];
  dropped: Dropped;
  sharpness: Sharpness | null;
};
export function angularCoverage(poses: unknown): Coverage | null;
export function ingest(inputs: string[], options: Omit<SelectionOptions, 'minDifference'> & {
  out: string;
  keepPhotos?: boolean;
  copyBrowserPhotos?: boolean;
}): Promise<{ ordering: 'sequential' | 'unordered'; inputs: ReportEntry[]; target: number; minSharpness: number; copiedBrowserPhotos?: boolean }>;
