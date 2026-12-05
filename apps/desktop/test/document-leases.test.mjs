import test from 'node:test';
import assert from 'node:assert/strict';
import { DocumentLeases } from '../src/main/document-leases.ts';

test('one editor per file, stale releases cannot affect a new owner', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let changes = 0;
  const leases = new DocumentLeases(() => changes++);
  const a = leases.acquire('1', 'a.txt', 'session', 'tab1');
  assert(a);
  assert.equal(leases.acquire('1', 'a.txt', 'session', 'tab2'), undefined);
  assert.equal(leases.acquire('1', 'a.txt', 'other', 'tab1'), undefined);
  t.mock.timers.tick(10000);
  assert.equal(leases.acquire('1', 'a.txt', 'session', 'tab1'), a);
  t.mock.timers.tick(29999);
  assert.equal(leases.get('1').token, a);
  t.mock.timers.tick(1);
  assert.equal(leases.get('1'), undefined);
  const b = leases.acquire('1', 'a.txt', 'other', 'tab1');
  leases.release('session', a);
  assert.equal(leases.get('1').token, b);
  leases.clear();
  assert.equal(changes, 4);
});
