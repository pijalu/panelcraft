// SPDX-License-Identifier: GPL-3.0-only
// Goal 7: image paste, picker import and the selected-object paste contract.
//
// These scenarios use the real thing: the real Chromium clipboard (written
// through `navigator.clipboard.write` after granting the permission, then read by
// a real Ctrl+V key press, not a synthesised event) and real file inputs driven by
// Playwright's `setInputFiles`. What they assert is the contract the milestone
// states:
//
//   * one gesture = one document change, and one undo restores the prior file;
//   * repeated paste keeps handing out free handles;
//   * every refusal (GIF/WebP, oversized, undecodable, clipboard denial, empty
//     clipboard) leaves the document untouched and says why in words;
//   * the neighbouring pastes — a text paste in the code editor, a copied-object
//     paste on the canvas — keep the behaviour they had.
import { expect, test, type Page } from '@playwright/test';
import { deflateSync } from 'node:zlib';
import { capture } from './lib/screenshots';
import { openEditor, reloadEditor } from './lib/startup';
import { openWorkspacePanels } from './lib/panels';
import { unfoldResources, unfoldedCode } from './lib/resources';
import { seedCode } from './lib/seed';

const DOC = `pcd 1.0
title "Image paste"

person user "User"
system shop "Webshop"

user -> shop : "browse"
`;

/** A real 8×8 opaque PNG, so the browser decode path is exercised for real. */
const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAEklEQVR4nGPQ7rn2Hx9mGBkKALklowEgQdEqAAAAAElFTkSuQmCC';

/** A 1×1 GIF: a format the app refuses by name rather than converting. */
const GIF_B64 = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/** RIFF….WEBP header with nothing decodable behind it. */
const WEBP_B64 = Buffer.concat([
  Buffer.from('RIFF'), Buffer.from([0x1a, 0, 0, 0]), Buffer.from('WEBP'), Buffer.from('VP8 ', 'ascii'),
  Buffer.from([0x0e, 0, 0, 0]), Buffer.alloc(14),
]).toString('base64');

const bytesOf = (b64: string): Buffer => Buffer.from(b64, 'base64');

/** PNG signature followed by garbage: bytes the browser cannot decode. */
const BROKEN_PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 0x7a),
]);

/** CRC-32 table, for the tiny PNG writer below. */
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

const crc32 = (bytes: Buffer): number => {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** One PNG chunk (length, type, data, CRC). */
function pngChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, crc]);
}

/** A real opaque PNG of the requested size, built here so no fixture is opaque. */
export function pngOf(width: number, height: number): Buffer {
  const row = Buffer.alloc(width * 4 + 1);
  for (let x = 0; x < width; x += 1) {
    row[1 + x * 4] = 0x2b;
    row[2 + x * 4] = 0x8c;
    row[3 + x * 4] = 0xd6;
    row[4 + x * 4] = 0xff;
  }
  const raw = Buffer.concat(new Array<Buffer>(height).fill(row));
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** PNG signature plus filler, over the 512 KiB payload limit. */
const OVERSIZED_PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(520 * 1024, 0x20),
]);

/** The editor, with the code pane and properties pane showing. */
async function seed(page: Page): Promise<void> {
  await openEditor(page);
  await openWorkspacePanels(page, ['code', 'props']);
  const editor = page.locator('.cm-content');
  await expect(editor).toContainText('pcd 1.0');
  await seedCode(page, DOC);
}

/** Write one image to the real Chromium clipboard through the platform API. */
async function copyImage(page: Page, b64: string, type = 'image/png'): Promise<void> {
  await page.evaluate(
    async ({ b64: data, type: mime }) => {
      const binary = atob(data);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      await navigator.clipboard.write([
        new ClipboardItem({ [mime]: new Blob([bytes], { type: mime }) }),
      ]);
    },
    { b64, type },
  );
}

/** Put plain text on the clipboard (the neighbouring paste cases). */
async function copyText(page: Page, text: string): Promise<void> {
  await page.evaluate((value) => navigator.clipboard.writeText(value), text);
}

/**
 * The whole code buffer, exactly as the file will be written.
 *
 * Resources fold by default (§3.1 code view), so the payload text has to be
 * revealed before `innerText` can read it; unfolding is a view action and does
 * not change the document these assertions compare.
 */
const codeText = (page: Page): Promise<string> => unfoldedCode(page);

/** Select one object on the canvas (the only selection an image paste may fill). */
async function selectObject(page: Page, id: string): Promise<void> {
  await page.getByTestId('canvas').locator(`g.pc-obj[data-id="${id}"]`).click();
}

/** The drawn glyph of one object (a project image or a built-in path group). */
const glyphOf = (page: Page, id: string) =>
  page.getByTestId('canvas').locator(`g.pc-obj[data-id="${id}"] image`);

/** The manager dialog, opened the way a reader opens it. */
async function openManager(page: Page): Promise<void> {
  await page.getByTestId('prop-style-icon').click();
  await page.getByTestId('icon-manage').click();
  await expect(page.getByTestId('icon-manager-overlay')).toBeVisible();
}

/** Import one file through the manager's file input. */
async function importFile(
  page: Page,
  file: { name: string; mimeType: string; buffer: Buffer },
): Promise<void> {
  await page.getByTestId('icon-import-file').setInputFiles(file);
}

test.describe('canvas image paste', () => {
  test('a real clipboard PNG becomes one declaration + assignment, and one undo restores the file', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await seed(page);
    const before = await codeText(page);
    await selectObject(page, 'shop');
    await copyImage(page, PNG_B64);

    await page.keyboard.press('ControlOrMeta+v');

    // the file gained both halves of the gesture: payload and reference
    const editor = page.locator('.cm-content');
    // The payload arrives folded, so the fold is the proof the declaration is
    // there; unfold it to read the bytes back.
    await expect(page.locator('.pc-resource-fold')).toHaveCount(1);
    await unfoldResources(page);
    await expect(editor).toContainText('media "image/png"');
    await expect(editor).toContainText('icon icon');
    // the canvas draws it, from embedded bytes (never a URL)
    const glyph = glyphOf(page, 'shop');
    await expect(glyph).toHaveCount(1);
    // embedded bytes, never a URL — and bytes the browser decoded and re-encoded
    // when it put the image on the clipboard, so the payload is compared by what
    // it *is* (PNG signature over valid Base64), not by its source encoding
    const href = await glyph.getAttribute('href');
    expect(href?.startsWith('data:image/png;base64,')).toBe(true);
    const stored = Buffer.from((href ?? '').replace('data:image/png;base64,', ''), 'base64');
    expect([...stored.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const box = await glyph.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(0);
    // the other object keeps its own identity
    await expect(page.getByTestId('canvas').locator('g.pc-obj[data-id="user"] image')).toHaveCount(0);
    await capture(page, 'icon-paste-assigned-light');

    // one undo, and the document is byte-for-byte what it was
    await page.getByTestId('canvas').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await codeText(page)).includes('image/png')).toBe(false);
    expect(await codeText(page)).toBe(before);
  });

  test('pasting again hands out a free handle instead of shadowing the first', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await seed(page);
    await selectObject(page, 'shop');
    await copyImage(page, PNG_B64);
    await page.keyboard.press('ControlOrMeta+v');
    await expect(page.locator('.cm-content')).toContainText('icon icon');

    await selectObject(page, 'user');
    await page.keyboard.press('ControlOrMeta+v');
    await expect(page.locator('.cm-content')).toContainText('icon icon2');
    const text = await codeText(page);
    // two declarations, each referenced once from its own object block
    expect(text.match(/media "image\/png"/g)?.length).toBe(2);
    expect(text).toMatch(/icon icon\s*\}/);
    expect(text).toMatch(/icon icon2\s*\}/);
  });

  test('a clipboard image beyond the pixel limit is refused, leaving the file alone', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await seed(page);
    const before = await codeText(page);
    await selectObject(page, 'shop');
    // a decodable image Chromium will happily put on the clipboard, but wider
    // than the 2048 px limit the renderer guarantees
    await copyImage(page, pngOf(2049, 1).toString('base64'));
    await page.keyboard.press('ControlOrMeta+v');

    await expect(page.getByTestId('image-paste-error')).toBeVisible();
    await expect(page.getByTestId('image-paste-error')).toContainText('2048 px');
    expect(await codeText(page)).toBe(before);
    await capture(page, 'icon-paste-refused-light');
    // the notice is a notice: dismissing it changes nothing but the notice
    await page.getByTestId('image-paste-dismiss').click();
    await expect(page.getByTestId('image-paste-note')).toHaveCount(0);
    expect(await codeText(page)).toBe(before);
  });

  test('a copied object still pastes as an object, not as an icon', async ({ page }) => {
    await seed(page);
    await selectObject(page, 'shop');
    await page.getByTestId('canvas').press('ControlOrMeta+c');
    await page.keyboard.press('ControlOrMeta+v');
    // the copy carries a fresh id and keeps its own name; nothing becomes an icon
    await expect(page.getByTestId('canvas').locator('g.pc-obj')).toHaveCount(3);
    await unfoldResources(page);
    await expect(page.locator('.cm-content')).not.toContainText('media "image/');
  });

  test('a text paste into the code editor still inserts text', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await seed(page);
    await copyText(page, 'user -> shop : "clicks"');
    await page.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('ControlOrMeta+v');
    await expect(page.locator('.cm-content')).toContainText('user -> shop : "clicks"');
    await expect(page.getByTestId('image-paste-note')).toHaveCount(0);
  });
});

test.describe('picker import', () => {
  test('imports a PNG and, after a reload, still draws it', async ({ page }) => {
    await seed(page);
    await selectObject(page, 'shop');
    await openManager(page);
    await importFile(page, { name: 'logo.png', mimeType: 'image/png', buffer: bytesOf(PNG_B64) });

    await expect(page.getByTestId('icon-manager-error')).toHaveCount(0);
    await expect(page.getByTestId('icon-remove-logo')).toBeVisible();
    await capture(page, 'icon-paste-manager-light');
    await page.getByTestId('icon-manager-close').click();

    // the declaration is the file's own bytes, printed as Base64 data
    await unfoldResources(page);
    await expect(page.locator('.cm-content')).toContainText('media "image/png"');
    await expect(page.locator('.cm-content')).toContainText(`data "${PNG_B64}"`);

    // reload: the payload came from the file, so the same picture comes back
    await reloadEditor(page);
    await expect(page.getByTestId('canvas')).toBeVisible();
    await page.getByTestId('canvas').locator('g.pc-obj[data-id="shop"]').click();
    await page.getByTestId('prop-style-icon').click();
    await page.getByTestId('icon-option-logo').click();
    await expect(page.getByTestId('canvas').locator('g.pc-obj[data-id="shop"] image')).toHaveCount(1);
  });

  test('pasting an image into the picker adds the same declaration', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await seed(page);
    await selectObject(page, 'shop');
    await openManager(page);
    await copyImage(page, PNG_B64);
    // the real clipboard, pasted into the picker's own field: same ingest, same
    // handle rules, same stored payload as a file import
    await page.getByTestId('icon-add-data').click();
    await page.keyboard.press('ControlOrMeta+v');
    await expect(page.getByTestId('icon-remove-icon')).toBeVisible();
    await expect(page.getByTestId('icon-manager-error')).toHaveCount(0);
    // The declaration is in the document; the dialog covers the code pane, so it
    // is closed before the payload is read back.
    await page.getByTestId('icon-manager-close').click();
    await unfoldResources(page);
    await expect(page.locator('.cm-content')).toContainText('media "image/png"');
  });

  test('replacing an SVG declaration with a PNG switches the stored shape', async ({ page }) => {
    await seed(page);
    await selectObject(page, 'shop');
    await openManager(page);
    await importFile(page, { name: 'mark.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8"/></svg>') });
    await expect(page.getByTestId('icon-remove-mark')).toBeVisible();

    await page.getByTestId('icon-replace-mark').setInputFiles({
      name: 'mark.png', mimeType: 'image/png', buffer: bytesOf(PNG_B64),
    });
    // the handle survives the swap; the media type and payload follow the bytes
    await expect(page.getByTestId('icon-remove-mark')).toBeVisible();
    await page.getByTestId('icon-manager-close').click();
    await unfoldResources(page);
    await expect(page.locator('.cm-content')).toContainText('media "image/png"');
    await selectObject(page, 'shop');
    await page.getByTestId('prop-style-icon').click();
    await page.getByTestId('icon-option-mark').click();
    await expect(page.getByTestId('canvas').locator('g.pc-obj[data-id="shop"] image')).toHaveCount(1);
    expect(await codeText(page)).toContain('media "image/png"');
  });

  test('a GIF named .png is refused by its bytes, and the file is unchanged', async ({ page }) => {
    await seed(page);
    await selectObject(page, 'shop');
    const before = await codeText(page);
    await openManager(page);
    // the file name and the MIME type both lie; the bytes are a GIF
    await importFile(page, { name: 'logo.png', mimeType: 'image/png', buffer: bytesOf(GIF_B64) });
    await expect(page.getByTestId('icon-manager-error')).toContainText('GIF');
    expect(await codeText(page)).toBe(before);
  });

  test('WebP is refused by name', async ({ page }) => {
    await seed(page);
    await selectObject(page, 'shop');
    const before = await codeText(page);
    await openManager(page);
    await importFile(page, { name: 'shot.webp', mimeType: 'image/webp', buffer: bytesOf(WEBP_B64) });
    await expect(page.getByTestId('icon-manager-error')).toContainText('WebP');
    expect(await codeText(page)).toBe(before);
  });

  test('an image the decoder cannot read is refused, and the file is unchanged', async ({ page }) => {
    await seed(page);
    await selectObject(page, 'shop');
    const before = await codeText(page);
    await openManager(page);
    // a `.png` that starts like a PNG and cannot be decoded: a truncated download
    await importFile(page, { name: 'damaged.png', mimeType: 'image/png', buffer: BROKEN_PNG });
    await expect(page.getByTestId('icon-manager-error')).toContainText('decode');
    expect(await codeText(page)).toBe(before);
  });

  test('an oversized image is refused before it is stored', async ({ page }) => {
    await seed(page);
    await selectObject(page, 'shop');
    const before = await codeText(page);
    await openManager(page);
    await importFile(page, { name: 'huge.png', mimeType: 'image/png', buffer: OVERSIZED_PNG });
    await expect(page.getByTestId('icon-manager-error')).toContainText('512 KiB');
    expect(await codeText(page)).toBe(before);
    await capture(page, 'icon-paste-manager-error-light');
  });
});

test.describe('explicit clipboard reads', () => {
  test('permission denial is reported and nothing is written', async ({ page, context }) => {
    await seed(page);
    await selectObject(page, 'shop');
    const before = await codeText(page);
    // no clipboard-read permission was granted for this context, so the read is
    // the same rejection a reader gets when they answer "block"
    await context.clearPermissions();
    await openManager(page);
    await page.getByTestId('icon-paste-clipboard').click();
    await expect(page.getByTestId('icon-manager-error')).toContainText('denied');
    expect(await codeText(page)).toBe(before);
  });

  test('an empty clipboard says so, once', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await seed(page);
    await selectObject(page, 'shop');
    const before = await codeText(page);
    // a reader with nothing on the clipboard: emptying it is the scenario
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await openManager(page);
    await page.getByTestId('icon-paste-clipboard').click();
    await expect(page.getByTestId('icon-manager-error')).toContainText('no image');
    expect(await codeText(page)).toBe(before);
  });
});

test('the manager and an assigned object read the same in the dark', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await seed(page);
  await selectObject(page, 'shop');
  await copyImage(page, PNG_B64);
  await page.keyboard.press('ControlOrMeta+v');
  await expect(page.getByTestId('canvas').locator('g.pc-obj[data-id="shop"] image')).toHaveCount(1);
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  await openManager(page);
  await importFile(page, { name: 'mark.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><circle cx="4" cy="4" r="3"/></svg>') });
  await expect(page.getByTestId('icon-remove-mark')).toBeVisible();
  await capture(page, 'icon-paste-manager-dark');
  await page.getByTestId('icon-manager-close').click();
  await capture(page, 'icon-paste-assigned-dark');
});
