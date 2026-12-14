// Vercel entry point. Every address that starts with /api/ comes here (see vercel.json).
// The pages themselves (public/) are served by Vercel directly.
import server from '../src/server.js';
import { openDatabase } from '../src/db.js';

export default {
  async fetch(request) {
    let DB = null;
    try { DB = await openDatabase(process.env); } catch (err) { console.error('Database connection failed:', err && err.message); }
    return server.fetch(request, { ...process.env, DB });
  },
};
