// SPDX-License-Identifier: GPL-3.0-only
//
// Goal 12 — integrated acceptance.
//
// Every capability this workstream added has its own spec, and each of those
// proves one thing in isolation: the home keeps a session, a paste writes one
// declaration, a boundary tool claims enclosed objects, one selection animates
// its connectors. What no isolated spec can prove is that they still work
// *together*, in the order a person meets them, because that is where the
// interesting failures live — a fold that a second paste resets, an undo step
// that a trip through the home loses, a session that playback steals, a resource
// removal that leaves the object unusable instead of merely broken.
//
// The six scenarios are the ones the plan names (docs/UX-ADOPTION-IMPLEMENTATION
// -PLAN.md §4 Goal 12). Each test below walks one scenario end to end with real
// pointer, keyboard and clipboard input, and asserts the *outcome* the reader
// depends on, not the shape of the implementation:
//
//   1. land on Diagrams → import a workspace → search the previews → open →
//      return → reopen with the editor history intact;
//   2. paste SVG, a transparent PNG and a JPEG onto a selected object;
//      resources land last and folded; normal copy is exact, structure copy
//      drops only the resource declarations;
//   3. remove a resource declaration in code by hand; the object stays usable
//      with a broken picture and says why; undo restores the picture;
//   4. draw a nested container, move objects between parents, edit and clear
//      "Contained by", and run all four ordering commands, with undo and redo;
//   5. one selection emphasises incoming, outgoing, parallel and bidirectional
//      connectors at once, each on its own timeline, with reduced motion and
//      playback kept separate;
//   6. the same critical flow offline after a reload in browser storage, and
//      against the explicit local-server workspace.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { packZip } from '../web/src/workspace/zip/zip';
import { parsePDL } from '../web/src/engine/format/parser';
import { printDoc } from '../web/src/engine/format/printer';
import { printStructure } from '../web/src/engine/format/structureCopy';
import { capture } from './lib/screenshots';
import { openEditor, reloadEditor, gotoHome } from './lib/startup';
import { chooseAppMenu, choosePanelMenu, openWorkspacePanels } from './lib/panels';
import { unfoldedCode } from './lib/resources';
import { seedCode, normalise } from './lib/seed';
import { startLocalWorkspaceServer } from './lib/localServer';

const canvas = (page: Page) => page.getByTestId('canvas');
const home = (page: Page) => page.getByTestId('diagrams-home');
const card = (page: Page, path: string) => page.getByTestId(`diagram-card-${path}`);
const editor = (page: Page) => page.locator('.cm-content');
const folds = (page: Page) => page.locator('.pc-resource-fold');

/** Read the platform clipboard back through the API the app writes to. */
const readClipboard = (page: Page): Promise<string> =>
  page.evaluate(() => navigator.clipboard.readText());

/** One history step through the header journal, the way a person would. */
async function history(page: Page, direction: 'undo' | 'redo'): Promise<void> {
  await chooseAppMenu(page, 'history-open');
  await page.getByTestId(`history-${direction}`).click();
  await page.getByTestId('history-close').click();
}

/**
 * Paste a real JPEG onto the canvas.
 *
 * Chromium's async clipboard only *writes* `image/png`, so a JPEG can only reach
 * the app the way another application delivers one: as a `paste` event carrying
 * a JPEG file. The event is therefore dispatched with a genuine `DataTransfer`
 * holding the fixture's bytes — the app's own paste handler, fold, undo entry and
 * byte sniffing are what is under test, not the clipboard transport.
 */
async function pasteJpeg(page: Page, bytes: Buffer): Promise<void> {
  await page.evaluate((data) => {
    const view = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i += 1) view[i] = data[i]!;
    const transfer = new DataTransfer();
    transfer.items.add(new File([view], 'photo.jpg', { type: 'image/jpeg' }));
    document
      .querySelector('[data-testid="canvas"]')!
      .dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, [...bytes]);
}

/** Put plain text on the clipboard (the SVG-paste case). */
async function copyText(page: Page, text: string): Promise<void> {
  await page.evaluate((value) => navigator.clipboard.writeText(value), text);
}

/** Put real image bytes on the clipboard as `type`. */
async function copyImage(page: Page, bytes: Buffer, type: string): Promise<void> {
  await page.evaluate(
    async ({ data, mime }) => {
      // A Blob part is a BufferSource or a string; a plain number array is not,
      // and the clipboard refuses it before the app ever sees the paste.
      const view = new Uint8Array(data.length);
      for (let i = 0; i < data.length; i += 1) view[i] = data[i]!;
      await navigator.clipboard.write([new ClipboardItem({ [mime]: new Blob([view], { type: mime }) })]);
    },
    { data: [...bytes], mime: type },
  );
}

/** The drawn picture of one object (a project image, never a built-in path). */
const glyphOf = (page: Page, id: string) => canvas(page).locator(`g.pc-obj[data-id="${id}"] image`);

/** Screen point of a world coordinate, using the controller's own viewport. */
async function canvasPoint(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  const box = (await canvas(page).boundingBox())!;
  const t = await canvas(page).evaluate((el) => {
    const g = el.querySelector('g');
    const m = g?.getAttribute('transform') ?? '';
    const found = /translate\(([-\d.]+),\s*([-\d.]+)\)\s*scale\(([\d.]+)\)/.exec(m);
    return found === null
      ? { x: 0, y: 0, k: 1 }
      : { x: Number(found[1]), y: Number(found[2]), k: Number(found[3]) };
  });
  return { x: box.x + t.x + x * t.k, y: box.y + t.y + y * t.k };
}

/** Drag a rectangle on the canvas with the armed boundary tool. */
async function drawRect(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Promise<void> {
  await page.getByTestId('palette-group').click();
  const start = await canvasPoint(page, from.x, from.y);
  const end = await canvasPoint(page, to.x, to.y);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 10 });
  await page.mouse.up();
}

/** Drag an object by its painted centre to a world coordinate. */
async function dragTo(page: Page, id: string, to: { x: number; y: number }): Promise<void> {
  const box = (await canvas(page).locator(`g.pc-obj[data-id="${id}"]`).boundingBox())!;
  const target = await canvasPoint(page, to.x, to.y);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x, target.y, { steps: 12 });
  await page.mouse.up();
}

/** Members of the retaining boundary, read from the saved document. */
async function boundaryMembers(page: Page): Promise<string[]> {
  const text = await editor(page).innerText();
  const found = /contains ([^\n}]+)/.exec(text);
  if (found === null) return [];
  return (found[1] ?? '').trim().split(/\s+/).sort();
}

/** Paint order of the object layer, bottom first — what the ordering commands move.
 *  Scoped to `g.pc-obj` under the canvas rather than to one `.pc-layer-objects`
 *  node: the layer is rebuilt on a scene patch, and a query that pinned the node
 *  could read a layer the next render had already replaced. */
async function paintOrder(page: Page): Promise<string[]> {
  return canvas(page)
    .locator('g.pc-obj')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-id') ?? ''));
}

// -- scenario 1 -----------------------------------------------------------------

const ATLAS = `pcd 1.0
title "Atlas"

system web "Webshop"
system erp "Back office"

web -> erp : "orders"
`;

const ROADMAP = `pcd 1.0
title "Roadmap"

note plan "Q3 plan"
`;

test('scenario 1: import, search the previews, open, return and reopen with history intact', async ({ page }) => {
  await gotoHome(page);
  const archive = await packZip([
    { name: 'atlas.pcd', data: new TextEncoder().encode(ATLAS) },
    { name: 'roadmap.pcd', data: new TextEncoder().encode(ROADMAP) },
  ]);
  await page.getByTestId('diagrams-import-input').setInputFiles({
    name: 'workspace.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(archive),
  });

  // Both imported drawings get a card, and both previews render to a local
  // picture — the grid drew them, it did not promise to.
  for (const path of ['atlas.pcd', 'roadmap.pcd']) {
    await expect(card(page, path)).toHaveAttribute('data-state', 'ready');
    const src = await card(page, path).locator('img').getAttribute('src');
    expect(src?.startsWith('data:image/svg+xml'), `${path} preview is inline`).toBe(true);
  }

  // Search narrows the grid to the drawing whose name matches.
  const search = page.getByTestId('diagrams-search');
  await search.fill('atlas');
  await expect(card(page, 'roadmap.pcd')).toHaveCount(0);
  await expect(card(page, 'atlas.pcd')).toBeVisible();
  await search.fill('');
  await expect(card(page, 'roadmap.pcd')).toBeVisible();

  // Open the drawing and make one canvas edit, which is the history the return
  // trip has to preserve.
  await card(page, 'atlas.pcd').click();
  await expect(canvas(page)).toBeVisible();
  await expect(editor(page)).toContainText('Atlas');
  await canvas(page).locator('g.pc-obj[data-id="erp"]').click();
  await page.keyboard.press('Delete');
  await expect(canvas(page).locator('g.pc-obj')).toHaveCount(1);

  // Go back to the home, then reopen the same drawing from its card.
  await page.getByTestId('back-to-diagrams').click();
  await expect(home(page)).toBeVisible();
  await card(page, 'atlas.pcd').click();
  await expect(canvas(page)).toBeVisible();

  // The saved document still carries the deletion (the trip did not revert it),
  // and the editor's own undo stack survived the trip: one undo brings the
  // object back. A restore-from-snapshot would pass the first assertion and
  // fail this one, which is why it is asserted explicitly.
  await expect(canvas(page).locator('g.pc-obj')).toHaveCount(1);
  await expect(editor(page)).not.toContainText('Back office');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(canvas(page).locator('g.pc-obj')).toHaveCount(2);
  await expect(editor(page)).toContainText('Back office');
  await capture(page, 'goal12-scenario1-journey');
});

// -- scenario 2 -----------------------------------------------------------------

/** A real 16×8 PNG whose left half is fully transparent. */
function transparentPng(): Buffer {
  const image = new PNG({ width: 16, height: 8 });
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const at = (image.width * y + x) << 2;
      image.data[at] = 0x2b;
      image.data[at + 1] = 0x8c;
      image.data[at + 2] = 0xd6;
      image.data[at + 3] = x < image.width / 2 ? 0 : 255;
    }
  }
  return PNG.sync.write(image);
}

const SVG_SOURCE =
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><path d='M4 4h16v16H4z' fill='#2f9e6a'/></svg>";
const JPEG_BYTES = readFileSync(resolve('e2e/fixtures/photo-32x16.jpg'));

const TWO_OBJECTS = `pcd 1.0

system shop "Webshop"
system back "Back office"

layout saved
position shop (80, 80)
position back (400, 80)
`;

test('scenario 2: three pasted resources land last and folded, copy exact, structure copy without them', async ({ page, context }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openEditor(page);
  await openWorkspacePanels(page, ['code', 'props']);
  await seedCode(page, TWO_OBJECTS);
  await expect(canvas(page).locator('g.pc-obj')).toHaveCount(2);
  const before = await unfoldedCode(page);

  // One selected object throughout: the paste contract assigns what it ingests.
  await canvas(page).locator('g.pc-obj[data-id="shop"]').click();
  await expect(canvas(page).locator('g.pc-obj[data-id="shop"]')).toHaveClass(/pc-selected/);

  // 1. SVG as text on the clipboard — the form a copy from an editor takes.
  await copyText(page, SVG_SOURCE);
  await page.keyboard.press('ControlOrMeta+v');
  await expect(folds(page)).toHaveCount(1);
  await expect(glyphOf(page, 'shop')).toHaveCount(1);

  // 2. A transparent PNG — alpha has to survive the round trip.
  await copyImage(page, transparentPng(), 'image/png');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(folds(page)).toHaveCount(2);

  // 3. A real JPEG, delivered the only way Chromium can carry one: a paste event
  //    holding JPEG bytes. The app sniffs the bytes, so the declaration records
  //    the format the file actually is.
  await pasteJpeg(page, JPEG_BYTES);
  await expect(folds(page)).toHaveCount(3);

  // Folded for the reader: three declarations, three summaries — each naming the
  // media type and size it hides — and not one payload on screen.
  await expect(folds(page)).toHaveCount(3);
  const summaries = await folds(page).allInnerTexts();
  expect(summaries.join(' ')).toContain('image/svg+xml');
  expect(summaries.join(' ')).toContain('image/png');
  expect(summaries.join(' ')).toContain('image/jpeg');
  await expect(editor(page)).not.toContainText('M4 4h16v16H4z');
  await expect(editor(page)).not.toContainText('iVBORw0KGgo');

  // Normal Copy is the honest way to read the document back: the fold is a view,
  // so the clipboard carries the payloads a reader cannot see.
  await editor(page).click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+c');
  const copied = await readClipboard(page);
  const pasted = parsePDL(copied);
  if (pasted.doc === null) throw new Error('the pasted document must parse');
  expect(normalise(copied)).not.toBe(normalise(before));

  // Resources land *last*: the declarations come after the layout they belong to,
  // which is what keeps the top of a file readable.
  const lastPosition = copied.lastIndexOf('position ');
  const headers = [...copied.matchAll(/^icon (\S+) \{/gm)];
  expect(headers, 'one declaration per paste').toHaveLength(3);
  for (const match of headers) {
    expect(copied.indexOf(match[0]!), `declaration ${match[1]} comes after the layout`)
      .toBeGreaterThan(lastPosition);
  }

  // The copy is a complete, canonical document: printing what it parses into
  // returns the same text, so nothing was lost on the way to the clipboard.
  expect(printDoc(pasted.doc)).toBe(copied);
  // Each declaration keeps the format its bytes actually are — the handles are
  // handed out by the app, so the media types are read back, not assumed.
  const mediaOf = (id: string): string => {
    const found = new RegExp(`icon ${id} \\{[^}]*?media "([^"]+)"`, 's').exec(copied);
    if (found === null) throw new Error(`no media line for ${id}`);
    return found[1]!;
  };
  expect(headers.map((match) => mediaOf(match[1]!)).sort()).toEqual([
    'image/jpeg',
    'image/png',
    'image/svg+xml',
  ]);

  // …and the bytes are the pictures, not placeholders: the SVG source verbatim,
  // a PNG whose alpha survived, and a genuine JPEG stream.
  expect(copied).toContain('M4 4h16v16H4z');
  const payloadOf = (media: string): Buffer => {
    const found = new RegExp(`icon \\S+ \\{[^}]*?media "${media}"[^}]*?data "([^"]+)"`, 's').exec(copied);
    if (found === null) throw new Error(`no base64 payload for ${media}`);
    return Buffer.from(found[1]!, 'base64');
  };
  const png = PNG.sync.read(payloadOf('image/png'));
  expect(png.data.some((value, index) => index % 4 === 3 && value === 0), 'alpha survived').toBe(true);
  const jpeg = payloadOf('image/jpeg');
  expect([...jpeg.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);

  // Structure copy omits only the resource declarations: the same document, the
  // object references intact, and it parses back into a document with no icons.
  await page.getByTestId('copy-structure').click();
  await expect(page.getByTestId('copy-structure-note')).toContainText('Copied the structure without its resources');
  const structure = await readClipboard(page);
  expect(structure).toBe(printStructure(pasted.doc));
  const again = parsePDL(structure);
  expect(again.doc?.icons).toEqual([]);
  expect(again.doc?.objects.map((o) => o.icon)).toEqual(pasted.doc.objects.map((o) => o.icon));
  expect(structure).not.toContain('data "');
  expect(structure).not.toContain('image/svg+xml');
  await capture(page, 'goal12-scenario2-resources');
});

// -- scenario 3 -----------------------------------------------------------------

const RESOURCED = `pcd 1.0

system shop "Webshop" {
  icon brand
}

system back "Back office"

icon brand {
  label "Company mark"
  media "image/svg+xml"
  text "${SVG_SOURCE}"
}
`;

test('scenario 3: a resource removed by hand leaves a usable object with a reason, and undo restores it', async ({ page }) => {
  await openEditor(page);
  await openWorkspacePanels(page, ['code', 'props']);
  await seedCode(page, RESOURCED, { verify: false });
  await expect(folds(page)).toHaveCount(1);

  // `verify: false` above is deliberate — the seed helper proves its work by
  // comparing the buffer, and this buffer's payload is folded — so prove the
  // document arrived by its parse instead: the two objects the text names, and
  // nothing left over from the document it replaced. A seed that appended
  // rather than replaced (the race the helper documents) would otherwise be
  // measured as if it were this document.
  await expect(canvas(page).locator('g.pc-obj')).toHaveCount(2);
  await expect(canvas(page).locator('g.pc-obj[data-id="back"]')).toHaveCount(1);

  const shop = canvas(page).locator('g.pc-obj[data-id="shop"]');
  await expect(shop.locator('image.pc-glyph-project')).toHaveCount(1);
  await expect(shop.locator('.pc-glyph-broken-box')).toHaveCount(0);

  // Remove the declaration the way a person does: put the caret on its header
  // line and delete to the end of the document. Only the resource section goes.
  await editor(page).locator('.cm-line').filter({ hasText: 'icon brand {' }).click();
  await page.keyboard.press('Home');
  await page.keyboard.press('ControlOrMeta+Shift+End');
  await page.keyboard.press('Backspace');
  // The document is the outcome, so it is what this waits for; the sync state is
  // the *settled* consequence and is asserted after it. Waiting for the state
  // first would be satisfied by the moment before the keystrokes were processed.
  await expect(editor(page)).not.toContainText('media "image/svg+xml"', { timeout: 15_000 });
  await expect(page.getByTestId('sync-state')).toHaveAttribute('data-sync-state', 'clean', { timeout: 15_000 });

  // The object stays usable: same label, same place, same connectors — one
  // dashed placeholder where the picture was, and the reason in its own words
  // (the `<title>` and the object's accessible name both carry it).
  await expect(canvas(page).locator('g.pc-obj')).toHaveCount(2);
  await expect(shop).toContainText('Webshop');
  await expect(shop.locator('image.pc-glyph-project')).toHaveCount(0);
  await expect(shop.locator('.pc-glyph-broken-box')).toHaveCount(1);
  await expect(shop.locator('.pc-glyph-broken-mark')).toHaveText('?');
  const title = await shop.locator('.pc-glyph-broken-box').evaluate((el) => {
    const parent = el.closest('g.pc-obj');
    return parent?.querySelector('title')?.textContent ?? '';
  });
  expect(title, 'the placeholder says why').toMatch(/icon|resource|unknown/i);
  await expect(shop).toHaveAttribute('aria-label', /Webshop.*(icon|resource|unknown)/i);
  await expect(canvas(page).locator('g.pc-obj[data-id="back"]')).toContainText('Back office');
  await capture(page, 'goal12-scenario3-broken-resource');

  // Undo restores the declaration and the picture together, in one step.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(shop.locator('image.pc-glyph-project')).toHaveCount(1);
  await expect(shop.locator('.pc-glyph-broken-box')).toHaveCount(0);
  await expect(shop).not.toHaveAttribute('aria-label', /broken|cannot|unknown/i);
  await expect(folds(page)).toHaveCount(1);
});

// -- scenario 4 -----------------------------------------------------------------

const CONTAINER_DOC = `pcd 1.0

system a "A"
system b "B"
system far "Far"

layout saved
position a (80, 80)
position b (320, 80)
position far (640, 380)
`;

test('scenario 4: nested containers, membership edits and every ordering command with undo and redo', async ({ page }) => {
  test.setTimeout(120_000);
  await openEditor(page);
  await openWorkspacePanels(page, ['code', 'palette', 'props']);
  await seedCode(page, CONTAINER_DOC);
  await expect(canvas(page).locator('g.pc-obj')).toHaveCount(3);

  // A drawn boundary claims the fully enclosed objects, and the document says so.
  await drawRect(page, { x: 40, y: 40 }, { x: 520, y: 200 });
  await expect(canvas(page).locator('g.pc-obj')).toHaveCount(4);
  await expect.poll(() => boundaryMembers(page)).toEqual(['a', 'b']);
  await expect(editor(page)).toContainText('z -1');
  await history(page, 'undo');
  await expect.poll(() => boundaryMembers(page)).toEqual([]);
  await history(page, 'redo');
  await expect.poll(() => boundaryMembers(page)).toEqual(['a', 'b']);

  // Move one object out; membership is re-derived, and undo puts it back.
  await dragTo(page, 'a', { x: 420, y: 430 });
  await expect.poll(() => boundaryMembers(page)).toEqual(['b']);
  await history(page, 'undo');
  await expect.poll(() => boundaryMembers(page)).toEqual(['a', 'b']);

  // Contained by: clear it in Properties, then restore it from the same control.
  await canvas(page).locator('g.pc-obj[data-id="a"]').click();
  const parentSelect = page.getByTestId('prop-contained-by');
  await expect(parentSelect).toHaveValue(/o\d+/);
  const parent = await parentSelect.inputValue();
  await parentSelect.selectOption('');
  await expect.poll(() => boundaryMembers(page)).toEqual(['b']);
  await parentSelect.selectOption(parent);
  await expect.poll(() => boundaryMembers(page)).toEqual(['a', 'b']);

  // The boundary itself can drop a direct member. Its inside carries no painted
  // fill, so it is selected by clicking a world point in its empty area — the
  // way a person does — rather than through a locator.
  const boundary = canvas(page).locator(`g.pc-obj[data-id="${parent}"]`);
  await page.mouse.click((await canvasPoint(page, 60, 180)).x, (await canvasPoint(page, 60, 180)).y);
  await expect(boundary).toHaveClass(/pc-selected/);
  await page.getByTestId('prop-member-remove-a').click();
  await expect.poll(() => boundaryMembers(page)).toEqual(['b']);
  await history(page, 'undo');
  await expect.poll(() => boundaryMembers(page)).toEqual(['a', 'b']);

  // All four ordering commands through the context menu's Arrange group: each
  // moves the block, each is one undo step, and redo puts it back. The context
  // menu is re-opened per command because choosing an item dismisses it.
  const base = ['o1', 'a', 'b', 'far'];
  expect(await paintOrder(page)).toEqual(base);
  const menu = page.getByTestId('context-menu');
  const arrange = async (label: string): Promise<void> => {
    // Select first: a right-click opens the menu for the current selection, so a
    // menu opened over an unselected object would order whatever was selected.
    await canvas(page).locator('g.pc-obj[data-id="a"]').click();
    await canvas(page).locator('g.pc-obj[data-id="a"]').click({ button: 'right' });
    await expect(menu).toBeVisible();
    await page.getByTestId('ctx-arrange').click();
    await menu.getByRole('menuitem', { name: label, exact: true }).click();
  };
  const steps: Array<{ label: string; after: string[] }> = [
    { label: 'Bring to front', after: ['o1', 'b', 'far', 'a'] },
    { label: 'Bring forward', after: ['o1', 'b', 'a', 'far'] },
    { label: 'Send backward', after: ['a', 'o1', 'b', 'far'] },
    { label: 'Send to back', after: ['a', 'o1', 'b', 'far'] },
  ];
  for (const step of steps) {
    await arrange(step.label);
    await expect.poll(() => paintOrder(page), { timeout: 15_000 }).toEqual(step.after);
    await history(page, 'undo');
    await expect.poll(() => paintOrder(page), { timeout: 15_000 }).toEqual(base);
    await history(page, 'redo');
    await expect.poll(() => paintOrder(page), { timeout: 15_000 }).toEqual(step.after);
    await history(page, 'undo');
    await expect.poll(() => paintOrder(page), { timeout: 15_000 }).toEqual(base);
  }

  // The same four commands are reachable from Properties — the keyboard path.
  await page.keyboard.press('Escape');
  await canvas(page).locator('g.pc-obj[data-id="b"]').click();
  await expect(page.getByTestId('prop-order-front')).toBeEnabled();
  await page.getByTestId('prop-order-front').click();
  await expect.poll(() => paintOrder(page).then((o) => o.at(-1))).toBe('b');
  await history(page, 'undo');
  await expect.poll(() => paintOrder(page).then((o) => o.at(-1))).toBe('far');
  await capture(page, 'goal12-scenario4-containers');
});

// -- scenario 5 -----------------------------------------------------------------

const EMPHASIS_DOC = `pcd 1.0

person shopper "Shopper"
system shop "Webshop"
system erp "ERP"

shopper -requests-> shop as L1 {
  style {
    sparks 4
  }
}
shop -replies-> shopper as L2
shop <-> erp as L3
erp -alerts-> shop as L5 {
  style {
    speed 2
  }
}
shopper -browses-> erp as L4

flow "Sync" as sync {
  process shop
  L1 : "browse"
}

layout saved
position shopper (60, 90)
position shop (340, 90)
position erp (620, 90)
`;

test('scenario 5: one selection emphasises every incident connector, with reduced motion and playback kept separate', async ({ page }) => {
  test.setTimeout(120_000);
  await openEditor(page);
  await openWorkspacePanels(page, ['code', 'flows', 'props']);
  await seedCode(page, EMPHASIS_DOC);
  await choosePanelMenu(page, 'code', 'close-code');
  await expect(canvas(page).locator('g.pc-link')).toHaveCount(5);
  const emphasis = canvas(page).locator('.pc-emph-link');
  await expect(emphasis).toHaveCount(0);

  // Selecting the object that is wired in every direction animates them all at
  // once: two parallel connectors out and back, one bidirectional, one incoming,
  // and one unrelated connector left alone.
  await canvas(page).locator('g.pc-obj[data-id="shop"]').click();
  await expect(emphasis).toHaveCount(4);
  expect(await emphasis.evaluateAll((els) => els.map((e) => e.getAttribute('data-link')))).toEqual([
    'L1', 'L2', 'L3', 'L5',
  ]);
  await expect(canvas(page).locator('.pc-emph-link[data-link="L4"]')).toHaveCount(0);

  // Each keeps its own settings: L1 has four sparks, the others one each, and
  // L5's doubled speed travels in less time than L2 — no shared step override.
  await expect(canvas(page).locator('.pc-emph-link[data-link="L1"] [data-role="spark"]')).toHaveCount(4);
  await expect(canvas(page).locator('.pc-emph-link[data-link="L5"] [data-role="spark"]')).toHaveCount(1);
  const durationOf = (link: string): Promise<number> =>
    canvas(page).evaluate((svg, id) => {
      const spark = svg.querySelector(`.pc-emph-link[data-link="${id}"] [data-role="spark"]`);
      const effect = (spark as Element | null)?.getAnimations()[0]?.effect as KeyframeEffect | null;
      return Number(effect?.getTiming().duration ?? 0);
    }, link);
  expect(await durationOf('L5')).toBeLessThan(await durationOf('L2'));
  // All of them are travelling in the same instant, with no Play pressed.
  await expect
    .poll(async () =>
      emphasis.evaluateAll((els) =>
        els.filter((el) => (el.querySelector('[data-role="spark"]') as Element | null)?.getAnimations()
          .some((a) => a.playState === 'running') === true).length,
      ),
    )
    .toBe(4);
  await expect(page.getByTestId('playbar')).toHaveCount(0);
  await capture(page, 'goal12-scenario5-emphasis');

  // Reduced motion, switched live while selected: static tokens, no travel.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(canvas(page).locator('.pc-emph-link .pc-token-static')).toHaveCount(4);
  await expect(canvas(page).locator('.pc-emph-link [data-role="spark"]')).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(canvas(page).locator('.pc-emph-link [data-role="spark"]')).toHaveCount(7);

  // Playback takes the connectors and hands them back: emphasis is not lost, and
  // it does not interfere with the beat while the beat runs.
  await page.getByTestId('flow-row-sync').click();
  await page.getByTestId('step-play-1').click();
  await expect(page.getByTestId('playbar')).toBeVisible();
  await expect(emphasis).toHaveCount(0);
  await page.getByTestId('pb-exit').click();
  await expect(page.getByTestId('playbar')).toHaveCount(0);
  await expect(emphasis).toHaveCount(4);

  // Clearing the selection cleans up every container and the layer with them.
  await canvas(page).click({ position: { x: 5, y: 5 } });
  await expect(emphasis).toHaveCount(0);
  await expect(canvas(page).locator('.pc-anim-layer')).toHaveCount(0);
});

// -- scenario 6 -----------------------------------------------------------------

test('scenario 6: the critical flow survives a reload offline in browser storage', async ({ page }) => {
  test.setTimeout(120_000);
  await openEditor(page);
  await openWorkspacePanels(page, ['code', 'props']);
  await seedCode(page, TWO_OBJECTS);
  await expect(canvas(page).locator('g.pc-obj')).toHaveCount(2);

  // Wait for the shell to be installed, then cut the network for the reload: an
  // offline-only app has to boot its own workspace, not fetch one.
  await expect.poll(async () =>
    page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state ?? ''),
  { timeout: 20_000 }).toBe('activated');
  // One online reload so the page is served *by* the worker, then cut the
  // network: the next reload has no origin to fall back to.
  await reloadEditor(page);
  await openWorkspacePanels(page, ['code']);
  await page.context().setOffline(true);
  await page.reload();
  await expect(home(page)).toBeVisible({ timeout: 30_000 });
  await card(page, 'untitled.pcd').click();
  await expect(canvas(page)).toBeVisible();
  await openWorkspacePanels(page, ['code']);

  // The drawing is there, the editor edits it, and the edit survives a reload
  // with the network still cut.
  await canvas(page).locator('g.pc-obj[data-id="shop"]').click();
  await expect(page.getByTestId('prop-name')).toBeVisible();
  await page.getByTestId('prop-name').fill('Webshop offline');
  await expect(editor(page)).toContainText('Webshop offline');
  await reloadEditor(page);
  await openWorkspacePanels(page, ['code']);
  await expect(editor(page)).toContainText('Webshop offline');
  await capture(page, 'goal12-scenario6-offline');
});

test('scenario 6: the same flow against the explicit local-server workspace', async ({ page }) => {
  test.setTimeout(120_000);
  const server = await startLocalWorkspaceServer(1);
  try {
    await page.goto(server.url);
    await home(page).waitFor();
    await card(page, 'untitled.pcd').click();
    await expect(canvas(page)).toBeVisible();
    await openWorkspacePanels(page, ['code']);
    await seedCode(page, TWO_OBJECTS);

    // The edit is a real file on disk, and a reload reads it back from there.
    await expect
      .poll(() => readFileSync(`${server.directory}/untitled.pcd`, 'utf8'))
      .toContain('Back office');
    await reloadEditor(page);
    await openWorkspacePanels(page, ['code']);
    await expect(editor(page)).toContainText('Back office');
    await expect(canvas(page).locator('g.pc-obj')).toHaveCount(2);
  } finally {
    await server.stop();
  }
});
