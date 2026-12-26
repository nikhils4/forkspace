import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { AnimatePresence, MotionConfig, animate, motion, type Transition } from 'motion/react';

// Motion for Forkspace, built on motion.dev. One place for how things move, so every part of the
// app feels the same. Reach for these before writing a transition by hand:
//
//   <MotionRoot>            Wraps the app once. Honours the system's "Reduce motion" setting.
//   SPRING / SOFT / QUICK   The three transitions. SPRING for things that move, SOFT for things
//                           that grow, QUICK for leaving.
//   <Collapse open>         Opens and shuts to its natural height (folds, sections).
//   <Pop show>              A small floating thing (pop-ups, menus) that scales in and out.
//   useFlip(ref, key)       Items in a list slide to their new places when `key` changes. Works
//                           on plain elements, so native drag and drop keeps working. Give each
//                           item data-flip="<stable id>".
//
// Entering is handled by CSS in many places already; these add what CSS can't do: leaving,
// sliding into a new place, and growing to an unknown height.

// Everything moves fast: a tenth of a second, no springs that settle slowly.
export const SPRING: Transition = { duration: 0.1, ease: [0.2, 0.8, 0.2, 1] };
export const SOFT: Transition = { duration: 0.1, ease: [0.2, 0.8, 0.2, 1] };
export const QUICK: Transition = { duration: 0.07, ease: [0.4, 0, 1, 1] };

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function MotionRoot({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user" transition={SPRING}>
      {children}
    </MotionConfig>
  );
}

/** Opens to its natural height and shuts to nothing. Nothing moves on first paint. */
export function Collapse({ open, children, className }: { open: boolean; children: ReactNode; className?: string }) {
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          className={className}
          style={{ overflow: 'hidden' }}
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1, transition: { height: SOFT, opacity: { duration: 0.08 } } }}
          exit={{ height: 0, opacity: 0, transition: { height: { duration: 0.08 }, opacity: { duration: 0.06 } } }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Scales in from where it's anchored, and back out when `show` goes false. */
export function Pop({ show, children, className, style, origin = 'bottom left', ...rest }: { show: boolean; children: ReactNode; className?: string; style?: React.CSSProperties; origin?: string } & Omit<React.HTMLAttributes<HTMLDivElement>, 'style' | 'onDrag' | 'onDragStart' | 'onDragEnd' | 'onAnimationStart'>) {
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          className={className}
          style={{ ...style, transformOrigin: origin }}
          initial={{ opacity: 0, scale: 0.94, y: 6 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 4, transition: QUICK }}
          {...(rest as any)}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/**
 * Slide list items to their new places when `key` changes (added, removed, reordered, moved
 * between groups). Items are found by data-flip inside `ref`. New items fade and grow in.
 * Positions are read just before React changes the page and again just after, relative to the
 * container, so scrolling or a fold opening never sets anything moving. An item already sliding
 * carries on from where it is on screen.
 */
export function useFlip(ref: RefObject<HTMLElement | null>, key: string) {
  const last = useRef<string | null>(null);
  const before = useRef<Map<string, Pos> | null>(null);
  const moving = useRef(new Map<HTMLElement, { stop: () => void }>());
  // Rendering with a new key: the page still shows the old list, so this is where things were.
  if (last.current !== key && ref.current) before.current = positions(ref.current);

  useLayoutEffect(() => {
    const box = ref.current;
    const from = before.current;
    const first = last.current === null;
    last.current = key;
    before.current = null;
    if (!box || !from || first || reduced()) return;
    // Settle anything still sliding, so "after" is where things really sit.
    for (const [el, a] of moving.current) {
      a.stop();
      el.style.transform = '';
    }
    moving.current.clear();
    const to = positions(box);
    box.querySelectorAll<HTMLElement>('[data-flip]').forEach((el) => {
      // Something you're holding moves with the pointer, not on its own.
      if (el.classList.contains('lifted')) return;
      const id = el.dataset.flip!;
      const now = to.get(id)!;
      const was = from.get(id);
      if (!was) {
        if (from.size) animate(el, { opacity: [0, 1], scale: [0.97, 1] }, { duration: 0.1, ease: [0.2, 0.8, 0.2, 1] });
        return;
      }
      const dx = was.x - now.x;
      const dy = was.y - now.y;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      const a = animate(el, { x: [dx, 0], y: [dy, 0] }, SPRING);
      moving.current.set(el, a);
      a.then(() => moving.current.get(el) === a && (moving.current.delete(el), (el.style.transform = '')));
    });
  }, [key]);
}

type Pos = { x: number; y: number };
function positions(box: HTMLElement) {
  const out = new Map<string, Pos>();
  const b = box.getBoundingClientRect();
  box.querySelectorAll<HTMLElement>('[data-flip]').forEach((el) => {
    const r = el.getBoundingClientRect();
    out.set(el.dataset.flip!, { x: r.left - b.left + box.scrollLeft, y: r.top - b.top + box.scrollTop });
  });
  return out;
}

export { AnimatePresence, animate, motion };
