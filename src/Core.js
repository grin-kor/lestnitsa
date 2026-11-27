const Ladder = (() => {
  const steps = [
    ['1', 'Интервью', 'small'], ['2', 'Запрос отзывов', 'small'],
    ['3', 'Этап с нанимающим менеджером', 'medium'], ['4', 'Интерес руководства', 'medium'],
    ['5', 'Мой интерес', 'medium'], ['6', 'Получил оффер', 'large'],
    ['7', 'Взвесил условия', 'medium'], ['8', 'Сверил интерес и перспективы', 'medium'],
    ['9', 'Принял решение', 'medium'], ['10', 'Первый рабочий день', 'large'],
  ].map(([id, label, level]) => ({ id, label, level }));
  const activities = {
    interview: { label: 'Интервью состоялось', points: 3, step: '1' },
    preparation: { label: 'Подготовился к интервью', points: 2 },
    networking: { label: 'Завёл полезный контакт', points: 2 },
    reference: { label: 'Запросил рекомендацию', points: 2, step: '2' },
    negotiation: { label: 'Провёл переговоры', points: 3 },
    assignment: { label: 'Отправил тестовое', points: 5 },
  };
  const statuses = {
    active: 'В работе', paused: 'Пауза', rejected: 'Отказ работодателя',
    declined: 'Я отказался', noReply: 'Нет ответа', started: 'Вышел на работу',
  };
  const slots = { lunch: 'Обед', evening: 'Вечер' };
  const defaultRewards = {
    small: ['Любимый напиток', 'Серия сериала', 'Время на любимую игру'],
    medium: ['Прогулка в новом месте', 'Встреча с другом', 'Билет в кино'],
    large: ['Поездка на выходные', 'Билет на событие', 'Подарок из списка желаний'],
  };
  const outgoing = new Set(['отправка резюме', 'лс (исх)', 'inmail (исх)', 'email (исх)', 'рефералка']);
  const clean = (value, length = 700) => String(value ?? '').trim().slice(0, length);
  const normalized = (value) => clean(value).normalize('NFKC').toLowerCase().replace(/ё/g, 'е').replace(/[«»"“”]/g, '').replace(/\s+/g, ' ');
  const roleKey = (value) => JSON.stringify([normalized(value.company), normalized(value.position)]);
  const isoPattern = /^\d{4}-\d{2}-\d{2}$/;
  const order = (a, b) => a < b ? -1 : Number(a > b);
  const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const closed = (status) => status !== 'active' && status !== 'paused';

  function localDate(date = new Date()) {
    if (typeof Utilities !== 'undefined') return Utilities.formatDate(date, 'Asia/Tbilisi', 'yyyy-MM-dd');
    const parts = new Intl.DateTimeFormat('en', {
      timeZone: 'Asia/Tbilisi', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(date);
    return ['year', 'month', 'day'].map((type) => parts.find((part) => part.type === type).value).join('-');
  }

  function shiftDate(value, offset) {
    const date = new Date(value + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  }

  function validDate(value) {
    return typeof value === 'string' && isoPattern.test(value)
      && Number.isFinite(Date.parse(value)) && shiftDate(value, 0) === value;
  }

  function periods(today) {
    const day = (new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7;
    const start = shiftDate(today, -day);
    return {
      current: { start, end: today },
      prior: { start: shiftDate(start, -7), end: shiftDate(today, -7) },
    };
  }

  function careerDate(value) {
    const text = clean(value);
    const local = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(text);
    const date = local ? [local[3], local[2].padStart(2, '0'), local[1].padStart(2, '0')].join('-') : text;
    return validDate(date) ? date : '';
  }

  function careerLink(value) {
    const match = /^(https?:\/\/)([^/?#]+)([^?#]*)(?:\?([^#]*))?/i.exec(clean(value, 1500));
    if (!match) return '';
    const query = (match[4] || '').split('&').filter((part) => part && !/^(?:utm_[^=]*|gclid|fbclid)=/i.test(part)).sort();
    return match[2].toLowerCase().replace(/^www\./, '') + match[3].replace(/\/$/, '') + (query.length ? '?' + query.join('&') : '');
  }

  function careerColumns(header) {
    const names = header.map(normalized);
    const headings = {
      company: /^компания$/, position: /^(позиция|должность|название вакансии)$/,
      date: /^дата.*(?:отклика|контакта)/, initiative: /^иниц/, method: /^способ.*отклика/,
      link: /^ссылка.*ваканси/, stage: /^(максимальный )?этап$/, status: /^статус(?: вакансии)?$/,
    };
    const columns = Object.fromEntries(Object.entries(headings)
      .map(([field, label]) => [field, names.findIndex((name) => label.test(name))]));
    return ['company', 'position', 'date', 'initiative', 'method'].every((field) => columns[field] >= 0)
      ? columns : null;
  }

  function readCareer(rows, columns) {
    const records = rows.map((row) => ({
      company: clean(row[columns.company], 120), position: clean(row[columns.position], 140),
      date: careerDate(row[columns.date]), link: careerLink(row[columns.link]),
      initiative: normalized(row[columns.initiative]), method: normalized(row[columns.method]),
      stage: normalized(row[columns.stage]), status: normalized(row[columns.status]),
    })).filter((row) => row.company && row.position && row.stage !== 'дубль' && row.status !== 'дубль');
    const linksByRole = new Map();
    for (const row of records) {
      if (!row.link) continue;
      const key = roleKey(row);
      if (!linksByRole.has(key)) linksByRole.set(key, new Set());
      linksByRole.get(key).add(row.link);
    }
    const keyOf = (row) => {
      const role = roleKey(row);
      const links = linksByRole.get(role);
      const link = row.link || (links?.size === 1 ? Array.from(links)[0] : '');
      return link ? 'url:' + link : 'role:' + role;
    };
    const datedRecords = records.filter((row) => row.date)
      .sort((a, b) => order(a.date, b.date));
    function countableDates(matches) {
      const dates = [];
      const counted = new Set();
      for (const row of datedRecords) {
        if (!matches(row)) continue;
        const key = keyOf(row);
        if (counted.has(key)) continue;
        counted.add(key);
        dates.push({ date: row.date });
      }
      return dates;
    }
    const applications = countableDates((row) => row.initiative === 'исходящий' && outgoing.has(row.method));
    const incoming = countableDates((row) => row.initiative === 'входящий');
    const candidates = [];
    const listed = new Set();
    for (const row of records.sort((a, b) => Number(b.status === 'открыто') - Number(a.status === 'открыто') || order(b.date, a.date))) {
      const key = keyOf(row);
      if (listed.has(key)) continue;
      listed.add(key);
      candidates.push({ key, company: row.company, position: row.position });
    }
    return { applications, incoming, candidates };
  }

  function allSteps(config) {
    return [...steps, ...(config.extras || []).map((step) => ({
      ...step, level: Number(step.id) < 3 ? 'small' : 'medium',
    }))].sort((a, b) => Number(a.id) - Number(b.id));
  }

  function getExtraSteps(extras) {
    if (!Array.isArray(extras) || extras.length > 9) throw new Error('Укажи до девяти полутонов.');
    const ids = new Set();
    return extras.map((step) => {
      const id = clean(step.id).replace(',', '.');
      const label = clean(step.label, 80);
      if (!/^[1-9]\.5$/.test(id) || !label || ids.has(id)) {
        throw new Error('У каждого полутона должен быть уникальный номер, например 3,5, и название.');
      }
      ids.add(id);
      return { id, label };
    });
  }

  function getRewardOptions(rewards) {
    return Object.fromEntries(Object.keys(defaultRewards).map((level) => [
      level,
      (Array.isArray(rewards?.[level]) ? rewards[level] : []).slice(0, 10).map((entry) => clean(entry, 120)).filter(Boolean),
    ]));
  }

  function inPeriod(date, period) {
    return date >= period.start && date <= period.end;
  }

  function tally(range, events, career) {
    const during = events.filter((event) => inPeriod(event.date, range));
    const sourceCount = (rows) => career.state === 'error' ? null : rows.filter((row) => inPeriod(row.date, range)).length;
    const applications = sourceCount(career.applications);
    return {
      ...range, applications, incoming: sourceCount(career.incoming),
      interviews: during.filter((event) => event.type === 'interview').length,
      activities: during.filter((event) => event.type !== 'interview' && event.type !== 'step').length,
      points: during.reduce((sum, event) => sum + event.points, applications ?? 0),
    };
  }

  function rewardList(store, config, today, career, vacancies, events) {
    const catalog = allSteps(config);
    const saved = new Map(store.all('rewards').map((reward) => [reward.id, reward]));
    const result = new Map();
    function offer(reward) {
      const existing = saved.get(reward.id);
      if (existing) {
        result.set(reward.id, existing);
        return;
      }
      const options = config.rewards?.[reward.level]?.length ? config.rewards[reward.level] : defaultRewards[reward.level];
      const choice = Array.from(reward.id).reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % options.length;
      result.set(reward.id, { ...reward, suggestion: options[choice], status: 'pending' });
    }
    const companyById = new Map(vacancies.map((record) => [record.id, record.company]));
    for (const event of [...events].sort((a, b) => order(a.date, b.date))) {
      for (const id of eventSteps(event)) {
        const step = catalog.find((item) => item.id === id);
        const key = 'step:' + event.vacancyId + ':' + id;
        if (step && !result.has(key)) offer({
          id: key, date: event.date, vacancyId: event.vacancyId,
          level: step.level, title: companyById.get(event.vacancyId) + ' · ' + step.label,
        });
      }
    }
    const start = config.rewardSince || periods(today).current.start;
    const grouped = new Map();
    for (const application of career.applications) {
      if (application.date < start || application.date > today) continue;
      const week = periods(application.date).current.start;
      const dates = grouped.get(week) || [];
      dates.push(application.date);
      grouped.set(week, dates);
    }
    for (const [week, dates] of grouped) {
      dates.sort(order);
      for (let count = 5; count <= dates.length; count += 5) {
        offer({
          id: 'applications:' + week + ':' + count, date: dates[count - 1],
          vacancyId: '', level: 'small', title: count + ' откликов за неделю',
        });
      }
    }
    for (const reward of saved.values()) {
      if (!result.has(reward.id) && (reward.status === 'received' || (career.state === 'error' && !reward.vacancyId))) {
        result.set(reward.id, reward);
      }
    }
    return [...result.values()].sort((a, b) => order(b.date, a.date) || order(a.id, b.id));
  }

  function eventSteps(event) {
    if (!event.vacancyId) return [];
    return [...new Set([activities[event.type]?.step, event.step].filter(Boolean))];
  }

  function getVacancies(store, events) {
    const reached = new Map();
    for (const event of events) {
      if (!event.vacancyId) continue;
      const history = reached.get(event.vacancyId) || new Set();
      for (const step of eventSteps(event)) history.add(step);
      reached.set(event.vacancyId, history);
    }
    return store.all('vacancies').map((record) => {
      const history = [...(reached.get(record.id) || [])].sort((a, b) => Number(a) - Number(b));
      return {
        ...record, status: history.includes('10') && record.status === 'active' ? 'started' : record.status,
        steps: history,
      };
    }).sort((a, b) => Number(closed(a.status)) - Number(closed(b.status)) || order(b.date, a.date));
  }

  function assemble(store, config, today, career) {
    const events = store.all('events');
    const vacancies = getVacancies(store, events);
    const namedVacancies = new Map(vacancies.map((item) => [item.id, item.company]));
    const catalog = allSteps(config);
    const ranges = periods(today);
    return {
      today, career: career.state, settings: {
        extras: config.extras || [],
        rewards: Object.fromEntries(Object.keys(defaultRewards).map((level) => [
          level, config.rewards?.[level]?.length ? config.rewards[level] : defaultRewards[level],
        ])),
      },
      catalog, statuses, slots, activities, vacancies,
      candidates: career.candidates.filter((candidate) => !vacancies.some((record) => record.source === candidate.key)),
      week: { current: tally(ranges.current, events, career), prior: tally(ranges.prior, events, career) },
      events: events.map((event, index) => ({
        ...event, index, company: namedVacancies.get(event.vacancyId) || '',
        label: event.type === 'step' ? catalog.find((step) => step.id === event.step)?.label || 'Шаг ' + event.step
          : activities[event.type].label,
      })).sort((a, b) => order(b.date, a.date) || b.index - a.index),
      energy: store.all('energy').sort((a, b) => order(b.date, a.date) || order(b.slot, a.slot)),
      rewards: rewardList(store, config, today, career, vacancies, events),
    };
  }

  function apply(store, config, today, data) {
    const action = data.action;
    const op = clean(data.op, 100);
    const id = clean(data.id, 250);
    const date = data.date || today;
    if (!validDate(date) || date > today) throw new Error('Выбери сегодняшнюю или прошедшую дату.');
    const rowBy = (table, key) => store.all(table).find((record) => record.id === key);
    const save = (table, row) => {
      store.put(table, row);
      return { id: row.id };
    };
    if (action === 'addVacancy' || action === 'addEvent' || action === 'saveEnergy') {
      if (!/^[\w-]{8,100}$/.test(op)) throw new Error('Не удалось сохранить запись. Попробуй ещё раз.');
    }
    switch (action) {
      case 'addVacancy': {
        const company = clean(data.company, 120);
        const position = clean(data.position, 140);
        const source = clean(data.source, 1600);
        if (!company || !position) throw new Error('Укажи компанию и должность.');
        const existing = store.all('vacancies').find((row) => row.id === op || (source && source === row.source));
        return existing ? { id: existing.id } : save('vacancies', { id: op, company, position, source, date, status: 'active' });
      }
      case 'status': {
        const record = rowBy('vacancies', id);
        if (!record || !has(statuses, data.status)) throw new Error('Карточка или статус не найдены.');
        return save('vacancies', { ...record, status: data.status });
      }
      case 'addEvent': {
        if (rowBy('events', op)) return { id: op };
        const vacancyId = clean(data.vacancyId, 100);
        const type = clean(data.type, 30);
        const step = clean(data.step, 10);
        if (type !== 'step' && !has(activities, type)) throw new Error('Выбери действие из списка.');
        if ((step && !allSteps(config).some((item) => item.id === step)) || (type === 'step' && !step)) {
          throw new Error('Ступень не найдена.');
        }
        if (type === 'step' || type === 'interview' || step || vacancyId) {
          if (!rowBy('vacancies', vacancyId)) throw new Error('Выбери вакансию.');
        }
        if (type === 'step') {
          const existing = store.all('events').find((event) => event.vacancyId === vacancyId && eventSteps(event).includes(step));
          if (existing) return { id: existing.id };
        }
        return save('events', {
          id: op, type, vacancyId, step, date, note: clean(data.note), points: activities[type]?.points ?? 0,
        });
      }
      case 'editEvent': {
        const event = rowBy('events', id);
        if (!event) throw new Error('Запись не найдена.');
        return save('events', { ...event, date, note: clean(data.note) });
      }
      case 'removeEvent':
        store.remove('events', id);
        return { id };
      case 'saveEnergy': {
        const score = Number(data.score);
        const slot = data.slot;
        if (!Number.isInteger(score) || score < 1 || score > 10 || !has(slots, slot)) {
          throw new Error('Выбери время и число от 1 до 10.');
        }
        const rows = store.all('energy');
        const existing = rows.find((row) => row.date === date && row.slot === slot);
        const record = id ? rows.find((row) => row.id === id) : existing || rows.find((row) => row.id === op);
        if (id && !record) throw new Error('Запись уже удалена.');
        if (existing && record && existing.id !== record.id) throw new Error('В это время уже есть другая оценка.');
        return save('energy', {
          id: record?.id || op, date, slot, score,
          note: has(data, 'note') ? clean(data.note) : record?.note || '',
        });
      }
      case 'removeEnergy':
        store.remove('energy', id);
        return { id };
      case 'reward': {
        const matches = ['received', 'later', 'pending'];
        if (!matches.includes(data.status)) throw new Error('Неизвестное состояние награды.');
        const events = store.all('events');
        const reward = rewardList(store, config, today, data.career, getVacancies(store, events), events)
          .find((item) => item.id === id);
        if (!reward) throw new Error('Награда больше недоступна.');
        return save('rewards', { ...reward, status: data.status });
      }
      default:
        throw new Error('Действие не найдено.');
    }
  }

  function energyExport(rows, range, includeNotes) {
    const headers = ['Дата', 'Время', 'Энергия'];
    if (includeNotes) headers.push('Комментарий');
    const lines = rows.filter((row) => inPeriod(row.date, range))
      .sort((a, b) => order(a.date, b.date) || order(b.slot, a.slot))
      .map((row) => {
        const values = [row.date, slots[row.slot], row.score];
        if (includeNotes) {
          const note = clean(row.note).replace(/[\r\n\t]+/g, ' ');
          values.push(/^[=+\-@]/.test(note) ? "'" + note : note);
        }
        return values.join('\t');
      });
    return [headers.join('\t'), ...lines].join('\n');
  }

  return { localDate, shiftDate, periods, careerColumns, readCareer, assemble, apply, getExtraSteps, getRewardOptions, energyExport };
})();
