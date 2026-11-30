/**
 * Utility functions for formatting and data manipulation.
 */
import type { Citation, Source } from '../types';

/**
 * Format execution time in human-readable format
 */
export const formatDuration = (seconds: number): string => {
  if (seconds < 1) return `${Math.round(seconds * 1000)}ms`;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.round(seconds % 60);
  return `${minutes}m ${remainingSeconds}s`;
};

/**
 * Format date for display
 */
export const formatDate = (date: string | Date): string => {
  const d = typeof date === 'string' ? new Date(date) : date;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
};

/**
 * Truncate text with ellipsis
 */
export const truncateText = (text: string, maxLength: number): string => {
  if (text.length <= maxLength) return text;
  return text.substring(0, maxLength) + '...';
};

/**
 * Download text as file
 */
export const downloadTextFile = (
  content: string,
  filename: string,
  mimeType: string = 'text/plain'
): void => {
  const blob = new Blob([content], { type: mimeType });
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.URL.revokeObjectURL(url);
};

/** One retrieved source on the contact sheet. */
export interface Frame {
  id: number;
  type: string;
  title: string;
  url: string;
  excerpt: string;
}

/** Hostname without www, or '' for a missing or invalid URL. */
export const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

/** All retrieved sources as frames; answers without the full list fall back to their citations. */
export const framesFor = (sources: Source[], citations: Citation[]): Frame[] => {
  if (sources.length === 0) {
    return citations.map((c) => ({ id: c.id, type: c.type, title: c.title || hostOf(c.url) || 'Untitled source', url: c.url, excerpt: c.snippet }));
  }
  return sources.map((s) => ({
    id: s.id,
    type: s.type,
    title: s.title || hostOf(s.url ?? '') || 'Untitled source',
    url: s.url ?? '',
    excerpt: (s.content ?? '').slice(0, 600),
  }));
};
