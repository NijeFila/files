import { describe, expect, it } from 'vitest';
import { formatDuration } from '../src/core/bytes';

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
