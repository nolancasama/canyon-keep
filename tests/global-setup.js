import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import rendererSetup from './support/renderer-setup.ts';

// serve.js sends the checked-out index.html directly.
async function checkServerIdentity(baseURL) {
  const url = new URL(baseURL);
  const expected = fileURLToPath(new URL('../index.html', import.meta.url));
  const fail = reason => new Error(`WRONG_SERVER: port ${url.port}; expected ${expected}: ${reason}`);
  const local = await readFile(expected).catch(error => {
    throw fail(`could not read local index.html (${error.message})`);
  });
  let served;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000), cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    served = Buffer.from(await response.arrayBuffer());
  } catch (error) {
    throw fail(`could not read served index.html (${error.message})`);
  }
  if (!served.equals(local)) throw fail("served index.html differs from this checkout's index.html");
}

export default async function globalSetup(config) {
  if (!process.env.BASE_URL) await checkServerIdentity(config.projects[0].use.baseURL);
  await rendererSetup(config);
}
