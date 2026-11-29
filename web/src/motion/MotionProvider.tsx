import type { ReactNode } from 'react';
import { LazyMotion, MotionConfig, domAnimation } from 'motion/react';

/**
 * App-wide motion settings.
 * - `LazyMotion` + `domAnimation` loads only the animation features we use (a fraction of the
 *   full library), and `strict` makes sure components use the lightweight `m` element.
 * - `reducedMotion="user"` turns movement into simple fades for anyone who asked their device to
 *   reduce motion, which is an accessibility requirement and not a nicety.
 */
export const MotionProvider = ({ children }: { children: ReactNode }) => (
  <LazyMotion features={domAnimation} strict>
    <MotionConfig reducedMotion="user" transition={{ type: 'tween', ease: [0.22, 1, 0.36, 1], duration: 0.4 }}>
      {children}
    </MotionConfig>
  </LazyMotion>
);
