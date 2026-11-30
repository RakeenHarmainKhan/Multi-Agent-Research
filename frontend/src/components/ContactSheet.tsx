/**
 * Every source retrieved for an answer, shown as numbered frames; the cited ones are ringed in amber.
 * Frame ids are `${prefix}-${n}`, the targets of the report's [n] links.
 */
import React from 'react';
import { hostOf } from '../utils/helpers';
import type { Frame } from '../utils/helpers';

// The first rows stay in view; the rest sit behind "Show all".
const VISIBLE_FRAMES = 12;

interface ContactSheetProps {
  frames: Frame[];
  citedIds: Set<number>;
  prefix: string;
  /** Frame under the pointer or keyboard focus, here or on its [n] mark. */
  active: number | null;
  selected: number | null;
  onSelect: (id: number | null) => void;
}

export const ContactSheet: React.FC<ContactSheetProps> = ({ frames, citedIds, prefix, active, selected, onSelect }) => {
  const cited = frames.filter((f) => citedIds.has(f.id)).length;
  const chosen = frames.find((f) => f.id === selected);

  const renderFrame = (frame: Frame, order: number) => {
    const isCited = citedIds.has(frame.id);
    const isLit = active === frame.id || selected === frame.id;
    return (
      <button
        key={frame.id}
        id={`${prefix}-${frame.id}`}
        type="button"
        data-frame={frame.id}
        aria-pressed={selected === frame.id}
        aria-label={`Source ${frame.id}${isCited ? ', cited' : ''}: ${frame.title}`}
        onClick={() => onSelect(selected === frame.id ? null : frame.id)}
        style={{ animationDelay: `${Math.min(order, 11) * 45}ms` }}
        className={`frame-develop flex h-[5.5rem] min-w-0 flex-col rounded-md border p-2.5 text-left text-xs leading-snug transition-colors ${
          isCited ? 'border-blue-500 text-slate-100' : 'border-slate-700 text-slate-500 hover:text-slate-300'
        } ${isLit ? 'bg-slate-800' : 'bg-transparent hover:bg-slate-900'} ${
          selected === frame.id ? 'ring-2 ring-inset ring-blue-500' : ''
        }`}
      >
        <span className={`mb-1 font-mono text-[11px] tabular-nums ${isCited ? 'text-blue-400' : 'text-slate-500'}`}>
          {String(frame.id).padStart(2, '0')}
        </span>
        <span className="line-clamp-2 break-words">{frame.title}</span>
        <span className="mt-auto truncate text-[11px] text-slate-500">
          {hostOf(frame.url) || (frame.type === 'academic' ? 'Paper' : 'Web')}
        </span>
      </button>
    );
  };

  const grid = 'grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4';

  return (
    <section aria-label="Sources" className="mt-8 border-t border-slate-700 pt-4">
      <p className="mb-3 text-xs text-slate-500">
        <span className="tabular-nums">{frames.length}</span> {frames.length === 1 ? 'source' : 'sources'} retrieved,{' '}
        <span className="tabular-nums text-blue-400">{cited}</span> cited
      </p>
      <div className={grid}>{frames.slice(0, VISIBLE_FRAMES).map(renderFrame)}</div>
      {frames.length > VISIBLE_FRAMES && (
        <details className="group mt-2">
          <summary className="cursor-pointer list-none text-xs text-slate-500 hover:text-slate-200 [&::-webkit-details-marker]:hidden">
            <span className="group-open:hidden">Show all {frames.length} sources</span>
            <span className="hidden group-open:inline">Show fewer</span>
          </summary>
          <div className={`${grid} mt-2`}>{frames.slice(VISIBLE_FRAMES).map((f, i) => renderFrame(f, i))}</div>
        </details>
      )}

      {chosen && (
        <div className="mt-3 rounded-md border border-slate-700 p-4 text-sm">
          <div className="flex items-start justify-between gap-4">
            <p className="min-w-0 break-words font-medium text-slate-100">
              <span className="mr-2 font-mono text-xs tabular-nums text-blue-400">
                {String(chosen.id).padStart(2, '0')}
              </span>
              {chosen.url ? (
                <a
                  href={chosen.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline decoration-slate-600 underline-offset-4 hover:decoration-slate-300"
                >
                  {chosen.title}
                </a>
              ) : (
                chosen.title
              )}
            </p>
            <button
              type="button"
              onClick={() => onSelect(null)}
              aria-label="Close source"
              className="shrink-0 rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-slate-200"
            >
              <svg aria-hidden="true" className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="m4 4 8 8M12 4l-8 8" />
              </svg>
            </button>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {[hostOf(chosen.url), chosen.type === 'academic' ? 'Academic' : 'Web', citedIds.has(chosen.id) ? 'Cited' : 'Retrieved, not cited']
              .filter(Boolean)
              .join(' · ')}
          </p>
          {chosen.excerpt && <p className="mt-3 line-clamp-5 leading-relaxed text-slate-300">{chosen.excerpt}</p>}
        </div>
      )}
    </section>
  );
};
