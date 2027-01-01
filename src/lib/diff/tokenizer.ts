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
 * Return a canonical repository path for a parsed file, avoiding "/dev/null"
 * on deleted files.
 */
function getCanonicalFilePath(file: ParsedFile): string {
  return file.to && file.to !== '/dev/null' ? file.to : file.from;
}

/**
 * Score a file path by bug/security risk so token budgeting and per-file
 * review prioritize high-risk changes over low-signal edits (tests/styles).
 */
export function scoreFileRisk(filePath: string): number {
  const lower = filePath.toLowerCase();

  // Tests and stylesheets are lower risk than production logic
  if (
    /(?:^|\/)(?:__tests__|tests?|fixtures?|mocks?)\//.test(lower) ||
    /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(lower) ||
    /\.(?:css|scss|less)$/.test(lower)
  ) {
    return 0;
  }

  let score = 2;

  if (/(?:auth|security|crypto|secret|token|oauth|jwt|rbac|permission|session|webhook|signature)/.test(lower)) {
    score = Math.max(score, 10);
  }
  if (/\.github\/workflows\/|\.ya?ml$|dockerfile$|vercel\.json$/.test(lower)) {
    score = Math.max(score, 9);
  }
  if (/(?:^|\/)(?:api|routes?|middleware|handlers?|server|proxy|providers?|adapters?)\//.test(lower)) {
    score = Math.max(score, 7);
  }
  if (/(?:parser|tokenizer|filter|validate|sanitiz|sql|migration|schema|db)/.test(lower)) {
    score = Math.max(score, 6);
  }
  if (/(?:^|\/)(?:package\.json|tsconfig\.json)$|\.toml$/.test(lower)) {
    score = Math.max(score, 4);
  }

  return score;
}

function appendFileHeader(lines: string[], file: ParsedFile): void {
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
}

/**
 * Format a parsed file back to unified diff format for AI consumption.
 * Handles both diffparser output (content already prefixed with +/-/space)
 * and unprefixed change content safely without doubling sigils.
 *
 * @param file - Parsed file object
 * @returns Unified diff string for this file
 */
export function formatFileForAI(file: ParsedFile): string {
  const lines: string[] = [];
  appendFileHeader(lines, file);

  for (const chunk of file.chunks) {
    lines.push(chunk.content);
    for (const change of chunk.changes) {
      const prefix = change.type === 'add' ? '+' :
                     change.type === 'del' ? '-' : ' ';
      const text = change.content.startsWith(prefix)
        ? change.content
        : `${prefix}${change.content}`;
      lines.push(text);
    }
  }

  return lines.join('\n');
}

/**
 * Format a parsed file with explicit new-file line numbers (`L<num>:`) on
 * every added/context line so the LLM never has to count lines manually.
 */
export function formatFileForAIWithLineNumbers(file: ParsedFile): string {
  const lines: string[] = [];
  appendFileHeader(lines, file);

  for (const chunk of file.chunks) {
    lines.push(chunk.content);
    let fallbackNewLine = chunk.newStart;
    for (const change of chunk.changes) {
      if (change.type === 'add') {
        const lineNum = change.newLine ?? fallbackNewLine;
        fallbackNewLine = lineNum + 1;
        const text = change.content.startsWith('+')
          ? change.content
          : `+${change.content}`;
        lines.push(`L${lineNum}: ${text}`);
      } else if (change.type === 'del') {
        const text = change.content.startsWith('-')
          ? change.content
          : `-${change.content}`;
        lines.push(`DEL: ${text}`);
      } else {
        const lineNum = change.newLine ?? fallbackNewLine;
        fallbackNewLine = lineNum + 1;
        const text = change.content.startsWith(' ')
          ? change.content
          : ` ${change.content}`;
        lines.push(`L${lineNum}: ${text}`);
      }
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

  // Priority: highest-risk files first, breaking ties by smaller additions first
  const sorted = [...files].sort((a, b) => {
    const riskDiff =
      scoreFileRisk(getCanonicalFilePath(b)) -
      scoreFileRisk(getCanonicalFilePath(a));
    return riskDiff !== 0 ? riskDiff : a.additions - b.additions;
  });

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
