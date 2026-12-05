// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// F-11 properties panel: collapsible sections (persisted state) and the
// controls that were missing — custom key-value properties, style overrides
// and the link direction toggle. Every control must call the controller patch
// with exactly the field it edits.

import { describe, expect, it, afterEach } from 'vitest';
import { render, fireEvent, cleanup, screen } from '@testing-library/preact';
import { PropertiesPanel, type HierarchyProps } from './PropertiesPanel';
import type { CanvasController, DiagramObject } from './CanvasController';

afterEach(cleanup);

const section = (id: string): HTMLElement | null => document.querySelector(`[data-testid="section-${id}"]`);
const hierarchy = (): HierarchyProps => ({
  target: null,
  onOpen: () => {},
  onRemove: () => {},
  onCreate: () => {},
  hasSource: false,
  onOpenSource: () => {},
});

const obj = (over: Partial<DiagramObject> = {}): DiagramObject => ({
  id: 'api',
  kind: 'system',
  x: 0,
  y: 0,
  w: 160,
  h: 60,
  name: 'API',
  ...over,
});

interface Patch {
  id: string;
  patch: Record<string, unknown>;
}

function mountObject(over: Partial<DiagramObject> = {}, sections: Record<string, boolean> = {}, h?: HierarchyProps) {
  const patches: Patch[] = [];
  const toggles: string[] = [];
  const onChange = ((id: string, patch: Record<string, unknown>) => {
    patches.push({ id, patch });
  }) as CanvasController['updateObject'];
  render(
    <PropertiesPanel
      obj={obj(over)}
      link={null}
      onChangeObject={onChange}
      onChangeLink={() => {}}
      sections={sections}
      onToggleSection={(s) => toggles.push(s)}
      {...(h === undefined ? {} : { hierarchy: h })}
    />,
  );
  return { patches, toggles };
}

describe('sections (F-11)', () => {
  it('renders every section with its persisted expanded state', () => {
    mountObject({}, { advanced: true, metadata: false }, hierarchy());
    for (const id of ['identity', 'style', 'metadata', 'hierarchy', 'advanced']) {
      expect(section(id)).not.toBeNull();
    }
    expect(screen.getByTestId('section-toggle-identity').getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('section-toggle-metadata').getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByTestId('section-toggle-advanced').getAttribute('aria-expanded')).toBe('true');
  });

  it('orders Identity → Style → Metadata → Decomposition → Advanced and puts Icon in Identity', () => {
    mountObject({}, {}, hierarchy());
    const ids = Array.from(document.querySelectorAll('section.prop-section'))
      .map((el) => (el as HTMLElement).dataset.testid?.replace('section-', ''));
    expect(ids).toEqual(['identity', 'style', 'metadata', 'hierarchy', 'advanced']);
    expect(section('identity')?.querySelector('[data-testid="prop-style-icon"]')).not.toBeNull();
    expect(section('style')?.querySelector('[data-testid="prop-style-icon"]')).toBeNull();
  });

  it('keeps a collapsed section body out of the DOM (and reports the toggle)', () => {
    const { toggles } = mountObject({}, { metadata: false });
    expect(screen.queryByTestId('prop-description')).toBeNull();
    fireEvent.click(screen.getByTestId('section-toggle-metadata'));
    expect(toggles).toEqual(['metadata']);
  });
});

describe('object controls (F-11)', () => {
  it('name, description, technology and tags patch the object', () => {
    const { patches } = mountObject({}, { advanced: false });
    fireEvent.input(screen.getByTestId('prop-name'), { target: { value: 'Gateway' } });
    fireEvent.input(screen.getByTestId('prop-description'), { target: { value: 'edge' } });
    fireEvent.input(screen.getByTestId('prop-technology'), { target: { value: 'Go' } });
    fireEvent.input(screen.getByTestId('prop-tags'), { target: { value: 'core, pci' } });
    expect(patches.map((p) => p.patch)).toEqual([
      { name: 'Gateway' },
      { description: 'edge' },
      { technology: 'Go' },
      { tags: ['core', 'pci'] },
    ]);
  });

  it('custom properties can be added, edited and removed', () => {
    const { patches } = mountObject({ properties: [{ key: 'owner', value: 'core' }] });
    fireEvent.input(screen.getByTestId('prop-prop-value-0'), { target: { value: 'platform' } });
    fireEvent.click(screen.getByTestId('prop-prop-add'));
    fireEvent.click(screen.getByTestId('prop-prop-del-0'));
    expect(patches[0]?.patch).toEqual({ properties: [{ key: 'owner', value: 'platform' }] });
    expect(patches[1]?.patch).toEqual({
      properties: [{ key: 'owner', value: 'core' }, { key: 'key2', value: '' }],
    });
    expect(patches[2]?.patch).toEqual({ properties: [] });
  });

  it('style overrides patch fill/stroke/text individually', () => {
    const { patches } = mountObject({ style: { fill: '#111111' } });
    fireEvent.input(screen.getByTestId('prop-style-stroke'), { target: { value: '#ff0000' } });
    expect(patches[0]?.patch).toEqual({ style: { fill: '#111111', stroke: '#ff0000' } });
  });

  it('writes the icon from the single picker to the object', () => {
    const { patches } = mountObject({ style: { fill: '#111111' } });
    fireEvent.click(screen.getByTestId('prop-style-icon'));
    fireEvent.click(screen.getByTestId('icon-option-cloud'));
    expect(patches[0]?.patch).toEqual({ icon: 'cloud' });
  });

  it('clears a stale style override in one patch when picking no icon', () => {
    const { patches } = mountObject({ icon: 'db', style: { icon: 'cloud' } });
    // the trigger shows the icon that is actually drawn (the override)
    expect(screen.getByTestId('prop-style-icon').textContent).toContain('cloud');
    fireEvent.click(screen.getByTestId('prop-style-icon'));
    fireEvent.click(screen.getByTestId('icon-option-none'));
    expect(patches[0]?.patch).toEqual({ style: { icon: undefined }, icon: undefined });
  });

  it('shows the object icon in the trigger even without a style override', () => {
    mountObject({ icon: 'db' });
    expect(screen.getByTestId('prop-style-icon').textContent).toContain('db');
  });

  it('patches integer stacking and restores Auto without inventing a value', () => {
    const { patches } = mountObject({ z: -2 });
    const input = screen.getByTestId('prop-z') as HTMLInputElement;
    // Preact drives the controlled property; the attribute stays empty.
    expect(input.value).toBe('-2');
    expect(input.getAttribute('placeholder')).toBe('Auto');
    expect(input.step).toBe('1');
    fireEvent.input(input, { target: { value: '3' } });
    fireEvent.input(input, { target: { value: '' } });
    fireEvent.input(input, { target: { value: '1.5' } });
    expect(patches.map((p) => p.patch)).toEqual([{ z: 3 }, { z: undefined }]);
  });

  it('the dashed checkbox still patches the object', () => {
    const { patches } = mountObject();
    fireEvent.click(screen.getByTestId('prop-dashed'));
    expect(patches[0]?.patch).toEqual({ dashed: true });
  });
});

describe('link controls (F-11/F-12)', () => {
  it('bidir and the arrow model patch the link', () => {
    const patches: Record<string, unknown>[] = [];
    render(
      <PropertiesPanel
        obj={null}
        link={{ id: 'L1', from: 'a', to: 'b' }}
        onChangeObject={() => {}}
        onChangeLink={((_id: string, patch: Record<string, unknown>) => {
          patches.push(patch);
        }) as CanvasController['updateLink']}
      />,
    );
    expect(screen.queryByTestId('link-dashed')).toBeNull();
    expect(screen.getByTestId('link-line-dashed')).toBeTruthy();
    fireEvent.click(screen.getByTestId('link-bidir'));
    fireEvent.click(screen.getByTestId('link-allow-overlap'));
    fireEvent.click(screen.getByTestId('link-head-diamond'));
    fireEvent.click(screen.getByTestId('link-line-dotted'));
    fireEvent.click(screen.getByTestId('link-width-preset-3'));
    fireEvent.click(screen.getByTestId('link-route-curved'));
    fireEvent.click(screen.getByTestId('link-route-orthogonal'));
    fireEvent.input(screen.getByTestId('link-sparks'), { target: { value: '4' } });
    fireEvent.input(screen.getByTestId('link-speed'), { target: { value: '2' } });
    fireEvent.input(screen.getByTestId('link-sparks'), { target: { value: '9' } });
    fireEvent.input(screen.getByTestId('link-speed'), { target: { value: '0' } });
    fireEvent.input(screen.getByTestId('link-sparks'), { target: { value: '1' } });
    fireEvent.input(screen.getByTestId('link-speed'), { target: { value: '1' } });
    expect(patches[0]).toEqual({ bidir: true });
    expect(patches[1]).toEqual({ allowOverlap: true });
    expect(patches[2]).toEqual({ head: 'diamond' });
    expect(patches[3]).toEqual({ line: 'dotted' });
    expect(patches[4]).toEqual({ width: 3 });
    expect(patches[5]).toEqual({ route: 'curved' });
    expect(patches[6]).toEqual({ route: undefined });
    // FLOW-02: bounded values are written, out-of-range input is ignored,
    // and a value equal to the default clears the field.
    expect(patches[7]).toEqual({ sparks: 4 });
    expect(patches[8]).toEqual({ speed: 2 });
    expect(patches[9]).toEqual({ sparks: undefined });
    expect(patches[10]).toEqual({ speed: undefined });
  });
});

describe('container section (IR v16)', () => {
  const container = (
    over: Partial<Parameters<typeof PropertiesPanel>[0]['container'] & object> = {},
    objOver: Partial<DiagramObject> = {},
  ) => {
    const calls: string[] = [];
    const value = {
      parent: null as string | null,
      candidates: [
        { id: 'g1', name: 'Outer', eligible: true },
        { id: 'g2', name: 'Inner', eligible: false, reason: 'cycle' as const },
      ],
      members: [] as { id: string; name: string }[],
      onSetParent: (id: string, groupId: string | null) => calls.push(`parent:${id}:${groupId ?? 'none'}`),
      onRemoveMember: (id: string) => calls.push(`remove:${id}`),
      onOrder: (command: string) => calls.push(`order:${command}`),
      canOrder: (command: string) => command !== 'forward',
      ...over,
    };
    render(
      <PropertiesPanel
        obj={obj(objOver)}
        link={null}
        onChangeObject={() => {}}
        onChangeLink={() => {}}
        container={value as Parameters<typeof PropertiesPanel>[0]['container']}
      />,
    );
    return { calls, value };
  };

  it('offers Contained by with None and every group, explaining the unavailable ones', () => {
    container();
    const select = screen.getByTestId('prop-contained-by') as HTMLSelectElement;
    expect(select.value).toBe('');
    const options = [...select.options].map((o) => ({
      value: o.value,
      disabled: o.disabled,
      text: o.textContent ?? '',
      title: o.title,
    }));
    expect(options[0]).toMatchObject({ value: '', disabled: false });
    expect(options[1]).toMatchObject({ value: 'g1', disabled: false });
    // An invalid descendant is still listed, disabled, with the accessible reason.
    expect(options[2]?.disabled).toBe(true);
    expect(options[2]?.text).toContain('circular');
    expect(options[2]?.title).toContain('circular');
  });

  it('commits a chosen group and a removal through one controller call each', () => {
    const { calls } = container();
    fireEvent.change(screen.getByTestId('prop-contained-by'), { target: { value: 'g1' } });
    fireEvent.change(screen.getByTestId('prop-contained-by'), { target: { value: '' } });
    expect(calls).toEqual(['parent:api:g1', 'parent:api:none']);
  });

  it('lists the direct members of a boundary and removes one', () => {
    const { calls } = container({ members: [{ id: 'api', name: 'API' }] }, { kind: 'group', name: 'Tier' });
    expect(screen.getByTestId('prop-member-api').textContent).toContain('API');
    fireEvent.click(screen.getByTestId('prop-member-remove-api'));
    expect(calls).toEqual(['remove:api']);
  });

  it('shows the four ordering commands, disabled when there is no neighbour', () => {
    const { calls } = container();
    expect((screen.getByTestId('prop-order-forward') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('prop-order-front') as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId('prop-order-front'));
    fireEvent.click(screen.getByTestId('prop-order-backward'));
    expect(calls).toEqual(['order:front', 'order:backward']);
  });

  it('hides the member list for a non-boundary object', () => {
    container();
    expect(screen.queryByTestId('prop-members')).toBeNull();
  });
});

describe('decomposition section (bugs.md item 3)', () => {
  it('offers "New sub-diagram" on an element that owns none', () => {
    let created = 0;
    mountObject({}, { hierarchy: true }, {
      ...hierarchy(),
      onCreate: () => { created += 1; },
    });
    expect(screen.getByTestId('prop-drill-empty').textContent).toBe('No subordinate diagram yet');
    fireEvent.click(screen.getByTestId('prop-drill-create'));
    expect(created).toBe(1);
    // Nothing to open or remove until the drawing exists.
    expect(screen.queryByTestId('prop-open-child')).toBeNull();
    expect(screen.queryByTestId('prop-drill-clear')).toBeNull();
  });

  it('replaces the empty state with the relation it created', () => {
    let opened = 0;
    mountObject({}, { hierarchy: true }, {
      ...hierarchy(),
      target: { path: 'api.pcd', raw: 'api.pcd', label: 'API' },
      onOpen: () => { opened += 1; },
    });
    // One drawing per element: the create action is gone once there is one.
    expect(screen.queryByTestId('prop-drill-create')).toBeNull();
    expect(screen.queryByTestId('prop-drill-empty')).toBeNull();
    fireEvent.click(screen.getByTestId('prop-open-child'));
    expect(opened).toBe(1);
  });
});
