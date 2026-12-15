import { describe, expect, it } from 'vitest';
import { formatBytes, formatDuration, withinMegabytes } from '../src/core/bytes';

describe('durations', () => {
  it('rounds to whole seconds without ever showing 60 of them', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(9.4)).toBe('0:09');
    expect(formatDuration(59.6)).toBe('1:00');
    expect(formatDuration(119.5)).toBe('2:00');
  });
  it('shows hours for long recordings', () => {
    expect(formatDuration(3599.4)).toBe('59:59');
    expect(formatDuration(3725)).toBe('1:02:05');
    expect(formatDuration(36_000)).toBe('10:00:00');
  });
  it('shows a dash for a length that is not known', () => {
    expect(formatDuration(Number.NaN)).toBe('—');
    expect(formatDuration(Infinity)).toBe('—');
  });
});

describe('size limits', () => {
  it('count megabytes the way sizes are shown, so 9.73 MB fits under 10 MB', () => {
    expect(formatBytes(10_200_000)).toBe('9.73 MB');
    expect(withinMegabytes(10_200_000, 10)).toBe(true);
    expect(withinMegabytes(10 * 1024 * 1024, 10)).toBe(true);
    expect(withinMegabytes(10 * 1024 * 1024 + 1, 10)).toBe(false);
  });
});
