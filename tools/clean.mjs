// Cross-platform `rm -rf dist`. `rimraf` is a dependency we do not need and
// `rmdir /s` vs `rm -rf` is exactly the kind of thing that breaks the build on
// the other OS.
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
await rm(join(root, 'dist'), { recursive: true, force: true });
