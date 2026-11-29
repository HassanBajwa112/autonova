import { Compass } from 'lucide-react';
import { ButtonLink, EmptyState } from '../components/ui/index.ts';

export const NotFound = () => (
  <div className="mx-auto max-w-xl py-10">
    <EmptyState icon={Compass} title="Page not found" action={<ButtonLink to="/">Back to home</ButtonLink>}>
      The page you were looking for doesn't exist or has moved.
    </EmptyState>
  </div>
);
