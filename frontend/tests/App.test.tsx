import { StrictMode } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { apiService } from '../src/services/api';

vi.mock('../src/services/api', () => ({
  apiService: {
    executeResearch: vi.fn(),
    getRun: vi.fn(),
    getSystemStats: vi.fn().mockReturnValue(new Promise(() => {})),
    checkHealth: vi.fn().mockReturnValue(new Promise(() => {})),
    getQueryHistory: vi.fn().mockResolvedValue([]),
  },
}));

const RESPONSE = { thread_id: 't1', status: 'completed' as const, report: 'LoRA adds low-rank updates.', citations: [], sources: [] };

describe('App tab persistence', () => {
  it('opens the chat tab by default', () => {
    render(<App />);
    expect(screen.getByText('Ask MARA a question')).toBeVisible();
  });

  it('restores the saved tab on first render', () => {
    localStorage.setItem('mara_active_tab', 'settings');
    render(<App />);
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument();
  });

  it('ignores an invalid saved tab', () => {
    localStorage.setItem('mara_active_tab', 'nonsense');
    render(<App />);
    expect(screen.getByText('Ask MARA a question')).toBeVisible();
  });

  it('saves the tab when it changes', async () => {
    render(<App />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Settings' }));
    expect(localStorage.getItem('mara_active_tab')).toBe('settings');
  });
});

describe('rail', () => {
  it('New research starts an empty conversation', async () => {
    vi.mocked(apiService.executeResearch).mockResolvedValueOnce(RESPONSE);
    render(<App />);
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText('Ask a question'), 'what is lora');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText('LoRA adds low-rank updates.');
    await user.click(screen.getByRole('button', { name: 'New research' }));
    expect(screen.queryByText('LoRA adds low-rank updates.')).not.toBeInTheDocument();
    expect(screen.getByText('Ask MARA a question')).toBeVisible();
  });

  it('opens a recent question with its saved answer', async () => {
    vi.mocked(apiService.getQueryHistory).mockResolvedValueOnce([
      { id: 1, run_id: 'r1', thread_id: 't1', query: 'what is lora', status: 'completed', created_at: '2025-01-01T00:00:00Z' },
      { id: 2, run_id: 'r2', thread_id: 't2', query: 'a failed one', status: 'failed', created_at: '2025-01-02T00:00:00Z' },
    ]);
    vi.mocked(apiService.getRun).mockResolvedValueOnce(RESPONSE);
    render(<App />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'what is lora' }));
    expect(await screen.findByText('LoRA adds low-rank updates.')).toBeInTheDocument();
    expect(apiService.getRun).toHaveBeenCalledWith('r1');
    expect(screen.queryByRole('button', { name: 'a failed one' })).not.toBeInTheDocument();
  });

  it('View report in History opens the run in Chat with its sources', async () => {
    const history = [
      { id: 1, run_id: 'r1', thread_id: 't1', query: 'what is lora', status: 'completed' as const, created_at: '2025-01-01T00:00:00Z' },
    ];
    vi.mocked(apiService.getQueryHistory).mockResolvedValueOnce(history).mockResolvedValueOnce(history);
    vi.mocked(apiService.getRun).mockResolvedValueOnce({
      ...RESPONSE,
      sources: [{ id: 1, type: 'academic' as const, title: 'LoRA paper', url: 'https://arxiv.org/abs/2106.09685', content: 'Low-rank adaptation.' }],
    });
    render(<App />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'History' }));
    await user.click(await screen.findByRole('button', { name: 'View report' }));
    expect(await screen.findByText('LoRA adds low-rank updates.')).toBeVisible();
    expect(screen.getByRole('button', { name: /Source 1: LoRA paper/ })).toBeInTheDocument();
  });

  it('shows a reopened answer once, even when the load runs twice', async () => {
    const history = [
      { id: 1, run_id: 'r1', thread_id: 't1', query: 'what is lora', status: 'completed' as const, created_at: '2025-01-01T00:00:00Z' },
    ];
    // StrictMode runs every mount effect twice: two history loads, two run loads.
    vi.mocked(apiService.getQueryHistory).mockResolvedValueOnce(history).mockResolvedValueOnce(history);
    vi.mocked(apiService.getRun).mockClear().mockResolvedValueOnce(RESPONSE).mockResolvedValueOnce(RESPONSE);
    render(<StrictMode><App /></StrictMode>);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'what is lora' }));
    await screen.findByText('LoRA adds low-rank updates.');
    await waitFor(() => expect(apiService.getRun).toHaveBeenCalledTimes(2));
    expect(screen.getAllByText('LoRA adds low-rank updates.')).toHaveLength(1);
  });
});