import { createServer } from 'node:http';
import { writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';

// A local, one-shot handoff from an authenticated browser's visible DOM.
// No credentials, cookies, or USMS private API access are involved.
const { values } = parseArgs({ options: { output: { type: 'string' }, port: { type: 'string', default: '43821' } } });
if (!values.output) throw new Error('Usage: node scripts/masters/capture.mjs --output private-snapshot.json [--port 43821]');
const output = resolve(values.output);
const token = randomBytes(24).toString('hex');
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; form-action 'self'; frame-ancestors 'none'");
  if (req.url !== `/${token}` || !['GET', 'POST'].includes(req.method)) { res.writeHead(404).end(); return; }
  if (req.method === 'GET') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<!doctype html><title>Masters source capture</title><h1>Masters source capture</h1><form method="post"><label>Source JSON<textarea name="snapshot" rows="20" cols="100"></textarea></label><button>Save capture</button></form>');
    return;
  }
  try {
    let body = '';
    for await (const chunk of req) { body += chunk; if (body.length > 20_000_000) throw new Error('Capture too large'); }
    const value = JSON.parse(new URLSearchParams(body).get('snapshot') ?? '');
    if (value.schemaVersion !== 1 || !Array.isArray(value.captures)) throw new Error('Expected a versioned USMS capture');
    await mkdir(dirname(output), { recursive: true, mode: 0o700 });
    await writeFile(output, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<!doctype html><title>Capture saved</title><h1>Capture saved</h1>');
    console.log(JSON.stringify({ saved: output, meets: value.captures.length }));
    server.close();
  } catch (error) { res.writeHead(400, { 'Content-Type': 'text/plain' }).end(error.message); }
});
server.listen(Number(values.port), '127.0.0.1', () => console.log(`http://127.0.0.1:${values.port}/${token}`));
