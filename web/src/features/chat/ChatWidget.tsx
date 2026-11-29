import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { MessageCircle, Send, X } from 'lucide-react';
import { api, errorMessage } from '../../api/client.ts';
import { Spinner } from '../../components/ui/index.ts';

interface Turn {
  role: 'user' | 'assistant';
  content: string;
}

const OPEN_EVENT = 'taxtron:open-chat';
export const openChat = () => window.dispatchEvent(new Event(OPEN_EVENT));

const SUGGESTIONS = ['How do I register my car?', 'How much tax will I pay?', 'How do I transfer ownership?', 'How do I set up MetaMask?'];

/** The help assistant (Claude, via the API). Only appears when the API has it configured. */
export const ChatWidget = () => {
  const { data } = useQuery({ queryKey: ['chat-status'], queryFn: () => api.get<{ enabled: boolean }>('/chat/status'), staleTime: Infinity, retry: false });
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const handler = () => setOpen(true);
    window.addEventListener(OPEN_EVENT, handler);
    return () => window.removeEventListener(OPEN_EVENT, handler);
  }, []);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [turns, sending]);

  if (!data?.enabled) return null;

  const send = async (text: string) => {
    const content = text.trim();
    if (!content || sending) return;
    const next = [...turns, { role: 'user' as const, content }].slice(-20);
    setTurns(next);
    setDraft('');
    setError(undefined);
    setSending(true);
    try {
      const { reply } = await api.post<{ reply: string }>('/chat', { messages: next });
      setTurns((all) => [...all, { role: 'assistant', content: reply }]);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send(draft);
  };

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="glass-strong fixed right-4 bottom-4 z-40 flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-medium text-ink shadow-lg hover:text-brand sm:right-6 sm:bottom-6"
        >
          <MessageCircle className="size-4" aria-hidden /> Ask a question
        </button>
      )}
      {open && (
        <section
          aria-label="AutoNova help assistant"
          className="glass-strong fixed inset-x-2 bottom-2 z-40 flex h-[min(36rem,calc(100dvh-1rem))] flex-col overflow-hidden rounded-2xl shadow-2xl sm:inset-x-auto sm:right-6 sm:bottom-6 sm:w-96"
        >
          <header className="flex items-center justify-between border-b border-line px-4 py-3">
            <div>
              <h2 className="font-semibold">AutoNova assistant</h2>
              <p className="text-xs text-ink-3">Registration, tax and transfers</p>
            </div>
            <button type="button" onClick={() => setOpen(false)} className="rounded-lg p-1.5 text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label="Close assistant">
              <X className="size-5" aria-hidden />
            </button>
          </header>
          <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
            {turns.length === 0 && (
              <div className="space-y-3">
                <p className="text-sm text-ink-2">Hi! Ask me anything about using AutoNova. I can't see your account, so never share your seed phrase or private key.</p>
                <div className="flex flex-wrap gap-2">
                  {SUGGESTIONS.map((s) => (
                    <button key={s} type="button" onClick={() => void send(s)} className="rounded-full border border-line-strong px-3 py-1.5 text-left text-sm hover:bg-surface-2">
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {turns.map((turn, index) => (
              <div key={index} className={clsx('flex', turn.role === 'user' ? 'justify-end' : 'justify-start')}>
                <p
                  className={clsx(
                    'max-w-[85%] rounded-2xl px-3.5 py-2 text-sm whitespace-pre-wrap',
                    turn.role === 'user' ? 'rounded-br-md bg-brand text-brand-ink' : 'rounded-bl-md bg-surface-2 text-ink',
                  )}
                >
                  <span className="sr-only">{turn.role === 'user' ? 'You: ' : 'Assistant: '}</span>
                  {turn.content}
                </p>
              </div>
            ))}
            {sending && (
              <p className="flex items-center gap-2 text-sm text-ink-3">
                <Spinner className="size-4" /> Thinking…
              </p>
            )}
            {error && <p className="rounded-lg bg-danger-soft p-3 text-sm text-danger">{error}</p>}
          </div>
          <form onSubmit={onSubmit} className="flex items-end gap-2 border-t border-line p-3">
            <label htmlFor="chat-input" className="sr-only">
              Your question
            </label>
            <textarea
              id="chat-input"
              ref={inputRef}
              rows={1}
              value={draft}
              maxLength={2000}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void send(draft);
                }
              }}
              placeholder="Ask a question…"
              className="max-h-28 min-h-10 flex-1 resize-none rounded-xl border border-line-strong bg-surface px-3 py-2 text-sm focus:border-brand focus:outline-none"
            />
            <button type="submit" disabled={!draft.trim() || sending} className="rounded-xl bg-brand p-2.5 text-brand-ink disabled:opacity-50" aria-label="Send">
              <Send className="size-4" aria-hidden />
            </button>
          </form>
        </section>
      )}
    </>
  );
};
