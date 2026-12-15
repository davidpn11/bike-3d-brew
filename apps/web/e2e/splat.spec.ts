import { collectErrors } from './helpers';
import { expect, test } from './test';

/** A synthetic 3DGS .ply (degree-0 colour): a block of opaque splats around the drivetrain area's target. */
function syntheticSplat(): Buffer {
  const props = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity', 'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3'];
  const rows: number[][] = [];
  for (let i = 0; i < 20; i++)
    for (let j = 0; j < 20; j++)
      for (let k = 0; k < 5; k++) rows.push([-0.5 + i * 0.02, 0.15 + j * 0.02, -0.04 + k * 0.02, 1, -0.5, -1, 6, -4.5, -4.5, -4.5, 1, 0, 0, 0]);
  const header = `ply\nformat binary_little_endian 1.0\nelement vertex ${rows.length}\n${props.map((p) => `property float ${p}`).join('\n')}\nend_header\n`;
  return Buffer.concat([Buffer.from(header), Buffer.from(new Float32Array(rows.flat()).buffer)]);
}

// The splat experiment page (splat.html): the splat loads and draws, and the scene's areas fly to it. CI renders with
// SwiftShader, too slow for the published splat, so the test serves a small synthetic one (Spark sniffs the format).
test('the splat page draws the splat and lists the areas', async ({ page }) => {
  const errors = collectErrors(page);
  await page.route('**/splats/bombtrack-hook-v2/bike.spz', (route) => route.fulfill({ body: syntheticSplat(), contentType: 'application/octet-stream' }));
  await page.goto('/splat.html');
  await expect(page.locator('#splat')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await expect(page.getByRole('link', { name: 'Mesh viewer' })).toHaveAttribute('href', './?scene=scenes/bombtrack-hook-v2-4/scene.bike.json');
  await page.getByRole('button', { name: 'Drivetrain' }).click();
  await page.waitForTimeout(1500); // the 700 ms flight, then a sort
  const opaque = await page.evaluate(async () => {
    const img = new Image();
    img.src = (window as unknown as { __splat: { snapshot: () => string } }).__splat.snapshot();
    await img.decode();
    const c = new OffscreenCanvas(img.width, img.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const { data } = ctx.getImageData(0, 0, img.width, img.height);
    let n = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 0) n++;
    return n / (data.length / 4);
  });
  expect(opaque).toBeGreaterThan(0.05);
  expect(errors).toEqual([]);
});
