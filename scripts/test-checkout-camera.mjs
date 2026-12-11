import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import JsBarcode from 'jsbarcode';
import QRCode from 'qrcode';
import { encodeCheckoutBarcode } from '../lib/checkout-code.ts';

const token = 'NSC1.' + randomBytes(24).toString('hex');
const width = 960;
const height = 540;
const dir = await mkdtemp(join(tmpdir(), 'nearstock-scanner-'));
const browsers = new Set();
let server;
try {
  const bundle = await build({
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { CheckoutConnect } from './components/merchant/CheckoutConnect';
      function Harness() {
        const [customer, setCustomer] = useState('');
        return <>
          <CheckoutConnect storeId="pilot-shop" onCustomer={(entry) => setCustomer(entry.name)} />
          <output id="connected-customer">{customer}</output>
        </>;
      }
      createRoot(document.getElementById('root')).render(<Harness />);
    ` },
    bundle: true, write: false, jsx: 'automatic', platform: 'browser',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{
      name: 'checkout-test-api',
      setup(builder) {
        builder.onResolve({ filter: /^@\/lib\/firebase\/services$/ }, () => ({ path: 'services', namespace: 'test-api' }));
        builder.onLoad({ filter: /^services$/, namespace: 'test-api' }, () => ({ contents: `
          export async function firebaseCommand(url, method, data) {
            if (url !== '/api/customer-connect' || method !== 'POST') throw new Error('Unexpected checkout API request');
            window.testCommands.push(data);
            if (data.action === 'REQUEST') return { state: 'PENDING' };
            if (data.action === 'STATUS') return { state: 'APPROVED' };
            if (data.action === 'CLAIM') return { customer: { id: 'pilot-customer', name: 'Pilot Customer' }, checkoutId: 'pilot-checkout' };
            throw new Error('Unexpected action');
          }
        ` }));
      },
    }],
  });
  server = createServer((request, response) => {
    if (request.url === '/scanner.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript', 'X-Content-Type-Options': 'nosniff' });
      response.end(bundle.outputFiles[0].contents);
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/html', 'Permissions-Policy': 'camera=(self), microphone=()' });
    response.end('<!doctype html><div id="root"></div><script src="/scanner.js"></script>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;

  for (const format of ['QR', 'Code 128']) {
    const path = join(dir, format === 'QR' ? 'qr.y4m' : 'barcode.y4m');
    const frame = Buffer.alloc(width * height, 235);
    if (format === 'QR') {
      const { modules } = QRCode.create(token, { errorCorrectionLevel: 'M' });
      const scale = 10;
      const left = (width - modules.size * scale) / 2;
      const top = (height - modules.size * scale) / 2;
      for (let y = 0; y < modules.size; y++) for (let x = 0; x < modules.size; x++) {
        if (!modules.get(y, x)) continue;
        for (let dy = 0; dy < scale; dy++) {
          const offset = (top + y * scale + dy) * width + left + x * scale;
          frame.fill(16, offset, offset + scale);
        }
      }
    } else {
      const output = {};
      JsBarcode(output, encodeCheckoutBarcode(token), { format: 'CODE128C' });
      const bits = output.encodings.map(({ data }) => data).join('');
      const left = Math.floor((width - bits.length * 2) / 2);
      for (let y = 150; y < 390; y++) for (let index = 0; index < bits.length; index++) {
        if (bits[index] === '1') frame.fill(16, y * width + left + index * 2, y * width + left + index * 2 + 2);
      }
    }
    const yuv = Buffer.concat([Buffer.from('FRAME\n'), frame, Buffer.alloc(width * height / 2, 128)]);
    await writeFile(path, Buffer.concat([
      Buffer.from(`YUV4MPEG2 W${width} H${height} F15:1 Ip A1:1 C420jpeg\n`),
      ...Array.from({ length: 5 }, () => yuv),
    ]));
    const browser = await chromium.launch({ channel: process.env.NEARSTOCK_CHROMIUM_CHANNEL || 'chrome', headless: true,
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${path}`] });
    browsers.add(browser);
    try {
      const context = await browser.newContext({ permissions: ['camera'] });
      const page = await context.newPage();
      await page.addInitScript(() => {
        window.testCommands = [];
        const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia = async (constraints) => {
          const stream = await original(constraints);
          window.testCameraTracks = stream.getTracks();
          return stream;
        };
      });
      await page.goto(origin);
      await page.getByText('Customer Connect', { exact: true }).click();
      await page.getByRole('button', { name: 'Scan with camera' }).click();
      await page.waitForFunction((expected) => document.querySelector('input')?.value === expected, token, { timeout: 20_000 });
      await page.waitForFunction(() => window.testCameraTracks?.length && window.testCameraTracks.every((track) => track.readyState === 'ended'));
      assert.equal(await page.locator('video').count(), 0);
      assert.deepEqual(await page.evaluate(() => window.testCommands), []);
      await page.getByRole('button', { name: 'Request customer name' }).click();
      await page.getByRole('button', { name: 'Check approval' }).click();
      await page.getByRole('button', { name: 'Use approved customer' }).click();
      await page.waitForFunction(() => document.querySelector('#connected-customer')?.textContent === 'Pilot Customer');
      const commands = await page.evaluate(() => window.testCommands);
      assert.deepEqual(commands.map(({ action }) => action), ['REQUEST', 'STATUS', 'CLAIM']);
      assert.equal(commands[0].code, token);
      assert.ok(commands.every(({ session, storeId }) => session === commands[0].session && storeId === 'pilot-shop'));
      console.log(`${format} scanned in merchant checkout, camera stopped, and consent flow completed with the test API.`);
    } finally {
      await browser.close();
      browsers.delete(browser);
    }
  }
} finally {
  await Promise.allSettled([...browsers].map((browser) => browser.close()));
  server?.close();
  await rm(dir, { recursive: true, force: true });
}
