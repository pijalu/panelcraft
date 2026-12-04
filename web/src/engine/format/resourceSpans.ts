// SPDX-License-Identifier: GPL-3.0-only
// Resource block spans (FILE-FORMAT §3.1): the source range of one complete
// `icon` declaration, plus the media type and payload size its folded summary
// reports.
//
// Why the lexer and not a brace scan: an SVG payload is one string token whose
// characters are payload, not structure. Only the lexer knows which braces
// belong to the grammar, so the spans are derived from its token stream. Nothing
// here parses the document: a declaration whose payload is temporarily invalid
// still folds and still reports its size, which is what the code view needs
// while someone is typing.

import { lex, type Token } from './lexer';
import { iconPayloadBytes } from './iconSvg';

/** Where a declaration keeps its bytes. */
export type ResourcePayloadKind = 'svg' | 'base64' | 'none';

export interface ResourceSpan {
  /** Declared handle (`icon <id> {`). */
  id: string;
  /** 1-based line of the `icon` keyword. */
  from: number;
  /** 1-based line of the closing `}` (`from - 1` when the block never closes). */
  to: number;
  /**
   * Character range the code view folds: from the end of the `{` to the start of
   * the closing `}`. Equal bounds when nothing can be hidden.
   */
  foldFrom: number;
  foldTo: number;
  /** Declared media type, or `null` when the `media` line is missing. */
  media: string | null;
  payload: ResourcePayloadKind;
  /** Decoded payload bytes: UTF-8 source for SVG, decoded bytes for Base64. */
  bytes: number;
  /** Payload lines: the `text` line count, or 1 for a `data` line. */
  payloadLines: number;
  /** `false` for a truncated block — there is nothing to fold. */
  complete: boolean;
}

/** One lexical pass over the text; no parse tree, no diagnostics. */
export function resourceSpans(text: string): ResourceSpan[] {
  const tokens = lex(text).tokens;
  const spans: ResourceSpan[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok === undefined || tok.type !== 'ident' || tok.text !== 'icon') continue;
    const read = readBlock(tokens, i);
    if (read === null) continue;
    spans.push(read.span);
    i = read.next - 1;
  }
  return spans;
}

/** The span whose folded header is the `icon` line at `line`, if any. */
export function spanAtLine(spans: readonly ResourceSpan[], line: number): ResourceSpan | null {
  return spans.find((span) => span.complete && span.from === line) ?? null;
}

/** Next token that is not a comment (comments may sit between a key and its value). */
function nextMeaningful(tokens: Token[], i: number): { tok: Token; index: number } | null {
  for (let j = i; j < tokens.length; j += 1) {
    const tok = tokens[j];
    if (tok !== undefined && tok.type !== 'comment') return { tok, index: j };
  }
  return null;
}

interface BlockRead {
  span: ResourceSpan;
  /** Index just past the closing `}` (or the last token when unclosed). */
  next: number;
}

/** True when `tok` is the punctuation character `ch`. */
const isPunct = (tok: Token | undefined, ch: string): boolean =>
  tok !== undefined && tok.type === 'punct' && tok.text === ch;

interface BodyValues {
  media: string | null;
  textLines: string[];
  data: string | null;
}

interface BodyHead {
  id: string;
  /** Line of the `icon` keyword. */
  line: number;
  /** Offset just past the opening `{`. */
  open: number;
}

/** Read one `icon <id> { … }` block starting at the `icon` token. */
function readBlock(tokens: Token[], start: number): BlockRead | null {
  const kw = tokens[start];
  const idTok = nextMeaningful(tokens, start + 1);
  if (kw === undefined || idTok === null || idTok.tok.type !== 'ident') return null;
  const brace = nextMeaningful(tokens, idTok.index + 1);
  if (brace === null || !isPunct(brace.tok, '{')) return null;
  const head: BodyHead = { id: idTok.tok.text, line: kw.line, open: brace.tok.end };
  return readBody(tokens, brace.index + 1, head);
}

/** Walk the block body, collecting media/payload lines until the matching `}`. */
function readBody(tokens: Token[], at: number, head: BodyHead): BlockRead {
  const body: BodyValues = { media: null, textLines: [], data: null };
  let depth = 1;
  for (let i = at; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok === undefined) break;
    if (isPunct(tok, '{')) depth += 1;
    if (isPunct(tok, '}')) {
      depth -= 1;
      if (depth === 0) return { span: finish(head, body, tok), next: i + 1 };
    }
    if (tok.type === 'ident') i = readLine(tokens, i, body) - 1;
  }
  return { span: truncated(head, body, tokens), next: tokens.length };
}

/** Read one `label`/`media`/`text`/`data` line; returns the index after its value. */
function readLine(tokens: Token[], at: number, body: BodyValues): number {
  const kw = tokens[at];
  if (kw === undefined || (kw.text !== 'media' && kw.text !== 'text' && kw.text !== 'data')) return at + 1;
  const value = nextMeaningful(tokens, at + 1);
  if (value === null || value.tok.type !== 'string') return at + 1;
  const text = value.tok.value ?? '';
  if (kw.text === 'media') body.media = text;
  else if (kw.text === 'text') body.textLines.push(text);
  else body.data = text;
  return value.index + 1;
}

/** Assemble the span of a block closed by `close`. */
function finish(head: BodyHead, body: BodyValues, close: Token): ResourceSpan {
  const payload = payloadOf(body);
  return {
    id: head.id,
    from: head.line,
    to: close.line,
    // A one-line block (`icon x { text "…" }`) has nothing to hide behind a
    // summary: the payload line is the header line, so the fold is empty.
    foldFrom: head.open,
    foldTo: close.start,
    media: body.media,
    payload: payload.kind,
    bytes: payload.bytes,
    payloadLines: payload.lines,
    complete: true,
  };
}

/** Span of a block the input ended inside: no closing brace, nothing to fold. */
function truncated(head: BodyHead, body: BodyValues, tokens: Token[]): ResourceSpan {
  const payload = payloadOf(body);
  const lastLine = tokens[tokens.length - 1]?.line ?? head.line;
  return {
    id: head.id,
    from: head.line,
    to: Math.max(head.line, lastLine),
    foldFrom: head.open,
    foldTo: head.open,
    media: body.media,
    payload: payload.kind,
    bytes: payload.bytes,
    payloadLines: payload.lines,
    complete: false,
  };
}

/** Payload kind, size and line count of a body. */
function payloadOf(body: BodyValues): { kind: ResourcePayloadKind; bytes: number; lines: number } {
  if (body.textLines.length > 0) {
    // The parser joins `text` lines with a newline, so that is what the payload
    // bytes are: the printed source, not the sum of the individual lines.
    const svg = body.textLines.join('\n');
    return { kind: 'svg', bytes: iconPayloadBytes({ svg }), lines: body.textLines.length };
  }
  if (body.data !== null) return { kind: 'base64', bytes: iconPayloadBytes({ data: body.data }), lines: 1 };
  return { kind: 'none', bytes: 0, lines: 0 };
}

/** `312 B`, `1.4 KiB` — the size a folded summary shows. */
export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kib = bytes / 1024;
  return `${kib < 10 ? kib.toFixed(1) : Math.round(kib)} KiB`;
}

/**
 * Words a folded resource shows instead of its payload: the media type and how
 * much it hides, plus the line count when the payload is more than one line.
 *
 * Never the payload itself — hiding it is the point — and never a claim about
 * what the drawing shows. The line count is left off for a one-line payload: a
 * raster is always one line, so repeating it only costs width in a narrow pane.
 */
export function resourceSummary(span: ResourceSpan): string {
  const media = span.media ?? 'no media';
  if (span.payload === 'none') return `${media} · no payload`;
  const size = formatByteSize(span.bytes);
  if (span.payloadLines <= 1) return `${media} · ${size}`;
  return `${media} · ${size} · ${span.payloadLines} lines`;
}
