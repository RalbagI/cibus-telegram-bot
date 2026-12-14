import test from 'node:test';
import assert from 'node:assert/strict';
import { monthEndPlan } from '../src/month-end.mjs';

test('warns exactly on the last workable start date, counting today', () => {
  assert.deepEqual(monthEndPlan('2026-12-26', 45000), {
    month: '2026-12', daysNeeded: 5, daysLeft: 6, due: false, unspentAtCap: 0
  });
  assert.deepEqual(monthEndPlan('2026-12-27', 45000), {
    month: '2026-12', daysNeeded: 5, daysLeft: 5, due: true, unspentAtCap: 0
  });
});

test('rounds up any partial day and reports the amount that cannot fit', () => {
  const exact = monthEndPlan('2026-12-30', 20000);
  const partial = monthEndPlan('2026-12-30', 20001);
  assert.equal(exact.daysNeeded, 2);
  assert.equal(exact.unspentAtCap, 0);
  assert.equal(partial.daysNeeded, 3);
  assert.equal(partial.unspentAtCap, 1);
  assert.equal(partial.due, true);
});

test('last-day balance, zero balance, and a custom cap', () => {
  assert.equal(monthEndPlan('2026-12-31', 1).due, true);
  assert.equal(monthEndPlan('2026-12-31', 0).due, false);
  assert.equal(monthEndPlan('2026-12-30', 15000, 7500).daysNeeded, 2);
});

test('Gregorian February, leap days, short months and year boundaries', () => {
  assert.equal(monthEndPlan('2027-02-27', 10000).daysLeft, 2);
  assert.equal(monthEndPlan('2028-02-27', 10000).daysLeft, 3);
  assert.equal(monthEndPlan('2028-02-29', 10000).daysLeft, 1);
  assert.equal(monthEndPlan('2027-04-29', 10000).daysLeft, 2);
  assert.equal(monthEndPlan('2027-01-01', 10000).daysLeft, 31);
  assert.equal(monthEndPlan('2026-12-31', 10000).daysLeft, 1);
});

test('rejects invalid inputs without producing an actionable alert', () => {
  assert.equal(monthEndPlan('2027-02-29', 10000), undefined);
  assert.equal(monthEndPlan('2027-13-01', 10000), undefined);
  assert.equal(monthEndPlan('2027-01-01', 10000, 0), undefined);
  assert.equal(monthEndPlan('2027-01-01', -1), undefined);
  assert.equal(monthEndPlan('2027-01-01', 10.5), undefined);
});
