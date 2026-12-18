import { type Page, expect, test } from './test';
import { collectErrors, modelPoint, openApp, openViaPicker, readDownload, scene, snap, tapCanvas, toast, waitForCamera, waitReady } from './helpers';

async function enterReview(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'review');
}

const currentView = (page: Page) => page.evaluate(() => window.__bike!.viewer.getView());

function expectSameView(a: { position: number[]; target: number[] }, b: { position: number[]; target: number[] }): void {
  for (const key of ['position', 'target'] as const) a[key].forEach((n, i) => expect(n).toBeCloseTo(b[key][i], 3));
}

test.describe('review marks', () => {
  test('mark a spot, keep it over a reload, export it and load it back', async ({ page, context }, testInfo) => {
    const errors = collectErrors(page);
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(testInfo.project.use.baseURL!).origin });
    await openApp(page);
    const comments = (await scene(page)).annotations.length;

    // Zoom into an area first, as the owner would: the mark keeps that camera.
    await page.getByRole('button', { name: /^Fork \d/ }).click();
    await enterReview(page);
    await expect(toast(page)).toHaveText('Review mode. Tap what looks wrong.');
    await expect(page.locator('.pin-layer .pin')).toHaveCount(0);
    const marked = await currentView(page);
    const point = await modelPoint(page);
    await tapCanvas(page, point);
    const form = page.locator('form.editor');
    // A click leaves the box ready to type in. After a touch tap Chromium's follow-up mousedown on the canvas takes the focus again (Edit mode too).
    if (testInfo.project.name === 'desktop') await expect(form.locator('textarea')).toBeFocused();
    else await expect(form.locator('textarea')).toBeInViewport({ ratio: 1 });
    await expect(form.getByRole('button', { name: 'Save' })).toBeInViewport({ ratio: 1 });
    await snap(page, testInfo, 'review-editor');
    // A text of spaces makes no mark.
    await form.locator('textarea').fill('   ');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toHaveCount(1);
    await expect(page.locator('.review .comment')).toHaveCount(0);
    await form.locator('textarea').fill('Thin ribbons next to the rotor');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toHaveCount(0);

    const card = page.locator('.review .comment');
    await expect(card.locator('p')).toHaveText('Thin ribbons next to the rotor');
    const pin = page.locator('.pin-layer .pin');
    await expect(pin).toHaveCount(1);
    // The ring sits where the tap was.
    await expect.poll(async () => {
      const box = (await pin.boundingBox())!;
      return Math.hypot(box.x + box.width / 2 - point.x, box.y + box.height / 2 - point.y);
    }).toBeLessThan(2);
    await snap(page, testInfo, 'review-mark');
    // A mark is never a sales comment and never in the scene JSON.
    expect((await scene(page)).annotations).toHaveLength(comments);
    expect(await page.evaluate(() => window.__bike!.store.toJSON())).not.toContain('ribbons');

    await card.getByRole('button', { name: 'Edit' }).click();
    await form.locator('textarea').fill('Changed my mind');
    await form.getByRole('button', { name: 'Cancel' }).click();
    await expect(form).toHaveCount(0);
    await expect(card.locator('p')).toHaveText('Thin ribbons next to the rotor');
    await card.getByRole('button', { name: 'Edit' }).click();
    await expect(form.locator('textarea')).toHaveValue('Thin ribbons next to the rotor');
    await form.locator('textarea').fill('Thin ribbons stick out next to the rotor');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(card.locator('p')).toHaveText('Thin ribbons stick out next to the rotor');

    await page.reload();
    await waitReady(page);
    // Outside Review mode the stage shows the sales comments and no mark.
    await expect(pin).toHaveCount(comments);
    await enterReview(page);
    await expect(card.locator('p')).toHaveText('Thin ribbons stick out next to the rotor');
    await expect(pin).toHaveCount(1);

    await page.getByRole('button', { name: 'Copy JSON' }).click();
    await expect(toast(page)).toHaveText('Copied 1 mark as JSON. Paste it into the chat.');
    const copied = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
    expect(copied).toMatchObject({ schema: 'bike-review/1', scene: { id: 'demo-road', name: 'Demo Road Bike', model: 'demo:road' }, marks: [{ text: 'Thin ribbons stick out next to the rotor' }] });
    expect(copied.scene.triangles).toBeGreaterThan(0);
    expect(Date.parse(copied.createdAt)).not.toBeNaN();
    const [mark] = copied.marks;
    // Picked on the model surface, with the camera the owner had.
    expect(Math.hypot(...(mark.position as number[]))).toBeLessThan(2);
    expect(Math.hypot(...(mark.normal as number[]))).toBeCloseTo(1, 2);
    expectSameView(mark.view, marked);

    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download' }).click()]);
    expect(download.suggestedFilename()).toBe('demo-road-bike.review.json');
    const file = await readDownload(download);
    expect(JSON.parse(file.toString('utf8')).marks).toEqual(copied.marks);

    page.once('dialog', (d) => void d.accept());
    await card.getByRole('button', { name: 'Delete' }).click();
    await expect(card).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Copy JSON' })).toBeDisabled();

    // The agent's side: open the file in the normal viewer, see the mark, select it.
    await page.getByRole('button', { name: 'View', exact: true }).click();
    await openViaPicker(page, { name: 'marks.review.json', mimeType: 'application/json', buffer: file });
    await expect(toast(page)).toHaveText('Loaded 1 mark.');
    await expect(page.locator('body')).toHaveAttribute('data-mode', 'review');
    await expect(card).toHaveCount(1);
    await expect(pin).toHaveCount(1);
    await page.getByRole('button', { name: 'Reset view' }).click();
    await waitForCamera(page);
    await card.click();
    await waitForCamera(page);
    await expect(card).toHaveClass(/\bon\b/);
    expectSameView(await currentView(page), mark.view);
    // The ring on the bike selects it too.
    await page.getByRole('button', { name: 'Reset view' }).click();
    await waitForCamera(page);
    await pin.click();
    await waitForCamera(page);
    await expect(pin).toHaveClass(/\bactive\b/);
    expectSameView(await currentView(page), mark.view);
    expect(errors).toEqual([]);
  });

  test('says so when the browser cannot keep or copy the marks, and still downloads them', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new DOMException('denied', 'NotAllowedError')) } });
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() {
          throw new DOMException('The operation is insecure.', 'SecurityError');
        },
      });
    });
    const errors = collectErrors(page);
    await openApp(page);
    await enterReview(page);
    await tapCanvas(page, await modelPoint(page));
    await page.locator('form.editor textarea').fill('A lump on the seat stay');
    await page.locator('form.editor').getByRole('button', { name: 'Save' }).click();
    await expect(toast(page)).toHaveText('This browser could not save the marks. Copy or download them before you close the page.');
    await expect(page.locator('.review .comment')).toHaveCount(1);
    await page.getByRole('button', { name: 'Copy JSON' }).click();
    await expect(toast(page)).toHaveText('This browser blocked copying. Use Download.');
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download' }).click()]);
    expect(JSON.parse((await readDownload(download)).toString('utf8')).marks).toMatchObject([{ text: 'A lump on the seat stay' }]);
    expect(errors).toEqual([]);
  });

  test('a review file that does not validate changes nothing, and one from another model says so', async ({ page }) => {
    await openApp(page);
    const view = { position: [1, 1, 2], target: [0, 0.5, 0] };
    const review = (marks: unknown[]) => ({ name: 'marks.review.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ schema: 'bike-review/1', scene: { id: 'another-bike', name: 'Another bike' }, marks })) });

    await openViaPicker(page, review([{ id: 'm1', position: [0, 0.5], view, text: 'x' }]));
    await expect(toast(page)).toHaveText('Not a review file: review.marks[0].position: expected [x,y,z]');
    await expect(toast(page)).toHaveAttribute('data-tone', 'error');
    await expect(page.locator('body')).toHaveAttribute('data-mode', 'view');

    await openViaPicker(page, review([{ id: 'm1', position: [0, 0.5, 0], view, text: 'A lump on the seat stay' }]));
    await expect(toast(page)).toHaveText('Loaded 1 mark made on “Another bike”, which is another model. Check that each one sits on the right spot.');
    await expect(page.locator('.review .comment p')).toHaveText('A lump on the seat stay');
  });
});
