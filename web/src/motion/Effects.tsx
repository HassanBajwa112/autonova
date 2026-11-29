import { useEffect, useState } from 'react';
import { useIsFetching, useIsMutating } from '@tanstack/react-query';
import { AnimatePresence, m } from 'motion/react';
import confetti from 'canvas-confetti';
import { LogoMark } from '../layout/Logo.tsx';

const prefersReducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A short, tasteful burst for big moments (registered, paid, transferred). Skipped when motion is reduced. */
export const celebrate = () => {
  if (prefersReducedMotion()) return;
  const colors = ['#1f4d43', '#a7cabc', '#d9c9a3', '#ffffff'];
  const base = { colors, disableForReducedMotion: true, ticks: 180, gravity: 0.9, scalar: 0.9, zIndex: 80 };
  confetti({ ...base, particleCount: 36, spread: 62, origin: { x: 0.2, y: 0.75 }, angle: 65 });
  confetti({ ...base, particleCount: 36, spread: 62, origin: { x: 0.8, y: 0.75 }, angle: 115 });
  window.setTimeout(() => confetti({ ...base, particleCount: 28, spread: 90, origin: { x: 0.5, y: 0.6 }, startVelocity: 28 }), 160);
};

/** A thin bar at the top that runs while the app is fetching or sending anything. */
export const TopProgress = () => {
  const busy = useIsFetching() + useIsMutating() > 0;
  const [visible, setVisible] = useState(false);

  // Only show for work that lasts a moment, so quick requests don't make the bar flicker.
  useEffect(() => {
    if (!busy) {
      const done = window.setTimeout(() => setVisible(false), 250);
      return () => window.clearTimeout(done);
    }
    const start = window.setTimeout(() => setVisible(true), 180);
    return () => window.clearTimeout(start);
  }, [busy]);

  return (
    <AnimatePresence>
      {visible && (
        <m.div className="fixed inset-x-0 top-0 z-[90] h-0.5 overflow-hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} role="progressbar" aria-label="Loading" aria-busy>
          <div className="progress-bar h-full w-1/3 rounded-full bg-brand" />
        </m.div>
      )}
    </AnimatePresence>
  );
};

/** A ring that ripples out from every click or tap, so the interface always answers a press. */
export const ClickEffects = () => {
  const [rings, setRings] = useState<{ id: number; x: number; y: number }[]>([]);

  useEffect(() => {
    if (prefersReducedMotion()) return;
    let next = 0;
    const onDown = (event: PointerEvent) => {
      const id = next++;
      setRings((all) => [...all.slice(-4), { id, x: event.clientX, y: event.clientY }]);
      window.setTimeout(() => setRings((all) => all.filter((r) => r.id !== id)), 650);
    };
    window.addEventListener('pointerdown', onDown, { passive: true });
    return () => window.removeEventListener('pointerdown', onDown);
  }, []);

  return (
    <div className="pointer-events-none fixed inset-0 z-[95] overflow-hidden" aria-hidden>
      {rings.map((ring) => (
        <span key={ring.id} className="click-ring" style={{ left: ring.x, top: ring.y }} />
      ))}
    </div>
  );
};

/** First-visit splash: the logo and a little car, shown once per session. */
export const Splash = () => {
  const [show, setShow] = useState(() => {
    try {
      return !prefersReducedMotion() && !sessionStorage.getItem('autonova-splash');
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (!show) return;
    try {
      sessionStorage.setItem('autonova-splash', '1');
    } catch {
      // private mode: the splash simply shows again next visit
    }
    const timer = window.setTimeout(() => setShow(false), 1500);
    return () => window.clearTimeout(timer);
  }, [show]);

  return (
    <AnimatePresence>
      {show && (
        <m.div className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-bg" initial={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.45 } }} role="status" aria-label="Loading AutoNova">
          <m.div initial={{ opacity: 0, scale: 0.85 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.5 }} className="flex items-center gap-3">
            <LogoMark className="size-10" />
            <span className="text-2xl font-semibold tracking-tight">AutoNova</span>
          </m.div>
          <m.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.25 }} className="mt-1 text-sm text-ink-3">
            Smart vehicles, smart ownership.
          </m.p>
          <img src="/img/hero-car.webp" alt="" width={1200} height={800} className="mt-6 h-36 w-56 rounded-2xl object-cover object-[50%_60%] shadow-lg sm:h-44 sm:w-72" />
          <div className="mt-5 h-1 w-40 overflow-hidden rounded-full bg-line"><div className="splash-bar h-full w-full rounded-full bg-brand" /></div>
        </m.div>
      )}
    </AnimatePresence>
  );
};
