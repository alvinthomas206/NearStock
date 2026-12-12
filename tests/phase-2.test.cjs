const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const root = path.join(__dirname, '..');
function load(filename, imports = {}) {
  const absolute = path.join(root, filename);
  const compiled = ts.transpileModule(fs.readFileSync(absolute, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const loaded = new Module(absolute, module);
  loaded.filename = absolute;
  loaded.paths = module.paths;
  const inherited = loaded.require.bind(loaded);
  loaded.require = (id) => Object.hasOwn(imports, id) ? imports[id] : inherited(id);
  loaded._compile(compiled.outputText, absolute);
  return loaded.exports;
}
const moduleDefinitions = load('lib/merchant-modules.ts');
const moduleSupport = load('lib/firebase/merchant-modules.ts', {
  '../merchant-modules': moduleDefinitions, '../pos': load('lib/pos.ts'),
});
const inventory = load('lib/inventory.ts');
const ledger = load('lib/firebase/inventory-server.ts', { '../inventory': inventory });
const maps = load('lib/maps.ts');
const utils = load('lib/utils.ts', { './maps': maps });
const original = { id: 'tea', name: 'Tea', storeId: 'branch-a', sku: 'tea', stock: 1, isActive: true, price: 15 };

function transactionStore(initial) {
  const docs = new Map(Object.entries(initial));
  const collection = (name) => ({
    doc: (id = crypto.randomUUID()) => ({ id, path: `${name}/${id}`, firestore: { collection }, collection: (child) => collection(`${name}/${id}/${child}`) }),
  });
  let available = Promise.resolve();
  const runTransaction = (run) => {
    const execute = async () => {
      const writes = [];
      let startedWriting = false;
      const result = await run({
        async get(ref) {
          assert.equal(startedWriting, false, 'Firestore transactions read before writing');
          const data = docs.get(ref.path);
          return { id: ref.id, ref, data: () => data, exists: Boolean(data), get: (key) => data?.[key] };
        },
        create(ref, value) {
          startedWriting = true;
          writes.push(() => { assert.equal(docs.has(ref.path), false); docs.set(ref.path, value); });
        },
        update(ref, value) {
          startedWriting = true;
          writes.push(() => docs.set(ref.path, { ...docs.get(ref.path), ...value }));
        },
      });
      writes.forEach((write) => write());
      return result;
    };
    const next = available.then(execute);
    available = next.catch(() => {});
    return next;
  };
  return {
    docs, runTransaction,
    collection(name) {
      return { ...collection(name), where: (field, operator, maximum) => {
        assert.equal(operator, '<=');
        const result = [...docs].filter(([key, row]) => key.startsWith(name + '/') &&
          typeof row[field] === 'string' && row[field] <= maximum);
        return { orderBy: () => ({ limit: () => ({ get: async () => ({
          docs: result.map(([key]) => {
            const id = key.slice(name.length + 1);
            return { id, ref: collection(name).doc(id) };
          }),
        }) }) }) };
      } };
    },
  };
}
const seed = (extra = {}) => transactionStore({
  'stores/branch-a': { ownerId: 'owner', name: 'Branch A', address: 'Address', status: 'APPROVED' },
  'merchantReviews/owner': { status: 'APPROVED' },
  'products/tea': original,
  ...extra,
});
function route(endpoint, db) {
  return load(`app/api/${endpoint}/route.ts`, {
    '@/lib/firebase/admin': { adminDb: db },
    '@/lib/firebase/server-auth': { verifyBearer: async (request) => ({ uid: request.headers.get('x-actor') }) },
    '@/lib/utils': utils,
    '@/lib/merchant-modules': moduleDefinitions,
    '@/lib/firebase/merchant-modules': moduleSupport,
    '../../../lib/reservation-name': load('lib/reservation-name.ts'),
    '@/lib/maps': maps,
    '@/lib/inventory': inventory,
    '@/lib/firebase/inventory-server': ledger,
  });
}
function request(actor, method, data) {
  return new Request('http://localhost/api', { method, headers: { 'x-actor': actor }, body: JSON.stringify(data) });
}
function pending(customer, expiry = '2099-01-01T00:00:00.000Z') {
  return { customerId: customer, storeId: 'branch-a', productId: 'tea', quantity: 1,
    status: 'PENDING', expiresAt: expiry, reservationDurationMinutes: 60, productName: 'Tea' };
}

test('balance protects reserved units and recognizes legacy balances', () => {
  assert.deepEqual(inventory.balanceOf({ stock: 3 }), { onHand: 3, reserved: 0, stock: 3 });
  const held = inventory.moveStock(inventory.balanceOf({ stock: 3 }), 0, 2);
  assert.throws(() => inventory.moveStock(held, -2), /unreserved/);
  assert.deepEqual(inventory.moveStock(held, -2, -2), { onHand: 1, reserved: 0, stock: 1 });
  assert.deepEqual(ledger.reservationStockChange({ ...original, stock: 0 }, { quantity: 1, stockDebited: true }, 'EXPIRED').after,
    { onHand: 1, reserved: 0, stock: 1 });
  assert.equal(ledger.reservationStockChange(original, { quantity: 1, stockDebited: true }, 'COMPLETED'), null);
});

test('customer request waits for merchant confirmation and does not consume stock', async () => {
  const db = seed({ 'users/customer': { name: '  Pickup Customer  ' } });
  const bookings = route('reservations', db);
  const input = { requestId: crypto.randomUUID(), productId: 'tea', storeId: 'branch-a', quantity: 1 };
  const first = await bookings.POST(request('customer', 'POST', input));
  const { reservation } = await first.json();
  assert.equal(first.status, 200);
  assert.equal(reservation.status, 'PENDING');
  assert.equal(reservation.reservationDurationMinutes, 120);
  assert.equal(reservation.customerName, 'Pickup Customer');
  assert.equal(reservation.pickupCode, '');
  assert.equal(db.docs.get('products/tea').stock, 1);
  const retry = await bookings.POST(request('customer', 'POST', input));
  assert.equal((await retry.json()).reservation.id, reservation.id);
});

test('competing confirmations hold only one unit; cancellation releases it once', async () => {
  const db = seed({ 'reservations/one': pending('a'), 'reservations/two': pending('b') });
  const bookings = route('reservations', db);
  const patch = (actor, id, status, pickupCode) =>
    bookings.PATCH(request(actor, 'PATCH', { reservationId: id, status, pickupCode }));
  const outcomes = await Promise.all([patch('owner', 'one', 'CONFIRMED'), patch('owner', 'two', 'CONFIRMED')]);
  assert.deepEqual(outcomes.map((result) => result.status).sort(), [200, 409]);
  const winner = db.docs.get('reservations/one').status === 'CONFIRMED' ? 'one' : 'two';
  const customer = db.docs.get('reservations/' + winner).customerId;
  assert.deepEqual(inventory.balanceOf(db.docs.get('products/tea')), { onHand: 1, reserved: 1, stock: 0 });
  assert.equal((await patch(customer, winner, 'CANCELLED')).status, 200);
  assert.equal((await patch(customer, winner, 'CANCELLED')).status, 200);
  assert.deepEqual(inventory.balanceOf(db.docs.get('products/tea')), { onHand: 1, reserved: 0, stock: 1 });
});

test('pickup requires the issued code and debits physical units once', async () => {
  const db = seed({ 'reservations/one': pending('customer') });
  const bookings = route('reservations', db);
  const patch = (status, pickupCode) =>
    bookings.PATCH(request('owner', 'PATCH', { reservationId: 'one', status, pickupCode }));
  assert.equal((await patch('CONFIRMED')).status, 200);
  assert.equal((await patch('READY_FOR_PICKUP')).status, 200);
  assert.equal((await patch('COMPLETED', 'NS-000000')).status, 422);
  const code = db.docs.get('reservations/one').pickupCode;
  assert.equal((await patch('COMPLETED', code)).status, 200);
  assert.equal((await patch('COMPLETED', code)).status, 200);
  assert.deepEqual(inventory.balanceOf(db.docs.get('products/tea')), { onHand: 0, reserved: 0, stock: 0 });
});

test('transfer posts both balances once and stale stock counts are rejected', async () => {
  const db = seed({
    'stores/branch-b': { ownerId: 'owner', status: 'APPROVED' },
    'products/tea-b': { ...original, id: 'tea-b', storeId: 'branch-b', stock: 0 },
  });
  const api = route('inventory', db);
  const transfer = { action: 'stock', productId: 'tea', requestId: crypto.randomUUID(), reason: 'TRANSFER', quantity: 1, destinationId: 'tea-b' };
  assert.equal((await api.POST(request('someone-else', 'POST', transfer))).status, 403);
  assert.equal((await api.POST(request('owner', 'POST', transfer))).status, 200);
  assert.equal((await api.POST(request('owner', 'POST', transfer))).status, 200);
  assert.equal(db.docs.get('products/tea').stock, 0);
  assert.equal(db.docs.get('products/tea-b').stock, 1);
  assert.equal((await api.POST(request('owner', 'POST', {
    ...transfer, requestId: crypto.randomUUID(), reason: 'COUNT', expectedOnHand: 1,
  }))).status, 409);
});

test('catalogue omits quantities on status-only listings and hides private stock', async () => {
  const dataset = {
    stores: [{ ...original, id: 'branch-a', ownerId: 'owner' }, { ...original, id: 'trial-store', ownerId: 'trial' }],
    products: [
      { ...original, id: 'private', stockVisibility: 'PRIVATE' },
      { ...original, id: 'status', stockVisibility: 'STATUS', onHand: 5, reserved: 4 },
      { ...original, id: 'visible', onHand: 5, reserved: 2 },
      { ...original, id: 'trial-product', storeId: 'trial-store', stockVisibility: 'QUANTITY' },
    ],
    merchantReviews: [{ id: 'owner' }, { id: 'trial', isTrial: true }],
  };
  const adminDb = { collection: (name) => ({ where: () => ({ get: async () => ({
    docs: dataset[name].map((item) => ({ id: item.id, data: () => item })),
  }) }) }) };
  const catalogue = load('lib/firebase/public-catalog.ts', { './admin': { adminDb }, '../inventory': inventory, '../maps': maps });
  const { products } = await catalogue.loadPublicCatalog();
  assert.deepEqual(products.map((product) => product.id), ['status', 'visible']);
  assert.equal(Object.hasOwn(products[0], 'stock'), false);
  assert.equal(products[0].availability, 'LOW_STOCK');
  assert.equal(products[1].stock, 3);
});

test('expiry releases a Firestore-backed hold once and clears the deadline', async () => {
  const expiry = '2026-01-01T00:00:00.000Z';
  const db = seed({
    'products/tea': { ...original, onHand: 1, reserved: 1, stock: 0 },
    'reservations/old': {
      ...pending('customer', expiry), status: 'CONFIRMED', expiryDueAt: expiry, inventoryHold: true,
    },
  });
  const previousSecret = process.env.RESERVATION_EXPIRY_SECRET;
  process.env.RESERVATION_EXPIRY_SECRET = 'temporary-test-secret';
  try {
    const worker = route('internal/reservation-expiry', db);
    const makeRequest = () => new Request('http://localhost/api', {
      method: 'POST', headers: { authorization: 'Bearer temporary-test-secret' },
    });
    const first = await worker.POST(makeRequest());
    assert.equal(first.status, 200);
    assert.equal((await first.json()).expired, 1);
    const second = await worker.POST(makeRequest());
    assert.equal((await second.json()).expired, 0);
    assert.equal(db.docs.get('reservations/old').status, 'EXPIRED');
    assert.deepEqual(inventory.balanceOf(db.docs.get('products/tea')), { onHand: 1, reserved: 0, stock: 1 });
  } finally {
    if (previousSecret === undefined) delete process.env.RESERVATION_EXPIRY_SECRET;
    else process.env.RESERVATION_EXPIRY_SECRET = previousSecret;
  }
});

test('booking uses the merchant pickup window and rejects stale quotes and disabled pre-booking', async () => {
  const path = 'businesses/owner/settings/modules';
  const db = seed({ [path]: { preBooking: true, holdMinutes: 45 } });
  const bookings = route('reservations', db);
  const input = { requestId: crypto.randomUUID(), productId: 'tea', storeId: 'branch-a', quantity: 1 };
  assert.equal((await bookings.POST(request('customer', 'POST', { ...input, durationMinutes: 60 }))).status, 409);
  const confirmedWindow = await bookings.POST(request('customer', 'POST', { ...input, durationMinutes: 45 }));
  assert.equal(confirmedWindow.status, 200);
  assert.equal((await confirmedWindow.json()).reservation.reservationDurationMinutes, 45);
  db.docs.set(path, { preBooking: false, holdMinutes: 15 });
  assert.equal((await bookings.POST(request('customer', 'POST', { ...input, requestId: crypto.randomUUID() }))).status, 409);
  assert.equal((await bookings.POST(request('customer', 'POST', { ...input, durationMinutes: 45 }))).status, 200);
});
