import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { cp, mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const repository = fileURLToPath(new URL('../', import.meta.url));
const exec = promisify(execFile);

const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.xml': 'application/xml', '.woff2': 'font/woff2', '.webp': 'image/webp' };

async function serve(directory) {
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    const file = extname(pathname) && !pathname.endsWith('/') ? pathname : join(pathname, 'index.html');
    try {
      const body = await readFile(join(directory, 'dist', file));
      response.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream' }).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => server.close(resolve)) };
}

export async function createBuildFixture(prefix, environment = {}) {
  // Stay on the repository filesystem so package files can be copy-on-write clones.
  const directory = await mkdtemp(join(repository, `.test-fixture-${prefix}-`));
  const cleanup = () => rm(directory, { recursive: true, force: true });
  try {
    await cp(join(repository, 'src'), join(directory, 'src'), { recursive: true });
    for (const file of ['package.json', 'astro.config.mjs', 'tsconfig.json']) {
      await cp(join(repository, file), join(directory, file));
    }
    const dependencies = join(repository, 'node_modules');
    const caches = new Set(['.astro', '.vite', '.vite-temp'].map(name => join(dependencies, name)));
    // Astro's own components must resolve inside the fixture. Preserve pnpm's
    // relative links, but do not share writable files or build caches with the repo.
    await cp(dependencies, join(directory, 'node_modules'), {
      recursive: true,
      verbatimSymlinks: true,
      mode: constants.COPYFILE_FICLONE,
      filter: source => !caches.has(source),
    });
    await symlink(join(repository, 'public'), join(directory, 'public'), 'dir');
    return {
      directory,
      serve: () => serve(directory),
      build: () => exec(process.execPath, [join(directory, 'node_modules/astro/bin/astro.mjs'), 'build'], {
        cwd: directory,
        env: { ...process.env, ...environment },
        maxBuffer: 4 * 1024 * 1024,
      }),
      cleanup,
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
