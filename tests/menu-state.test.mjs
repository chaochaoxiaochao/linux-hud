import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const context = {};
runInNewContext(readFileSync(new URL('../extension/menuState.js', import.meta.url), 'utf8'), context);
const { MenuState } = context;

test('Pinned provider survives a temporary peek and returns on leave', () => {
  const state = new MenuState();
  state.pin('claude');
  state.enter('codex');
  state.closed('claude');
  assert.equal(state.pinnedId, 'claude');
  assert.equal(state.openId, 'codex');
  state.leave('codex');
  state.closed('codex');
  assert.equal(state.openId, 'claude');
  assert.equal(state.pinnedId, 'claude');
});

test('Explicit dismissal closes both the temporary and pinned provider', () => {
  const state = new MenuState();
  state.pin('claude');
  state.enter('codex');
  state.closed('codex');
  assert.equal(state.openId, null);
  assert.equal(state.pinnedId, null);
});

test('Only one pin exists; chip and pin-button unpin behavior stays distinct', () => {
  const state = new MenuState();
  state.pin('claude');
  state.pin('codex');
  assert.equal(state.pinnedId, 'codex');
  state.pin('codex', false);
  assert.equal(state.openId, 'codex');
  assert.equal(state.pinnedId, null);
  state.leave('codex');
  assert.equal(state.openId, null);
  state.pin('claude');
  state.pin('claude');
  assert.equal(state.openId, null);
});
