// Focused test for the legacy-fragment bridge. No dependencies, no browser.
// It runs the real bridge from legacy-bridge.js against a fake window.

import test from 'node:test';
import assert from 'node:assert/strict';

import { installLegacyBridge } from '../js/legacy-bridge.js';
import { legacyRedirect } from '../js/query.js';

function fakeWindow(hash) {
  const listeners = {};
  const replaced = [];
  return {
    location: { hash, replace: (u) => replaced.push(u) },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    listeners, replaced,
  };
}

function install(win) {
  const calls = { boot: 0 };
  installLegacyBridge({ window: win, legacyRedirect, boot: () => { calls.boot += 1; } });
  return calls;
}

test('fresh load on a legacy fragment redirects and does not boot', () => {
  const win = fakeWindow('#know');
  const calls = install(win);
  assert.deepEqual(win.replaced, ['lung.html#know']);
  assert.equal(calls.boot, 0);
});

test('fresh load with no hash boots once, and a later hashchange redirects in the same tab', () => {
  const win = fakeWindow('');
  const calls = install(win);
  assert.equal(calls.boot, 1);
  assert.deepEqual(win.replaced, []);
  win.location.hash = '#know';
  win.listeners.hashchange();
  assert.deepEqual(win.replaced, ['lung.html#know']);
  assert.equal(calls.boot, 1);
});

test('#main and unknown fragments are left alone and still boot', () => {
  for (const initial of ['#main', '#nonsense', '']) {
    const win = fakeWindow(initial);
    const calls = install(win);
    assert.equal(calls.boot, 1);
    for (const hash of ['#main', '#nonsense', '']) {
      win.location.hash = hash;
      win.listeners.hashchange();
    }
    assert.deepEqual(win.replaced, []);
    assert.equal(calls.boot, 1);
  }
});
