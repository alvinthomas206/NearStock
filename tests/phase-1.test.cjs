const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const test = require('node:test');
const ts = require('typescript');

function loadRoute(name, overrides) {
  const filename = require.resolve(`../app/api/${name}/route.ts`);
  const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const route = new Module(filename, module);
  route.filename = filename;
  route.paths = module.paths;
  const original = route.require.bind(route);
  route.require = (id) => Object.hasOwn(overrides, id) ? overrides[id] : original(id);
  route._compile(outputText, filename);
  return route.exports;
}

const post = (body) => new Request('http://localhost/api', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

test('session rejects an unverified body claiming admin identity', async () => {
  const route = loadRoute('auth/session', {
    '@/lib/firebase/admin': { adminAuth: {} },
    '@/lib/firebase/server-auth': { verifyBearer: async () => null },
  });
  const response = await route.POST(post({ uid: 'someone-else', admin: true }));
  assert.equal(response.status, 401);
});

test('merchant approval requires a verified administrator claim', async () => {
  const route = loadRoute('admin/merchants', {
    '@/lib/firebase/admin': { adminDb: {} },
    '@/lib/firebase/server-auth': { verifyBearer: async () => ({ uid: 'merchant', role: 'ADMIN' }) },
  });
  assert.equal((await route.POST(post({ userId: 'merchant', status: 'APPROVED' }))).status, 403);
});

test('administrator cannot submit an invalid approval state', async () => {
  const route = loadRoute('admin/merchants', {
    '@/lib/firebase/admin': { adminDb: {} },
    '@/lib/firebase/server-auth': { verifyBearer: async () => ({ uid: 'admin', admin: true }) },
  });
  assert.equal((await route.POST(post({ userId: 'merchant', status: 'OTHER' }))).status, 400);
});

test('anonymous requests cannot list stock requests or persist a new one', async () => {
  const route = loadRoute('stock-requests', {
    '@/lib/firebase/admin': { adminDb: {} },
    '@/lib/firebase/server-auth': { verifyBearer: async () => null },
  });
  assert.equal((await route.GET(new Request('http://localhost/api'))).status, 401);
  assert.equal((await route.POST(post({ customerId: 'someone-else', productName: 'Milk' }))).status, 401);
});

test('reservation commands reject invalid quantities before touching stock', async () => {
  const route = loadRoute('reservations', {
    '../../../lib/reservation-name': require('../lib/reservation-name.ts'),
    '@/lib/firebase/admin': { adminDb: {} },
    '@/lib/firebase/server-auth': { verifyBearer: async () => ({ uid: 'customer' }) },
    '@/lib/utils': {},
    '@/lib/maps': {},
    '@/lib/merchant-modules': require('../lib/merchant-modules.ts'),
    '@/lib/firebase/merchant-modules': {},
    '@/lib/inventory': {},
    '@/lib/firebase/inventory-server': {},
  });
  const response = await route.POST(post({
    requestId: '30e3c51a-b6ab-4454-a948-5f391a40563e',
    productId: 'milk', storeId: 'store', quantity: -1,
  }));
  assert.equal(response.status, 400);
});
