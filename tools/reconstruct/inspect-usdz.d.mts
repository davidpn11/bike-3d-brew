// Types for the USDZ inspection so tests can import it.
export function inspectUsdz(bytes: Uint8Array, options?: { orientation?: number[] }): Promise<{
  inspection: string;
  triangles: number;
  vertices: number;
  sizeMeters: number[];
  textures: number;
  medianEdgeMeters: number | null;
  orientedSizeMeters?: number[];
  bounds: { min: number[]; max: number[] };
  sourceTransform: number[];
}>;
