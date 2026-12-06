import { describe, expect, it } from 'vitest';
import { parseMoney } from './money';

describe('parseMoney', () => {
  it('reads pounds and pence', () => {
    expect(parseMoney('£1,250.50')).toBe(125050);
    expect(parseMoney('-20')).toBe(-2000);
    expect(parseMoney('abc')).toBeNull();
  });

  it('refuses amounts too large to store exactly as whole pence', () => {
    expect(parseMoney('99999999999999999')).toBeNull();
  });
});
