const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');

function load(relative, imports = {}) {
  const filename = path.join(__dirname, '..', '..', relative);
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = module.paths;
  const resolve = loaded.require.bind(loaded);
  loaded.require = (id) => Object.hasOwn(imports, id) ? imports[id] : resolve(id);
  loaded._compile(compiled.outputText, filename);
  return loaded.exports;
}

const pos = load('lib/pos.ts');
const names = load('lib/reservation-name.ts');
const inventory = load('lib/inventory.ts');
const stock = load('lib/firebase/inventory-server.ts', { '../inventory': inventory });
const trade = load('lib/trade.ts');
const modules = load('lib/merchant-modules.ts');
const moduleSupport = load('lib/firebase/merchant-modules.ts', { '../merchant-modules': modules, '../pos': pos });
const accounting = load('lib/accounting.ts', { './pos': pos });
function fixture(initial = {}) {
  const day = pos.businessDay(new Date());
  const register = `stores/shop/posRegisters/${day}`;
  const docs = new Map(Object.entries({
    'stores/shop': { name: 'Test store', ownerId: 'owner', status: 'APPROVED', gstin: '29ABCDE1234F1Z5' },
    'merchantReviews/owner': { status: 'APPROVED' },
    'businesses/owner': { ownerId: 'owner', status: 'APPROVED' },
    'products/tea': { id: 'tea', storeId: 'shop', name: 'Tea', price: 100, gstRateBps: 1800, stock: 3, isActive: true },
    [register]: { day, status: 'OPEN', openingCashPaise: 1000, cashSalesPaise: 0, cashRefundsPaise: 0, totalsByTender: pos.tenderTotals([]) },
    ...initial,
  }));
  function snapshot(ref) {
    const data = structuredClone(docs.get(ref.path));
    return { id: ref.id, ref, exists: data !== undefined, get: (field) => data?.[field], data: () => data };
  }
  const db = { collection: makeCollection };
  function makeCollection(name) {
    return {
      doc(id = crypto.randomUUID()) {
        const ref = { id, path: `${name}/${id}`, firestore: db, collection: (child) => makeCollection(`${name}/${id}/${child}`) };
        return { ...ref, get: async () => snapshot(ref) };
      },
      ...makeQuery(name),

    };
  }
  function makeQuery(name, filters = [], maximum = Infinity) {
    function fetch() {
      const rows = [...docs].filter(([key, data]) =>
        key.startsWith(name + '/') && !key.slice(name.length + 1).includes('/') && filters.every((filter) => filter(data)))
        .slice(0, maximum).map(([key]) => snapshot(makeCollection(name).doc(key.slice(name.length + 1))));
      return { empty: !rows.length, size: rows.length, docs: rows };
    }
    return {
      where: (field, operator, value) => makeQuery(name, [...filters, (data) => {
        if (operator === '==') return data[field] === value;
        if (operator === '>=') return data[field] >= value;
        assert.equal(operator, '<=');
        return data[field] <= value;
      }], maximum),
      limit: (count) => makeQuery(name, filters, count),
      fetch,
      get: async () => fetch(),
    };
  }
  let pending = Promise.resolve();
  db.runTransaction = (action) => {
    const run = pending.then(async () => {
      let writing = false;
      const mutations = [];
      const queue = (fn) => { writing = true; mutations.push(fn); };
      const result = await action({
        get: async (ref) => {
          assert.equal(writing, false, 'Firestore reads must precede writes');
          return ref.fetch ? ref.fetch() : snapshot(ref);
        },
        create: (ref, data) => queue(() => { assert.equal(docs.has(ref.path), false); docs.set(ref.path, data); }),
        update: (ref, data) => queue(() => { assert.equal(docs.has(ref.path), true); docs.set(ref.path, { ...docs.get(ref.path), ...data }); }),
        set: (ref, data, options) => queue(() => docs.set(ref.path, options?.merge ? { ...docs.get(ref.path), ...data } : data)),
        delete: (ref) => queue(() => docs.delete(ref.path)),
      });
      mutations.forEach((apply) => apply());
      return result;
    });
    pending = run.catch(() => {});
    return run;
  };
  const support = load('lib/firebase/pos-server.ts', {
    './admin': { adminDb: db },
    './server-auth': { verifyBearer: async (request) => request.headers.has('x-actor') ? { uid: request.headers.get('x-actor') } : null },
    '../inventory': inventory, '../pos': pos,
  });
  const aliases = {
    '@/lib/firebase/admin': { adminDb: db },
    '@/lib/firebase/server-auth': { verifyBearer: async (request) => request.headers.has('x-actor') ? { uid: request.headers.get('x-actor') } : null }, '@/lib/merchant-modules': modules, '@/lib/firebase/merchant-modules': moduleSupport,
    '../../../../lib/reservation-name': names, '@/lib/reservation-name': names, '@/lib/pos': pos, '@/lib/inventory': inventory, '@/lib/firebase/pos-server': support, '@/lib/firebase/inventory-server': stock, '@/lib/trade': trade, '@/lib/accounting': accounting };
  const api = (name, area = 'pos') => load(`app/api/${area ? area + '/' : ''}${name}/route.ts`, aliases);
  return { docs, day, register, invoices: api('invoices'), offline: api('offline'), accounting: api('accounting', 'merchant'), reports: api('reports', 'merchant'), modules: api('modules', 'merchant'), inventoryRoute: api('inventory', ''), connect: api('customer-connect', ''), returns: api('returns'), registers: api('register'), parties: api('parties', 'merchant'), purchases: api('purchases', 'merchant') };
}
function post(payload, actor = 'owner') {
  return new Request('http://localhost/api', { method: 'POST', headers: { 'x-actor': actor }, body: JSON.stringify(payload) });
}
module.exports = { fixture, post, pos, inventory };
