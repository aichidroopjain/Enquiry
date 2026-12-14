// Vercel entry point. Every address that is not a file in public/ comes here (see vercel.json):
// the /api/... requests of the page, and the page addresses /, /admin and /enquiry-form.
import { readFile } from 'node:fs/promises';
import backend from '../src/backend.js';
import { openDatabase } from '../src/db.js';

// The page itself (public/index.html), read once and kept. If the file is not packed with the function,
// it is fetched from the site's own static files instead.
let page = null;
async function PAGE(request) {
  if (!page) {
    try { page = await readFile(new URL('../public/index.html', import.meta.url), 'utf8'); } catch (err) {
      const res = await fetch(new URL('/index.html', request.url));
      if (!res.ok) return new Response('Not found', { status: 404 });
      page = await res.text();
    }
  }
  return new Response(request.method === 'HEAD' ? null : page, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=0, must-revalidate' } });
}

export default {
  async fetch(request) {
    let DB = null;
    try { DB = await openDatabase(process.env); } catch (err) { console.error('Database connection failed:', err && err.message); }
    return backend.fetch(request, { ...process.env, DB, PAGE });
  },
};
