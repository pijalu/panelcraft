// SPDX-License-Identifier: GPL-3.0-only
// Native caret browsing can put a blinking caret in read-only presentation text.
// The browser preference requires a persistent profile; an isolated context cannot
// reproduce it, and CodeMirror focus alone would test a different defect.
import { expect, test, chromium, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openFlowSteps, openWorkspacePanels } from './lib/panels';
import { openEditor } from './lib/startup';
import { capture } from './lib/screenshots';
import { seedCode } from './lib/seed';

const TRANSPARENT = 'rgba(0, 0, 0, 0)';
const DOC = `pcd 1.0

person ada "Ada"
system shop "Shop"

ada -> shop as L1

flow "Checkout" as main {
  intro "Start"
  L1 : "order" presentation {
    description {
      text "## Why"
      text "Does some other things"
      text "## How"
      text "Some other things"
    }
  }
  process shop presentation {
    description "Second step explanation"
  }
  conclusion "Done"
}
`;

async function expectNoPresentationCaret(page: Page, state: string): Promise<void> {
  const evidence = await page.evaluate(() => {
    const visible = (element: Element | null): boolean => element !== null && element.getClientRects().length > 0;
    const editable = (element: HTMLElement | null): boolean => element !== null &&
      (element.isContentEditable || element.tagName === 'INPUT' || element.tagName === 'TEXTAREA');
    const active = document.activeElement as HTMLElement | null;
    const selection = window.getSelection();
    const anchor = selection === null ? null : selection.anchorNode;
    let selected: Element | null = null;
    if (anchor instanceof Element) selected = anchor;
    else if (anchor !== null) selected = anchor.parentElement;
    return {
      active: active === null ? '<none>' : active.tagName,
      activeEditable: editable(active),
      activeVisible: visible(active),
      shellCaret: getComputedStyle(document.querySelector('[data-testid="app-shell"]')!).caretColor,
      selection: selected === null ? '<none>' : selected.tagName,
      selectionCaret: selected === null ? '<none>' : getComputedStyle(selected).caretColor,
      selectionVisible: visible(selected),
      selectionInPresentation: selected !== null && selected.closest('.app-shell.presenting') !== null,
    };
  });
  console.log('PRESENTATION_CARET', state, JSON.stringify(evidence));
  expect(evidence.activeEditable && evidence.activeVisible, `${state}: focused editable`).toBe(false);
  expect(evidence.shellCaret, `${state}: presentation caret color`).toBe(TRANSPARENT);
  if (evidence.selectionInPresentation && evidence.selectionVisible) {
    expect(evidence.selectionCaret, `${state}: caret color at the native selection`).toBe(TRANSPARENT);
  }
}

/** Put the native read-only caret exactly where the supplied capture showed it. */
async function selectExplanationStart(page: Page): Promise<void> {
  await page.locator('.present-explanation .pc-md > :first-child').click({ position: { x: 2, y: 8 } });
  await page.evaluate(() => {
    const title = document.querySelector('.present-explanation .pc-md > *')!.firstChild!;
    const range = document.createRange();
    range.setStart(title, 0);
    range.collapse(true);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  const selection = await page.evaluate(() => ({
    collapsed: window.getSelection()?.isCollapsed,
    anchor: window.getSelection()?.anchorNode?.parentElement?.tagName,
    offset: window.getSelection()?.anchorOffset,
  }));
  expect(selection).toEqual({ collapsed: true, anchor: 'H4', offset: 0 });
  await expectNoPresentationCaret(page, 'explanation-start');
}

test('native caret browsing stays invisible in presentation; controls and editing still work', async ({ baseURL, headless }) => {
  const profile = mkdtempSync(join(tmpdir(), 'panelcraft-caret-'));
  mkdirSync(join(profile, 'Default'), { recursive: true });
  writeFileSync(join(profile, 'Default', 'Preferences'), JSON.stringify({
    settings: { a11y: { caretbrowsing: { enabled: true, show_dialog: false } } },
  }));
  const context = await chromium.launchPersistentContext(profile, {
    baseURL,
    headless,
    viewport: { width: 1440, height: 900 },
    args: ['--enable-caret-browsing'],
  });
  try {
    const page = context.pages()[0]!;
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await openEditor(page);
    await openWorkspacePanels(page, ['code', 'flows']);
    await seedCode(page, DOC);
    await openFlowSteps(page);
    await page.getByTestId('flow-row-main').click();
    await page.getByTestId('flow-play-main').click();
    await page.getByTestId('pb-present').click();
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-presenting', 'true');
    await expect(page.getByTestId('step-explanation')).toBeVisible();

    // P must still pause even though the editor that seeded the document was hidden.
    await page.keyboard.press('p');
    await expect(page.getByTestId('present-dock')).toHaveAttribute('data-status', 'paused');
    await expectNoPresentationCaret(page, 'entry');
    await selectExplanationStart(page);

    // Two blink phases in each theme make the visual evidence a small filmstrip.
    await capture(page, 'presentation-caret-light-0', { golden: false });
    await page.waitForTimeout(600);
    await capture(page, 'presentation-caret-light-600', { golden: false });
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await capture(page, 'presentation-caret-dark-0', { golden: false });
    await page.waitForTimeout(600);
    await capture(page, 'presentation-caret-dark-600', { golden: false });

    const beforeClick = await page.getByTestId('present-counter').innerText();
    await page.getByTestId('present-advance').click({ position: { x: 40, y: 40 } });
    await expect(page.getByTestId('present-counter')).not.toHaveText(beforeClick);
    await expect(page.getByTestId('step-explanation')).toContainText('Second step explanation');
    await expectNoPresentationCaret(page, 'canvas-click');

    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('present-counter')).toHaveText(beforeClick);
    await expect(page.getByTestId('step-explanation')).toContainText('Why');
    await expectNoPresentationCaret(page, 'keyboard-navigation');
    await selectExplanationStart(page);

    // A focused transport button keeps Space: Previous must not become Next.
    await page.getByTestId('present-back').focus();
    await page.keyboard.press('Space');
    await expect(page.getByTestId('present-counter')).toHaveText('1 / 4');
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('present-counter')).toHaveText(beforeClick);
    await expectNoPresentationCaret(page, 'transport-keyboard');

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-presenting', 'false');
    const editor = page.locator('.cm-content');
    await expect(editor).toBeVisible();
    await editor.click();
    await expect(editor).toBeFocused();
    expect(await editor.evaluate((element) => getComputedStyle(element).caretColor)).not.toBe(TRANSPARENT);
    await editor.press('ControlOrMeta+End');
    await page.keyboard.insertText('\nsystem archive "Archive"\n');
    await expect(page.getByTestId('sync-state')).toHaveAttribute('data-sync-state', 'clean');
    await expect(editor).toContainText('system archive "Archive"');
  } finally {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  }
});
