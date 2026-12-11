const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const test = require('node:test');
const { fixture, post } = require('./helpers/merchant-firestore.cjs');

test('Customer Connect uses single-use codes and exposes the approved name only to the requesting checkout', async () => {
  const { connect, docs, invoices } = fixture({
    'users/buyer': { role: 'CUSTOMER', name: 'Approved Name', email: 'private@example.com', mobile: '1234567890' },
    'stores/other-shop': { ownerId: 'owner', status: 'APPROVED' },
  });
  const call = (action, fields, actor = 'owner') => connect.POST(post({ action, ...fields }, actor));
  const generated = await call('GENERATE', {}, 'buyer');
  assert.equal(generated.status, 200);
  const { code } = await generated.json();
  const digest = createHash('sha256').update(code).digest('hex');
  const tokenPath = 'customerConnectTokens/' + digest;
  assert.ok(docs.has(tokenPath));
  assert.equal(JSON.stringify(docs.get(tokenPath)).includes(code), false);
  const checkout = { storeId: 'shop', session: crypto.randomUUID() };
  assert.equal((await call('REQUEST', { ...checkout, code }, 'stranger')).status, 403);
  assert.deepEqual(await (await call('REQUEST', { ...checkout, code })).json(), { state: 'PENDING' });
  assert.equal(docs.has(tokenPath), false);
  assert.equal((await call('REQUEST', { ...checkout, code, session: crypto.randomUUID() })).status, 409);
  assert.equal((await call('CLAIM', checkout)).status, 409);
  const grant = [...docs.values()].find((row) => row.state === 'PENDING' && row.storeId === 'shop');
  assert.equal((await call('DECIDE', { id: grant.id, decision: 'APPROVE' }, 'stranger')).status, 404);
  assert.equal((await call('DECIDE', { id: grant.id, decision: 'APPROVE' }, 'buyer')).status, 200);
  assert.equal((await call('STATUS', { ...checkout, storeId: 'other-shop' })).status, 404);
  assert.equal((await call('CLAIM', { ...checkout, session: crypto.randomUUID() })).status, 404);
  docs.set('users/buyer', { ...docs.get('users/buyer'), name: 'Name changed after approval' });
  const claimed = await (await call('CLAIM', checkout)).json();
  assert.deepEqual(Object.keys(claimed.customer).sort(), ['id', 'name']);
  assert.equal(claimed.customer.name, 'Approved Name');
  const customer = 'businesses/owner/customers/' + claimed.customer.id;
  docs.set(customer, { ...docs.get(customer), name: 'Existing CRM name' });
  assert.equal((await (await call('CLAIM', checkout)).json()).customer.name, 'Existing CRM name');
  const sale = { requestId: crypto.randomUUID(), storeId: 'shop', customerId: claimed.customer.id,
    connectCheckoutId: claimed.checkoutId, lines: [{ productId: 'tea', quantity: 1 }],
    payments: [{ method: 'CASH', amountPaise: 11800 }] };
  const response = await invoices.POST(post(sale));
  assert.equal(response.status, 200);
  const { invoice } = await response.json();
  const receipt = docs.get('users/buyer/connectReceipts/' + claimed.checkoutId);
  assert.equal(receipt.number, invoice.number);
  assert.equal(receipt.totalPaise, 11800);
  assert.equal((await invoices.POST(post(sale))).status, 200);
  assert.equal((await invoices.POST(post({ ...sale, requestId: crypto.randomUUID() }))).status, 409);
  assert.equal((await call('DECIDE', { id: grant.id, decision: 'REVOKE' }, 'buyer')).status, 200);
  assert.equal((await call('CLAIM', checkout)).status, 409);
  assert.equal(docs.get(customer).name, 'Existing CRM name');

  docs.set('users/buyer/connectSettings/activeCode', { hash: digest, issuedAt: '2000-01-01T00:00:00.000Z' });
  const expired = await (await call('GENERATE', {}, 'buyer')).json();
  const expiredKey = 'customerConnectTokens/' + createHash('sha256').update(expired.code).digest('hex');
  docs.set(expiredKey, { ...docs.get(expiredKey), expiresAt: '2000-01-01T00:00:00.000Z' });
  assert.equal((await call('REQUEST', { ...checkout, session: crypto.randomUUID(), code: expired.code })).status, 409);
});
