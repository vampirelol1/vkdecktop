import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const out = { port: 9222, wait: 0, scroll: null, click: null, eval: null, screenshot: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port') out.port = Number(argv[++i]) || 9222;
    else if (a === '--wait') out.wait = Number(argv[++i]) || 0;
    else if (a === '--scroll') out.scroll = Number(argv[++i]);
    else if (a === '--click') out.click = argv[++i];
    else if (a === '--eval') out.eval = argv[++i];
    else if (a === '--screenshot') out.screenshot = argv[++i];
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const targetsResp = await fetch(`http://127.0.0.1:${args.port}/json`);
const targets = await targetsResp.json();
const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl) || targets[0];
if (!page || !page.webSocketDebuggerUrl) {
  throw new Error(`No CDP page target found on port ${args.port}`);
}

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve, { once: true });
  ws.addEventListener('error', reject, { once: true });
});

let nextId = 1;
const pending = new Map();
const consoleLogs = [];
const errors = [];

ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(String(ev.data));
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
    return;
  }
  if (msg.method === 'Runtime.consoleAPICalled') {
    const text = (msg.params?.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
    if (msg.params?.type === 'error' || msg.params?.type === 'warning') {
      consoleLogs.push(`[${msg.params.type}] ${text}`);
    }
  } else if (msg.method === 'Runtime.exceptionThrown') {
    errors.push(msg.params?.exceptionDetails?.text || 'Uncaught exception');
  }
});

function send(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

await send('Runtime.enable');
await send('Page.enable');

if (args.click) {
  const clicked = await send('Runtime.evaluate', {
    expression: `(() => {
      const el = document.querySelector(${JSON.stringify(args.click)});
      if (!el) return { ok: false, reason: 'not found' };
      el.scrollIntoView({ behavior: 'instant', block: 'center' });
      el.click();
      return { ok: true, tag: el.tagName, text: (el.textContent || '').trim().slice(0, 60) };
    })()`,
    returnByValue: true,
  });
  console.log('CLICK:', JSON.stringify(clicked.result?.value));
}

if (args.scroll !== null && Number.isFinite(args.scroll)) {
  const sc = await send('Runtime.evaluate', {
    expression: `(() => {
      const st = document.querySelector('.stage');
      if (!st) return { ok: false };
      st.scrollTo({ top: ${args.scroll}, behavior: 'instant' });
      return { ok: true, scrollTop: st.scrollTop, scrollHeight: st.scrollHeight };
    })()`,
    returnByValue: true,
  });
  console.log('SCROLL:', JSON.stringify(sc.result?.value));
}

if (args.wait > 0) {
  await sleep(args.wait);
}

if (args.eval) {
  const res = await send('Runtime.evaluate', {
    expression: args.eval,
    awaitPromise: true,
    returnByValue: true,
  });
  console.log('EVAL:', JSON.stringify(res.result?.value ?? res.exceptionDetails));
}

if (args.screenshot) {
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(path.dirname(args.screenshot), { recursive: true });
  fs.writeFileSync(args.screenshot, Buffer.from(shot.data, 'base64'));
  console.log('SCREENSHOT:', args.screenshot);
}

if (consoleLogs.length > 0) console.log('CONSOLE:', consoleLogs.join('\n'));
if (errors.length > 0) console.log('ERRORS:', errors.join('\n'));

ws.close();
process.exit(0);
