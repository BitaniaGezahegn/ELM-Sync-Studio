import { describe, expect, it } from 'vitest';
import {
  normalizeAmharicForMatch,
  normalizeHomophones,
  stripEthiopicPunctuation,
  tokenSimilarity,
} from '../shared/homophones.js';

describe('Amharic homophones normalizer', () => {
  it('maps interchangeable Fidel homophone families consistently for matching', () => {
    expect(normalizeHomophones('ሀሐኀ')).toBe('ሀሀሀ');
    expect(normalizeHomophones('ሰሠ')).toBe('ሰሰ');
    expect(normalizeHomophones('አዐ')).toBe('አአ');
    expect(normalizeHomophones('ጸፀ')).toBe('ጸጸ');
    expect(normalizeHomophones('ጸጋ ፀጋ')).toBe('ጸጋ ጸጋ');
    expect(normalizeHomophones('ኃይል ሀይል ሐይል')).toBe('ሃይል ሀይል ሀይል');
  });

  it('normalizes matching tokens without mutating original caller strings', () => {
    const original = 'ፀዳለ፡ ጎበዜ።';
    expect(normalizeAmharicForMatch(original)).toBe('ጸዳለ ጎበዜ');
    expect(original).toBe('ፀዳለ፡ ጎበዜ።');
    expect(stripEthiopicPunctuation('ሰላም። ፍቅር፣')).toBe('ሰላም  ፍቅር ');
  });

  it('computes high similarity between homophone variants and minor ASR noise', () => {
    expect(tokenSimilarity('ፀጋው', 'ጸጋው')).toBe(1);
    expect(tokenSimilarity('ምህረቱ', 'ምረቱ')).toBeGreaterThanOrEqual(0.75);
  });
});
