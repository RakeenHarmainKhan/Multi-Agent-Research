/**
 * Main application component with routing and layout.
Tab based navigation (routes to appropriate comp based on tab) 
*/
import React, { useCallback, useEffect, useState } from 'react';
import { Layout } from './components/Layout';
import { ChatInterface } from './components/ChatInterface';
import { Dashboard } from './components/Dashboard';
import { ResearchHistory } from './components/ResearchHistory';
import { Settings } from './components/Settings';
import { apiService } from './services/api';
import type { QueryHistory, TabType } from './types';

const TABS: TabType[] = ['chat', 'dashboard', 'history', 'settings'];
const RECENT_LIMIT = 12;

/** Newest completed questions first, each question once. */
const toRecent = (history: QueryHistory[]): QueryHistory[] => {
  const seen = new Set<string>();
  return [...history]
    .filter((item) => item.status === 'completed')
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .filter((item) => !seen.has(item.query) && seen.add(item.query))
    .slice(0, RECENT_LIMIT);
};

const App: React.FC = () => {
  // Restore the saved tab on first render (lazy initializer; no effect + re-render needed)
  const [activeTab, setActiveTab] = useState<TabType>(() => {
    const savedTab = localStorage.getItem('mara_active_tab') as TabType | null;
    return savedTab && TABS.includes(savedTab) ? savedTab : 'chat';
  });
  // A new key remounts the chat: a fresh conversation, or a past run opened from the rail.
  const [chat, setChat] = useState<{ key: number; run?: { query: string; runId: string } }>({ key: 0 });
  const [recent, setRecent] = useState<QueryHistory[]>([]);

  const refreshRecent = useCallback(() => {
    apiService
      .getQueryHistory(50)
      .then((history) => setRecent(toRecent(history)))
      .catch(() => setRecent([]));
  }, []);

  useEffect(refreshRecent, [refreshRecent]);

  // Save tab changes
  const handleTabChange = (tab: TabType) => {
    setActiveTab(tab);
    localStorage.setItem('mara_active_tab', tab);
  };

  const openRun = (item: QueryHistory) => {
    setChat((c) => ({ key: c.key + 1, run: { query: item.query, runId: item.run_id } }));
    handleTabChange('chat');
  };

  return (
    <Layout
      activeTab={activeTab}
      onTabChange={handleTabChange}
      onNewResearch={() => {
        setChat((c) => ({ key: c.key + 1 }));
        handleTabChange('chat');
      }}
      recent={recent}
      onOpenRecent={openRun}
    >
      <div className={activeTab === 'chat' ? 'h-full flex flex-col' : 'hidden'}>
        <ChatInterface key={chat.key} initialRun={chat.run} onAnswered={refreshRecent} />
      </div>
      {activeTab === 'dashboard' && <Dashboard />}
      {activeTab === 'history' && <ResearchHistory onOpen={openRun} />}
      {activeTab === 'settings' && <Settings />}
    </Layout>
  );
};

export default App;
