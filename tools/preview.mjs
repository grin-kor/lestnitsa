import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import vm from 'node:vm';

const source = (name) => readFileSync(new URL('../src/' + name, import.meta.url), 'utf8');
const context = vm.createContext({});
vm.runInContext(source('Core.js'), context);
const core = vm.runInContext('Ladder', context);
const demo = process.argv.includes('--demo');
const tables = new Map();
const config = { extras: [], rewards: {}, source: demo ? 'https://docs.google.com/spreadsheets/d/example' : '', tab: 'Лист1' };
const store = {
  all: (key) => [...(tables.get(key) ?? new Map()).values()],
  put(key, row) {
    if (!tables.has(key)) tables.set(key, new Map());
    tables.get(key).set(row.id, row);
  },
  remove: (key, id) => tables.get(key)?.delete(id),
};

const today = core.localDate();
const periods = core.periods(today);
const exampleRows = [
  { key: 'sample:fern', company: 'Студия «Папоротник»', position: 'Маркетинг-лид' },
  { key: 'sample:north', company: 'Северная станция', position: 'Руководитель маркетинга' },
  { key: 'sample:paper', company: 'Бумажный спутник', position: 'Продакт-маркетолог' },
];
const sourceData = () => config.source ? {
  state: 'ready', candidates: exampleRows,
  applications: Array.from({ length: 19 }, (_, index) => ({
    date: index < 12 ? periods.current.start : periods.prior.start,
  })),
  incoming: [
    { date: periods.current.start }, { date: periods.current.end }, { date: periods.prior.start },
  ],
} : { state: 'off', applications: [], incoming: [], candidates: [] };
const snapshot = () => {
  const dashboard = core.assemble(store, config, today, sourceData());
  return { ...dashboard, settings: { ...dashboard.settings, source: config.source, tab: config.tab } };
};
if (demo) {
  const add = (value) => core.apply(store, config, today, value);
  for (const candidate of exampleRows.slice(0, 2)) {
    add({ action: 'addVacancy', op: candidate.key.replace(':', '_'), ...candidate, source: candidate.key });
  }
  add({ action: 'addEvent', op: 'sample_activity1', type: 'preparation', vacancyId: 'sample_fern', date: periods.current.start });
  add({ action: 'addEvent', op: 'sample_activity2', type: 'interview', vacancyId: 'sample_fern', step: '3', note: 'Поговорил о задачах команды.' });
  add({ action: 'addEvent', op: 'sample_activity3', type: 'networking', note: 'Написал бывшему коллеге.' });
  add({ action: 'saveEnergy', op: 'sample_energy1', slot: 'lunch', score: 7, note: 'Вышел на прогулку.' });
}

const bridge = `<script>
window.ladderPreview = async (method, args) => {
  const response = await fetch('/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method, args }) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
};
</script></head>`;
const render = () => source('Index.html').replace(/<\?!= include_\('([A-Za-z]+)'\) \?>/g, (_, filename) => source(filename + '.html'))
  .replace('</head>', bridge);
const api = {
  getDashboard: snapshot,
  applyChange: (value) => ({ result: core.apply(store, config, today, { ...value, career: sourceData() }), dashboard: snapshot() }),
  saveSettings: (value) => {
    config.extras = core.getExtraSteps(value.extras);
    config.rewards = core.getRewardOptions(value.rewards);
    config.source = String(value.source ?? '');
    config.tab = String(value.tab || 'Лист1');
    return snapshot();
  },
  getEnergyReport: (week, includeNotes) => {
    const start = core.periods(week).current.start;
    return core.energyExport(store.all('energy'), { start, end: core.shiftDate(start, 6) }, includeNotes === true);
  },
};

const port = Number(process.env.LADDER_PREVIEW_PORT || 4173);
createServer(async (request, response) => {
  if (request.method === 'GET' && request.url === '/') {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(render());
    return;
  }
  if (request.method !== 'POST' || request.url !== '/api') {
    response.writeHead(404).end();
    return;
  }
  try {
    let body = '';
    for await (const part of request) body += part;
    const { method, args } = JSON.parse(body);
    if (!Object.hasOwn(api, method)) throw new Error('Неизвестный вызов.');
    response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(api[method](...args)));
  } catch (error) {
    response.writeHead(400, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: error.message }));
  }
}).listen(port, '127.0.0.1', () => console.log(`Лестница: http://127.0.0.1:${port}/`));
