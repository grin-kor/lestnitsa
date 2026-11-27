const SHEET_TABLES = {
  vacancies: { name: 'Вакансии', columns: ['id', 'company', 'position', 'source', 'date', 'status'] },
  events: { name: 'Действия', columns: ['id', 'type', 'vacancyId', 'step', 'date', 'note', 'points'] },
  energy: { name: 'Энергия', columns: ['id', 'date', 'slot', 'score', 'note'] },
  rewards: { name: 'Награды', columns: ['id', 'date', 'vacancyId', 'level', 'title', 'suggestion', 'status'] },
};
const OWN_CAREER_TAB = 'Отклики';
const CAREER_HEADERS = [
  'Дата отклика/контакта', 'Компания', 'Должность', 'Инициатива',
  'Способ отклика', 'Ссылка на вакансию', 'Максимальный этап', 'Статус',
];

function doGet() {
  const page = HtmlService.createTemplateFromFile('Index').evaluate();
  return page.setTitle('Лестница').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function include_(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

// Public HTML-service calls. Access to the deployment is MYSELF in appsscript.json.
function getDashboard() {
  return withLock_(() => makeDashboard_());
}

function applyChange(data) {
  return withLock_(() => {
    const properties = PropertiesService.getScriptProperties();
    const config = readConfig_(properties);
    const today = Ladder.localDate();
    const store = openStore_(properties, today);
    const career = readCareer_(config, properties, store);
    const result = Ladder.apply(store, config, today, { ...data, career });
    SpreadsheetApp.flush();
    return { result, dashboard: makeDashboard_(store, config, career, today) };
  });
}

function saveSettings(data) {
  return withLock_(() => {
    const properties = PropertiesService.getScriptProperties();
    const config = readConfig_(properties);
    const today = Ladder.localDate();
    const store = openStore_(properties, today);
    const source = String(data.source ?? '').trim();
    const match = /^(?:https:\/\/docs\.google\.com\/spreadsheets\/d\/)?([\w-]{20,})(?:[/?#].*)?$/.exec(source);
    if (source && !match) throw new Error('Вставь ссылку на Google-таблицу.');
    const sourceId = source ? match[1] : '';
    if (sourceId && sourceId === properties.getProperty('LADDER_STORE_ID')) {
      throw new Error('Выбери карьерную таблицу. Текущая таблица используется для хранения данных «Лестницы».');
    }
    const extras = Ladder.getExtraSteps(data.extras);
    const used = new Set(store.all('events').map((event) => event.step).filter(Boolean));
    if (config.extras.some((step) => used.has(step.id) && !extras.some((next) => next.id === step.id))) {
      throw new Error('У этого полутона уже есть отметки. Его можно переименовать или убрать отметки перед удалением.');
    }
    const next = {
      ...config, sourceId, tab: String(data.tab || 'Лист1').trim().slice(0, 100) || 'Лист1',
      extras, rewards: Ladder.getRewardOptions(data.rewards),
    };
    const career = readCareer_(next, properties, store);
    if (career.state === 'error') {
      throw new Error(sourceId ? 'Не удалось прочитать журнал. Проверь ссылку, название вкладки, заголовки и доступ этого аккаунта.'
        : 'Не удалось открыть твою вкладку «Отклики». Попробуй обновить страницу.');
    }
    properties.setProperties({
      LADDER_SOURCE_ID: next.sourceId, LADDER_SOURCE_TAB: next.tab,
      LADDER_EXTRA_STEPS: JSON.stringify(next.extras), LADDER_REWARDS: JSON.stringify(next.rewards),
    });
    return makeDashboard_(store, next, career, today);
  });
}

function getEnergyReport(week, includeNotes) {
  return withLock_(() => {
    const today = Ladder.localDate();
    if (typeof week !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(week)
        || !Number.isFinite(Date.parse(week)) || week > today) {
      throw new Error('Выбери неделю в истории.');
    }
    const start = Ladder.periods(week).current.start;
    const properties = PropertiesService.getScriptProperties();
    const store = openStore_(properties, today);
    return Ladder.energyExport(store.all('energy'), { start, end: Ladder.shiftDate(start, 6) }, includeNotes === true);
  });
}

function withLock_(callback) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try { return callback(); } finally { lock.releaseLock(); }
}

function readConfig_(properties) {
  const initial = typeof initialSettings_ === 'function' ? initialSettings_() : {};
  return {
    sourceId: properties.getProperty('LADDER_SOURCE_ID') ?? initial.sourceId ?? '',
    tab: properties.getProperty('LADDER_SOURCE_TAB') ?? initial.tab ?? 'Лист1',
    extras: JSON.parse(properties.getProperty('LADDER_EXTRA_STEPS') || '[]'),
    rewards: JSON.parse(properties.getProperty('LADDER_REWARDS') ?? JSON.stringify(initial.rewards ?? {})),
    rewardSince: properties.getProperty('LADDER_REWARD_SINCE'),
  };
}

function makeDashboard_(store, config, career, today = Ladder.localDate()) {
  const properties = PropertiesService.getScriptProperties();
  const dataStore = store || openStore_(properties, today);
  const settings = config || readConfig_(properties);
  const sourceData = career || readCareer_(settings, properties, dataStore);
  const dashboard = Ladder.assemble(dataStore, settings, today, sourceData);
  return {
    ...dashboard,
    ownedCareerUrl: sourceData.ownedUrl || '',
    settings: {
      ...dashboard.settings,
      source: settings.sourceId ? 'https://docs.google.com/spreadsheets/d/' + settings.sourceId + '/edit' : '',
      tab: settings.tab,
    },
  };
}

function readCareer_(config, properties, store) {
  const empty = { applications: [], incoming: [], candidates: [] };
  const own = !config.sourceId;
  if (!own && config.sourceId === properties.getProperty('LADDER_STORE_ID')) return { state: 'error', ...empty };
  try {
    const tab = own ? store.careerTab() : SpreadsheetApp.openById(config.sourceId).getSheetByName(config.tab);
    const ownedUrl = own ? tab.getParent().getUrl() + '#gid=' + tab.getSheetId() : '';
    const width = tab?.getLastColumn() || 0;
    if (width < 5) return { state: 'error', ...empty, ownedUrl };
    const columns = Ladder.careerColumns(tab.getRange(1, 1, 1, width).getDisplayValues()[0]);
    if (!columns) return { state: 'error', ...empty, ownedUrl };
    const lastRow = tab.getLastRow();
    const dataWidth = Math.max(...Object.values(columns)) + 1;
    const rows = lastRow > 1 ? tab.getRange(2, 1, lastRow - 1, dataWidth).getDisplayValues() : [];
    return { state: 'ready', ...Ladder.readCareer(rows, columns), ownedUrl };
  } catch (_) {
    return { state: 'error', ...empty };
  }
}

function openStore_(properties, today) {
  const currentId = properties.getProperty('LADDER_STORE_ID');
  const book = currentId ? SpreadsheetApp.openById(currentId) : SpreadsheetApp.create('Лестница · данные');
  if (!currentId) {
    properties.setProperties({
      LADDER_STORE_ID: book.getId(),
      LADDER_REWARD_SINCE: Ladder.periods(today).current.start,
    });
    book.setSpreadsheetTimeZone('Asia/Tbilisi');
    book.getSheets()[0].setName(SHEET_TABLES.vacancies.name);
  }
  const tables = {};
  for (const [key, definition] of Object.entries(SHEET_TABLES)) {
    const tab = book.getSheetByName(definition.name) || book.insertSheet(definition.name);
    if (tab.getLastRow() === 0) {
      tab.getRange(1, 1, 1, definition.columns.length).setValues([definition.columns]);
      tab.setFrozenRows(1);
    }
    tables[key] = { tab, columns: definition.columns };
  }
  const rowValues = (columns, row) => columns.map((name) => {
    const value = row[name];
    return typeof value === 'string' && value ? "'" + value : value ?? '';
  });
  function list(table) {
    const record = tables[table];
    if (!record.cache) {
      const size = record.tab.getLastRow() - 1;
      record.cache = size > 0 ? record.tab.getRange(2, 1, size, record.columns.length).getValues()
        .map((values) => Object.fromEntries(record.columns.map((name, index) => [name, values[index]]))) : [];
    }
    return record.cache;
  }
  return {
    careerTab() {
      const tab = book.getSheetByName(OWN_CAREER_TAB) || book.insertSheet(OWN_CAREER_TAB);
      if (tab.getLastRow() === 0) {
        tab.setFrozenRows(1);
        tab.getRange(1, 1, 1, CAREER_HEADERS.length).setValues([CAREER_HEADERS])
          .setFontWeight('bold').setBackground('#edf0df');
        tab.getRange('A2:A').setNumberFormat('yyyy-mm-dd');
        tab.setColumnWidth(1, 145);
        tab.setColumnWidths(2, 2, 180);
        tab.setColumnWidths(4, 5, 155);
        const direction = SpreadsheetApp.newDataValidation().requireValueInList(['Исходящий', 'Входящий']).setAllowInvalid(false).build();
        const method = SpreadsheetApp.newDataValidation().requireValueInList([
          'Отправка резюме', 'ЛС (Исх)', 'inmail (исх)', 'email (исх)', 'Рефералка',
          'ЛС (Вхд)', 'inmail (вход)', 'email (вхд)', 'Приглашение на интервью',
        ]).build();
        tab.getRange('D2:D').setDataValidation(direction);
        tab.getRange('E2:E').setDataValidation(method);
        SpreadsheetApp.flush();
      }
      return tab;
    },
    all: (table) => list(table).filter((row) => row.id),
    put(table, row) {
      const values = list(table);
      const index = values.findIndex((item) => item.id === row.id);
      const { tab, columns } = tables[table];
      if (index < 0) {
        tab.appendRow(rowValues(columns, row));
        values.push(row);
      } else {
        tab.getRange(index + 2, 1, 1, columns.length).setValues([rowValues(columns, row)]);
        values[index] = row;
      }
    },
    remove(table, id) {
      const values = list(table);
      const index = values.findIndex((row) => row.id === id);
      if (index < 0) return;
      tables[table].tab.deleteRow(index + 2);
      values.splice(index, 1);
    },
  };
}
