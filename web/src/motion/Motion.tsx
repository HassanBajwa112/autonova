import type { ReactNode } from 'react';
import { m, useInView, useMotionValue, useTransform, animate, useReducedMotion } from 'motion/react';
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router';
import { fadeUp, stagger } from './variants.ts';

/** Fades and slides the page in when the route changes. */
export const PageTransition = ({ children }: { children: ReactNode }) => {
  const { pathname } = useLocation();
  const reduced = useReducedMotion();
  return (
    <m.div key={pathname} initial={reduced ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }}>
      {children}
    </m.div>
  );
};

/** Reveals its content as it scrolls into view. */
export const Reveal = ({ children, delay = 0, className }: { children: ReactNode; delay?: number; className?: string }) => {
  const reduced = useReducedMotion();
  return (
    <m.div className={className} variants={fadeUp} initial={reduced ? false : 'hidden'} whileInView="show" viewport={{ once: true, margin: '0px 0px -8% 0px' }} transition={{ delay }}>
      {children}
    </m.div>
  );
};

/** A list or grid whose items enter in sequence. Pair with <StaggerItem>. */
export const StaggerList = ({ children, className, as = 'div', gap = 0.06 }: { children: ReactNode; className?: string; as?: 'div' | 'ul' | 'ol'; gap?: number }) => {
  const Tag = m[as];
  const reduced = useReducedMotion();
  return (
    <Tag className={className} variants={stagger(gap)} initial={reduced ? false : 'hidden'} animate="show">
      {children}
    </Tag>
  );
};

export const StaggerItem = ({ children, className, as = 'div' }: { children: ReactNode; className?: string; as?: 'div' | 'li' }) => {
  const Tag = m[as];
  return (
    <Tag className={className} variants={fadeUp}>
      {children}
    </Tag>
  );
};

/** A number that counts up to its value when it appears. */
export const CountUp = ({ value, format = (n: number) => Math.round(n).toLocaleString('en-PK'), className }: { value: number; format?: (n: number) => string; className?: string }) => {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true });
  const reduce = useReducedMotion();
  const motionValue = useMotionValue(reduce ? value : 0);
  const text = useTransform(motionValue, (latest) => format(latest));

  useEffect(() => {
    if (!inView || reduce) {
      motionValue.set(value);
      return;
    }
    const controls = animate(motionValue, value, { duration: 1.1, ease: [0.22, 1, 0.36, 1] });
    return () => controls.stop();
  }, [inView, value, reduce, motionValue]);

  return (
    <m.span ref={ref} className={className}>
      {text}
    </m.span>
  );
};
