import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';

const file = (name) => {
  try { return readFileSync(new URL('../src/' + name, import.meta.url), 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return ''; }
};

test('publishes a web app restricted to the deploying account', () => {
  const raw = file('appsscript.json');
  assert.ok(raw, 'the server must declare its access policy');
  const manifest = JSON.parse(raw);
  assert.deepEqual(manifest.webapp, { executeAs: 'USER_DEPLOYING', access: 'MYSELF' });
  assert.equal(manifest.timeZone, 'Asia/Tbilisi');
});

test('ships the dashboard, accessible dialogs, and client without template syntax errors', () => {
  const page = file('Index.html');
  assert.match(page, /<h1>Что я уже сделал<\/h1>/);
  assert.match(page, /<dialog[^>]+aria-labelledby/);
  assert.match(page, /include_\('Theme'\)/);
  const client = file('Client.html').match(/<script>([\s\S]+)<\/script>/);
  assert.ok(client);
  assert.doesNotThrow(() => new vm.Script(client[1]));
});
