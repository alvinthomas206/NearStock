import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { initializeApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { printReceipt } from './offline-terminal-receipt.mjs';
import { openTerminal } from './offline-terminal-store.mjs';

const [action, first, ...rest] = process.argv.slice(2);
const file = process.env.NEARSTOCK_TERMINAL_DB ??
  join(process.env.LOCALAPPDATA || homedir(), 'NearStock', 'terminal.sqlite');
const endpoint = new URL('/api/pos/offline', process.env.NEARSTOCK_POS_URL || 'http://127.0.0.1:3000');
const items = (args) => args.map((arg) => {
  const [productId, count, extra] = arg.split('=');
  const quantity = Number(count);
  if (!/^[A-Za-z0-9_-]+$/.test(productId) || extra !== undefined || !Number.isInteger(quantity) || quantity < 1 || quantity > 1000) {
    throw new Error('Enter each item as productId=quantity.');
  }
  return { productId, quantity };
});

async function signIn() {
  if (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(endpoint.hostname))) {
    throw new Error('Use HTTPS for a remote NearStock server.');
  }
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  if (!apiKey || !projectId) throw new Error('Set the Firebase API key and project ID in the terminal environment.');
  if (!process.stdin.isTTY) throw new Error('Run this command in an interactive terminal.');
  let muted = false;
  const output = new Writable({ write(chunk, encoding, callback) {
    if (!muted) process.stdout.write(chunk, encoding);
    callback();
  } });
  const input = createInterface({ input: process.stdin, output, terminal: true });
  let email, password;
  try {
    email = await input.question('Merchant email: ');
    process.stdout.write('Password: ');
    muted = true;
    password = await input.question('');
  } finally {
    input.close();
    process.stdout.write('\n');
  }
  const auth = getAuth(initializeApp({ apiKey, projectId }));
  const { user } = await signInWithEmailAndPassword(auth, email.trim(), password);
  return user.getIdToken();
}

try {
  if (!['catalog', 'allocate', 'abandon', 'sell', 'status', 'receipts', 'print', 'sync', 'release'].includes(action)) {
    throw new Error('Commands: catalog [STORE] | allocate STORE PRODUCT=QTY ... | abandon | sell CASH|CARD|UPI PRODUCT=QTY ... | status | receipts | print INVOICE_NUMBER FILE.html | sync | release');
  }
  mkdirSync(dirname(file), { recursive: true });
  const terminal = openTerminal(file);
  try {
    if (action === 'sell') {
      const saleItems = rest.filter((arg) => !arg.startsWith('--customer='));
      const customerName = rest.find((arg) => arg.startsWith('--customer='))?.slice('--customer='.length);
      console.log(JSON.stringify(terminal.sell({ items: items(saleItems), method: first, customerName }), null, 2));
    } else if (action === 'status') {
      const current = terminal.state();
      console.log(JSON.stringify({ status: current.state, allocation: current.batch ?? current.request,
        waitingToSync: terminal.pending(current.id).length }, null, 2));
    } else if (action === 'receipts') {
      console.log(JSON.stringify(terminal.receipts(), null, 2));
    } else if (action === 'print') {
      const invoice = terminal.receipts().find((receipt) => receipt.number === first);
      if (!invoice || !rest[0]?.toLowerCase().endsWith('.html')) throw new Error('Enter a local invoice number and a new .html file.');
      writeFileSync(rest[0], printReceipt(invoice), { encoding: 'utf8', flag: 'wx' });
      console.log(`Printable receipt saved to ${rest[0]}.`);
    } else {
      const token = await signIn();
      if (action === 'catalog') {
        if (first) endpoint.searchParams.set('storeId', first);
        const response = await fetch(endpoint, { redirect: 'error', headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(30_000) });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || `NearStock returned HTTP ${response.status}.`);
        console.log(JSON.stringify(result, null, 2));
      }
      const send = async (payload) => {
        const response = await fetch(endpoint, { method: 'POST', redirect: 'error',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
          signal: AbortSignal.timeout(30_000) });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || `NearStock returned HTTP ${response.status}.`);
        return result;
      };
      if (action === 'allocate') {
        if (!first || !rest.length) throw new Error('Enter the store ID and at least one product allocation.');
        const request = terminal.prepareAllocation({ action: 'ALLOCATE', storeId: first, batchId: randomUUID(), items: items(rest) });
        const { batch } = await send(request);
        terminal.acceptAllocation(batch);
        console.log(`Stock allocated for business day ${batch.day}.`);
      } else if (action === 'abandon') {
        const current = terminal.state();
        if (current.state !== 'PENDING') throw new Error('Only a pending allocation request can be abandoned.');
        await send({ action: 'ABANDON', storeId: current.request.storeId, batchId: current.id });
        terminal.abandonPending(current.id);
        console.log('The pending allocation request was abandoned.');
      } else if (action === 'sync') {
        const pending = terminal.pending(terminal.state().id);
        for (const row of pending) {
          const { invoice } = await send(row.payload);
          terminal.acknowledge(row, invoice);
          console.log(`Synced ${invoice.number}`);
        }
        if (!pending.length) console.log('No invoices waiting to sync.');
      } else if (action === 'release') {
        const request = terminal.beginRelease();
        await send(request);
        terminal.finishRelease(request.batchId);
        console.log('Unused stock released.');
      }
    }
  } finally {
    terminal.close();
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
