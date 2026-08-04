import { ParsedFile } from './types.js';

/**
 * Token budget for filtered diffs (D-09)
 * 50,000 tokens covers most PRs, leaves room for system prompt + response
 */
export const TOKEN_BUDGET = 50_000;

/**
 * Characters per token for estimation (D-10)
 * Character count / 4 heuristic - simple, no dependencies, good enough
 */
export const CHARS_PER_TOKEN = 4;

/**
 * Estimate token count from text
 * 
 * Uses character count / 4 heuristic (D-10).
 * Precision loss is acceptable given 50K budget margin.
 * 
 * @param text - Text to estimate tokens for
 * @returns Estimated token count
 */
export function estimateTokens(text: string): number {
  if (!text || text.length === 0) {
    return 0;
  }
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/**
 * Format a parsed file back to unified diff format for AI consumption
 * 
 * @param file - Parsed file object
 * @returns Unified diff string for this file
 */
export function formatFileForAI(file: ParsedFile): string {
  const lines: string[] = [];
  
  // File header
  if (file.isNewFile) {
    lines.push(`diff --git a/${file.to} b/${file.to}`);
    lines.push('new file mode 100644');
    lines.push('--- /dev/null');
    lines.push(`+++ b/${file.to}`);
  } else if (file.isDeletedFile) {
    lines.push(`diff --git a/${file.from} b/${file.from}`);
    lines.push('deleted file mode 100644');
    lines.push(`--- a/${file.from}`);
    lines.push('+++ /dev/null');
  } else {
    lines.push(`diff --git a/${file.from} b/${file.to}`);
    lines.push(`--- a/${file.from}`);
    lines.push(`+++ b/${file.to}`);
  }
  
  // Chunks
  for (const chunk of file.chunks) {
    lines.push(chunk.content);
    for (const change of chunk.changes) {
      const prefix = change.type === 'add' ? '+' : 
                     change.type === 'del' ? '-' : ' ';
      lines.push(`${prefix}${change.content}`);
    }
  }
  
  return lines.join('\n');
}

/**
 * Truncate a file's diff to fit within token budget
 * 
 * Truncates at hunk boundary and appends truncation note (D-12).
 * 
 * @param diff - The unified diff string for a single file
 * @param maxTokens - Maximum tokens allowed for this file
 * @returns Truncated diff with note if applicable
 */
export function truncateFileDiff(diff: string, maxTokens: number): string {
  const maxChars = maxTokens * CHARS_PER_TOKEN;
  if (diff.length <= maxChars) return diff;
  
  // Truncate at a logical boundary (end of a hunk)
  const truncated = diff.substring(0, maxChars);
  const lastHunkEnd = truncated.lastIndexOf('\n@@ ');
  
  if (lastHunkEnd > 0) {
    return truncated.substring(0, lastHunkEnd) + '\n\n// [Content truncated - diff exceeded token budget]';
  }
  
  return truncated + '\n\n// [Content truncated - diff exceeded token budget]';
}

/**
 * Truncate diff to fit within token budget
 * 
 * Strategy (D-11, D-12):
 * 1. Sort files by additions ascending (smaller files first - more focused bugs)
 * 2. Accumulate files until budget is hit
 * 3. Truncate oversized files with partial content and note
 * 
 * @param files - Array of parsed files
 * @param maxTokens - Maximum token budget (defaults to TOKEN_BUDGET)
 * @returns Unified diff string within budget
 */
export function truncateDiffToBudget(
  files: ParsedFile[],
  maxTokens: number = TOKEN_BUDGET
): string {
  if (!files || files.length === 0) {
    return '';
  }

  let tokenCount = 0;
  const includedFiles: string[] = [];

  // Priority: smaller files first (more focused bugs)
  const sorted = [...files].sort((a, b) => a.additions - b.additions);

  for (const file of sorted) {
    const fileDiff = formatFileForAI(file);
    const fileTokens = estimateTokens(fileDiff);

    if (tokenCount + fileTokens > maxTokens) {
      // D-12: If single file exceeds budget, truncate it
      const remainingBudget = maxTokens - tokenCount;
      if (remainingBudget > 1000) { // Only if meaningful space left
        const truncated = truncateFileDiff(fileDiff, remainingBudget);
        includedFiles.push(truncated);
      }
      break;
    }

    includedFiles.push(fileDiff);
    tokenCount += fileTokens;
  }

  return includedFiles.join('\n\n');
}
