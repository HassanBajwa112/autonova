/**
 * The living background: three soft colour fields that drift slowly behind the glass panels, a
 * faint dot grid, and a misty skyline photo along the bottom edge. Motion is transform-only (cheap on
 * the GPU) and is switched off for people who prefer reduced motion.
 */
export const AnimatedBackground = () => (
  <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden" aria-hidden>
    <div className="orb orb-a" />
    <div className="orb orb-b" />
    <div className="orb orb-c" />
    <div className="dot-grid absolute inset-0" />
    <div className="sky-photo absolute inset-x-0 bottom-0 h-56 sm:h-72" />
  </div>
);

/** A shield with a check that draws itself in: used for success moments. */
export const SuccessMark = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 64 64" role="img" aria-label="Success">
    <path className="draw-in" d="M32 5 9 14v17c0 15 9.8 25.7 23 28 13.2-2.3 23-13 23-28V14Z" fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" />
    <path className="draw-in draw-in-late" d="M21 32l8 8 15-17" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
