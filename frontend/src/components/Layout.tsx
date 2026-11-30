/**
 * App shell: a rail with New research, the four screens and recent questions; content on the right.
 */
import React from 'react';
import type { QueryHistory, TabType } from '../types';

interface LayoutProps {
  activeTab: TabType;
  onTabChange: (tab: TabType) => void;
  onNewResearch: () => void;
  recent: QueryHistory[];
  onOpenRecent: (item: QueryHistory) => void;
  children: React.ReactNode;
}

const TABS: Array<{ id: TabType; label: string }> = [
  { id: 'chat', label: 'Chat' },
  { id: 'history', label: 'History' },
  { id: 'dashboard', label: 'Analytics' },
  { id: 'settings', label: 'Settings' },
];

export const Layout: React.FC<LayoutProps> = ({
  activeTab,
  onTabChange,
  onNewResearch,
  recent,
  onOpenRecent,
  children,
}) => (
  <div className="flex h-dvh flex-col bg-slate-950 text-slate-100 md:flex-row">
    <aside className="flex shrink-0 flex-col border-b border-slate-700 bg-slate-900 md:w-64 md:border-b-0 md:border-r">
      <div className="flex items-center justify-between gap-3 px-4 pt-3 md:block md:px-4 md:pt-5">
        <h1 className="px-2 text-[17px] font-semibold text-slate-100">MARA</h1>
        <button
          type="button"
          onClick={onNewResearch}
          className="flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-800 md:mt-4 md:w-full md:py-2"
        >
          <svg aria-hidden="true" className="h-4 w-4 text-slate-500" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M8 3v10M3 8h10" />
          </svg>
          New research
        </button>
      </div>

      <nav aria-label="Main navigation" className="grid grid-cols-4 gap-1 p-2 md:mt-3 md:flex md:flex-col md:px-4 md:py-0">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => onTabChange(tab.id)}
            aria-current={activeTab === tab.id ? 'page' : undefined}
            className={`rounded-md px-2 py-1.5 text-center text-sm transition-colors md:px-3 md:text-left ${
              activeTab === tab.id ? 'bg-slate-700 text-slate-100' : 'text-slate-500 hover:bg-slate-800 hover:text-slate-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {recent.length > 0 && (
        <section aria-labelledby="recent-heading" className="hidden min-h-0 flex-1 flex-col md:mt-6 md:flex">
          <h2 id="recent-heading" className="px-6 pb-2 text-xs text-slate-500">
            Recent
          </h2>
          <ul className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
            {recent.map((item) => (
              <li key={item.run_id}>
                <button
                  type="button"
                  title={item.query}
                  onClick={() => onOpenRecent(item)}
                  className="block w-full truncate rounded-md px-3 py-1.5 text-left text-[13px] text-slate-500 transition-colors hover:bg-slate-800 hover:text-slate-200"
                >
                  {item.query}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </aside>

    <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{children}</main>
  </div>
);
