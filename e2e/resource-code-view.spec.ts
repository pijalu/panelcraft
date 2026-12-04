// SPDX-License-Identifier: GPL-3.0-only
// Resource folding and structure-only copy (Goal 8, FILE-FORMAT §3.1).
//
// These scenarios use the real thing: the real Chromium clipboard (read back
// through `navigator.clipboard.readText` after granting the permission), the real
// fold placeholder in the built bundle, and the real printer for the expected
// text. Nothing here compares against a hand-written copy of the output — the
// expectation is the shared printer's own result, so a change to the canonical
// form cannot silently pass.
//
//   * folding hides the payload and says what it hides, in both themes;
//   * unfolding and normal Copy keep the exact bytes — a folded payload is a
//     decoration, never a document edit;
//   * the structure copy is the printed document without its resources, with the
//     object icon references still there;
//   * availability and a refused clipboard are reported in words.
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { parsePDL } from '../web/src/engine/format/parser';
import { printDoc } from '../web/src/engine/format/printer';
import { printStructure } from '../web/src/engine/format/structureCopy';
import { resourceSpans } from '../web/src/engine/format/resourceSpans';
import { capture } from './lib/screenshots';
import { openEditor } from './lib/startup';
import { openWorkspacePanels } from './lib/panels';
import { seedCode } from './lib/seed';

// Single-quoted attributes: the payload is a PDL string, so a double quote inside
// it would need escaping and the fixture would stop being what a reader writes.
const SVG_SOURCE =
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><path d='M4 4h16v16H4z'/></svg>";
const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/gH/rKkHAAAAAElFTkSuQmCC';

/** Two resources, one of each payload form, each referenced by an object. */
const DOC = `pcd 1.0

system shop "Webshop" {
  icon brand
}

system back "Back office" {
  icon shot
}

shop -> back as L1

icon brand {
  label "Company mark"
  media "image/svg+xml"
  text "${SVG_SOURCE}"
}

icon shot {
  media "image/png"
  data "${PNG_B64}"
}
`;

/** The document as the machine holds it after the seed settles: canonical. */
const canonical = (text: string): string => {
  const { doc } = parsePDL(text);
  if (doc === null) throw new Error('fixture must parse');
  return printDoc(doc);
};

/** Structure copy the action should produce for `DOC`. */
const EXPECTED_STRUCTURE = ((): string => {
  const { doc } = parsePDL(DOC);
  if (doc === null) throw new Error('fixture must parse');
  return printStructure(doc);
})();

/** Media types and sizes the folded lines must report. */
const SUMMARIES = resourceSpans(canonical(DOC)).map((span) => ({
  id: span.id,
  media: span.media,
  bytes: span.bytes,
}));

const editor = (page: Page) => page.locator('.cm-content');
const folds = (page: Page) => page.locator('.pc-resource-fold');
const copyButton = (page: Page) => page.getByTestId('copy-structure');
const note = (page: Page) => page.getByTestId('copy-structure-note');

/** Read the platform clipboard back through the API the app writes to. */
const readClipboard = (page: Page): Promise<string> =>
  page.evaluate(() => navigator.clipboard.readText());

async function seed(page: Page): Promise<void> {
  await openEditor(page);
  await openWorkspacePanels(page, ['code', 'props']);
  await expect(editor(page)).toContainText('pcd 1.0');
  // Verification by text would have to unfold the payloads, and this file is
  // about them staying folded — the two folds and their summaries are the proof
  // the document arrived, and every test below reads the payloads back itself.
  await seedCode(page, DOC, { verify: false });
  await expect(folds(page)).toHaveCount(2);
}

test.describe('folded resources', () => {
  test('payloads start folded behind a media/size summary', async ({ page }) => {
    await seed(page);
    const texts = await folds(page).allInnerTexts();
    expect(texts).toEqual(SUMMARIES.map((s) => expect.stringContaining(s.media!)));
    // the numbers in the summary are the payload's real size, not a placeholder
    for (const [i, summary] of SUMMARIES.entries()) {
      const bytes = summary.bytes!;
      const size = bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KiB`;
      expect(texts[i]).toContain(size);
    }
    await expect(editor(page)).not.toContainText(PNG_B64);
    await expect(editor(page)).not.toContainText('M4 4h16v16H4z');
  });

  test('unfolding reveals the exact source, byte for byte', async ({ page }) => {
    await seed(page);
    await folds(page).nth(1).click();
    // the raster payload is on screen, character for character
    const shown = await editor(page).innerText();
    expect(shown).toContain(`data "${PNG_B64}"`);
    await expect(folds(page)).toHaveCount(1);
  });

  test('normal Copy keeps the payloads a reader cannot see', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await seed(page);
    // Select all: the selection spans both folded payloads.
    await editor(page).click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('ControlOrMeta+c');
    const copied = await readClipboard(page);
    expect(copied).toContain(PNG_B64); // the raster payload
    expect(copied).toContain('M4 4h16v16H4z'); // the SVG source
    expect(copied).toContain('media "image/svg+xml"');
  });

  test('Format keeps the payloads and the folds', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await seed(page);
    await page.getByTestId('format-code').click();
    await expect(folds(page)).toHaveCount(2);
    await expect(editor(page)).not.toContainText(PNG_B64); // still folded on screen
    // …and still in the document, which Copy is the honest way to read back.
    await editor(page).click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('ControlOrMeta+c');
    const copied = await readClipboard(page);
    expect(copied).toContain(PNG_B64);
    expect(copied).toContain('M4 4h16v16H4z');
  });

  test('folding survives an edit and a canvas reveal', async ({ page }) => {
    await seed(page);
    // a canvas edit arrives as a machine write; the folds stay where they were
    await page.getByTestId('canvas').locator('g.pc-obj[data-id="shop"]').click();
    await expect(page.getByTestId('prop-name')).toBeVisible();
    await page.getByTestId('prop-name').fill('Webshop 2');
    await expect(editor(page)).toContainText('Webshop 2');
    await expect(folds(page)).toHaveCount(2);
    await expect(editor(page)).not.toContainText(PNG_B64);
    // selecting an object highlights its statement without unfolding resources
    await page.getByTestId('canvas').locator('g.pc-obj[data-id="back"]').click();
    await expect(folds(page)).toHaveCount(2);
  });

  test('typing inside an unfolded resource is undoable and leaves the folds alone', async ({ page }) => {
    await seed(page);
    // Type on the label line of the drawing resource: a real edit inside a body
    // that starts folded.
    await folds(page).first().click();
    const labelLine = page.locator('.cm-line').filter({ hasText: 'Company mark' });
    await labelLine.click();
    // End of the line is past the closing quote; step inside the string first.
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.type(' Ltd');
    await expect(editor(page)).toContainText('Company mark Ltd');
    // The caret history still points at that text: undo takes the words back.
    await page.keyboard.press('ControlOrMeta+z');
    await expect(editor(page)).not.toContainText('Company mark Ltd');
    await expect(editor(page)).toContainText('Company mark');
    // One body is open because the reader opened it; the raster stays folded.
    await expect(folds(page)).toHaveCount(1);
    await expect(editor(page)).not.toContainText(PNG_B64);
  });

  test('a search finds a payload match and opens the fold that hid it', async ({ page }) => {
    await seed(page);
    await expect(folds(page)).toHaveCount(2);
    // Click the header line: clicking into the middle of the document would land
    // inside a folded payload and open it, which is a different behaviour.
    await page.locator('.cm-line').first().click();
    await expect(folds(page)).toHaveCount(2);
    // Search the code view for text that only exists inside the folded raster.
    await page.keyboard.press('ControlOrMeta+f');
    const field = page.locator('.cm-search input[name="search"]');
    await field.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type(PNG_B64.slice(8, 24));
    // Typing alone must reveal the match: a search that reports nothing while
    // the text sits in the document would be a lie told by the fold.
    await expect(folds(page)).toHaveCount(1);
    await expect(editor(page)).toContainText(PNG_B64.slice(8, 24));
    await expect(page.locator('.cm-searchMatch')).toHaveCount(1);
    await page.keyboard.press('Escape');
    // The bytes were never touched while the fold was open.
    await expect(editor(page)).toContainText(PNG_B64.slice(8, 24));
  });

  test('a diagnostic inside a folded payload still points at its real line', async ({ page }) => {
    await openEditor(page);
    await openWorkspacePanels(page, ['code']);
    await expect(editor(page)).toContainText('pcd 1.0');
    // The data line is not canonical Base64: the parser reports it, although the
    // line is hidden behind the summary.
    const broken = DOC.replace(PNG_B64, `${PNG_B64.slice(0, 20)}=`);
    await seedCode(page, broken, { sync: 'error' });
    await expect(page.getByTestId('problem-item').first()).toContainText('E');
    const line = Number((await page.getByTestId('problem-item').first().locator('.problem-loc').innerText()).split(':')[0]);
    const payloadLine = canonical(DOC).split('\n').findIndex((l) => l.includes('data "')) + 1;
    expect(line).toBe(payloadLine);
  });
});

test.describe('copy structure without resources', () => {
  test('copies the printed document without the resource section', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await seed(page);
    await copyButton(page).click();
    await expect(note(page)).toContainText('Copied the structure without its resources');
    expect(await readClipboard(page)).toBe(EXPECTED_STRUCTURE);
    // the object references stay, the payloads and the media lines do not
    const copied = await readClipboard(page);
    expect(copied).toContain('icon brand');
    expect(copied).toContain('icon shot');
    expect(copied).not.toContain(PNG_B64);
    expect(copied).not.toContain('image/svg+xml');
  });

  test('the copy is a document the app parses back, not a fragment', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await seed(page);
    await copyButton(page).click();
    await expect(note(page)).toContainText('Copied');
    const copied = await readClipboard(page);
    const again = parsePDL(copied);
    expect(again.doc).not.toBeNull();
    expect(again.doc?.icons).toEqual([]);
    expect(again.doc?.objects.map((o) => o.id)).toEqual(['shop', 'back']);
  });

  test('is disabled with a reason while the code has an error, and recovers', async ({ page }) => {
    await openEditor(page);
    await openWorkspacePanels(page, ['code']);
    await expect(editor(page)).toContainText('pcd 1.0');
    await seedCode(page, 'pcd 1.0\n\nsystem\n', { sync: 'error' });
    await expect(copyButton(page)).toBeDisabled();
    await expect(note(page)).toContainText('Fix it to copy the structure');
    // the same pane offers the action again once the code parses
    await seedCode(page, DOC);
    await expect(copyButton(page)).toBeEnabled();
    await expect(note(page)).toHaveCount(0);
  });

  test('reports a refused clipboard as a failure', async ({ page }) => {
    await seed(page);
    // A browser that refuses the write: the promise rejects, and the app must say so.
    await page.evaluate(() => {
      Object.defineProperty(navigator.clipboard, 'writeText', {
        configurable: true,
        value: () => Promise.reject(new Error('denied')),
      });
    });
    await copyButton(page).click();
    await expect(note(page)).toContainText('refused clipboard access');
    await expect(note(page)).not.toContainText('Copied the structure');
    await expect(note(page)).toHaveAttribute('role', 'alert');
  });

  test('folding does not change what the copy contains', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await seed(page);
    // Unfold both payloads, then copy: identical text either way.
    await folds(page).nth(1).click();
    await folds(page).nth(0).click();
    await expect(folds(page)).toHaveCount(0);
    await copyButton(page).click();
    await expect(note(page)).toContainText('Copied');
    expect(await readClipboard(page)).toBe(EXPECTED_STRUCTURE);
  });
});

for (const theme of ['light', 'dark'] as const) {
  test(`folded resources read as a summary and pass axe (${theme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await seed(page);
    const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    const violations = result.violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(' ')}`));
    expect(violations, violations.join('\n')).toEqual([]);
    await capture(page, `resource-code-view-${theme}`);
  });
}
