import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { normalizePlate, formatPkr } from '@taxtron/shared';
import { useMe, usePricing } from '../api/queries.ts';
import { ButtonLink } from '../components/ui/index.ts';
import { Reveal, StaggerItem, StaggerList } from '../motion/Motion.tsx';

/** The one bold element on the page: a number plate you can type into. */
const PlateCheck = () => {
  const navigate = useNavigate();
  const [plate, setPlate] = useState('');
  return (
    <form
      role="search"
      className="glass rounded-[1.75rem] p-6 sm:p-8"
      onSubmit={(event) => {
        event.preventDefault();
        if (plate.trim()) navigate(`/verify/${encodeURIComponent(normalizePlate(plate))}`);
      }}
    >
      <label htmlFor="plate-check" className="block text-sm text-ink-3">
        Check a number plate
      </label>
      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-stretch">
        <input
          id="plate-check"
          value={plate}
          onChange={(e) => setPlate(e.target.value)}
          placeholder="ABC-123"
          autoComplete="off"
          spellCheck={false}
          className="h-16 w-full min-w-0 rounded-xl border-[3px] border-[#12211a] bg-[#fbfaf3] px-4 text-center font-mono text-2xl font-bold tracking-[0.18em] text-[#12211a] uppercase placeholder:text-[#12211a]/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 sm:text-3xl"
        />
        <button type="submit" className="h-16 shrink-0 rounded-xl bg-brand px-7 font-medium text-brand-ink hover:bg-brand-hover">
          Check
        </button>
      </div>
      <p className="mt-4 text-sm text-ink-3">Shows registration and this year's tax. Never the owner's details.</p>
    </form>
  );
};

export const Home = () => {
  const { data: user } = useMe();
  const { data: pricing } = usePricing();

  return (
    <div className="relative space-y-20 pt-4 sm:pt-10">
      <div className="hero-photo" aria-hidden />
      <section className="grid items-center gap-12 lg:grid-cols-[1.1fr_1fr]">
        <div>
          <h1 className="max-w-lg text-[2.5rem] leading-[1.1] font-semibold tracking-tight text-ink sm:text-5xl">
            Vehicle registration and tax, on a record no one can quietly change.
          </h1>
          <p className="mt-5 max-w-md text-lg text-ink-2">Register, pay and transfer from your wallet. Every step is kept on a public ledger.</p>
          <div className="mt-8 flex flex-wrap items-center gap-5">
            {user ? (
              <ButtonLink to={user.role === 'citizen' ? '/dashboard' : '/console'} size="lg">
                Go to your account
              </ButtonLink>
            ) : (
              <ButtonLink to="/sign-in" size="lg">
                Sign in with MetaMask
              </ButtonLink>
            )}
            <Link to="/help" className="text-ink-2 underline-offset-4 hover:text-ink hover:underline">
              How it works
            </Link>
          </div>
        </div>
        <div className="space-y-4">
          <div className="glass overflow-hidden rounded-[1.75rem] p-1.5">
            <img src="/img/hero-car.webp" alt="A deep green hatchback in a quiet studio" width={1200} height={800} className="photo-drift h-48 w-full rounded-[1.4rem] object-cover object-[50%_60%] sm:h-56" />
          </div>
          <Reveal delay={0.15}>
            <PlateCheck />
          </Reveal>
        </div>
      </section>

      <Reveal>
      <section aria-labelledby="steps" className="max-w-3xl">
        <h2 id="steps" className="text-lg font-semibold tracking-tight">
          How registration works
        </h2>
        <StaggerList as="ol" className="mt-6 grid gap-8 sm:grid-cols-3">
          {[
            ['Apply', 'Enter the chassis number and book an inspection.'],
            ['Get approved', 'The inspector checks the vehicle and assigns your plate.'],
            ['Pay', `Pay the ${pricing ? formatPkr(pricing.fees.registrationFeePkr) : 'registration'} fee and receive your certificate.`],
          ].map(([title, text], index) => (
            <StaggerItem as="li" key={title}>
              <p className="text-sm text-ink-3">{index + 1}</p>
              <p className="mt-1 font-medium">{title}</p>
              <p className="mt-1 text-sm text-ink-2">{text}</p>
            </StaggerItem>
          ))}
        </StaggerList>
      </section>
      </Reveal>
    </div>
  );
};
