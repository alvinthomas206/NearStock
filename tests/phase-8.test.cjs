const assert = require('node:assert/strict');
const test = require('node:test');
const { randomBytes } = require('node:crypto');
const { encodeCheckoutBarcode, normalizeCheckoutCode } = require('../lib/checkout-code.ts');
const { fixture, pos } = require('./helpers/merchant-firestore.cjs');
const JsBarcode = require('jsbarcode');
const { BinaryBitmap, HybridBinarizer, RGBLuminanceSource, MultiFormatReader } = require('@zxing/library');

test('a generated Code 128 image decodes to the same checkout token as the QR', () => {
  for (const hex of ['0'.repeat(48), 'f'.repeat(48), randomBytes(24).toString('hex')]) {
    const token = 'NSC1.' + hex;
    const barcode = encodeCheckoutBarcode(token);
    assert.match(barcode, /^71\d{58}$/);
    assert.equal(normalizeCheckoutCode(barcode), token);
    assert.equal(normalizeCheckoutCode(token), token);

    const output = {};
    JsBarcode(output, barcode, { format: 'CODE128C' });
    const modules = '0'.repeat(12) + output.encodings.map(({ data }) => data).join('') + '0'.repeat(12);
    const scanline = Uint8ClampedArray.from([...modules].flatMap((bit) => Array(3).fill(bit === '1' ? 0 : 255)));
    const height = 40;
    const pixels = new Uint8ClampedArray(scanline.length * height);
    for (let y = 0; y < height; y++) pixels.set(scanline, y * scanline.length);
    const image = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(pixels, scanline.length, height)));
    assert.equal(normalizeCheckoutCode(new MultiFormatReader().decodeWithState(image).getText()), token);
  }
  assert.equal(normalizeCheckoutCode('71' + '9'.repeat(58)), null);
  assert.equal(normalizeCheckoutCode('https://nearstock.com'), null);
});

test('branch reports count posted sales and available stock within the selected scope', async () => {
  const day = pos.businessDay(new Date());
  const sale = { kind: 'SALE', day, totals: { totalPaise: 2900 }, lines: [{ productId: 'tea', name: 'Tea', quantity: 2, totalPaise: 2900 }] };
  const { reports } = fixture({
    'stores/shop/posInvoices/posted': sale,
    'stores/shop/posInvoices/quote': { ...sale, kind: 'QUOTATION' },
    'stores/shop/posInvoices/old': { ...sale, day: '2000-01-01' },
    'stores/other/posInvoices/posted': sale,
    'products/tea': { storeId: 'shop', isActive: true, stock: 3, onHand: 5, reserved: 2 },
    'products/bad': { storeId: 'shop', isActive: true, stock: -2 },
    'products/other': { storeId: 'other', isActive: true, stock: 10 },
  });
  const get = (actor, from = day) => reports.GET(new Request(`http://localhost/api?storeId=shop&from=${from}&to=${day}`, { headers: { 'x-actor': actor } }));
  assert.equal((await get('stranger')).status, 403);
  assert.equal((await get('owner', '2000-01-01')).status, 400);
  const response = await get('owner');
  assert.equal(response.status, 200);
  const report = await response.json();
  assert.deepEqual(report.totals, { sales: 1, totalPaise: 2900, units: 2 });
  assert.deepEqual(report.daily, [{ day, sales: 1, totalPaise: 2900 }]);
  assert.deepEqual(report.products, [{ productId: 'tea', name: 'Tea', units: 2, totalPaise: 2900 }]);
  assert.deepEqual(report.stock, { products: 2, physical: 5, held: 2, available: 3, low: 1, out: 0, reconciliation: 1 });
});
