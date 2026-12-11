// Types for render-photos.mjs so the E2E global setup can import it.
export function renderPhotos(poses: { file: string; transform: number[] }[], opts?: { executablePath?: string; textured?: boolean }): Promise<{ file: string; data: Uint8Array }[]>;
export function encodeRecordingDepth(rgba: Uint8Array, width: number, height: number): { depth: Buffer; confidence: Buffer };
