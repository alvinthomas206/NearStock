const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');

function load(name, replacements = {}) {
  const filename = path.join(__dirname, '..', name);
  const moduleCopy = new Module(filename, module);
  moduleCopy.filename = filename;
  moduleCopy.paths = module.paths;
  const originalRequire = moduleCopy.require.bind(moduleCopy);
  moduleCopy.require = (id) => Object.hasOwn(replacements, id) ? replacements[id] : originalRequire(id);
  moduleCopy._compile(ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
  return moduleCopy.exports;
}

test('driving routes correlate by destination index and leave unavailable distances blank', async (t) => {
  const original = process.env.GOOGLE_ROUTES_API_KEY;
  process.env.GOOGLE_ROUTES_API_KEY = 'test-routing-key';
  t.after(() => { if (original === undefined) delete process.env.GOOGLE_ROUTES_API_KEY; else process.env.GOOGLE_ROUTES_API_KEY = original; });
  const maps = load('lib/maps.ts');
  const routes = load('lib/road-distance.ts', { './maps': maps });
  const origin = { lat: 9.5, lng: 76.5 };
  const pin = { lat: 9.56, lng: 76.53, googleMapsLink: 'https://maps.app.goo.gl/Example', locationVerifiedAt: '2026-12-14' };
  const stores = [{ ...pin, id: 'one' }, { ...pin, id: 'two', lat: 9.57 }, { id: 'unverified' }];
  t.mock.method(global, 'fetch', async (url, init) => {
    assert.equal(url, 'https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix');
    const body = JSON.parse(init.body);
    assert.equal(body.travelMode, 'DRIVE');
    assert.equal(body.destinations.length, 2);
    assert.equal(body.origins[0].waypoint.location.latLng.latitude, 9.5);
    return Response.json([
      { destinationIndex: 1, condition: 'ROUTE_NOT_FOUND' },
      { destinationIndex: 0, condition: 'ROUTE_EXISTS', distanceMeters: 12940 },
    ]);
  });
  assert.deepEqual([...await routes.roadDistancesByStore(origin, stores)], [['one', 12.94], ['two', null]]);
  const storeRoute = load('app/api/stores/route.ts', {
    '@/lib/maps': maps, '@/lib/road-distance': routes,
    '@/lib/firebase/public-catalog': { loadPublicCatalog: async () => ({ stores, products: [] }) },
  });
  const response = await storeRoute.GET(new Request('https://local.test/api/stores?lat=9.5&lng=76.5&radius=10'));
  assert.deepEqual((await response.json()).stores, []);
  const all = await storeRoute.GET(new Request('https://local.test/api/stores?lat=9.5&lng=76.5&routes=all'));
  assert.equal((await all.json()).stores[0].distanceKm, 12.94);
  global.fetch.mock.mockImplementation(async () => Response.json([{ error: { status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }], { status: 400 }));
  const rejected = await storeRoute.GET(new Request('https://local.test/api/stores?lat=9.5&lng=76.5'));
  assert.equal(rejected.status, 503);
  assert.equal((await rejected.json()).reason, 'API_KEY_INVALID');
});
