import { describe, it, expect } from 'vitest';
import { estimateTokens, truncateDiffToBudget, TOKEN_BUDGET, CHARS_PER_TOKEN } from '../lib/diff/tokenizer';
import { ParsedFile } from '../lib/diff/types';

describe('estimateTokens', () => {
  it('returns correct token count for text', () => {
    expect(estimateTokens('hello')).toBe(2); // 5 chars / 4 = 1.25, ceil = 2
  });

  it('returns 0 for empty string', () => {
    expect(estimateTokens('')).toBe(0);
  });

  it('returns 1 for 1-4 characters', () => {
    expect(estimateTokens('a')).toBe(1);
    expect(estimateTokens('ab')).toBe(1);
    expect(estimateTokens('abc')).toBe(1);
    expect(estimateTokens('abcd')).toBe(1);
  });

  it('returns 2 for 5-8 characters', () => {
    expect(estimateTokens('abcde')).toBe(2);
    expect(estimateTokens('abcdefgh')).toBe(2);
  });
});

describe('TOKEN_BUDGET', () => {
  it('is 50,000', () => {
    expect(TOKEN_BUDGET).toBe(50_000);
  });
});

describe('CHARS_PER_TOKEN', () => {
  it('is 4', () => {
    expect(CHARS_PER_TOKEN).toBe(4);
  });
});

describe('truncateDiffToBudget', () => {
  const createMockFile = (path: string, additions: number, content: string): ParsedFile => ({
    from: path,
    to: path,
    chunks: [{
      content: `@@ -1,${additions} +1,${additions} @@`,
      changes: [{
        type: 'add',
        add: true,
        position: 1,
        content: content
      }],
      oldStart: 1,
      oldLines: 0,
      newStart: 1,
      newLines: additions
    }],
    additions: additions,
    deletions: 0,
    isBinary: false,
    isNewFile: false,
    isDeletedFile: false
  });

  it('returns all files when under budget', () => {
    const smallFile = createMockFile('src/small.ts', 5, 'line content');
    const result = truncateDiffToBudget([smallFile]);
    
    expect(result).toContain('src/small.ts');
  });

  it('returns empty string for empty file list', () => {
    const result = truncateDiffToBudget([]);
    expect(result).toBe('');
  });

  it('prioritizes smaller files first (lower additions)', () => {
    const largeFile = createMockFile('src/large.ts', 100, 'x'.repeat(4000));
    const smallFile = createMockFile('src/small.ts', 10, 'y'.repeat(400));
    
    const result = truncateDiffToBudget([largeFile, smallFile]);
    
    // Small file should be included before large file
    const smallIndex = result.indexOf('src/small.ts');
    const largeIndex = result.indexOf('src/large.ts');
    
    if (largeIndex !== -1) {
      expect(smallIndex).toBeLessThan(largeIndex);
    } else {
      // Large file was excluded due to budget
      expect(smallIndex).not.toBe(-1);
    }
  });

  it('truncates single oversized file with partial content and note', () => {
    // Create content that exceeds 50K token budget (200K chars)
    // 500 additions * 1000 chars each = 500K chars = 125K tokens > 50K budget
    const oversizedFile = createMockFile('src/oversized.ts', 500, 'z'.repeat(200000));
    
    const result = truncateDiffToBudget([oversizedFile]);
    
    expect(result).toContain('src/oversized.ts');
    expect(result).toContain('truncated');
  });

  it('handles files with zero additions', () => {
    const zeroAddFile: ParsedFile = {
      from: 'src/deleted.ts',
      to: 'src/deleted.ts',
      chunks: [{
        content: '@@ -1,5 +0,0 @@',
        changes: [{
          type: 'del',
          del: true,
          position: 1,
          content: 'deleted line'
        }],
        oldStart: 1,
        oldLines: 5,
        newStart: 0,
        newLines: 0
      }],
      additions: 0,
      deletions: 5,
      isBinary: false,
      isNewFile: false,
      isDeletedFile: true
    };
    
    const result = truncateDiffToBudget([zeroAddFile]);
    expect(result).toContain('src/deleted.ts');
  });
});
