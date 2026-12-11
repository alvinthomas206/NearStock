const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const test = require('node:test');
const ts = require('typescript');

function load(relative, imports = {}) {
  const filename = path.join(__dirname, '..', relative);
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = module.paths;
  const original = loaded.require.bind(loaded);
  loaded.require = (id) => Object.hasOwn(imports, id) ? imports[id] : original(id);
  loaded._compile(compiled.outputText, filename);
  return loaded.exports;
}
const maps = load('lib/maps.ts');
const resolver = load('lib/maps-server.ts', { './maps': maps });
const utils = load('lib/utils.ts', { './maps': maps });
const short = 'https://maps.app.goo.gl/Jg7pJn89AgQnUCSPA';
const terminal = 'https://www.google.com/maps/place/Jan+Aushadhi+kendra+Medical+shop/@9.4945675,76.5294824,17151m/data=!3m6!8m2!3d9.4744057!4d76.576824!16sabc';

test('prefers the actual shared place over the map camera', async () => {
  const pin = await resolver.resolveGoogleMapsLink(short, async () => new Response(null, {
    status: 302, headers: { location: terminal },
  }));
  assert.deepEqual(pin, { lat: 9.4744057, lng: 76.576824, googleMapsLink: short, label: 'Jan Aushadhi kendra Medical shop' });
});

test('validates the original host and only follows Google short-link redirects', async () => {
  for (const invalid of ['https://maps.app.goo.gl.evil.test/link123', 'https://maps.app.goo.gl@localhost/link123',
    'https://www.google.com/maps?q=0,0', 'http://maps.app.goo.gl/link123', 'https://maps.app.goo.gl:444/link123']) {
    await assert.rejects(resolver.resolveGoogleMapsLink(invalid, async () => assert.fail('Unexpected request')), { status: 400 });
  }
  let fetched = 0;
  await assert.rejects(resolver.resolveGoogleMapsLink(short, async () => {
    fetched++;
    return new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/maps?q=0,0' } });
  }), { status: 422 });
  assert.equal(fetched, 1);
});

test('requires a single valid pin, while allowing zero-degree coordinates', () => {
  assert.equal(resolver.pinFromGoogleMapsUrl(new URL('https://www.google.com/maps/@9,76,10z')), null);
  assert.equal(resolver.pinFromGoogleMapsUrl(new URL('https://www.google.com/maps/dir/1,2/5,6')), null);
  assert.equal(resolver.pinFromGoogleMapsUrl(new URL('https://www.google.com/maps?q=91,76')), null);
  assert.deepEqual(resolver.pinFromGoogleMapsUrl(new URL('https://www.google.com/maps?q=0,0')), { lat: 0, lng: 0, label: 'Shared pin' });
  assert.equal(maps.hasVerifiedStorePin({ lat: 0, lng: 0, googleMapsLink: short }), false);
  assert.equal(maps.hasVerifiedStorePin({ lat: 0, lng: 0, googleMapsLink: short, locationVerifiedAt: '2026-12-09T00:00:00Z' }), true);
  assert.ok(Math.abs(utils.calculateDistance(0, 0, 0, 1) - 111.195) < 0.01);
  assert.equal(utils.calculateDistance(95, 0, 0, 1), Infinity);
});

test('store profile writes only resolved coordinates and rechecks branch ownership', async () => {
  const store = { id: 'demo', ownerId: 'owner', name: 'Example', address: 'Address', lat: 12.9, lng: 77.6 };
  const profile = { merchantStoreId: 'demo', merchantRegistration: {} };
  const values = { stores: store, users: profile };
  const ref = (key, id) => ({
    id,
    get: async () => ({ get: (field) => values[key][field] }),
    key,
  });
  const db = {
    collection: (key) => ({ doc: (id) => ref(key, id) }),
    runTransaction: async (apply) => apply({
      get: async (ref) => ({ exists: true, get: (field) => values[ref.key][field], data: () => values[ref.key] }),
      update: (ref, change) => { values[ref.key] = { ...values[ref.key], ...change }; },
    }),
  };
  const route = load('app/api/merchant/store-profile/route.ts', {
    '@/lib/firebase/admin': { adminDb: db },
    '@/lib/firebase/server-auth': { verifyBearer: async (request) => ({ uid: request.headers.get('x-test-user') }) },
    '@/lib/maps-server': { ...resolver, resolveGoogleMapsLink: async () => ({ lat: 9.4744057, lng: 76.576824, googleMapsLink: short }) },
  });
  const request = (uid) => new Request('http://localhost/api', { method: 'PATCH', headers: { 'x-test-user': uid },
    body: JSON.stringify({ storeId: 'demo', updates: { googleMapsLink: short, lat: -53, lng: 120, locationVerifiedAt: 'forged' } }) });
  assert.equal((await route.PATCH(request('another-merchant'))).status, 404);
  assert.equal((await route.PATCH(request('owner'))).status, 200);
  assert.equal(values.stores.lat, 9.4744057);
  assert.equal(values.stores.lng, 76.576824);
  assert.equal(values.stores.googleMapsLink, short);
  assert.notEqual(values.stores.locationVerifiedAt, 'forged');
  assert.equal(values.users.merchantRegistration.googleMapsLink, short);
});
