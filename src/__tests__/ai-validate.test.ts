import { describe, it, expect } from "vitest";
import { extractValidLines, validateFinding } from "../lib/ai/validate.js";
import type { Finding } from "../lib/ai/types.js";
import type { ParsedFile } from "../lib/diff/types.js";

describe("extractValidLines", () => {
  it("extracts line numbers from diff chunks", () => {
    const parsedFiles: ParsedFile[] = [
      {
        from: "src/a.ts",
        to: "src/a.ts",
        chunks: [
          {
            content: "",
            changes: [],
            oldStart: 10,
            oldLines: 5,
            newStart: 10,
            newLines: 5,
          },
        ],
        additions: 3,
        deletions: 2,
        isBinary: false,
        isNewFile: false,
        isDeletedFile: false,
      },
    ];

    const result = extractValidLines(parsedFiles);
    expect(result["src/a.ts"]).toEqual([10, 11, 12, 13, 14]);
  });

  it("deduplicates line numbers across chunks", () => {
    const parsedFiles: ParsedFile[] = [
      {
        from: "src/b.ts",
        to: "src/b.ts",
        chunks: [
          {
            content: "",
            changes: [],
            oldStart: 5,
            oldLines: 3,
            newStart: 5,
            newLines: 3,
          },
          {
            content: "",
            changes: [],
            oldStart: 7,
            oldLines: 3,
            newStart: 7,
            newLines: 3,
          },
        ],
        additions: 4,
        deletions: 2,
        isBinary: false,
        isNewFile: false,
        isDeletedFile: false,
      },
    ];

    const result = extractValidLines(parsedFiles);
    expect(result["src/b.ts"]).toEqual([5, 6, 7, 8, 9]);
  });

  it("handles multiple files", () => {
    const parsedFiles: ParsedFile[] = [
      {
        from: "a.ts",
        to: "a.ts",
        chunks: [
          {
            content: "",
            changes: [],
            oldStart: 1,
            oldLines: 2,
            newStart: 1,
            newLines: 2,
          },
        ],
        additions: 1,
        deletions: 1,
        isBinary: false,
        isNewFile: false,
        isDeletedFile: false,
      },
      {
        from: "b.ts",
        to: "b.ts",
        chunks: [
          {
            content: "",
            changes: [],
            oldStart: 20,
            oldLines: 3,
            newStart: 20,
            newLines: 3,
          },
        ],
        additions: 2,
        deletions: 1,
        isBinary: false,
        isNewFile: false,
        isDeletedFile: false,
      },
    ];

    const result = extractValidLines(parsedFiles);
    expect(result["a.ts"]).toEqual([1, 2]);
    expect(result["b.ts"]).toEqual([20, 21, 22]);
  });

  it("returns empty array for files with no chunks", () => {
    const parsedFiles: ParsedFile[] = [
      {
        from: "empty.ts",
        to: "empty.ts",
        chunks: [],
        additions: 0,
        deletions: 0,
        isBinary: false,
        isNewFile: false,
        isDeletedFile: false,
      },
    ];

    const result = extractValidLines(parsedFiles);
    expect(result["empty.ts"]).toEqual([]);
  });

  it("uses 'to' path when available, falls back to 'from'", () => {
    const parsedFiles: ParsedFile[] = [
      {
        from: "old-name.ts",
        to: "new-name.ts",
        chunks: [
          {
            content: "",
            changes: [],
            oldStart: 1,
            oldLines: 1,
            newStart: 1,
            newLines: 1,
          },
        ],
        additions: 1,
        deletions: 0,
        isBinary: false,
        isNewFile: false,
        isDeletedFile: false,
      },
    ];

    const result = extractValidLines(parsedFiles);
    expect(result["new-name.ts"]).toBeDefined();
    expect(result["old-name.ts"]).toBeUndefined();
  });

  it("skips deleted files instead of keying them as /dev/null", () => {
    const parsedFiles: ParsedFile[] = [
      {
        from: "removed.ts",
        to: "/dev/null",
        chunks: [
          {
            content: "@@ -1,3 +0,0 @@",
            changes: [],
            oldStart: 1,
            oldLines: 3,
            newStart: 0,
            newLines: 0,
          },
        ],
        additions: 0,
        deletions: 3,
        isBinary: false,
        isNewFile: false,
        isDeletedFile: true,
      },
      {
        from: "kept.ts",
        to: "kept.ts",
        chunks: [
          {
            content: "@@ -1,2 +1,2 @@",
            changes: [],
            oldStart: 1,
            oldLines: 2,
            newStart: 1,
            newLines: 2,
          },
        ],
        additions: 1,
        deletions: 1,
        isBinary: false,
        isNewFile: false,
        isDeletedFile: false,
      },
    ];

    const result = extractValidLines(parsedFiles);
    expect(result["/dev/null"]).toBeUndefined();
    expect(result["removed.ts"]).toBeUndefined();
    expect(result["kept.ts"]).toEqual([1, 2]);
  });
});

describe("validateFinding", () => {
  const validLines = {
    "src/main.ts": [10, 11, 12, 13, 14, 15],
  };

  const sourceCode = [
    "import { foo } from './foo';",
    "",
    "export function main() {",
    "  const x = foo();",
    "  if (x === null) {",
    "    return;",
    "  }",
    "  console.log(x);",
    "  return x;",
    "}",
    "function helper() {", // line 11
    "  return 42;",        // line 12
    "}",                   // line 13
    "",                    // line 14
    "export default main;",// line 15
  ].join("\n");

  const validFinding: Finding = {
    file: "src/main.ts",
    line: 11,
    severity: "P1",
    comment: "Potential issue with helper function",
    quote: "function helper() {",
    confidence: 0.9,
  };

  it("accepts a valid finding", () => {
    const result = validateFinding(validFinding, validLines, sourceCode);
    expect(result.valid).toBe(true);
    expect(result.reason).toBeUndefined();
  });

  it("rejects finding on line not in diff hunk", () => {
    const finding: Finding = {
      ...validFinding,
      line: 5, // Not in validLines
    };
    const result = validateFinding(finding, validLines, sourceCode);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain("not in diff hunk");
  });

  it("rejects finding with quote mismatch", () => {
    const finding: Finding = {
      ...validFinding,
      quote: "function wrongQuote() {",
    };
    const result = validateFinding(finding, validLines, sourceCode);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain("Quote mismatch");
  });

  it("rejects finding with low confidence", () => {
    const finding: Finding = {
      ...validFinding,
      confidence: 0.5,
    };
    const result = validateFinding(finding, validLines, sourceCode);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain("below threshold 0.8");
  });

  it("rejects P3 severity findings", () => {
    const finding: Finding = {
      ...validFinding,
      severity: "P3",
    };
    const result = validateFinding(finding, validLines, sourceCode);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain("P3 filtered out");
  });

  it("accepts P0 severity", () => {
    const finding: Finding = {
      ...validFinding,
      severity: "P0",
    };
    const result = validateFinding(finding, validLines, sourceCode);
    expect(result.valid).toBe(true);
  });

  it("accepts P2 severity", () => {
    const finding: Finding = {
      ...validFinding,
      severity: "P2",
    };
    const result = validateFinding(finding, validLines, sourceCode);
    expect(result.valid).toBe(true);
  });

  it("accepts confidence exactly 0.8", () => {
    const finding: Finding = {
      ...validFinding,
      confidence: 0.8,
    };
    const result = validateFinding(finding, validLines, sourceCode);
    expect(result.valid).toBe(true);
  });

  it("skips quote check when sourceCode is empty", () => {
    const finding: Finding = {
      ...validFinding,
      quote: "anything goes",
    };
    const result = validateFinding(finding, validLines, "");
    expect(result.valid).toBe(true);
  });

  it("handles empty valid lines map", () => {
    const finding: Finding = {
      ...validFinding,
      file: "unknown.ts",
    };
    const result = validateFinding(finding, {}, sourceCode);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain("not in diff hunk");
  });
});
