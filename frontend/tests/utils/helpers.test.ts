import { describe, expect, it, vi } from 'vitest';
import {
  downloadTextFile,
  formatDuration,
  truncateText,
} from '../../src/utils/helpers';

describe('formatDuration', () => {
  it('shows milliseconds under one second', () => {
    expect(formatDuration(0.5)).toBe('500ms');
  });
  it('shows seconds under a minute', () => {
    expect(formatDuration(23.14)).toBe('23.1s');
  });
  it('shows minutes and seconds', () => {
    expect(formatDuration(125)).toBe('2m 5s');
  });
});

describe('truncateText', () => {
  it('leaves short text alone', () => {
    expect(truncateText('abc', 5)).toBe('abc');
  });
  it('adds an ellipsis when truncating', () => {
    expect(truncateText('abcdef', 3)).toBe('abc...');
  });
});

describe('downloadTextFile', () => {
  it('creates a download link with the given filename and cleans up', () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:x');
    const revokeObjectURL = vi.fn();
    Object.assign(window.URL, { createObjectURL, revokeObjectURL });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    downloadTextFile('# report', 'report.md');

    expect(createObjectURL).toHaveBeenCalled();
    expect(click).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:x');
    expect(document.querySelector('a[download]')).toBeNull();
  });
});
