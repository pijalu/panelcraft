// SPDX-License-Identifier: GPL-3.0-only
// Resource rendering (UX adoption Goal 6): every resource a document can carry —
// sanitized SVG text, a legacy Base64 SVG, a PNG with alpha, a JPEG — draws
// through one resolution, and a missing or malformed one shows a placeholder with
// a reason while the rest of the diagram stays intact. The same resolution feeds
// the picker thumbnail and both exports, so a handle cannot mean one picture on
// the canvas and another in the file a colleague opens.
//
// The last test blocks every off-origin request: the payloads are local bytes, so
// a document with resources must render with the network cut.
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { capture } from './lib/screenshots';
import { openEditor } from './lib/startup';
import { chooseExport, openWorkspacePanels, setAppTheme } from './lib/panels';
import { seedCode } from './lib/seed';

const OUT = 'test-results/resource-rendering/e2e';

// The file's bytes carry their own paint: an embedded resource is a picture, not
// a glyph the theme can recolour. An explicit fill makes the captures show that
// (and keeps the square legible in the dark theme) instead of a default-black
// path, which would review the fixture rather than the rendering.
const SVG_TEXT = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M4 4h16v16H4z" fill="#2f9e6a"/></svg>';
const SVG_B64 = Buffer.from(SVG_TEXT, 'utf8').toString('base64');

/** An 8×4 PNG whose left half is fully transparent — alpha must survive. */
function pngBase64(): string {
  const image = new PNG({ width: 8, height: 4 });
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const at = (image.width * y + x) << 2;
      image.data[at] = 220;
      image.data[at + 1] = 40;
      image.data[at + 2] = 40;
      image.data[at + 3] = x < image.width / 2 ? 0 : 255;
    }
  }
  return PNG.sync.write(image).toString('base64');
}

/**
 * A real 32×16 JPEG from `e2e/fixtures/` (see the README there). It has to be
 * genuinely decodable: the point of the raster cases is that the browser draws
 * the document's own bytes, and a hand-written marker chain would prove only that
 * the resolver read a header.
 */
const JPEG_B64 = readFileSync(resolve('e2e/fixtures/photo-32x16.jpg')).toString('base64');

/**
 * A PNG the resolver accepts and no browser can draw: the signature and IHDR
 * say 8×4, the rest is not a PNG stream. This is what a half-downloaded file
 * looks like, and it must reach the same placeholder as a missing handle instead
 * of the browser's own broken-image glyph.
 */
function corruptPngBase64(): string {
  const header = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, // signature
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, // IHDR, length 13
    0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x04, // width 8, height 4
    0x08, 0x06, 0x00, 0x00, 0x00, // depth, colour, compression, filter, interlace
    0x1f, 0x15, 0xc4, 0x89, // CRC
  ]);
  const damage = Buffer.alloc(32, 0x7a);
  return Buffer.concat([header, damage]).toString('base64');
}

const PNG_B64 = pngBase64();
const CORRUPT_PNG_B64 = corruptPngBase64();

const DOC = `pcd 1.0
title "Resource rendering"

icon mark {
  label "SVG text"
  media "image/svg+xml"
  text "${SVG_TEXT.replace(/"/g, '\\"')}"
}
icon legacy {
  label "Legacy Base64 SVG"
  media "image/svg+xml"
  data "${SVG_B64}"
}
icon shot {
  label "PNG with alpha"
  media "image/png"
  data "${PNG_B64}"
}
icon photo {
  label "JPEG"
  media "image/jpeg"
  data "${JPEG_B64}"
}
icon truncated {
  label "JPEG signature only"
  media "image/jpeg"
  data "/9j/2Q=="
}
icon corrupt {
  label "Damaged PNG"
  media "image/png"
  data "${CORRUPT_PNG_B64}"
}

system svgobj "SVG resource" {
  icon mark
}
system legacyobj "Legacy resource" {
  icon legacy
}
system pngobj "PNG resource" {
  icon shot
}
system jpegobj "JPEG resource" {
  icon photo
}
system brokenobj "Broken resource" {
  icon truncated
}
system corruptobj "Damaged resource" {
  icon corrupt
}
system ghostobj "Unknown resource" {
  icon nosuchicon
}
svgobj -> pngobj
brokenobj -> ghostobj
corruptobj -> pngobj
`;

async function seed(page: Page, theme: 'light' | 'dark' = 'light'): Promise<void> {
  await openEditor(page);
  await setAppTheme(page, theme);
  await openWorkspacePanels(page, ['code', 'props']);
  await seedCode(page, DOC);
  await expect(page.getByTestId('canvas').locator('g.pc-obj')).toHaveCount(7);
}

const objectOf = (page: Page, id: string) =>
  page.getByTestId('canvas').locator(`g.pc-obj[data-id="${id}"]`);

for (const theme of ['light', 'dark'] as const) {
  test(`every resource type draws in one icon band, broken ones as placeholders (${theme})`, async ({ page }) => {
    await seed(page, theme);

    // Drawable resources: one embedded image each, of the right format.
    const svgImage = objectOf(page, 'svgobj').locator('image.pc-glyph-project');
    const legacyImage = objectOf(page, 'legacyobj').locator('image.pc-glyph-project');
    const pngImage = objectOf(page, 'pngobj').locator('image.pc-glyph-project');
    const jpegImage = objectOf(page, 'jpegobj').locator('image.pc-glyph-project');
    await expect(svgImage).toHaveCount(1);
    await expect(legacyImage).toHaveCount(1);
    await expect(pngImage).toHaveCount(1);
    await expect(jpegImage).toHaveCount(1);

    expect(await svgImage.getAttribute('href')).toMatch(/^data:image\/svg\+xml;base64,/);
    // a legacy `data` SVG renders through the same path as `text`
    expect(await legacyImage.getAttribute('href')).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(await pngImage.getAttribute('href')).toMatch(/^data:image\/png;base64,/);
    expect(await jpegImage.getAttribute('href')).toMatch(/^data:image\/jpeg;base64,/);

    // One band for every kind: a 32×16 JPEG and an 8×4 PNG occupy the square the
    // SVG would have taken, so switching formats never moves the label.
    const bands = await Promise.all([svgImage, legacyImage, pngImage, jpegImage]
      .map(async (image) => image.boundingBox()));
    const [reference] = bands;
    expect(reference).not.toBeNull();
    for (const band of bands.slice(1)) {
      expect(band).not.toBeNull();
      expect(Math.abs((band?.width ?? 0) - (reference?.width ?? 0))).toBeLessThan(1);
      expect(Math.abs((band?.height ?? 0) - (reference?.height ?? 0))).toBeLessThan(1);
    }
    // aspect ratio is honoured inside that square, never stretched
    expect(await pngImage.getAttribute('preserveAspectRatio')).toBe('xMidYMid meet');

    // Broken resources: the placeholder, the reason, and the object intact.
    const truncated = objectOf(page, 'brokenobj');
    await expect(truncated.locator('.pc-glyph-broken-box')).toHaveCount(1);
    await expect(truncated.locator('.pc-glyph-broken-mark')).toHaveText('?');
    await expect(truncated.locator('title')).toContainText('cannot be drawn');
    await expect(truncated).toHaveAttribute('aria-label', /Broken resource, icon truncated cannot be drawn/);

    const unknown = objectOf(page, 'ghostobj');
    await expect(unknown.locator('.pc-glyph-broken-box')).toHaveCount(1);
    await expect(unknown.locator('title')).toContainText('no built-in icon and no declaration');

    // A payload whose header passes and whose pixels do not decode lands on the
    // *same* placeholder: the browser's own broken-image glyph is not allowed to
    // stand in for the reason.
    const damaged = objectOf(page, 'corruptobj');
    await expect(damaged.locator('image.pc-glyph-project')).toHaveCount(0);
    await expect(damaged.locator('.pc-glyph-broken-box')).toHaveCount(1);
    await expect(damaged.locator('title')).toContainText('could not be decoded');
    await expect(damaged).toHaveAttribute('aria-label', /Damaged resource, icon corrupt cannot be drawn/);

    // …and the document is still whole: labels and the link survive a missing icon.
    await expect(objectOf(page, 'brokenobj')).toContainText('Broken resource');
    await expect(objectOf(page, 'ghostobj')).toContainText('Unknown resource');
    await expect(objectOf(page, 'corruptobj')).toContainText('Damaged resource');
    await expect(page.getByTestId('canvas').locator('g.pc-link')).toHaveCount(3);

    await capture(page, `goal06-resources-${theme}`);
  });
}

test('the picker thumbnail resolves exactly like the canvas', async ({ page }) => {
  await seed(page);
  await objectOf(page, 'pngobj').click();
  await page.getByTestId('prop-style-icon').click();
  const picker = page.getByTestId('icon-picker');
  await expect(picker).toBeVisible();

  // A raster thumbnail is the same PNG bytes the canvas draws.
  const pngThumb = picker.getByTestId('icon-option-shot').locator('img');
  await expect(pngThumb).toHaveCount(1);
  expect(await pngThumb.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
  const jpegThumb = picker.getByTestId('icon-option-photo').locator('img');
  expect(await jpegThumb.getAttribute('src')).toMatch(/^data:image\/jpeg;base64,/);

  // The unusable one shows why, and says it in words rather than a bare icon.
  const broken = picker.getByTestId('icon-option-truncated').locator('.icon-thumb-broken');
  await expect(broken).toHaveCount(1);
  await expect(broken).toHaveAttribute('aria-label', /cannot be drawn/);

  // …and a payload the browser cannot decode is withdrawn from the offer instead
  // of showing Chrome's own broken-image glyph: the picker and the canvas agree
  // on which icons exist.
  const damaged = picker.getByTestId('icon-option-corrupt').locator('.icon-thumb-broken');
  await expect(damaged).toHaveCount(1);
  await expect(damaged).toHaveAttribute('aria-label', /could not be decoded/);
  await capture(page, 'goal06-resource-picker');
});

test('SVG and PNG exports carry the resolved resources locally', async ({ page }) => {
  await seed(page);
  const svgPending = page.waitForEvent('download');
  await chooseExport(page, 'svg');
  const svgPath = resolve(OUT, 'resources.svg');
  await (await svgPending).saveAs(svgPath);
  const svgText = await readFile(svgPath, 'utf8');

  expect(svgText).toContain('data:image/png;base64,');
  expect(svgText).toContain('data:image/jpeg;base64,');
  expect(svgText).toContain('data:image/svg+xml;base64,');
  expect(svgText).toContain('pc-glyph-broken-box');
  expect(svgText).toContain('cannot be drawn');
  // Local bytes only: no href and no CSS fetch can leave the file.
  expect(svgText).not.toMatch(/url\(\s*['"]?https?:/i);
  for (const href of svgText.match(/href="[^"]*"/g) ?? []) {
    expect(href).toMatch(/href="(data:|#)/);
  }

  const pngPending = page.waitForEvent('download');
  await chooseExport(page, 'png');
  const pngPath = resolve(OUT, 'resources.png');
  await (await pngPending).saveAs(pngPath);
  const rasterised = PNG.sync.read(await readFile(pngPath));
  // A blank raster would be a 1×1 transparent image; the export is the diagram.
  expect(rasterised.width).toBeGreaterThan(200);
  expect(rasterised.height).toBeGreaterThan(100);
});

test('a document with resources renders with the network cut and never fetches', async ({ page }) => {
  const external: string[] = [];
  await page.route('**', async (route) => {
    const url = new URL(route.request().url());
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.protocol === 'data:';
    if (!local) {
      external.push(url.href);
      await route.abort();
      return;
    }
    await route.continue();
  });

  await seed(page);
  // Every resource (including the broken ones) came from the document itself.
  await expect(objectOf(page, 'pngobj').locator('image.pc-glyph-project')).toHaveCount(1);
  await expect(objectOf(page, 'brokenobj').locator('.pc-glyph-broken-box')).toHaveCount(1);
  expect(external).toEqual([]);
});
