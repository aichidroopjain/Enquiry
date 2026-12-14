// Runs the site on this computer for testing, the same way Vercel runs it.   npm run local
// Uses a database file (local.db) unless TURSO_DATABASE_URL is set. Open http://localhost:8788
// ARN 900101 to 900112 are answered from made-up records here, so AMFI is not needed for a test.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.TURSO_DATABASE_URL ||= 'file:local.db';
process.env.SETUP_KEY ||= 'local-setup-key';
process.env.SECRET ||= 'local-secret';

const SAMPLE = [
  ['900101', 'Aravali Wealth Services', 'KOTA', '9000000101', 'contact@aravaliwealth.example'],
  ['900102', 'Chambal Capital Advisors LLP', 'JAIPUR', '9000000102', 'hello@chambalcapital.example'],
  ['900103', 'Hadoti Investments', 'UDAIPUR', '0744-2400103', 'info@hadotiinvest.example'],
  ['900104', 'Marudhar Finserv Private Limited', 'JODHPUR', '9000000104', ''],
];
if (process.env.LIVE_AMFI !== '1') {
  const real = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input && input.url || input);
    if (!url.startsWith('https://www.amfiindia.com/')) return real(input, init);
    const text = new URL(url).searchParams.get('search');
    if (text === '900199') return new Response('busy', { status: 503 });       // to try "AMFI did not answer"
    const data = SAMPLE.filter(r => r[0].includes(text)).map(r => ({ ARN: 'ARN-' + r[0], ARNHolderName: r[1], City: r[2], TelephoneNumber_O: r[3], TelephoneNumber_R: '', Email: r[4] }));
    return new Response(JSON.stringify({ data }), { headers: { 'content-type': 'application/json' } });
  };
}

const { default: app } = await import('../api/index.js');
const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.css': 'text/css; charset=utf-8' };
const port = Number(process.env.PORT || 8788);

http.createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path.startsWith('/api/')) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const request = new Request('http://localhost:' + port + req.url, {
      method: req.method, headers: req.headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks),
    });
    const out = await app.fetch(request);
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
    return;
  }
  const file = ['/', '/admin', '/admin/', '/enquiry-form'].includes(path) ? '/index.html' : normalize(path);
  try {
    const data = await readFile(join(root, file));
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
    res.end(data);
  } catch (e) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
  }
}).listen(port, () => console.log('Enquiry form is running at http://localhost:' + port + '  (setup key: ' + process.env.SETUP_KEY + ')'));
