// SPDX-License-Identifier: GPL-3.0-only
// @vitest-environment jsdom
// Regression for bugs.md "a flow cannot live inside a sub-diagram": a sub-diagram
// is addressed by its logical path everywhere a workspace path already worked —
// the player's text lookup, a `goto` step and the breadcrumb navigation — because
// an owner's step has to be able to reach the story written inside its child.
import { describe, expect, it } from 'vitest';
import { parsePDL } from '../engine/format/parser';
import { printDoc } from '../engine/format/printer';
import { addressText, childAt, flattenTree, ownerAt, rootDocOf } from './documentAddress';
import { embeddedTree } from '../workspace/documents';

const ROOT = `pcd 1.0
title "Shop"
system shop "Webshop"
container api "Checkout API" {
  drilldown embedded "api.pcd" {
    pcd 1.0
    title "Checkout API"
    system orders "Orders" {
      drilldown embedded "orders.pcd" {
        pcd 1.0
        title "Orders"
      }
    }
    flow "Child story" as child {
      intro "Inside"
    }
  }
}
datastore db "Orders DB"
shop -> api
`;

const doc = () => parsePDL(ROOT).doc;

describe('document addresses', () => {
  it('resolves a sub-diagram by the logical path its owner declares', () => {
    const node = childAt('shop.pcd', doc(), 'api.pcd');
    expect(node?.path).toBe('api.pcd');
    expect(node?.doc.title).toBe('Checkout API');
  });

  it('resolves a nested child at any depth', () => {
    expect(childAt('shop.pcd', doc(), 'orders.pcd')?.doc.title).toBe('Orders');
  });

  it('answers null for a path the tree does not carry', () => {
    expect(childAt('shop.pcd', doc(), 'nowhere.pcd')).toBeNull();
    expect(childAt('shop.pcd', null, 'api.pcd')).toBeNull();
  });

  it('reads the child as text the writer would produce', () => {
    const text = addressText('shop.pcd', doc(), 'api.pcd');
    expect(text).toContain('flow "Child story" as child');
    expect(text).not.toContain('Webshop');
    expect(addressText('shop.pcd', doc(), 'nowhere.pcd')).toBeNull();
  });

  it('names the owner of a child, and of a nested one', () => {
    expect(ownerAt('shop.pcd', doc(), 'api.pcd')).toEqual({
      declaring: 'shop.pcd', objectId: 'api', label: 'Checkout API',
    });
    expect(ownerAt('shop.pcd', doc(), 'orders.pcd')).toEqual({
      declaring: 'api.pcd', objectId: 'orders', label: 'Orders',
    });
    expect(ownerAt('shop.pcd', doc(), 'nowhere.pcd')).toBeNull();
  });

  it('flattens the ownership tree in document order', () => {
    const paths = flattenTree(embeddedTree('shop.pcd', doc() as NonNullable<ReturnType<typeof doc>>))
      .map((node) => node.path);
    expect(paths).toEqual(['api.pcd', 'orders.pcd']);
  });

  it('parses a root once and survives text that does not parse', () => {
    expect(rootDocOf(null)).toBeNull();
    expect(rootDocOf('pcd 1.0\nsystem')).toBeNull();
    expect(printDoc(rootDocOf(ROOT) as NonNullable<ReturnType<typeof rootDocOf>>)).toContain('Webshop');
  });
});
