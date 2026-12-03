import {stat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

export const dist = new URL('../../dist/arte-calendar/browser/', import.meta.url);

export async function serveSite(route, url) {
  if (url.pathname.startsWith('/media/')) return route.fulfill({status: 404, body: ''});
  let file = fileURLToPath(new URL('.' + url.pathname, dist));
  const entry = await stat(file).catch(() => null);
  if (!entry) return route.fulfill({status: 404, body: ''});
  if (entry.isDirectory()) file = file.replace(/\/$/, '') + '/index.html';
  return route.fulfill({path: file});
}
