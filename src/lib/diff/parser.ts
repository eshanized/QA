import parse from 'diffparser';
import { ParsedFile, Chunk, Change } from './types.js';

/**
 * Parse a unified diff string into structured file objects
 * 
 * Uses diffparser library which provides the position field required
 * by GitHub's Comments API for inline review comments in Phase 4.
 * 
 * @param diffString - Raw unified diff from GitHub API
 * @returns Array of parsed file objects with chunks and changes
 */
export function parseDiff(diffString: string): ParsedFile[] {
  if (!diffString || diffString.trim() === '') {
    return [];
  }

  const files = parse(diffString, { findRenames: true });

  return files.map(file => ({
    from: file.from,
    to: file.to,
    chunks: file.chunks.map(chunk => ({
      content: chunk.content,
      changes: chunk.changes.map(change => ({
        type: change.type as 'add' | 'del' | 'normal',
        add: change.add,
        del: change.del,
        oldLine: change.oldLine,
        newLine: change.newLine,
        position: change.position,
        content: change.content,
      })),
      oldStart: chunk.oldStart,
      oldLines: chunk.oldLines,
      newStart: chunk.newStart,
      newLines: chunk.newLines,
    })),
    additions: file.additions,
    deletions: file.deletions,
    isBinary: false, // Will be set by binary detection in filter
    isNewFile: (file as any).new === true,
    isDeletedFile: (file as any).deleted === true,
  }));
}
