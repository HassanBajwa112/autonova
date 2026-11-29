import Anthropic from '@anthropic-ai/sdk';
import { formatPkr } from '@taxtron/shared';
import type { Config } from '../../config.ts';
import type { ChainService } from '../../chain/service.ts';
import { logger } from '../../logger.ts';
import { HttpError, unavailable } from '../../lib/errors.ts';

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatService {
  readonly enabled: boolean;
  reply(history: ChatTurn[]): Promise<string>;
}

const BASE_PROMPT = `You are the AutoNova help assistant. AutoNova is a blockchain-based vehicle registration and taxation service for Pakistan, run as a demonstration on a local Ethereum test network.

Your job is to explain how AutoNova works and guide citizens through it. Be warm, concise and practical: short paragraphs or numbered steps, plain language, no jargon unless the user uses it first. Amounts are in Pakistani rupees (PKR), paid in test ETH at the rate shown below.

How AutoNova works:
1. Sign in: connect a MetaMask wallet and sign a free message (no fee, no transaction). New users then enter their name, father's name, CNIC, email and phone.
2. Register a vehicle: enter the chassis number. If it is in the manufacturer catalog, the details fill in automatically; otherwise enter them manually. Pick an inspection appointment (Monday to Saturday, 09:00-12:00 and 14:00-15:30, Pakistan time, from tomorrow up to 30 days ahead).
3. Inspection: bring the vehicle and original CNIC. The inspector checks it and, if it passes, approves it on the blockchain and assigns a number plate. If it fails, the application shows the reason.
4. Pay the registration fee from the "My applications" page. Paying creates the vehicle's digital certificate (an NFT) in the owner's wallet. Certificates cannot be sent to another wallet directly.
5. Annual tax: pay each calendar year from "Pay tax". Unpaid years can be paid in any order.
6. Transfer ownership: the seller searches for the buyer by CNIC (the buyer needs a AutoNova account), requests the transfer, an admin approves it, then the buyer completes it by paying the transfer fee. All tax must be paid before a transfer.
7. Anyone can check a plate on the public "Verify a vehicle" page.

Rules for you:
- You cannot see or change anyone's account, applications, payments or vehicles. If someone asks about their own case, explain where in the app to look, or to contact support through the Contact page.
- Never ask for or accept private keys, seed phrases, passwords or full CNIC numbers. If someone shares a seed phrase or private key, tell them to treat that wallet as compromised.
- This is a demonstration on a test network: test ETH has no real value. Do not give legal, tax-planning or investment advice; for official rules, refer people to their provincial Excise & Taxation department.
- Only answer questions about AutoNova, vehicle registration and vehicle tax. Politely decline anything else.
- If you don't know something, say so rather than guessing.`;

const PRICING_TTL_MS = 10 * 60 * 1000;

export const createChatService = (config: Config, chain: ChainService): ChatService => {
  const { apiKey, model } = config.anthropic;
  const client = apiKey ? new Anthropic({ apiKey, maxRetries: 2, timeout: 60_000 }) : undefined;

  let pricing: { text: string; at: number } | undefined;

  /** Fees and the tax schedule, read from the contract so the assistant never quotes stale numbers. */
  const pricingText = async (): Promise<string> => {
    if (pricing && Date.now() - pricing.at < PRICING_TTL_MS) return pricing.text;
    try {
      const [fees, schedule] = await Promise.all([chain.fees(), chain.taxSchedule()]);
      const pkrPerEth = 1e18 / Number(fees.weiPerPkr);
      const lines = [
        `Current prices (read live from the AutoNova contract; demo rate PKR ${pkrPerEth.toLocaleString('en-PK')} = 1 test ETH):`,
        `- Registration fee: ${formatPkr(fees.registrationFeePkr)}`,
        `- Transfer fee: ${formatPkr(fees.transferFeePkr)}`,
        'Annual tax by vehicle class and engine size:',
        ...Object.entries(schedule.classes).map(
          ([name, bands]) =>
            `- ${name}: ${bands
              .map((b) => `${b.maxEngineCC === null ? 'above' : `up to ${b.maxEngineCC}cc`} ${formatPkr(b.amountPkr)}`)
              .join('; ')}`,
        ),
        `Age discounts: ${schedule.ageDiscounts
          .map((d) => `${d.discountPercent}% off when older than ${d.olderThanYears} years`)
          .join('; ')}.`,
      ];
      pricing = { text: lines.join('\n'), at: Date.now() };
    } catch (error) {
      logger.warn({ err: error }, 'Could not read pricing for the assistant');
      pricing = { text: 'Current prices are temporarily unavailable; refer users to the Pricing page.', at: Date.now() };
    }
    return pricing.text;
  };

  return {
    enabled: client !== undefined,

    async reply(history) {
      if (!client) throw unavailable('The help assistant is not configured. Set ANTHROPIC_API_KEY in api/.env.');

      try {
        const response = await client.beta.messages.create({
          model,
          max_tokens: 16000,
          // Short support answers: low effort keeps replies quick without changing the model.
          output_config: { effort: 'low' },
          // If the model declines a message, retry it on the API's recommended fallback model.
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          // The system prompt only changes when contract prices do, so cache it.
          system: [{ type: 'text', text: `${BASE_PROMPT}\n\n${await pricingText()}`, cache_control: { type: 'ephemeral' } }],
          messages: history,
        });

        if (response.stop_reason === 'refusal') {
          return "Sorry, I can't help with that. I can answer questions about registering a vehicle, paying tax or transferring ownership on AutoNova.";
        }
        const text = response.content
          .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === 'text')
          .map((block) => block.text)
          .join('\n')
          .trim();
        return text || "Sorry, I couldn't come up with an answer. Could you rephrase the question?";
      } catch (error) {
        if (error instanceof Anthropic.RateLimitError) {
          throw new HttpError(429, 'assistant_busy', 'The assistant is busy right now. Please try again in a minute.');
        }
        if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
          logger.error({ status: error.status }, 'Anthropic API key rejected');
          throw unavailable('The help assistant is misconfigured. Please contact support.');
        }
        if (error instanceof Anthropic.BadRequestError) {
          logger.error({ err: error.message }, 'Anthropic rejected the chat request');
          throw new HttpError(400, 'assistant_error', 'The assistant could not process that message.');
        }
        if (error instanceof Anthropic.APIConnectionError || error instanceof Anthropic.APIError) {
          logger.warn({ err: error.message }, 'Anthropic API unavailable');
          throw unavailable('The help assistant is temporarily unavailable. Please try again shortly.');
        }
        throw error;
      }
    },
  };
};
