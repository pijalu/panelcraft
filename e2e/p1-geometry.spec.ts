// SPDX-License-Identifier: GPL-3.0-only
// F-14 geometry persistence (review §3.4 item 9): a drag commits positions to
// the active view (debounced), opening/switching never re-positions, and only
// Auto-layout / Reset layout reorganise — both undoable.
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { capture } from './lib/screenshots';
import { openEditor, reloadEditor } from './lib/startup';
import { openAppGroup, openFilesView, openWorkspacePanels, returnToEditor } from './lib/panels';
import { seedCode } from './lib/seed';
import { opfsWorkspaceText } from './lib/storage';

const DOC = `pcd 1.0

system a "A"
system b "B"
system c "C"

a -> b
b -> c
`;

async function seedDoc(page: Page, text: string): Promise<void> {
  await openWorkspacePanels(page);
  const editor = page.locator('.cm-content');
  // Wait for workspace hydration before selecting; its first write otherwise
  // can reset the selection and leave the initial PDL header in the buffer.
  await expect(editor).toContainText('pcd 1.0');
  await seedCode(page, text);
}

/** The stored `position <id> (x, y)` line, or an empty string when the file has none. */
function positionOf(text: string, id: string): string {
  return new RegExp(`position ${id} \\([^)]*\\)`).exec(text)?.[0] ?? '';
}

async function transforms(page: Page): Promise<Record<string, string>> {
  const canvas = page.getByTestId('canvas');
  const out: Record<string, string> = {};
  const objs = canvas.locator('g.pc-obj');
  const n = await objs.count();
  for (let i = 0; i < n; i++) {
    const g = objs.nth(i);
    const id = (await g.getAttribute('data-id'))!;
    out[id] = (await g.getAttribute('transform'))!;
  }
  return out;
}

async function dragObject(page: Page, id: string, dx: number, dy: number): Promise<void> {
  const canvas = page.getByTestId('canvas');
  const obj = canvas.locator(`g.pc-obj[data-id="${id}"]`);
  const b = (await obj.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy, { steps: 8 });
  await page.mouse.up();
}

test('F-14: dragging commits positions; a reload reproduces them exactly', async ({ page }) => {
  await openEditor(page);
  await seedDoc(page, DOC);
  const canvas = page.getByTestId('canvas');
  await expect(canvas.locator('g.pc-obj')).toHaveCount(3);

  await dragObject(page, 'a', 40, 24);
  await dragObject(page, 'b', -32, 40);
  await expect.poll(() => opfsWorkspaceText(page, 'untitled.pcd')).toContain('position b (');
  const settled = positionOf(await opfsWorkspaceText(page, 'untitled.pcd'), 'c');
  await dragObject(page, 'c', 56, -16);

  // The commit is debounced, so the wait has to name the *last* gesture: it used
  // to wait for `position a (`, which the first drag had already written, so the
  // reload raced the third drag's pending write and lost it (the object came back
  // at its old place on the next load, one test out of many).
  //
  // Naming the object is not enough either: every drag persists the whole layout,
  // so a `position c (` line was already stored — with c where the layout had put
  // it — before c itself moved, and a poll for the object alone passes on that
  // line. The wait names the coordinate c had before its own drag and requires it
  // to change.
  //
  // The code view showing the line proves the buffer has it, not that the store
  // does: on a slow machine the write is still in flight when the reload starts,
  // and a reload aborts it. So the wait is on the stored file — the very thing the
  // reload will read.
  await expect
    .poll(() => opfsWorkspaceText(page, 'untitled.pcd').then((text) => positionOf(text, 'c')))
    .not.toBe(settled);
  const moved = await transforms(page);

  await reloadEditor(page);
  await expect(canvas.locator('g.pc-obj')).toHaveCount(3);
  expect(await transforms(page)).toEqual(moved);

  // the file keeps the geometry (a second reload is stable too)
  await reloadEditor(page);
  await expect(canvas.locator('g.pc-obj')).toHaveCount(3);
  expect(await transforms(page)).toEqual(moved);
});

test('F-14: opening and switching files never re-positions', async ({ page }) => {
  await openEditor(page);
  await seedDoc(page, DOC);
  const canvas = page.getByTestId('canvas');
  await dragObject(page, 'a', 48, 32);
  await expect(page.locator('.cm-content')).toContainText('position a (');
  const before = await transforms(page);

  // Add a second file (a file action: home, Files view), then switch back and forth.
  await openFilesView(page);
  await page.getByTestId('tree-new-file').click();
  const input = page.getByTestId('tree-create-input');
  await input.fill('other.pcd');
  await input.press('Enter');
  await returnToEditor(page);
  await seedDoc(page, 'pcd 1.0\n\nsystem z "Z"\n');
  await expect(canvas.locator('g.pc-obj')).toHaveCount(1);
  await page.getByTestId('tab-untitled.pcd').click();
  await expect(canvas.locator('g.pc-obj')).toHaveCount(3);
  expect(await transforms(page)).toEqual(before);
});

test('Top-level layout positions survive a reload without a view session', async ({ page }) => {
  await openEditor(page);
  await seedDoc(page, `${DOC}layout saved\nposition a (40, 40)\nposition b (260, 40)\nposition c (480, 40)\n`);
  const canvas = page.getByTestId('canvas');
  await expect(canvas.locator('g.pc-obj')).toHaveCount(3);
  await expect(canvas.locator('g.pc-link')).toHaveCount(2);
  const before = await transforms(page);
  await reloadEditor(page);
  await expect(canvas.locator('g.pc-obj')).toHaveCount(3);
  expect(await transforms(page)).toEqual(before);
  await expect(page.locator('.cm-content')).toContainText('position a (40, 40)');

  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await capture(page, `layout-persistence-${theme}`);
    const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    expect(result.violations).toEqual([]);
  }
});

test('Reset diagram layout reorganises, undo restores and stays one command', async ({ page }) => {
  await openEditor(page);
  await seedDoc(page, DOC);
  const canvas = page.getByTestId('canvas');
  await dragObject(page, 'a', 48, 32);
  await expect(page.locator('.cm-content')).toContainText('position a (');
  const dragged = await transforms(page);

  await page.getByTestId('app-menu').click();
  await openAppGroup(page, 'menu-group-layout');
  await page.getByTestId('menu-reset-diagram-layout').click();
  await expect(page.getByTestId('sync-state')).toHaveAttribute('data-sync-state', 'clean', {
    timeout: 5000,
  });
  const laidOut = await transforms(page);
  expect(laidOut).not.toEqual(dragged);
  await expect(page.locator('.cm-content')).toContainText('position');

  await page.mouse.click(5, 300);
  await page.keyboard.press('Control+z');
  await expect
    .poll(async () => transforms(page), { timeout: 5000 })
    .toEqual(dragged);
  await expect(canvas.locator('g.pc-obj')).toHaveCount(3);
});
