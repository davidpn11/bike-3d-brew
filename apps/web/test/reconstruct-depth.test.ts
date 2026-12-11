import { expect, test } from 'vitest';
import { encodeRecordingDepth } from '../../../tools/fixtures/render-photos.mjs';

test('encodes top-down little-endian metric depth and confidence from bottom-up GPU pixels', () => {
  const rgba = Buffer.alloc(16);
  for (const [i, meters] of [1.25, NaN, 2.5, 0].entries()) rgba.writeFloatLE(meters, i * 4);
  const { depth, confidence } = encodeRecordingDepth(rgba, 2, 2);
  expect([...depth]).toEqual([0, 0, 32, 64, 0, 0, 0, 0, 0, 0, 160, 63, 0, 0, 0, 0]);
  expect([...confidence]).toEqual([2, 0, 2, 0]);
  expect(() => encodeRecordingDepth(rgba, 3, 2)).toThrow('invalid rendered depth size');
});
