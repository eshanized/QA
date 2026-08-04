import { describe, it, expect } from 'vitest';
import { shouldIncludeFile, detectBinaryFile, BINARY_EXTENSIONS } from '../lib/diff/filter';

describe('shouldIncludeFile', () => {
  it('includes recognized source extensions', () => {
    expect(shouldIncludeFile('src/index.ts')).toBe(true);
    expect(shouldIncludeFile('src/components/Button.tsx')).toBe(true);
    expect(shouldIncludeFile('lib/utils.js')).toBe(true);
    expect(shouldIncludeFile('app/page.jsx')).toBe(true);
  });

  it('excludes lockfiles', () => {
    expect(shouldIncludeFile('package-lock.json')).toBe(false);
    expect(shouldIncludeFile('yarn.lock')).toBe(false);
    expect(shouldIncludeFile('pnpm-lock.yaml')).toBe(false);
    expect(shouldIncludeFile('bun.lockb')).toBe(false);
  });

  it('excludes images', () => {
    expect(shouldIncludeFile('image.png')).toBe(false);
    expect(shouldIncludeFile('logo.jpg')).toBe(false);
    expect(shouldIncludeFile('icon.svg')).toBe(false);
  });

  it('excludes documentation', () => {
    expect(shouldIncludeFile('README.md')).toBe(false);
    expect(shouldIncludeFile('docs/guide.mdx')).toBe(false);
    expect(shouldIncludeFile('CHANGELOG.txt')).toBe(false);
  });

  it('excludes generated/built files', () => {
    expect(shouldIncludeFile('dist/bundle.min.js')).toBe(false);
    expect(shouldIncludeFile('build/output.js')).toBe(false);
  });

  it('excludes unknown extensions', () => {
    expect(shouldIncludeFile('random.xyz')).toBe(false);
    expect(shouldIncludeFile('file.unknown')).toBe(false);
  });

  it('excludes files in node_modules path', () => {
    expect(shouldIncludeFile('node_modules/lodash/index.js')).toBe(false);
    expect(shouldIncludeFile('node_modules/react/src/index.ts')).toBe(false);
  });

  it('excludes files in dist/build paths', () => {
    expect(shouldIncludeFile('dist/index.js')).toBe(false);
    expect(shouldIncludeFile('build/app.js')).toBe(false);
    expect(shouldIncludeFile('.next/server.js')).toBe(false);
  });

  it('includes .mjs and .cjs extensions', () => {
    expect(shouldIncludeFile('src/module.mjs')).toBe(true);
    expect(shouldIncludeFile('src/common.cjs')).toBe(true);
  });

  it('includes Python, Ruby, Go, Rust files', () => {
    expect(shouldIncludeFile('src/app.py')).toBe(true);
    expect(shouldIncludeFile('lib/helper.rb')).toBe(true);
    expect(shouldIncludeFile('main.go')).toBe(true);
    expect(shouldIncludeFile('src/main.rs')).toBe(true);
  });

  it('includes SQL, GraphQL, Prisma files', () => {
    expect(shouldIncludeFile('schema.sql')).toBe(true);
    expect(shouldIncludeFile('schema.graphql')).toBe(true);
    expect(shouldIncludeFile('prisma/schema.prisma')).toBe(true);
  });

  it('includes CSS, SCSS, HTML files', () => {
    expect(shouldIncludeFile('styles/main.css')).toBe(true);
    expect(shouldIncludeFile('styles/app.scss')).toBe(true);
    expect(shouldIncludeFile('index.html')).toBe(true);
  });
});

describe('detectBinaryFile', () => {
  it('detects binary files by extension', () => {
    expect(detectBinaryFile('image.png', '')).toBe(true);
    expect(detectBinaryFile('photo.jpg', '')).toBe(true);
    expect(detectBinaryFile('icon.gif', '')).toBe(true);
    expect(detectBinaryFile('document.pdf', '')).toBe(true);
    expect(detectBinaryFile('archive.zip', '')).toBe(true);
  });

  it('detects binary files by diff header', () => {
    expect(detectBinaryFile('src/index.ts', 'Binary files /dev/null and b/foo.png')).toBe(true);
    expect(detectBinaryFile('src/index.ts', 'Bin 0 -> 1234 bytes')).toBe(true);
  });

  it('does not detect source files as binary', () => {
    expect(detectBinaryFile('src/index.ts', 'diff --git a/src/index.ts')).toBe(false);
    expect(detectBinaryFile('src/app.tsx', 'diff --git a/src/app.tsx')).toBe(false);
  });

  it('handles empty diff header', () => {
    expect(detectBinaryFile('src/index.ts', '')).toBe(false);
  });

  it('detects font files as binary', () => {
    expect(detectBinaryFile('fonts/main.woff', '')).toBe(true);
    expect(detectBinaryFile('fonts/main.ttf', '')).toBe(true);
    expect(detectBinaryFile('fonts/main.eot', '')).toBe(true);
  });

  it('detects executable files as binary', () => {
    expect(detectBinaryFile('bin/app.exe', '')).toBe(true);
    expect(detectBinaryFile('lib/lib.so', '')).toBe(true);
    expect(detectBinaryFile('lib/lib.dylib', '')).toBe(true);
  });
});
