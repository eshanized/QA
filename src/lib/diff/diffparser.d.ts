declare module 'diffparser' {
  interface DiffFile {
    from: string;
    to: string;
    chunks: DiffChunk[];
    additions: number;
    deletions: number;
  }

  interface DiffChunk {
    content: string;
    changes: DiffChange[];
    oldStart: number;
    oldLines: number;
    newStart: number;
    newLines: number;
  }

  interface DiffChange {
    type: string;
    add?: boolean;
    del?: boolean;
    oldLine?: number;
    newLine?: number;
    position: number;
    content: string;
  }

  function parse(diffString: string, options?: { findRenames?: boolean }): DiffFile[];
  export default parse;
}
