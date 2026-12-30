import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// Copies the database image pinned in docker-compose.yml into the workflows that start the same database (#466).
//
// The image is pinned by digest in three places: docker-compose.yml, the live-postgres service of ci.yml and the smoke
// database of docker-publish.yml. tests/onPremOnly.test.ts requires all three to agree. Dependabot's docker-compose update
// changes docker-compose.yml only, so its pull request fails the test job until this script has run on its branch.
//
//   npm run sync:db-image             write the compose image into both workflows
//   npm run sync:db-image -- --check  write nothing; exit 1 when a workflow differs

export const DB_IMAGE_WORKFLOWS = ['.github/workflows/ci.yml', '.github/workflows/docker-publish.yml'];
export const SYNC_DB_IMAGE_COMMAND = 'npm run sync:db-image';

const PINNED_DB_IMAGE = /postgres:[\w.-]+@sha256:[0-9a-f]{64}/g;

/** The image the compose db service pins (the default of POSTGRES_IMAGE); null when it is not pinned by digest. */
export function composeDbImage(compose: string): string | null {
  const m = /\$\{POSTGRES_IMAGE:-(postgres:[\w.-]+@sha256:[0-9a-f]{64})\}/.exec(compose);
  return m ? m[1] : null;
}

/** The workflow text with every pinned postgres image replaced by `image`. A connection URL (postgres://) is not an image and stays. */
export function withDbImage(workflow: string, image: string): string {
  return workflow.replace(PINNED_DB_IMAGE, () => image);
}

/** The workflows whose text differs from what `withDbImage` gives; `write` saves the new text. */
export function syncDbImage(rootDir: string, write: boolean): { image: string; changed: string[] } {
  const image = composeDbImage(fs.readFileSync(path.join(rootDir, 'docker-compose.yml'), 'utf8'));
  if (!image) throw new Error('docker-compose.yml does not pin the db image by digest (POSTGRES_IMAGE default).');
  const changed: string[] = [];
  for (const rel of DB_IMAGE_WORKFLOWS) {
    const file = path.join(rootDir, rel);
    const before = fs.readFileSync(file, 'utf8');
    const after = withDbImage(before, image);
    if (after === before) continue;
    changed.push(rel);
    if (write) fs.writeFileSync(file, after);
  }
  return { image, changed };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  try {
    const { image, changed } = syncDbImage(rootDir, !check);
    if (changed.length === 0) {
      console.log(`The workflows already pin ${image}.`);
    } else if (check) {
      console.error(`These workflows pin another database image than docker-compose.yml: ${changed.join(', ')}. Run: ${SYNC_DB_IMAGE_COMMAND}`);
      process.exitCode = 1;
    } else {
      console.log(`Updated ${changed.join(', ')} to ${image}.`);
    }
  } catch (err) {
    console.error(err instanceof Error ? err.message : 'The database image could not be synchronised.');
    process.exitCode = 1;
  }
}
