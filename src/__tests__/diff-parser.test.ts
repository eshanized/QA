import { describe, it, expect } from 'vitest';
import { parseDiff } from '../lib/diff/parser';

describe('parseDiff', () => {
  const multiFileDiff = `diff --git a/src/index.ts b/src/index.ts
index abc1234..def5678 100644
--- a/src/index.ts
+++ b/src/index.ts
@@ -1,5 +1,6 @@
 import { createApp } from './app';
+import { logger } from './logger';
 
 const app = createApp();
+app.use(logger());
 
 export default app;
diff --git a/src/utils.ts b/src/utils.ts
index 1234567..abcdef0 100644
--- a/src/utils.ts
+++ b/src/utils.ts
@@ -1,3 +1,4 @@
 export function helper() {
+  console.log('helping');
   return true;
 }
`;

  it('parses multi-file unified diff with correct from/to paths', () => {
    const files = parseDiff(multiFileDiff);
    
    expect(files).toHaveLength(2);
    expect(files[0].from).toBe('src/index.ts');
    expect(files[0].to).toBe('src/index.ts');
    expect(files[1].from).toBe('src/utils.ts');
    expect(files[1].to).toBe('src/utils.ts');
  });

  it('each ParsedFile contains chunks with changes that have position, oldLine, newLine, content', () => {
    const files = parseDiff(multiFileDiff);
    
    expect(files[0].chunks.length).toBeGreaterThan(0);
    
    const chunk = files[0].chunks[0];
    expect(chunk.changes.length).toBeGreaterThan(0);
    
    const change = chunk.changes[0];
    expect(change).toHaveProperty('position');
    expect(change).toHaveProperty('content');
    expect(typeof change.position).toBe('number');
    expect(typeof change.content).toBe('string');
  });

  it('detects added files via isNewFile flag', () => {
    const newFileDiff = `diff --git a/src/new-file.ts b/src/new-file.ts
new file mode 100644
index 0000000..abc1234
--- /dev/null
+++ b/src/new-file.ts
@@ -0,0 +1,3 @@
+export function newFunc() {
+  return 'new';
+}
`;
    const files = parseDiff(newFileDiff);
    
    expect(files).toHaveLength(1);
    expect(files[0].isNewFile).toBe(true);
    expect(files[0].isDeletedFile).toBe(false);
  });

  it('detects deleted files via isDeletedFile flag', () => {
    const deletedFileDiff = `diff --git a/src/deleted.ts b/src/deleted.ts
deleted file mode 100644
index abc1234..0000000
--- a/src/deleted.ts
+++ /dev/null
@@ -1,3 +0,0 @@
-export function deletedFunc() {
-  return 'deleted';
-}
`;
    const files = parseDiff(deletedFileDiff);
    
    expect(files).toHaveLength(1);
    expect(files[0].isNewFile).toBe(false);
    expect(files[0].isDeletedFile).toBe(true);
  });

  it('returns empty array for empty diff string', () => {
    const files = parseDiff('');
    expect(files).toEqual([]);
  });

  it('handles diff with rename detection returning correct from/to paths', () => {
    const renameDiff = `diff --git a/src/old-name.ts b/src/new-name.ts
similarity index 100%
rename from src/old-name.ts
rename to src/new-name.ts
index abc1234..abc1234 100644
--- a/src/old-name.ts
+++ b/src/new-name.ts
@@ -1,3 +1,3 @@
 export function func() {
-  return 'old';
+  return 'new';
 }
`;
    const files = parseDiff(renameDiff);
    
    expect(files).toHaveLength(1);
    expect(files[0].from).toBe('src/old-name.ts');
    expect(files[0].to).toBe('src/new-name.ts');
  });
});
