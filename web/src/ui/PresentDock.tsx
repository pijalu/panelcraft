// SPDX-License-Identifier: GPL-3.0-only
// Present-mode transport dock (F-16): step counter, progress dots, speaker
// notes and the minimal transport (back / play-pause / next / restart / exit).
// Docked at the bottom so the diagram keeps the whole viewport.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { FlowPlayerApi } from './flows/useFlowPlayer';
import { flowNotesVisible, stepExplanationVisible } from './flows/flowController';
import { parseSafeMarkdown } from '../engine/format/safeMarkdown';
import { NOTES_LABEL, SafeMarkdown } from './flows/SafeMarkdown';
import { progressDots } from './present';
import { PresentHierarchy } from './PresentHierarchy';
import type { DrilldownHandle } from './useDrilldown';
import type { Doc } from '../engine/model/types';
import { AnimateIcon, CloseIcon, FullscreenIcon, PauseIcon, PlayIcon, RestartIcon, StepBackIcon, StepForwardIcon } from './icons';
import { s } from './strings';
import { usePresentFullscreen, fullscreenHostOf, type FullscreenNotice, type PresentFullscreenHandle } from './usePresentFullscreen';
import { onNextFrame } from './frames';

export interface PresentDockProps {
  player: FlowPlayerApi;
}

/**
 * Presentation shell props: the transport, plus the ownership chain the reader may walk
 * while presenting (which drawing they are in, and how to step back out of it). A move
 * pauses playback: a beat narrates the drawing it was written for, and stepping into
 * another one while it keeps talking would describe a diagram that is no longer on
 * screen.
 */
export interface PresentLayerProps extends PresentDockProps {
  drill: DrilldownHandle;
  doc: Doc | null;
}

/**
 * Non-modal flow notes. No role=dialog, no backdrop and no focus call: the
 * canvas and transport keep their focus and pointer behaviour.
 */
function FlowNotesAside({ text }: { text: string }) {
  const blocks = useMemo(() => parseSafeMarkdown(text), [text]);
  return (
    <aside
      class="present-notes-aside"
      data-testid="flow-notes-panel"
      aria-label={NOTES_LABEL}
    >
      <h2 class="present-notes-title">{NOTES_LABEL}</h2>
      <SafeMarkdown blocks={blocks} />
    </aside>
  );
}

/**
 * Why the screen was not given: said in the dock, in the presenter's own line of
 * sight, because a silent control reads as a broken one. The presentation keeps
 * working either way.
 */
function FullscreenNoticeLine(props: { notice: Exclude<FullscreenNotice, null>; onDismiss(): void }) {
  const text = props.notice === 'unsupported'
    ? s('This browser has no fullscreen mode — the presentation still works.')
    : s('Fullscreen was refused — the presentation still works.');
  return (
    <p class="present-notice" role="status" data-testid="present-notice" data-reason={props.notice}>
      <span>{text}</span>
      <button type="button" class="present-notice-dismiss" onClick={props.onDismiss}>{s('Dismiss')}</button>
    </p>
  );
}

/**
 * The framing explanation: the introduction or conclusion prose, rendered with
 * the safe Markdown renderer in a NON-MODAL popover. No backdrop, no focus trap,
 * no role=dialog: the transport and the canvas stay usable, Escape, the close
 * button and a pointer press elsewhere all dismiss it, and it is placed above the
 * narration card it explains so it never covers it.
 */
function FramingPopover(props: {
  framing: { kind: 'intro' | 'conclusion'; text: string };
  anchor: HTMLElement | null;
  onClose(): void;
}) {
  const blocks = useMemo(() => parseSafeMarkdown(props.framing.text), [props.framing.text]);
  const ref = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => {
    const place = (): void => {
      const el = ref.current;
      const anchor = props.anchor;
      if (el === null || anchor === null) return;
      const vw = window.innerWidth;
      const pop = el.getBoundingClientRect();
      // Anchor to the dock that holds the narration card, not the card alone:
      // the dock paints above the canvas, and a card-anchored popover would end
      // up underneath it.
      const host = anchor.closest('.present-dock') ?? anchor;
      const target = host.getBoundingClientRect();
      // Clamp inside the viewport, then keep the whole card above the anchor.
      const left = Math.max(8, Math.min(target.left, vw - pop.width - 8));
      const above = target.top - pop.height - 8;
      setBox({ left, top: Math.max(8, above) });
    };
    place();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(place);
    if (ref.current !== null) observer.observe(ref.current);
    return () => observer.disconnect();
  }, [props.framing, props.anchor]);
  useEffect(() => {
    // Keyboard dismissal is the close button (Enter/Space), never Escape:
    // Escape is the presentation's documented exit shortcut, and swallowing it
    // here would trap the presenter inside a flow.
    const onPointer = (e: Event): void => {
      const el = ref.current;
      if (el !== null && e.target instanceof Node && el.contains(e.target)) return;
      props.onClose();
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [props.onClose]);
  return (
    <div
      ref={ref}
      class="present-framing"
      data-testid="framing-popover"
      data-kind={props.framing.kind}
      role="note"
      aria-label={s(props.framing.kind === 'intro' ? 'Introduction' : 'Conclusion')}
      style={box === null ? undefined : `left: ${box.left}px; top: ${box.top}px`}
    >
      <div class="present-framing-head">
        <h2 class="present-framing-title">{s(props.framing.kind === 'intro' ? 'Introduction' : 'Conclusion')}</h2>
        <button
          type="button"
          class="present-framing-close"
          data-testid="framing-popover-close"
          aria-label={s('Close explanation')}
          onClick={() => props.onClose()}
        >
          <CloseIcon />
        </button>
      </div>
      <SafeMarkdown blocks={blocks} />
    </div>
  );
}

/** Compact, non-modal step prose. The accessible name replaces a visible title. */
function StepExplanationPopup({ text, onClose }: { text: string; onClose(): void }) {
  const blocks = useMemo(() => parseSafeMarkdown(text), [text]);
  return (
    <aside
      class="present-explanation"
      id="step-explanation"
      data-testid="step-explanation"
      aria-label={s('Step explanation')}
    >
      <button
        type="button"
        class="present-explanation-close"
        data-testid="step-explanation-close"
        aria-label={s('Close step explanation')}
        onClick={onClose}
      >
        <CloseIcon />
      </button>
      <div class="present-explanation-body">
        <SafeMarkdown blocks={blocks} />
      </div>
    </aside>
  );
}

/** Owns per-step dismissal while keeping the popup and dock toggle in sync. */
function StepExplanationControl({ state, index }: { state: FlowPlayerApi['state']; index: number }) {
  const explanation = stepExplanationVisible(state);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const shown = explanation && dismissedAt !== index;
  const toggle = useRef<HTMLButtonElement | null>(null);
  const returnFocus = useRef(false);
  const dismiss = (): void => {
    returnFocus.current = true;
    setDismissedAt(index);
  };
  useEffect(() => {
    if (shown || !returnFocus.current) return;
    returnFocus.current = false;
    toggle.current?.focus({ preventScroll: true });
  }, [shown]);
  if (!explanation) return null;
  return (
    <>
      {shown && <StepExplanationPopup text={state.description} onClose={dismiss} />}
      <button
        ref={toggle}
        type="button"
        class="present-explanation-toggle"
        data-testid="step-explanation-toggle"
        aria-controls={shown ? 'step-explanation' : undefined}
        aria-expanded={shown}
        onClick={() => {
          if (shown) dismiss();
          else setDismissedAt(null);
        }}
      >
        {s(shown ? 'Hide step explanation' : 'Show step explanation')}
      </button>
    </>
  );
}

/** How far a press may drift and still count as a click, not a pan (px). */
const DRAG_SLOP_PX = 4;
/** One wheel notch of presentation zoom. */
const WHEEL_ZOOM = 1.12;

/**
 * The canvas is the presentation's "next" target (F-16) — but it is also the
 * drawing the reader may want to look at. A clean click advances the story, a
 * press that moves pans the drawing, and the wheel zooms it (bugs.md item 3).
 */
function AdvanceSurface({ player }: { player: FlowPlayerApi }) {
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  /** The click that ends a pan is the pan's, not the story's. */
  const suppressClick = useRef(false);
  const endPress = (moved: boolean): void => {
    suppressClick.current = moved;
    drag.current = null;
  };
  return (
    <button
      type="button"
      class="present-advance"
      data-testid="present-advance"
      aria-label={s('Next step')}
      onPointerDown={(e) => {
        if (e.button !== 0) return; // a right click is not an advance
        drag.current = { x: e.clientX, y: e.clientY, moved: false };
        // Capture, so a drag that leaves the button keeps panning.
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d === null) return;
        const dx = e.clientX - d.x;
        const dy = e.clientY - d.y;
        if (!d.moved && Math.hypot(dx, dy) < DRAG_SLOP_PX) return; // still a click
        d.moved = true;
        d.x = e.clientX;
        d.y = e.clientY;
        player.panBy?.(dx, dy);
      }}
      onPointerUp={() => endPress(drag.current?.moved === true)}
      onPointerCancel={() => endPress(false)}
      onWheel={(e) => {
        if (player.zoomAt === undefined) return;
        e.preventDefault();
        player.zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? WHEEL_ZOOM : 1 / WHEEL_ZOOM);
      }}
      onClick={() => {
        if (suppressClick.current) {
          suppressClick.current = false;
          return;
        }
        player.next();
      }}
    />
  );
}

/** Advance surface + dock: the whole canvas is the "next" target (F-16). */
export function PresentLayer({ player, drill, doc }: PresentLayerProps) {
  const visible = flowNotesVisible(player.state);
  const shown = useRef<string | null>(null);
  const refit = useRef(player.refit);
  refit.current = player.refit;
  // Only flow notes reserve canvas space; step explanations float above it.
  const signature = visible ? 'notes' : '';
  useEffect(() => {
    const first = shown.current === null;
    if (!first && shown.current === signature) return;
    const opened = signature !== '';
    shown.current = signature;
    if (first && !opened) return;
    return onNextFrame(() => refit.current());
  }, [signature]);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let stop: (() => void) | null = null;
    const onResize = (): void => {
      stop?.();
      stop = onNextFrame(() => {
        stop = null;
        refit.current();
      });
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      stop?.();
    };
  }, []);
  return (
    <>
      {visible && <FlowNotesAside text={player.state.flowDescription} />}
      <PresentHierarchy
        drill={drill}
        doc={doc}
        onMove={() => {
          if (player.state.status === 'playing') player.pause();
        }}
      />
      <AdvanceSurface player={player} />
      <PresentDock player={player} />
    </>
  );
}

/** The popover slot: mounts the explanation only while it is shown. */
function FramingArea(props: {
  framing: { kind: 'intro' | 'conclusion'; text: string } | null;
  anchor: HTMLElement | null;
  onClose(): void;
}) {
  if (props.framing === null) return null;
  return <FramingPopover framing={props.framing} anchor={props.anchor} onClose={props.onClose} />;
}

/**
 * The transport: back / play-pause / next, the step counter, restart, the screen
 * and the way out. One row, so the dock keeps only its measuring and notes work.
 */
function TransportRow(props: {
  player: FlowPlayerApi;
  fullscreen: PresentFullscreenHandle;
  index: number;
}) {
  const { player: p, index } = props;
  const playing = p.state.status === 'playing';
  return (
    <div class="present-row">
      <button
        type="button"
        data-testid="present-back"
        aria-label={s('Previous step')}
        // Back stays inside the frame on show: a frame the story has left is gone,
        // so stepping back never pretends to un-take a goto.
        onClick={() => p.stepTo(Math.max(1, index - 1))}
      >
        <StepBackIcon />
      </button>
      <button
        type="button"
        data-testid="present-toggle"
        aria-label={s(playing ? 'Pause' : 'Play')}
        onClick={() => (playing ? p.pause() : p.replay())}
      >
        {playing ? <PauseIcon /> : <PlayIcon />}
      </button>
      {/* Play takes the story on; this shows the step that is already chosen.
          Two jobs, two controls: a presenter answering "what happens here?"
          must not have to let the flow run to the next step to answer it. */}
      <button
        type="button"
        data-testid="present-animate"
        aria-label={s('Show animation')}
        title={s('Show animation')}
        onClick={() => p.showAnimation()}
      >
        <AnimateIcon />
      </button>
      <button
        type="button"
        data-testid="present-next"
        aria-label={s('Next step')}
        // The story, not the frame: a goto's child flow has to be able to
        // finish and hand back to the owner, which a clamped step cannot do.
        onClick={() => p.next()}
      >
        <StepForwardIcon />
      </button>
      <span class="present-counter" data-testid="present-counter">
        {index} {s("/")}{' '}{p.state.progress?.total ?? 0}
      </span>
      <button type="button" data-testid="present-restart" aria-label={s('Restart')} onClick={() => p.restart()}>
        <RestartIcon />
      </button>
      <button
        type="button"
        data-testid="present-fullscreen"
        aria-label={s(props.fullscreen.active ? 'Exit fullscreen' : 'Fullscreen')}
        aria-pressed={props.fullscreen.active}
        onClick={() => props.fullscreen.toggle()}
      >
        <FullscreenIcon />
      </button>
      <button type="button" data-testid="present-exit" aria-label={s('Exit presentation')} onClick={() => p.exit()}>
        <CloseIcon />
      </button>
    </div>
  );
}

/** Bottom dock shown while presenting (or paused inside a flow). */
export function PresentDock({ player: p }: PresentDockProps) {
  const st = p.state;
  const dockRef = useRef<HTMLDivElement | null>(null);
  const refit = useRef(p.refit);
  refit.current = p.refit;
  useLayoutEffect(() => {
    const dock = dockRef.current;
    if (dock === null) return;
    const root = document.documentElement;
    let measured = 0;
    let stop: (() => void) | null = null;
    const measure = (): void => {
      const height = dock.getBoundingClientRect().height;
      if (height <= 0 || height === measured) return;
      measured = height;
      // The dock is fixed and content-sized. Its border box already includes
      // wrapped controls, dots, narration, choices and safe-area padding.
      root.style.setProperty('--present-dock-height', `${height}px`);
      stop?.();
      stop = onNextFrame(() => {
        stop = null;
        refit.current();
      });
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (observer === null) window.addEventListener('resize', measure);
    else observer.observe(dock, { box: 'border-box' });
    return () => {
      observer?.disconnect();
      if (observer === null) window.removeEventListener('resize', measure);
      stop?.();
      root.style.removeProperty('--present-dock-height');
    };
  }, []);
  const fullscreen = usePresentFullscreen(() => fullscreenHostOf(dockRef.current));
  // Fullscreen resizes the canvas itself, which the dock's own box may not
  // notice (it is fixed and content-sized). Re-frame the step for the view the
  // reader now has — or the whole drawing, when no step is open (bugs.md item 3).
  // Only a change refits: mounting is not a viewport change, else entering the
  // presentation would re-frame twice.
  const lastFullscreen = useRef<boolean | null>(null);
  const fsActive = fullscreen.active;
  useEffect(() => {
    const previous = lastFullscreen.current;
    lastFullscreen.current = fsActive;
    if (previous === null || previous === fsActive) return;
    return onNextFrame(() => refit.current());
  }, [fsActive]);
  const index = st.progress?.index ?? 0;
  const total = st.progress?.total ?? 0;
  const dots = progressDots(index, total);
  // The explanation is shown once per framing beat: dismissing it keeps it
  // closed until the step changes, and the dock keeps a way to reopen it.
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [card, setCard] = useState<HTMLElement | null>(null);
  const framing = st.framing;
  const framingShown = framing !== null && dismissedAt !== index;

  return (
    <>
    <FramingArea framing={framingShown ? framing : null} anchor={card} onClose={() => setDismissedAt(index)} />
    <div ref={dockRef} class="present-dock" data-testid="present-dock" data-status={st.status}>
    <TransportRow player={p} fullscreen={fullscreen} index={index} />
      {fullscreen.notice !== null && (
        <FullscreenNoticeLine notice={fullscreen.notice} onDismiss={fullscreen.dismissNotice} />
      )}
      <div class="present-dots" data-testid="present-dots">
        {dots.map((d) => {
          // A number alone does not say which step a dot is, so the dot carries
          // the step's own line — as its title, as its accessible name, and as a
          // tooltip drawn on hover or keyboard focus (bugs.md item 5).
          const title = (st.stepTitles[d.step - 1] ?? '').trim();
          const numbered = s('Step {n}', { n: d.step });
          const label = title === '' ? numbered : `${numbered}: ${title}`;
          return (
            <button
              key={d.step}
              type="button"
              class={`present-dot${d.current ? ' current' : ''}`}
              data-testid={`present-dot-${d.step}`}
              aria-label={label}
              title={label}
              aria-current={d.current ? 'step' : undefined}
              onClick={() => p.stepTo(d.step)}
            >
              {/* Decorative: the button already carries the same text as its
                  accessible name, so the tooltip must not be read twice. */}
              <span class="present-dot-tip" aria-hidden="true">{label}</span>
            </button>
          );
        })}
      </div>
      {st.awaitingChoice && (
        <div class="present-choices" data-testid="present-choices">
          {st.awaitingChoice.branches.map((label, i) => (
            <button key={`${label}-${i}`} type="button" onClick={() => p.choose(i)}>
              {label}
            </button>
          ))}
        </div>
      )}
      <p class="present-notes" data-testid="present-notes" aria-live="polite" ref={setCard}>
        {st.narration}
      </p>
      {framing !== null && (
        <button
          type="button"
          class="present-framing-open"
          data-testid="framing-popover-open"
          aria-expanded={framingShown}
          onClick={() => setDismissedAt(framingShown ? index : null)}
        >
          {s('Explanation')}
        </button>
      )}
      <StepExplanationControl state={st} index={index} />
    </div>
    </>
  );
}
