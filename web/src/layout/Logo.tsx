export const LogoMark = ({ className = 'size-8' }: { className?: string }) => (
  <svg viewBox="0 0 64 64" className={className} aria-hidden>
    <path d="M32 4 8 13v18c0 15 10.3 26.3 24 29 13.7-2.7 24-14 24-29V13Z" className="fill-brand" />
    <path d="M20 38h24l-3-9a4 4 0 0 0-3.8-3H26.8a4 4 0 0 0-3.8 3Z" className="fill-brand-ink" />
    <circle cx="24" cy="40" r="3.5" className="fill-brand stroke-brand-ink" strokeWidth="2" />
    <circle cx="40" cy="40" r="3.5" className="fill-brand stroke-brand-ink" strokeWidth="2" />
  </svg>
);

export const Logo = () => (
  <span className="flex items-center gap-2">
    <LogoMark className="size-6" />
    <span className="font-semibold tracking-tight text-ink">AutoNova</span>
  </span>
);
