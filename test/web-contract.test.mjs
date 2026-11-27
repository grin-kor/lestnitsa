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

test('a fresh copy reads an owned career tab and uses an external sheet only when configured', () => {
  const header = ['Дата отклика/контакта', 'Компания', 'Должность', 'Инициатива', 'Способ отклика', 'Ссылка на вакансию', 'Максимальный этап', 'Статус'];
  const ownUrl = 'https://docs.google.com/spreadsheets/d/demo-owned/edit';
  const values = [header, ['2026-11-27', 'Лаборатория Лист', 'Маркетолог', 'Исходящий', 'Отправка резюме', '', '', 'Открыто']];
  const tab = {
    getLastColumn: () => header.length,
    getLastRow: () => values.length,
    getRange: (row, col, height, width) => ({
      getDisplayValues: () => values.slice(row - 1, row - 1 + height).map((fields) => fields.slice(col - 1, col - 1 + width)),
    }),
    getParent: () => ({ getUrl: () => ownUrl }),
    getSheetId: () => 14,
  };
  const externalReads = [];
  let ownedReads = 0;
  const env = vm.createContext({
    properties: { getProperty: () => 'owned-sheet' },
    store: { careerTab() { ownedReads++; return tab; } },
    SpreadsheetApp: {
      openById(id) {
        externalReads.push(id);
        return { getSheetByName: () => tab };
      },
    },
  });
  for (const name of ['Core.js', 'Server.js']) vm.runInContext(file(name), env);
  const owned = vm.runInContext("readCareer_(readConfig_({ getProperty: () => null }), properties, store)", env);
  assert.equal(owned.state, 'ready');
  assert.equal(owned.applications[0].date, '2026-11-27');
  assert.equal(owned.ownedUrl, ownUrl + '#gid=14');
  assert.deepEqual(externalReads, []);
  const external = vm.runInContext("readCareer_({ sourceId: 'another-sheet', tab: 'Отклики' }, properties, store)", env);
  assert.equal(external.state, 'ready');
  assert.equal(external.applications.length, 1);
  assert.equal(ownedReads, 1);
  assert.deepEqual(externalReads, ['another-sheet']);
});
