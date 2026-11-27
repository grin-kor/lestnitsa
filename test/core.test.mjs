import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const script = new URL('../src/Core.js', import.meta.url);
const context = vm.createContext({});
try {
  vm.runInContext(readFileSync(script, 'utf8'), context);
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
const core = vm.runInContext('typeof Ladder === "undefined" ? {} : Ladder', context);
const plain = (value) => JSON.parse(JSON.stringify(value));
const today = '2026-11-27';
const config = { extras: [], rewards: {} };
const legacyHeaders = [
  'Номер', 'Площадка', 'Иницитива', 'Способ отклика', 'CV id (version)', 'Позиция', 'Типовая позиция',
  'Сфера компании', 'Дата отклика/первого контакта', 'Месяц', 'Год', 'Компания', 'Страна', 'Артефакт',
  'Ссылка на вакансию', 'Исследование компании', 'Фидбек (Если дали)', 'Максимальный этап', 'Статус',
];
const readCareer = (rows) => core.readCareer(rows, core.careerColumns(legacyHeaders));
const careerRow = ({ company = 'Лаборатория Лист', position = 'Маркетолог', date = '24.11.2026',
  initiative = 'Исходящий', method = 'Отправка резюме', url = '', stage = '' } = {}) => {
  const row = Array(20).fill('');
  Object.assign(row, { 2: initiative, 3: method, 5: position, 8: date, 11: company, 14: url, 17: stage });
  return row;
};

function fixture() {
  const tables = new Map();
  const store = {
    all: (table) => [...(tables.get(table) ?? new Map()).values()].map((row) => ({ ...row })),
    put(table, row) {
      if (!tables.has(table)) tables.set(table, new Map());
      tables.get(table).set(row.id, { ...row });
    },
    remove: (table, id) => tables.get(table)?.delete(id),
  };
  let n = 0;
  const command = (data) => core.apply(store, config, today, { op: 'request_' + ++n, ...data });
  const snapshot = (applications = []) => core.assemble(store, config, today, { state: 'ready', applications, incoming: [], candidates: [] });
  return { store, command, snapshot };
}

test('counts verified outgoing rows once, reconciles URL and blank URL and keeps distinct vacancies', () => {
  const result = readCareer([
    careerRow({ url: 'https://example.com/jobs/8?utm_source=foo' }),
    careerRow({ url: 'https://example.com/jobs/8', date: '25.11.2026' }),
    careerRow(),
    careerRow({ company: 'Вторая', url: 'https://example.com/jobs/9' }),
    careerRow({ company: 'Контакт', initiative: 'Входящий' }),
    careerRow({ company: 'Без даты', date: '' }),
    careerRow({ company: 'Дубликат', stage: 'Дубль' }),
    careerRow({ company: 'Приглашение', method: 'Приглашение на интервью' }),
  ]);
  assert.deepEqual(plain(result.applications.map((item) => item.date)), ['2026-11-24', '2026-11-24']);
  assert.ok(result.candidates.some((item) => item.company === 'Контакт'));
});

test('compares matching weekdays across a month and respects the Tbilisi date boundary', () => {
  assert.equal(core.localDate(new Date('2026-11-29T20:00:00Z')), '2026-11-30');
  assert.deepEqual(plain(core.periods('2026-12-02')), {
    current: { start: '2026-11-30', end: '2026-12-02' },
    prior: { start: '2026-11-23', end: '2026-11-25' },
  });
});

test('counts unique dated incoming contacts in their week without changing activity points or rewards', () => {
  const { store } = fixture();
  const rows = [
    careerRow({ company: 'Студия', initiative: 'Входящий', method: 'ЛС (Вхд)', url: 'https://example.com/job/1' }),
    careerRow({ company: 'Студия', initiative: 'Входящий', method: 'Приглашение на интервью', url: 'https://example.com/job/1', date: '25.11.2026' }),
    careerRow({ company: 'Студия', url: 'https://example.com/job/1' }),
    careerRow({ company: 'Входящий без даты', initiative: 'Входящий', date: '' }),
    careerRow({ company: 'Помеченный дубль', initiative: 'Входящий', stage: 'Дубль' }),
    careerRow({ company: 'Прошлая неделя', initiative: 'Входящий', date: '19.11.2026' }),
  ];
  const career = { state: 'ready', ...readCareer(rows) };
  const info = core.assemble(store, config, today, career);
  assert.equal(info.week.current.incoming, 1);
  assert.equal(info.week.prior.incoming, 1);
  assert.equal(info.week.current.applications, 1);
  assert.equal(info.week.current.interviews, 0);
  assert.equal(info.week.current.points, 1);
  assert.equal(core.assemble(store, config, today, {
    ...career, incoming: Array.from({ length: 5 }, () => ({ date: '2026-11-25' })),
  }).rewards.length, 0);
});

test('interview retries are idempotent, repeat interviews count and closed cards preserve history', () => {
  const { command, snapshot } = fixture();
  const a = command({ action: 'addVacancy', company: 'Сосна', position: 'Маркетолог' }).id;
  const b = command({ action: 'addVacancy', company: 'Север', position: 'Маркетолог' }).id;
  const interview = { action: 'addEvent', op: 'interview_001', type: 'interview', vacancyId: a };
  command(interview);
  command(interview);
  command({ action: 'addEvent', type: 'interview', vacancyId: a, step: '3' });
  command({ action: 'addEvent', type: 'step', step: '5', vacancyId: b });
  command({ action: 'status', id: a, status: 'rejected' });
  const info = snapshot();
  assert.equal(info.week.current.interviews, 2);
  assert.equal(info.week.current.points, 6);
  assert.deepEqual(plain(info.vacancies.find((v) => v.id === a).steps), ['1', '3']);
  assert.deepEqual(plain(info.vacancies.find((v) => v.id === b).steps), ['5']);
  assert.equal(info.vacancies.find((v) => v.id === a).status, 'rejected');
  assert.equal(info.rewards.filter((r) => r.vacancyId === a).length, 2);
});

test('preserves a received reward across reloads and generates one per five applications', () => {
  const { command, snapshot } = fixture();
  const id = command({ action: 'addVacancy', company: 'Сосна', position: 'Маркетолог' }).id;
  command({ action: 'addEvent', type: 'step', step: '6', vacancyId: id });
  const applications = Array.from({ length: 11 }, () => ({ date: '2026-11-25' }));
  const reward = snapshot(applications).rewards.find((item) => item.vacancyId === id);
  command({ action: 'reward', id: reward.id, status: 'received' , career: { state: 'ready', applications } });
  const info = snapshot(applications);
  assert.equal(info.rewards.find((item) => item.id === reward.id).status, 'received');
  assert.equal(info.rewards.filter((item) => !item.vacancyId).length, 2);
});

test('two energy entries are independently editable and export omits comments by default', () => {
  const { command, snapshot } = fixture();
  const lunch = command({ action: 'saveEnergy', score: 4, slot: 'lunch' }).id;
  command({ action: 'saveEnergy', score: 7, slot: 'evening', note: 'Личная заметка' });
  command({ action: 'saveEnergy', id: lunch, score: 5, slot: 'lunch', note: 'Прогулка' });
  command({ action: 'saveEnergy', score: 8, slot: 'evening' });
  assert.deepEqual(plain(snapshot().energy.map((row) => [row.slot, row.score])), [['lunch', 5], ['evening', 8]]);
  const filters = { start: '2026-11-23', end: '2026-11-29' };
  assert.equal(core.energyExport(snapshot().energy, filters, false).includes('Личная заметка'), false);
  assert.ok(core.energyExport(snapshot().energy, filters, true).includes('Личная заметка'));
});

test('source errors preserve local points and distinguish unavailable totals from zero', () => {
  const { command, store } = fixture();
  command({ action: 'addEvent', type: 'networking' });
  const info = core.assemble(store, config, today, { state: 'error', applications: [], incoming: [], candidates: [] });
  assert.equal(info.week.current.applications, null);
  assert.equal(info.week.current.incoming, null);
  assert.equal(info.week.current.points, 2);
  assert.equal(info.week.prior.applications, null);
});

test('supports named half steps and moves a corrected event between weeks', () => {
  const { command, store } = fixture();
  config.extras = [{ id: '3.5', label: 'Обсудил тестовое' }];
  try {
    const id = command({ action: 'addVacancy', company: 'Сосна', position: 'Маркетолог' }).id;
    const event = command({ action: 'addEvent', type: 'step', step: '3.5', vacancyId: id }).id;
    const interview = command({ action: 'addEvent', type: 'interview', vacancyId: id }).id;
    command({ action: 'editEvent', id: interview, date: '2026-11-20', note: 'Созвон' });
    const career = { state: 'off', applications: [], incoming: [], candidates: [] };
    const snap = core.assemble(store, config, today, career);
    assert.ok(snap.vacancies[0].steps.includes('3.5'));
    assert.equal(snap.week.current.points, 0);
    assert.equal(snap.week.prior.points, 3);
    command({ action: 'removeEvent', id: event });
    assert.ok(!core.assemble(store, config, today, career).vacancies[0].steps.includes('3.5'));
  } finally {
    config.extras = [];
  }
});
