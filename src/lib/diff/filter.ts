import { FilterConfig } from './types.js';

/**
 * Extensions to exclude from diff processing
 * Lockfiles, binary, documentation, generated assets
 */
export const EXCLUDED_EXTENSIONS = new Set([
  // Lock files
  '.lock', '.lockb', '.sum',
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb',
  // Binary / generated
  '.png', '.jpg', '.jpeg', '.gif', '.svg', '.ico', '.woff', '.woff2', '.ttf', '.eot',
  '.pdf', '.zip', '.tar', '.gz',
  // Documentation
  '.md', '.mdx', '.txt', '.rst',
  // Generated / build output
  '.min.js', '.map',
]);

/**
 * Recognized source code extensions
 * Only these file types should be sent to AI for review
 */
export const SOURCE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs',
  '.py', '.rb', '.go', '.rs', '.java', '.kt', '.swift', '.php',
  '.c', '.cpp', '.cc', '.h', '.hpp', '.cs',
  '.sh', '.yml', '.yaml', '.toml',
  '.sql', '.graphql', '.prisma',
  '.css', '.scss', '.less',
  '.html', '.vue', '.svelte',
]);

/**
 * High-signal non-lockfile configuration JSON files worth reviewing
 */
export const INCLUDED_CONFIG_FILENAMES = new Set([
  'package.json',
  'tsconfig.json',
  'vercel.json',
]);

/**
 * Path patterns to exclude
 * Build output, dependencies, generated files
 */
export const EXCLUDED_PATHS = [
  'dist/', 'build/', '.next/', 'coverage/',
  'node_modules/', '.git/',
];

/**
 * Binary file extensions
 * Files with these extensions should be skipped entirely
 */
export const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.ico', '.webp',
  '.pdf', '.zip', '.tar', '.gz', '.bz2', '.7z',
  '.woff', '.woff2', '.ttf', '.eot', '.otf',
  '.exe', '.dll', '.so', '.dylib',
  '.gpg', '.pgp',
  '.pyc', '.pyo',
  '.class', '.jar',
]);

/**
 * Default filter configuration
 */
export const DEFAULT_FILTER_CONFIG: FilterConfig = {
  excludedExtensions: EXCLUDED_EXTENSIONS,
  sourceExtensions: SOURCE_EXTENSIONS,
  excludedPaths: EXCLUDED_PATHS,
  binaryExtensions: BINARY_EXTENSIONS,
};

/**
 * Determine if a file should be included in diff processing
 * 
 * Single-pass filtering per D-07:
 * 1. Check excluded extensions (lockfiles, binary, docs, generated)
 * 2. Check excluded paths (dist/, build/, node_modules/)
 * 3. Check source extensions (only include recognized source files)
 * 
 * @param filePath - Path of the file to check
 * @returns true if file should be included, false otherwise
 */
export function shouldIncludeFile(filePath: string): boolean {
  const basename = filePath.split('/').pop() || '';
  const lowerBasename = basename.toLowerCase();
  const ext = basename.includes('.')
    ? '.' + basename.split('.').pop()?.toLowerCase()
    : '';

  // Check exact filename matches (lockfiles without extensions)
  if (EXCLUDED_EXTENSIONS.has(basename) || EXCLUDED_EXTENSIONS.has(lowerBasename)) return false;

  // Check extension-based filtering
  if (ext && EXCLUDED_EXTENSIONS.has(ext)) return false;

  // Check path-based filtering
  if (EXCLUDED_PATHS.some(p => filePath.includes(p))) return false;

  // Allow specific high-signal config JSON files (lockfiles already excluded above)
  if (INCLUDED_CONFIG_FILENAMES.has(lowerBasename)) return true;

  // Include only recognized source extensions
  return SOURCE_EXTENSIONS.has(ext);
}

/**
 * Detect if a file is binary using extension + diff header
 * 
 * Binary files crash UTF-8 decoders and have no logic to review,
 * so they should be skipped entirely (D-13, D-14).
 * 
 * @param filePath - Path of the file
 * @param diffHeader - The diff header content to check for binary markers
 * @returns true if file is binary, false otherwise
 */
export function detectBinaryFile(filePath: string, diffHeader: string): boolean {
  // Check extension
  const basename = filePath.split('/').pop() || '';
  const ext = basename.includes('.')
    ? '.' + basename.split('.').pop()?.toLowerCase()
    : '';
  if (ext && BINARY_EXTENSIONS.has(ext)) return true;

  // Check diff header for binary markers
  if (diffHeader.includes('Binary files') ||
      diffHeader.includes('GIT binary patch') ||
      diffHeader.includes('Bin 0 ->')) {
    return true;
  }

  return false;
}
