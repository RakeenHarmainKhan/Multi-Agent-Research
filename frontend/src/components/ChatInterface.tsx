/**
 * Research chat: the question, the route MARA took, the answer with its contact sheet of sources,
 * and suggested follow-up questions. Sends thread_id and recent messages with each question.
 */
import React, { useState, useRef, useEffect, useMemo } from 'react';
import { useResearch } from '../hooks/useResearch';
import { MarkdownRenderer } from './MarkdownRenderer';
import { ContactSheet } from './ContactSheet';
import { downloadTextFile, framesFor } from '../utils/helpers';
import type { Citation, Message, ResearchMode } from '../types';

const NO_CITATIONS: Citation[] = [];

// What each backend agent is doing, shown while the answer is on its way.
const STAGE_LABELS: Record<string, string> = {
  input_guard: 'Checking the question',
  intent_classifier: 'Deciding how much research it needs',
  simple_chat: 'Writing the answer',
  planner: 'Planning searches',
  researcher: 'Searching sources',
  writer: 'Writing the cited answer',
};

const ROUTE_LABELS: Record<string, string> = {
  CHAT: 'Direct answer',
  LOOKUP: 'Cited lookup',
  RESEARCH: 'Research report',
};

const STARTERS = [
  { question: 'What is the difference between RAG and fine-tuning?', route: 'Direct answer' },
  { question: 'Who won the 2023 Nobel Prize in Chemistry, and for what?', route: 'Cited lookup' },
  { question: 'How well do heat pumps work in very cold climates?', route: 'Research report' },
];

// The writer ends with a follow-up list that the backend strips; hide it while it streams in.
const FOLLOW_UPS_TAIL = /\n[^\w\n]*follow[- ]?up questions[\s\S]*$/i;

interface ChatInterfaceProps {
  /** A past run to open, from the recent list. */
  initialRun?: { query: string; runId: string };
  /** Called after each answer arrives, so the recent list can refresh. */
  onAnswered?: () => void;
}

export const ChatInterface: React.FC<ChatInterfaceProps> = ({ initialRun, onAnswered }) => {
  const [input, setInput] = useState('');
  const [mode, setMode] = useState<ResearchMode>('auto');
  const [elapsed, setElapsed] = useState(0);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const {
    messages,
    isLoading,
    error,
    executeResearch,
    regenerate,
    loadRun,
    redactions,
    stage,
    draft,
  } = useResearch();

  useEffect(() => {
    if (initialRun) loadRun(initialRun.query, initialRun.runId);
    // Runs once: a different run remounts this component with a new key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, isLoading, draft]);

  useEffect(() => {
    if (!isLoading) return;
    setElapsed(0);
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [isLoading]);

  // Grow the composer with its text, up to a limit.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [input]);

  const ask = async (query: string) => {
    await executeResearch(query, mode);
    onAnswered?.();
  };

  const handleSend = async () => {
    if (!input.trim() || isLoading) return;
    const query = input.trim();
    setInput('');
    await ask(query);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const visibleDraft = draft.replace(FOLLOW_UPS_TAIL, '');

  return (
    <div className="flex h-full flex-col bg-slate-950">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[760px] px-5 py-8 md:py-12">
          {messages.length === 0 ? (
            <div className="pt-[8vh]">
              <h2 className="text-2xl font-medium text-slate-100 sm:text-[1.75rem]">Ask MARA a question</h2>
              <p className="mt-3 max-w-[60ch] leading-relaxed text-slate-500">
                MARA decides how much work each question needs: a direct answer, a lookup with citations, or a
                research report that shows every source it read.
              </p>
              <ul className="mt-8 divide-y divide-slate-700 border-y border-slate-700">
                {STARTERS.map(({ question, route }) => (
                  <li key={question}>
                    <button
                      type="button"
                      onClick={() => ask(question)}
                      className="flex w-full items-baseline justify-between gap-4 py-3.5 text-left text-slate-300 transition-colors hover:text-slate-50"
                    >
                      <span>{question}</span>
                      <span className="shrink-0 text-xs text-slate-500">{route}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="space-y-10">
              {messages.map((message, idx) =>
                message.role === 'user' ? (
                  <div key={idx} className="flex justify-end">
                    <p className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-slate-800 px-4 py-2.5 text-slate-100">
                      {message.content}
                    </p>
                  </div>
                ) : (
                  <AssistantMessage
                    key={idx}
                    message={message}
                    prefix={`cite-${idx}`}
                    isLast={idx === messages.length - 1}
                    isLoading={isLoading}
                    redactions={idx === messages.length - 1 ? redactions : []}
                    onAsk={ask}
                    onRegenerate={async () => {
                      await regenerate(mode);
                      onAnswered?.();
                    }}
                  />
                ),
              )}

              {isLoading && (
                <div>
                  <p role="status" aria-live="polite" className="flex items-baseline gap-3 text-sm text-slate-400">
                    <span>{(stage && STAGE_LABELS[stage]) || 'Preparing a response'}</span>
                    <span aria-hidden="true" className="font-mono text-xs tabular-nums text-slate-500">{elapsed}s</span>
                  </p>
                  {visibleDraft && (
                    <div className="mt-4">
                      <MarkdownRenderer content={visibleDraft} citationIds={[]} citationPrefix="draft" />
                    </div>
                  )}
                </div>
              )}

              {error && (
                <p role="alert" className="rounded-md border border-red-400/40 bg-red-500/10 p-4 text-sm text-red-200">
                  {error}
                </p>
              )}
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>
      </div>

      <div className="px-4 pb-4 pt-2 md:pb-6">
        <div className="mx-auto w-full max-w-[760px] rounded-2xl border border-slate-700 bg-slate-900 p-3 transition-colors focus-within:border-blue-500">
          <textarea
            ref={textareaRef}
            aria-label="Research question"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask a question"
            rows={1}
            disabled={isLoading}
            className="block w-full resize-none bg-transparent px-1 py-1 text-slate-100 placeholder-slate-500 focus:outline-none disabled:opacity-60"
          />
          <div className="mt-2 flex items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs text-slate-500">
              <span className="sr-only sm:not-sr-only">Mode</span>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as ResearchMode)}
                className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-300 hover:border-slate-600 focus:outline-none focus-visible:border-blue-500"
              >
                <option value="auto">Automatic</option>
                <option value="research">Web research</option>
              </select>
            </label>
            <div className="flex items-center gap-3">
              <span className="hidden text-xs text-slate-500 sm:inline">Shift+Enter for a new line</span>
              <button
                type="button"
                onClick={handleSend}
                disabled={!input.trim() || isLoading}
                className="rounded-lg bg-blue-500 px-4 py-1.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-blue-300 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-500"
              >
                Send
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

interface AssistantMessageProps {
  message: Message;
  prefix: string;
  isLast: boolean;
  isLoading: boolean;
  redactions: string[];
  onAsk: (question: string) => void;
  onRegenerate: () => void;
}

const AssistantMessage: React.FC<AssistantMessageProps> = ({
  message,
  prefix,
  isLast,
  isLoading,
  redactions,
  onAsk,
  onRegenerate,
}) => {
  const [active, setActive] = useState<number | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  const citations = message.citations ?? NO_CITATIONS;
  const citationIds = useMemo(() => citations.map((c) => c.id), [citations]);
  const frames = framesFor(message.sources ?? [], citations);
  const citedIds = new Set(citationIds);
  const route = message.intent ? ROUTE_LABELS[message.intent] : undefined;

  // Light up the [n] marks for the frame in focus.
  useEffect(() => {
    const marks = bodyRef.current?.querySelectorAll<HTMLAnchorElement>(`a[href="#${prefix}-${active}"]`) ?? [];
    marks.forEach((m) => m.classList.add('cite-active'));
    return () => marks.forEach((m) => m.classList.remove('cite-active'));
  }, [active, prefix]);

  // One listener pair links [n] marks and frames, in both directions.
  const idFrom = (target: EventTarget): number | null => {
    const el = (target as HTMLElement).closest<HTMLElement>('[data-frame], a[href^="#cite-"]');
    if (!el) return null;
    const raw = el.dataset.frame ?? el.getAttribute('href')?.split('-').pop();
    return raw ? Number(raw) : null;
  };

  const copy = async () => {
    await navigator.clipboard.writeText(message.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const actionClass = 'rounded px-2 py-1 text-xs text-slate-500 transition-colors hover:bg-slate-800 hover:text-slate-200 disabled:opacity-50';

  return (
    <article
      ref={bodyRef}
      onMouseOver={(e) => setActive(idFrom(e.target))}
      onMouseLeave={() => setActive(null)}
      onFocus={(e) => setActive(idFrom(e.target))}
      onBlur={() => setActive(null)}
      onClick={(e) => {
        const link = (e.target as HTMLElement).closest('a[href^="#cite-"]');
        if (link) setSelected(idFrom(link));
      }}
    >
      {(route || message.executionTime != null) && (
        <p className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-slate-500">
          {route && <span className="font-medium text-slate-300">{route}</span>}
          <span className="font-mono tabular-nums">
            {[
              frames.length > 0 && `${frames.length} ${frames.length === 1 ? 'source' : 'sources'}`,
              frames.length > 0 && `${citedIds.size} cited`,
              message.executionTime != null && `${message.executionTime.toFixed(1)} s`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </p>
      )}

      <MarkdownRenderer content={message.content} citationIds={citationIds} citationPrefix={prefix} />

      {redactions.length > 0 && (
        <p className="mt-4 text-xs text-slate-500">Masked before processing: {redactions.join(', ')}.</p>
      )}

      {frames.length > 0 && (
        <ContactSheet
          frames={frames}
          citedIds={citedIds}
          prefix={prefix}
          active={active}
          selected={selected}
          onSelect={setSelected}
        />
      )}

      <div className="mt-4 flex gap-1">
        <button type="button" onClick={copy} className={actionClass}>
          {copied ? 'Copied' : 'Copy'}
        </button>
        <button
          type="button"
          onClick={() => downloadTextFile(message.content, `MARA_Report_${new Date().getTime()}.md`)}
          className={actionClass}
        >
          Download .md
        </button>
        {isLast && (
          <button type="button" onClick={onRegenerate} disabled={isLoading} className={actionClass}>
            Regenerate
          </button>
        )}
      </div>

      {isLast && !isLoading && (message.followUps?.length ?? 0) > 0 && (
        <div role="group" aria-label="Suggested follow-up questions" className="mt-6 flex flex-wrap gap-2">
          {message.followUps!.map((question) => (
            <button
              key={question}
              type="button"
              onClick={() => onAsk(question)}
              className="flex items-center gap-2 rounded-full border border-blue-500/40 px-3.5 py-1.5 text-left text-sm text-slate-200 transition-colors hover:border-blue-500 hover:bg-blue-500/10 hover:text-slate-50"
            >
              <svg aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-blue-400" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" />
              </svg>
              {question}
            </button>
          ))}
        </div>
      )}
    </article>
  );
};
