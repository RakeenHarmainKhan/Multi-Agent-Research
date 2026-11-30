import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatInterface } from '../../src/components/ChatInterface';
import { apiService } from '../../src/services/api';

vi.mock('../../src/services/api', () => ({
  apiService: {
    executeResearch: vi.fn(),
  },
}));

const executeResearch = vi.mocked(apiService.executeResearch);

const RESPONSE = {
  thread_id: 't1',
  status: 'completed' as const,
  report: 'LoRA adds low-rank updates [1].',
  citations: [
    { id: 1, type: 'web' as const, title: 'Alpha Blog', url: 'http://alpha.test', snippet: 'alpha snippet' },
    { id: 2, type: 'academic' as const, title: 'Paper X', url: '', snippet: 'paper snippet' },
  ],
  sources: [],
};

const send = async (text: string) => {
  const user = userEvent.setup();
  await user.type(screen.getByPlaceholderText('Ask a question'), text);
  await user.click(screen.getByRole('button', { name: 'Send' }));
  return user;
};

beforeEach(() => {
  executeResearch.mockResolvedValue(RESPONSE);
});

describe('mode dropdown', () => {
  it('defaults to Auto', () => {
    render(<ChatInterface />);
    expect(screen.getByRole('combobox')).toHaveValue('auto');
  });

  it('offers Auto and Web Research', () => {
    render(<ChatInterface />);
    const options = screen.getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['Automatic', 'Web research']);
  });

  it('sends mode "auto" by default', async () => {
    render(<ChatInterface />);
    await send('what is lora');
    await waitFor(() => expect(executeResearch).toHaveBeenCalled());
    expect(executeResearch.mock.calls[0][0]).toMatchObject({ query: 'what is lora', mode: 'auto' });
  });

  it('sends mode "research" after selecting Web Research', async () => {
    render(<ChatInterface />);
    const user = userEvent.setup();
    await user.selectOptions(screen.getByRole('combobox'), 'research');
    await user.type(screen.getByPlaceholderText('Ask a question'), 'what is lora');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(executeResearch).toHaveBeenCalled());
    expect(executeResearch.mock.calls[0][0]).toMatchObject({ mode: 'research' });
  });
});

describe('sending', () => {
  it('disables Send until there is text', async () => {
    render(<ChatInterface />);
    const button = screen.getByRole('button', { name: 'Send' });
    expect(button).toBeDisabled();
    await userEvent.setup().type(screen.getByPlaceholderText('Ask a question'), 'hi');
    expect(button).toBeEnabled();
  });

  it('shows the user message and the assistant report', async () => {
    render(<ChatInterface />);
    await send('what is lora');
    expect(await screen.findByText(/LoRA adds low-rank updates/)).toBeInTheDocument();
    expect(screen.getByText('what is lora')).toBeInTheDocument();
  });

  it('shows an error message when the request fails', async () => {
    executeResearch.mockRejectedValueOnce(new Error('Network Error'));
    render(<ChatInterface />);
    await send('what is lora');
    expect((await screen.findAllByText(/Network Error/)).length).toBeGreaterThan(0);
  });

  it('Regenerate re-sends the original question, not placeholder text', async () => {
    render(<ChatInterface />);
    const user = await send('what is lora');
    await screen.findByText(/LoRA adds low-rank updates/);
    await user.click(screen.getByRole('button', { name: 'Regenerate' }));
    await waitFor(() => expect(executeResearch).toHaveBeenCalledTimes(2));
    expect(executeResearch.mock.calls[1][0]).toMatchObject({ query: 'what is lora', mode: 'auto' });
    expect(screen.getAllByText('what is lora')).toHaveLength(1);
  });

  it('shows one honest loading message while waiting', async () => {
    let finish: (value: typeof RESPONSE) => void = () => {};
    executeResearch.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    render(<ChatInterface />);
    await send('what is lora');
    expect(await screen.findByRole('status')).toHaveTextContent('Preparing a response');
    finish(RESPONSE);
    await screen.findByText(/LoRA adds low-rank updates/);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('names the agent that is working as stages stream in', async () => {
    let finish: (value: typeof RESPONSE) => void = () => {};
    executeResearch.mockImplementationOnce((_request, onStage) => {
      onStage?.('researcher');
      return new Promise((resolve) => { finish = resolve; });
    });
    render(<ChatInterface />);
    await send('what is lora');
    expect(await screen.findByRole('status')).toHaveTextContent('Searching sources');
    finish(RESPONSE);
    await screen.findByText(/LoRA adds low-rank updates/);
  });

  it('streams the draft answer, then replaces it with the final answer', async () => {
    let finish: (value: typeof RESPONSE) => void = () => {};
    executeResearch.mockImplementationOnce((_request, onStage, onDraft) => {
      onStage?.('writer');
      onDraft?.('Partial draft so far');
      return new Promise((resolve) => { finish = resolve; });
    });
    render(<ChatInterface />);
    await send('what is lora');
    expect(await screen.findByText('Partial draft so far')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Writing the cited answer');
    finish(RESPONSE);
    await screen.findByText(/LoRA adds low-rank updates/);
    expect(screen.queryByText('Partial draft so far')).not.toBeInTheDocument();
  });

});

describe('guardrails', () => {
  it('tells the user what was masked before processing', async () => {
    executeResearch.mockResolvedValueOnce({
      ...RESPONSE,
      guardrails: { blocked: false, reasons: [], redactions: ['email', 'phone'] },
    });
    render(<ChatInterface />);
    await send('email me at ana@corp.com');
    expect(await screen.findByText('Masked before processing: email, phone.')).toBeInTheDocument();
  });

  it('shows no notice when nothing was masked', async () => {
    executeResearch.mockResolvedValueOnce({
      ...RESPONSE,
      guardrails: { blocked: false, reasons: [], redactions: [] },
    });
    render(<ChatInterface />);
    await send('what is lora');
    await screen.findByText(/LoRA adds low-rank updates/);
    expect(screen.queryByText(/Masked before processing/)).not.toBeInTheDocument();
  });

  it('shows a blocked answer as a normal assistant message', async () => {
    executeResearch.mockResolvedValueOnce({
      ...RESPONSE,
      status: 'blocked',
      report: "I can't help with that request.",
      citations: [],
      guardrails: { blocked: true, reasons: ['unsafe'], redactions: [] },
    });
    render(<ChatInterface />);
    await send('something harmful');
    expect(await screen.findByText("I can't help with that request.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Regenerate' })).toBeInTheDocument();
  });

  it('keeps the user their original text on screen', async () => {
    executeResearch.mockResolvedValueOnce({
      ...RESPONSE,
      guardrails: { blocked: false, reasons: [], redactions: ['email'] },
    });
    render(<ChatInterface />);
    await send('email me at ana@corp.com');
    await screen.findByText(/Masked before processing/);
    expect(screen.getByText('email me at ana@corp.com')).toBeInTheDocument();
  });
});


const SOURCES = [
  { id: 1, type: 'web' as const, title: 'Alpha Blog', url: 'http://alpha.test', content: 'alpha snippet' },
  { id: 2, type: 'academic' as const, title: 'Paper X', url: '', content: 'paper snippet' },
  { id: 3, type: 'web' as const, title: 'Gamma Notes', url: 'http://gamma.test', content: 'gamma snippet' },
];

describe('contact sheet', () => {
  it('shows every retrieved source as a frame and marks the cited ones', async () => {
    executeResearch.mockResolvedValueOnce({ ...RESPONSE, citations: RESPONSE.citations.slice(0, 1), sources: SOURCES });
    render(<ChatInterface />);
    await send('what is lora');
    expect(await screen.findByRole('region', { name: 'Sources' })).toHaveTextContent('3 sources retrieved, 1 cited');
    expect(screen.getByRole('button', { name: 'Source 1, cited: Alpha Blog' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Source 3: Gamma Notes' })).toBeInTheDocument();
  });

  it('opens a source from its [n] mark, with its link and excerpt', async () => {
    const { container } = render(<ChatInterface />);
    const user = await send('what is lora');
    await screen.findByText(/LoRA adds low-rank updates/);
    expect(container.querySelector('#cite-1-1')).toBeInTheDocument();
    await user.click(container.querySelector('sup a[href="#cite-1-1"]')!);
    expect(screen.getByRole('link', { name: 'Alpha Blog' })).toHaveAttribute('href', 'http://alpha.test');
    expect(screen.getByText('alpha snippet')).toBeInTheDocument();
  });

  it('shows sources without a URL (arXiv) as plain titles', async () => {
    render(<ChatInterface />);
    const user = await send('what is lora');
    await user.click(await screen.findByRole('button', { name: /Source 2/ }));
    expect(screen.getByText('paper snippet')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Paper X' })).not.toBeInTheDocument();
  });

  it('keeps each answer linked to its own sources after a follow-up', async () => {
    executeResearch
      .mockResolvedValueOnce(RESPONSE)
      .mockResolvedValueOnce({
        ...RESPONSE,
        report: 'A different answer [1].',
        citations: [{ id: 1, type: 'web', title: 'Second source', url: 'http://second.test', snippet: 'second snippet' }],
      });
    const { container } = render(<ChatInterface />);
    await send('first question');
    await screen.findByText(/LoRA adds low-rank updates/);
    const user = await send('second question');
    await screen.findByText(/A different answer/);
    expect(container.querySelector('#cite-1-1')).toHaveTextContent('Alpha Blog');
    expect(container.querySelector('#cite-3-1')).toHaveTextContent('Second source');
    await user.click(container.querySelector('sup a[href="#cite-1-1"]')!);
    expect(screen.getByText('alpha snippet')).toBeInTheDocument();
    expect(screen.queryByText('second snippet')).not.toBeInTheDocument();
  });

  it('keeps sources past the first twelve behind Show all', async () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ id: i + 1, type: 'web' as const, title: `Source ${i + 1}`, url: '', content: '' }));
    const { container } = render(<ChatInterface />);
    executeResearch.mockResolvedValueOnce({ ...RESPONSE, sources: many });
    await send('what is lora');
    await screen.findByText('Show all 14 sources');
    expect(container.querySelector('#cite-1-14')?.closest('details')).not.toHaveAttribute('open');
  });

  it('hides the sheet when the answer has no sources', async () => {
    executeResearch.mockResolvedValueOnce({ ...RESPONSE, citations: [] });
    render(<ChatInterface />);
    await send('what is lora');
    await screen.findByText(/LoRA adds low-rank updates/);
    expect(screen.queryByRole('region', { name: 'Sources' })).not.toBeInTheDocument();
  });
});

describe('route and follow-ups', () => {
  it('names the route the answer took', async () => {
    executeResearch.mockResolvedValueOnce({ ...RESPONSE, intent: 'RESEARCH', execution_time: 12.34 });
    render(<ChatInterface />);
    await send('what is lora');
    expect(await screen.findByText('Research report')).toBeInTheDocument();
    expect(screen.getByText(/12\.3 s/)).toBeInTheDocument();
  });

  it('asks a suggested follow-up in one click', async () => {
    executeResearch.mockResolvedValueOnce({ ...RESPONSE, follow_ups: ['How does QLoRA differ?'] });
    render(<ChatInterface />);
    const user = await send('what is lora');
    await user.click(await screen.findByRole('button', { name: 'How does QLoRA differ?' }));
    await waitFor(() => expect(executeResearch).toHaveBeenCalledTimes(2));
    expect(executeResearch.mock.calls[1][0]).toMatchObject({ query: 'How does QLoRA differ?' });
  });

  it('hides the follow-up list while the answer streams in', async () => {
    let finish: (value: typeof RESPONSE) => void = () => {};
    executeResearch.mockImplementationOnce((_request, _onStage, onDraft) => {
      onDraft?.('Answer text\n\nFollow-up questions:\n- Next one?');
      return new Promise((resolve) => { finish = resolve; });
    });
    render(<ChatInterface />);
    await send('what is lora');
    expect(await screen.findByText('Answer text')).toBeInTheDocument();
    expect(screen.queryByText(/Next one/)).not.toBeInTheDocument();
    finish(RESPONSE);
    await screen.findByText(/LoRA adds low-rank updates/);
  });
});
