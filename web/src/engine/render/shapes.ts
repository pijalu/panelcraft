// SPDX-License-Identifier: GPL-3.0-only
// C4 shape set (M2-WP5): glyph specs per object kind. Pure data — no DOM —
// so geometry is unit-testable. Colors/textures come exclusively from CSS
// custom properties (STYLE-GUIDE tokens); glyph specs carry class names only.

import type { Kind } from '../model/types';
import { ICON_BOX, iconGlyphs, isIcon } from './icons';
import type { ResolvedResource } from './resourceResolver';

export interface ElSpec {
  tag: 'rect' | 'path' | 'circle' | 'text' | 'line' | 'image' | 'title';
  attrs: Record<string, number | string>;
  text?: string;
}

export interface SceneObject {
  id: string;
  kind: Kind;
  x: number;
  y: number;
  w: number;
  h: number;
  name?: string;
  /** Optional stacking override; absent = auto/effective z=0 (CX-03). */
  z?: number;
  /** style-override passthrough (IR style block, FR-C6) */
  dashed?: boolean;
  /** Inline icon name: a built-in glyph, or the handle of a document resource. */
  icon?: string;
  /**
   * What that name resolves to (IR v16): a built-in glyph, drawable local bytes
   * (SVG text re-checked at render, PNG with alpha, JPEG) or a typed broken
   * result. Resolved once by the controller, drawn by every surface.
   */
  iconResource?: ResolvedResource;
  /** Pre-wrapped label lines; auto-fit uses two, explicit narrow shapes may use more. */
  labelLines?: string[];
  /** Style overrides from the property panel (F-11). */
  style?: { fill?: string; stroke?: string; text?: string };
  /** F-20: an imported object rendered read-only (dashed + badge). */
  ghost?: boolean;
}

export const SHAPE_RADIUS = 8;
/** Person head radius + fold size for notes (shape-language constants). */
export const HEAD_R = 6;
export const NOTE_FOLD = 12;
export const LABEL_LINE_HEIGHT = 16;
export const ICON_RESERVE = ICON_BOX + 6;
export const GHOST_RESERVE = 52;

/** UX08-WP07: the one content-box geometry shared by glyphs, labels and auto-fit. */
export const CONTENT_PAD = { top: 6, bottom: 8, x: 8 } as const;
/** Space between the icon band and the label block. */
export const ICON_LABEL_GAP = 8;
/** Space between a container's heading icon and the name beside it. */
const HEADING_GAP = 6;

export interface ContentBox {
  /** Square icon at the shape's top center (`null` without an icon). */
  icon: { x: number; y: number; size: number } | null;
  /** Label region; the wrapped block is centred in it, horizontally and vertically. */
  label: { left: number; right: number; top: number; bottom: number };
  /** Top of a built-in top band (person glyph, datastore cap). */
  glyphTop: number;
  /** Height of that band (0 when the kind has none). */
  glyphHeight: number;
}

const linesOf = (obj: SceneObject): string[] =>
  obj.labelLines && obj.labelLines.length > 1 ? obj.labelLines : [obj.name ?? obj.id];

/** Icon edge for a shape: never taller than a third of the box. */
export function iconSize(obj: SceneObject): number {
  return Math.max(4, Math.min(ICON_BOX, obj.h / 3));
}

/** Top band occupied by a kind's own glyph (person head/shoulders, datastore cap). */
function glyphBand(obj: SceneObject): { height: number } {
  // A compact person puts the glyph beside the label, not above it.
  if (obj.kind === 'person') {
    return obj.h < 52 ? { height: 0 } : { height: Math.max(10, Math.min(28, obj.h * 0.4)) };
  }
  if (obj.kind === 'datastore') return { height: 2 * datastoreRadius(obj) };
  return { height: 0 };
}

/** Where the icon goes: stacked in a top band, in a header row, or inline in a short box. */
function iconPlacement(
  obj: SceneObject,
  iconName: string | undefined,
  inline: boolean,
  size: number,
): ContentBox['icon'] {
  if (iconName === undefined) return null;
  // A container's icon belongs to its header: it sits on the first name line, so
  // the glyph and the name read as one heading rather than two unrelated marks.
  if (obj.kind === 'container') {
    return { x: CONTENT_PAD.x, y: CONTENT_PAD.top + (LABEL_LINE_HEIGHT - size) / 2, size };
  }
  if (inline) return { x: CONTENT_PAD.x, y: (obj.h - size) / 2, size };
  return { x: (obj.w - size) / 2, y: CONTENT_PAD.top, size };
}

/** Header glyph size: never taller than the name line it shares. */
const headerIconSize = (h: number): number =>
  Math.min(Math.max(4, Math.min(ICON_BOX, h / 3)), LABEL_LINE_HEIGHT);

/**
 * Width a container's heading icon takes from the name's first row: the icon and
 * the gap after it. Wrapping, auto-fit and the content box all read this one
 * number — if they disagree the name runs past the border (FILE-FORMAT §3.4: the
 * icon and the name are one heading, on one line).
 */
export function headerIconAdvance(h: number): number {
  return headerIconSize(h) + HEADING_GAP;
}

/**
 * Height the built-in glyph band may use. It yields to the icon and the label
 * rather than pushing them out of the box (a person keeps its head, a smaller one).
 */
function glyphBandHeight(obj: SceneObject, iconBand: number, text: number): number {
  const room = obj.h - CONTENT_PAD.top - iconBand - text - CONTENT_PAD.bottom - 4;
  return Math.max(0, Math.min(glyphBand(obj).height, room));
}

/** Vertical bands of a content box, in canvas units. */
interface Bands {
  icon: ContentBox['icon'];
  glyphTop: number;
  glyphHeight: number;
  labelTop: number;
  inline: boolean;
}

/** A box too short for a usable stacked glyph band puts the icon beside the label. */
function iconIsInline(obj: SceneObject, glyphHeight: number): boolean {
  if (!obj.icon) return false;
  if (obj.h < 44) return true;
  return glyphBand(obj).height > 0 && glyphHeight < 10;
}

/** Top of the built-in glyph band: below a stacked icon, else under the padding. */
function glyphTopFor(obj: SceneObject, icon: ContentBox['icon'], inline: boolean): number {
  const vertical = obj.kind === 'person' || obj.kind === 'datastore';
  if (!vertical) return CONTENT_PAD.top;
  return icon !== null && !inline ? icon.y + icon.size + 4 : CONTENT_PAD.top + 2;
}

/** First row the label block may use, below whatever band came before it. */
function labelTopFor(icon: ContentBox['icon'], inline: boolean, glyphTop: number, glyphHeight: number): number {
  const stacked = icon !== null && !inline;
  if (glyphHeight > 0) return Math.max(glyphTop + glyphHeight + 4, CONTENT_PAD.top + 6);
  return stacked ? Math.max(icon.y + icon.size + ICON_LABEL_GAP, CONTENT_PAD.top + 6) : CONTENT_PAD.top + 6;
}

/** The icon name only counts when something can draw it — a built-in glyph or a
 * resolved resource (drawable or broken). A broken reference still reserves the
 * band: the placeholder must not move the label when the icon is repaired. */
const drawableIcon = (obj: SceneObject): string | undefined => {
  if (obj.icon === undefined) return undefined;
  if (obj.iconResource !== undefined) return obj.icon;
  return isIcon(obj.icon) ? obj.icon : undefined;
};

/** Icon placement plus the bands it leaves below it. */
function verticalBands(obj: SceneObject): Bands {
  const iconName = drawableIcon(obj);
  const header = obj.kind === 'container';
  const size = iconName === undefined ? 0 : header ? headerIconSize(obj.h) : iconSize(obj);
  const text = linesOf(obj).length * LABEL_LINE_HEIGHT;
  // A header icon shares the name's line, so it reserves no band of its own.
  const glyphHeight = glyphBandHeight(obj, header || iconName === undefined ? 0 : size + 4, text);
  const inline = header || (iconName !== undefined && iconIsInline(obj, glyphHeight));
  const icon = iconPlacement(obj, iconName, inline, size);
  const glyphTop = glyphTopFor(obj, icon, inline);
  return {
    icon,
    glyphTop,
    glyphHeight,
    labelTop: labelTopFor(icon, inline, glyphTop, glyphHeight),
    inline,
  };
}

/**
 * The single content layout: icon band, built-in glyph band and the label
 * region. Rendering, wrapping and auto-fit all read this instead of keeping
 * their own offsets (UX08-WP07).
 */
export function contentBox(obj: SceneObject): ContentBox {
  const bands = verticalBands(obj);
  const ghost = obj.ghost === true;
  const compactPerson = obj.kind === 'person' && obj.h < 52;
  const { icon } = bands;
  const left = compactPerson ? 28 : icon !== null && bands.inline ? icon.x + icon.size + HEADING_GAP : CONTENT_PAD.x;
  const reserved = obj.w - CONTENT_PAD.x - rightContentReserve(obj.kind, ghost);
  // A container names itself in a header on its own top edge, beside the icon
  // and clear of the members it holds (FILE-FORMAT §3.4): its label region is
  // that one band, not the middle of a box a member may be sitting in.
  if (obj.kind === 'container') {
    const top = CONTENT_PAD.top;
    return {
      icon,
      glyphTop: bands.glyphTop,
      glyphHeight: bands.glyphHeight,
      label: {
        // The name starts beside the icon, not under it: `headerIconAdvance` is
        // the same number the wrap and auto-fit take out of the name's width.
        left: CONTENT_PAD.x + (icon === null ? 0 : headerIconAdvance(obj.h)),
        right: reserved,
        top,
        bottom: top + linesOf(obj).length * LABEL_LINE_HEIGHT,
      },
    };
  }
  return {
    icon,
    glyphTop: bands.glyphTop,
    glyphHeight: bands.glyphHeight,
    label: {
      left,
      right: reserved,
      top: bands.labelTop,
      // The imported badge occupies the bottom-right corner; keep clear of it.
      bottom: obj.h - CONTENT_PAD.bottom - (ghost && obj.kind !== 'group' ? 10 : 0),
    },
  };
}

/**
 * Right-side space unavailable to labels, shared by rendering and auto-fit
 * (queue band, note fold, imported badge). The icon no longer lives on the
 * right: it sits in its own top band, so it reserves height, not width.
 */
export function rightContentReserve(kind: Kind, ghost = false): number {
  let reserve = 0;
  if (kind === 'queue' || kind === 'note') reserve += 16;
  if (ghost && kind !== 'group') reserve += GHOST_RESERVE;
  return reserve;
}

/** Height needed by the shared label/glyph geometry before MIN/MAX clamps. */
export function contentHeight(kind: Kind, lineCount: number, hasIcon = false): number {
  const text = lineCount * LABEL_LINE_HEIGHT;
  // A container's icon shares its name line (the header), so it grows no band.
  const icon = hasIcon && kind !== 'container' ? iconSize({ kind, h: 96, x: 0, y: 0, w: 0 } as SceneObject) + ICON_LABEL_GAP : 0;
  if (kind === 'person') return text + 49 + icon; // glyph + gap + bottom padding
  if (kind === 'datastore') return text + 48 + icon; // two ellipses + gaps
  return text + 20 + icon;
}

/**
 * Baseline offset from the top of one 16 px line box. Only half the line box,
 * because the label stylesheet centres the em box on the `y` coordinate
 * (`dominant-baseline: central` in `.pc-label`). One model, one number: adding
 * a font ascent on top of a centred baseline is what pushed labels 4 px low.
 */
export const LABEL_CENTRE = LABEL_LINE_HEIGHT / 2;

/** Centred label inside the content box (UX08-WP07). */
const TEXT_MID = (obj: SceneObject): ElSpec[] => {
  const lines = linesOf(obj);
  const box = contentBox(obj);
  const { label } = box;
  const x = Math.max(label.left + 4, (label.left + label.right) / 2);
  // Centre the *text box*, not the baselines: a two-line block must keep equal
  // air above and below, otherwise it reads bottom-heavy. A block that cannot fit
  // its region (a 32 px-tall datastore with a lid) starts at the region top
  // instead of overflowing upwards into the shape's own glyphs.
  const middle = (label.top + label.bottom) / 2;
  const top = Math.max(middle - (lines.length * LABEL_LINE_HEIGHT) / 2, label.top);
  return lines.map((line, i) => ({
    tag: 'text' as const,
    attrs: { x, y: top + LABEL_CENTRE + i * LABEL_LINE_HEIGHT, class: 'pc-label' },
    text: line,
  }));
};

/** Rectangular body with rounded corners (system/container/component/queue base). */
function bodyRect(obj: SceneObject, rx = SHAPE_RADIUS): ElSpec {
  return {
    tag: 'rect',
    attrs: { x: 0, y: 0, width: obj.w, height: obj.h, rx, class: 'pc-shape' },
  };
}

/** Person glyph: head circle + shoulder arc inside the content box's top band. */
function personGlyph(obj: SceneObject): ElSpec[] {
  const compact = obj.h < 52;
  const box = contentBox(obj);
  const headR = compact ? HEAD_R : Math.max(4, Math.min(HEAD_R, box.glyphHeight / 4));
  const headCy = compact
    ? (obj.h - 25) / 2 + HEAD_R
    : box.glyphTop + headR;
  // The shoulder half-circle hangs below the head and must stay inside the band
  // (UX08-WP07): a glyph that grows past its region would eat the label's space.
  const shoulderY = headCy + headR + 2;
  const shoulderR = Math.max(3, Math.min(10, box.glyphTop + box.glyphHeight - shoulderY));
  const reserve = rightContentReserve(obj.kind, obj.ghost === true);
  const cx = compact ? 14 : Math.max(8, (obj.w - reserve) / 2);
  // body first — SVG paints in document order, so glyph details must come
  // after the fill rect or they are painted over (vision review r1 defect D2)
  return [
    bodyRect(obj),
    {
      tag: 'circle',
      attrs: { cx, cy: headCy, r: headR, class: 'pc-glyph' },
    },
    {
      tag: 'path',
      attrs: {
        // shoulder arc: half circle of r=shoulderR centered below head. Filled,
        // like the head, so the pair reads as one silhouette; `pc-glyph-outline`
        // here would leave a hairline arc under a solid head.
        d: `M ${cx - shoulderR} ${shoulderY + shoulderR} a ${shoulderR} ${shoulderR} 0 0 1 ${2 * shoulderR} 0`,
        class: 'pc-glyph',
      },
    },
    ...TEXT_MID(obj),
  ];
}

function datastoreRadius(obj: SceneObject): number {
  const labelHeight = linesOf(obj).length * LABEL_LINE_HEIGHT;
  return Math.max(2, Math.min(obj.h * 0.2, 10, (obj.h - labelHeight - 8) / 4));
}

/** Datastore cylinder: elliptical top + body + bottom arc, inside its content band. */
function cylinderGlyph(obj: SceneObject): ElSpec[] {
  const ry = datastoreRadius(obj);
  const top = contentBox(obj).glyphTop;
  // The rim owns the band below the icon: drawing from y=0 would put the cap on
  // top of a top-center icon (UX08-WP07).
  const body = { transform: `translate(0 ${top})` };
  return [
    {
      tag: 'path',
      attrs: {
        d: [
          `M 0 ${ry}`,
          `a ${obj.w / 2} ${ry} 0 0 1 ${obj.w} 0`,
          `V ${obj.h - top - ry}`,
          `a ${obj.w / 2} ${ry} 0 0 1 ${-obj.w} 0`,
          'Z',
        ].join(' '),
        class: 'pc-shape',
        ...body,
      },
    },
    {
      tag: 'path',
      attrs: {
        // top ellipse outline
        d: `M 0 ${ry} a ${obj.w / 2} ${ry} 0 0 1 ${obj.w} 0 a ${obj.w / 2} ${ry} 0 0 1 ${-obj.w} 0`,
        class: 'pc-glyph pc-glyph-outline',
        ...body,
      },
    },
    ...TEXT_MID(obj),
  ];
}

/** Queue: body rect + consumption arrow band on the right edge. */
function queueGlyph(obj: SceneObject): ElSpec[] {
  const band = 12;
  const y1 = obj.h / 2 - 6;
  const y2 = obj.h / 2 + 6;
  return [
    bodyRect(obj),
    {
      tag: 'path',
      attrs: {
        d: `M ${obj.w - band} ${y1} H ${obj.w - 4} L ${obj.w - band} ${y2} Z`,
        class: 'pc-glyph',
      },
    },
    {
      tag: 'line',
      attrs: { x1: obj.w - band, y1, x2: obj.w - band, y2, class: 'pc-glyph' },
    },
    ...TEXT_MID(obj),
  ];
}

const noteFold = (obj: SceneObject): number => Math.min(NOTE_FOLD, obj.w / 3, obj.h / 3);

/** Note: rect with folded top-right corner. */
function noteGlyph(obj: SceneObject): ElSpec[] {
  const f = noteFold(obj);
  return [
    {
      tag: 'path',
      attrs: {
        d: `M 0 0 H ${obj.w - f} L ${obj.w} ${f} V ${obj.h} H 0 Z`,
        class: 'pc-shape',
        rx: 0,
      },
    },
    {
      tag: 'path',
      attrs: {
        d: `M ${obj.w - f} 0 V ${f} H ${obj.w}`,
        class: 'pc-glyph pc-glyph-outline',
      },
    },
    ...TEXT_MID(obj),
  ];
}

/**
 * Glyph specs per kind. system_ext renders like system but its group carries
 * the kind class — theming (dashed border for external) lives in CSS.
 */
export function shapeGlyphs(obj: SceneObject): ElSpec[] {
  const glyphs = withIcon(obj, baseGlyphs(obj));
  // F-20: imported objects carry a read-only badge
  if (obj.ghost === true) glyphs.push(ghostBadge(obj));
  return glyphs;
}

/** Small "imported" badge in the shape's bottom-right corner (F-20). */
function ghostBadge(obj: SceneObject): ElSpec {
  return {
    tag: 'text',
    attrs: { x: obj.w - 6, y: obj.h - 6, class: 'pc-label pc-ghost-badge', 'text-anchor': 'end' },
    text: 'imported',
  };
}

/**
 * Identity of the icon an object draws, for the renderer's structural key: the
 * *name* and, for a resolved resource, its identity. Without this an icon change
 * took the move-only patch path and the old glyph stayed on screen.
 */
export const iconStructuralKey = (obj: SceneObject): string =>
  `${obj.icon ?? ''}#${obj.iconResource?.identity ?? ''}`;

/**
 * Reason an icon is not drawn, for the object's accessible description. Empty
 * when the icon resolves (or is absent) — a broken reference must be announced,
 * not silently skipped.
 */
export const iconProblemText = (obj: SceneObject): string => {
  const res = obj.iconResource;
  return res?.kind === 'broken' ? res.message : '';
};

/**
 * Broken-resource placeholder: the icon band only, so the object keeps its label,
 * geometry and reference. A dashed square with a question mark reads as "nothing
 * here" instead of as a missing shape, and the `<title>` carries the reason for
 * hover and assistive tech.
 */
function brokenIconGlyph(box: NonNullable<ContentBox['icon']>, message: string): ElSpec[] {
  const { x, y, size } = box;
  return [
    { tag: 'title', attrs: {}, text: message },
    {
      tag: 'rect',
      attrs: {
        x, y, width: size, height: size, rx: 2,
        class: 'pc-glyph pc-glyph-broken-box',
        'stroke-dasharray': '3 2',
      },
    },
    {
      tag: 'text',
      attrs: {
        x: x + size / 2, y: y + size / 2,
        class: 'pc-glyph-broken-mark',
        'text-anchor': 'middle', 'dominant-baseline': 'central',
      },
      text: '?',
    },
  ];
}

/**
 * Keep the icon in the shared top-center band of the content box, the region
 * glyphs, labels and auto-fit all measure against. The square band is the same
 * for every resource kind: an SVG or raster is fitted inside it with
 * `preserveAspectRatio`, so a 1×1 PNG and a 512×128 JPEG occupy the box a
 * built-in glyph would have taken — no layout jump between icon types, and no
 * jump when a broken icon is repaired.
 */
function withIcon(obj: SceneObject, glyphs: ElSpec[]): ElSpec[] {
  const box = contentBox(obj);
  // A container's icon is part of its heading, drawn with the name in the label
  // layer so a member can never cover the two halves of the same mark.
  if (box.icon === null || obj.kind === 'container') return glyphs;
  return glyphs.concat(iconAt(obj, box.icon));
}

function baseGlyphs(obj: SceneObject): ElSpec[] {
  switch (obj.kind) {
    case 'person':
      return personGlyph(obj);
    case 'datastore':
      return cylinderGlyph(obj);
    case 'queue':
      return queueGlyph(obj);
    case 'note':
      return noteGlyph(obj);
    case 'group':
      // boundary: dashed rect. The name is a caption, painted by the renderer in
      // the label layer so a member hugging the corner can never cover it.
      return [
        {
          tag: 'rect',
          attrs: {
            x: 0,
            y: 0,
            width: obj.w,
            height: obj.h,
            rx: SHAPE_RADIUS,
            class: 'pc-shape pc-shape-boundary',
          },
        },
      ];
    case 'container':
      // boundary too, and named the same way: the heading (icon + name) is a
      // caption on its own top edge, never text sitting in the middle of the
      // members it holds.
      return [bodyRect(obj)];
    default:
      // system / system_ext / component: rounded rect
      return [bodyRect(obj), ...TEXT_MID(obj)];
  }
}

/**
 * A boundary's name, pinned top-left inside its border. Returned separately from
 * the boundary body because it is chrome, not content: the renderer paints it in
 * the label layer, above the members the boundary exists to hold — otherwise a
 * member drawn hard against the corner would hide the name it sits in.
 *
 * A container's icon joins that heading, on the same line as the name: the two
 * are one mark, and both stay clear of the members below the header.
 */
export function captionGlyphs(obj: SceneObject): ElSpec[] {
  if (obj.kind === 'container') return containerHeader(obj);
  if (obj.kind !== 'group') return [];
  return linesOf(obj).map((line, i) => ({
    tag: 'text' as const,
    attrs: { x: 8, y: 16 + i * 14, class: 'pc-label pc-label-title' },
    text: line,
  }));
}

/** A container's heading: its icon (when it has one) followed by its name. */
function containerHeader(obj: SceneObject): ElSpec[] {
  const box = contentBox(obj);
  const label = box.label;
  const text = linesOf(obj).map((line, i) => ({
    tag: 'text' as const,
    attrs: { x: label.left, y: label.top + LABEL_CENTRE + i * LABEL_LINE_HEIGHT, class: 'pc-label pc-label-title' },
    text: line,
  }));
  return obj.icon === undefined ? text : [...iconAt(obj, box.icon), ...text];
}

/** The icon specs for `obj`, placed in the content box the model computed. */
function iconAt(obj: SceneObject, at: ContentBox['icon']): ElSpec[] {
  if (at === null) return [];
  const res = obj.iconResource;
  if (res?.kind === 'broken') return brokenIconGlyph(at, res.message);
  if (res?.kind === 'project') {
    const { x, y, size } = at;
    // Local bytes as a `data:` URI: never a fetch, and an SVG served as an image
    // runs no script, so re-sanitized source stays inert even in an export.
    return [{
      tag: 'image',
      attrs: {
        x, y, width: size, height: size, href: res.dataUri,
        class: `pc-glyph-icon pc-glyph-project pc-glyph-${res.mediaType === 'image/svg+xml' ? 'svg' : 'raster'}`,
        preserveAspectRatio: 'xMidYMid meet',
        // Carries the resolved identity so the renderer can recognise *this*
        // payload failing to decode and swap in the same placeholder a broken
        // declaration gets (a valid header over damaged pixel data).
        'data-resource-identity': res.identity,
      },
    }];
  }
  return iconGlyphs(obj.icon ?? '', at.x, at.y, at.size) as unknown as ElSpec[];
}
