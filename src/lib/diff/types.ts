/**
 * Diff processing pipeline types
 * 
 * Core transformation types for converting raw unified diffs into
 * clean, token-budgeted source code ready for AI analysis.
 */

export interface DiffProcessorInput {
  installationId: number;
  owner: string;
  repo: string;
  prNumber: number;
}

export interface DiffProcessorOutput {
  filteredDiff: string;
  includedFiles: string[];
  excludedFiles: string[];
  binaryFiles: string[];
  truncatedFiles: string[];
  totalTokens: number;
  withinBudget: boolean;
}

export interface ParsedFile {
  from: string;
  to: string;
  chunks: Chunk[];
  additions: number;
  deletions: number;
  isBinary: boolean;
  isNewFile: boolean;
  isDeletedFile: boolean;
}

export interface Chunk {
  content: string;
  changes: Change[];
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
}

export interface Change {
  type: 'add' | 'del' | 'normal';
  add?: boolean;
  del?: boolean;
  oldLine?: number;
  newLine?: number;
  position: number;
  content: string;
}

export interface FilterConfig {
  excludedExtensions: Set<string>;
  sourceExtensions: Set<string>;
  excludedPaths: string[];
  binaryExtensions: Set<string>;
}
