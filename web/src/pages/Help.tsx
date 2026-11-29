import { ChevronDown } from 'lucide-react';
import { Button, Card, PageHeader } from '../components/ui/index.ts';
import { taxtronChain } from '../wallet/config.ts';
import { openChat } from '../features/chat/ChatWidget.tsx';
import type { ReactNode } from 'react';

const FAQ: { q: string; a: ReactNode }[] = [
  {
    q: 'How do I set up MetaMask for AutoNova?',
    a: (
      <ol className="list-decimal space-y-1 pl-5">
        <li>Install the MetaMask extension in Chrome, Brave, Edge or Firefox.</li>
        <li>
          In MetaMask, add a network manually: name <strong>{taxtronChain.name}</strong>, RPC URL <code className="font-mono">{taxtronChain.rpcUrls.default.http[0]}</code>,
          chain ID <strong>{taxtronChain.id}</strong>, currency <strong>ETH</strong>. AutoNova will also offer to add it for you.
        </li>
        <li>This demonstration runs on a local test network. Use the test accounts provided by your instructor; test ETH has no real value.</li>
        <li>Come back here and choose “Sign in with MetaMask”.</li>
      </ol>
    ),
  },
  {
    q: 'Does signing in cost anything?',
    a: 'No. Signing in asks you to sign a message, which proves you own the wallet. It is not a transaction and costs nothing.',
  },
  {
    q: 'What do I need to bring to the inspection?',
    a: 'The vehicle, your original CNIC and the vehicle’s purchase or import documents. Arrive 10 minutes before your slot.',
  },
  {
    q: 'What happens after the inspection?',
    a: 'If the vehicle passes, the inspector approves it on the blockchain and assigns your number plate. Your application then shows “Approved, fee due”. Pay the registration fee and your digital certificate is issued to your wallet. If it does not pass, the application shows the reason and you can apply again.',
  },
  {
    q: 'How is annual tax calculated?',
    a: 'By vehicle class and engine size, with discounts for vehicles older than 5 and 10 years. See the Fees & tax page for the full table and a calculator. Tax is paid per calendar year, and unpaid years can be paid in any order.',
  },
  {
    q: 'How do I sell or transfer my vehicle?',
    a: 'The buyer needs a AutoNova account. Open the vehicle, choose “Transfer ownership”, find the buyer by their CNIC and send the request. An officer approves it, then the buyer completes it by paying the transfer fee. All tax must be paid first.',
  },
  {
    q: 'What is stored on the blockchain, and what is private?',
    a: 'The blockchain stores the plate, make, model, year, engine size, class, the owner’s wallet address, tax payments and transfers. Chassis and engine numbers are stored only as fingerprints (hashes). Your name, CNIC, email and phone stay in AutoNova’s private database.',
  },
  {
    q: 'Can I send my certificate to another wallet?',
    a: 'No. Certificates can only change hands through the official transfer process, so a vehicle’s record can never be moved without approval.',
  },
  {
    q: 'MetaMask says “nonce too high” or a transaction is stuck',
    a: 'This happens when the local test chain is restarted. In MetaMask open Settings → Advanced → Clear activity tab data, then try again.',
  },
];

export const Help = () => (
  <div className="mx-auto max-w-3xl">
    <PageHeader
      title="Help"
      description="Answers to common questions about registering a vehicle, paying tax and transferring ownership."
      action={
        <Button variant="secondary" onClick={openChat}>
          Ask the assistant
        </Button>
      }
    />
    <Card className="divide-y divide-line">
      {FAQ.map(({ q, a }) => (
        <details key={q} className="group px-5 py-1 sm:px-6">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 font-semibold [&::-webkit-details-marker]:hidden">
            {q}
            <ChevronDown className="size-5 shrink-0 text-ink-3 transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <div className="pb-5 text-ink-2">{a}</div>
        </details>
      ))}
    </Card>
  </div>
);
