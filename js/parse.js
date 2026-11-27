/* Разбор выгрузки Excel в браузере (SheetJS). Файл никуда не отправляется. */
(function () {
  const NP = window.NP;

  const clean = (v) => {
    if (v === null || v === undefined) return '';
    return String(v).replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
  };

  // Имена, сохранённые в неверной кодировке (UTF-8, прочитанный как cp1251)
  const MOJI = /Р[ЎЈћ°•ќ›¬ЇЄђ¤]|С[‚ЃЂ‹ЏЊѓ]/g;
  const isGarbled = (s) => ((s || '').match(MOJI) || []).length >= 3;
  let cp1251 = null;
  const tryDecode = (s) => {
    try {
      if (!cp1251) {
        const dec = new TextDecoder('windows-1251');
        cp1251 = new Map();
        for (let b = 0; b < 256; b++) cp1251.set(dec.decode(new Uint8Array([b])), b);
      }
      const bytes = [];
      for (const ch of s) {
        if (!cp1251.has(ch)) return null;
        bytes.push(cp1251.get(ch));
      }
      const out = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes));
      return isGarbled(out) ? null : out;
    } catch (e) { return null; }
  };

  const pad2 = (n) => String(n).padStart(2, '0');
  const toISO = (v) => {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') {
      const d = XLSX.SSF.parse_date_code(v);
      return d ? `${d.y}-${pad2(d.m)}-${pad2(d.d)}` : null;
    }
    if (v instanceof Date) return `${v.getFullYear()}-${pad2(v.getMonth() + 1)}-${pad2(v.getDate())}`;
    const s = String(v).trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
    if (m) return `${m[3]}-${pad2(m[2])}-${pad2(m[1])}`;
    return null;
  };

  const num = (v) => {
    if (typeof v === 'number') return v;
    const n = Number(String(v || '').replace(/\s/g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  };

  const normBranch = (b) => {
    b = clean(b) || 'Не указан';
    if (b.toUpperCase() === 'УСТЬ-КАМЕНОГОРСК') return 'Усть-Каменогорск';
    return b;
  };

  function findHeader(aoa) {
    for (let i = 0; i < Math.min(aoa.length, 30); i++) {
      const row = (aoa[i] || []).map(clean);
      if (row.includes('Дата выписки') && row.includes('Плановая сумма')) return i;
    }
    return -1;
  }

  /**
   * Возвращает {rows, reportDate, sheets, warnings}
   */
  NP.parseWorkbook = function (arrayBuffer) {
    const wb = XLSX.read(arrayBuffer, { type: 'array' });
    const cfg = NP.config;
    const dirOf = {};
    Object.entries(cfg.directors).forEach(([d, bs]) => bs.forEach((b) => { dirOf[b] = d; }));

    // Дата отчёта из шапки «Date: 2026-11-25 …»
    let reportDate = null;
    const tables = [];
    wb.SheetNames.forEach((name) => {
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: null });
      if (!reportDate) {
        for (let i = 0; i < Math.min(aoa.length, 5) && !reportDate; i++) {
          (aoa[i] || []).forEach((c) => {
            const m = String(c || '').match(/Date:\s*(\d{4}-\d{2}-\d{2})/);
            if (m && !reportDate) reportDate = m[1];
          });
        }
      }
      const h = findHeader(aoa);
      if (h < 0) return;
      const header = aoa[h].map(clean);
      tables.push({ name, header, body: aoa.slice(h + 1), hasBin: header.includes('БИН') });
    });

    if (!tables.length) throw new Error('В файле не найден лист с колонками «Дата выписки» и «Плановая сумма».');
    // Листы с БИН предпочтительнее: «Общий отчет» без БИН дублирует их
    const use = tables.some((t) => t.hasBin) ? tables.filter((t) => t.hasBin) : tables;

    const raw = [];
    const seen = new Set();
    use.forEach((t) => {
      const col = (n) => t.header.indexOf(n);
      const c = {
        date: col('Дата выписки'), id: col('Номер платежа'), payment: col('Основной платеж'),
        amount: col('Плановая сумма'), listType: col('Тип списка'), bin: col('БИН'),
        org: col('Наименование организации'), purpose: col('Назначение'), ref: col('Референс'),
        posting: col('Проводка'), channel: col('Канал'), branch: col('Филиал'), where: col('Где распознан'),
      };
      t.body.forEach((r) => {
        if (!r) return;
        const date = toISO(r[c.date]);
        if (!date) return;
        const get = (k) => (c[k] >= 0 ? r[c[k]] : null);
        const id = clean(get('id'));
        const amount = num(get('amount'));
        const key = id + '|' + date + '|' + amount;
        if (seen.has(key)) return;
        seen.add(key);
        let bin = get('bin');
        bin = bin === null || bin === '' ? '' : String(typeof bin === 'number' ? Math.round(bin) : clean(bin)).padStart(12, '0');
        raw.push({
          id, date, amount, payment: num(get('payment')), bin,
          name: clean(get('org')),
          listType: clean(get('listType')), purpose: clean(get('purpose')),
          ref: clean(get('ref')), posting: clean(get('posting')), channel: clean(get('channel')),
          branch: normBranch(get('branch')), where: clean(get('where')),
        });
      });
    });

    // Лучшее читаемое имя для каждого БИН
    const names = {};
    raw.forEach((r) => {
      if (!r.bin || !r.name || isGarbled(r.name)) return;
      const m = names[r.bin] = names[r.bin] || {};
      m[r.name] = (m[r.name] || 0) + 1;
    });
    const best = {};
    Object.entries(names).forEach(([b, m]) => { best[b] = Object.entries(m).sort((a, c) => c[1] - a[1])[0][0]; });

    const warnings = [];
    const rows = raw.map((r) => {
      let org;
      if (r.name && !isGarbled(r.name)) org = r.name;
      else if (r.bin && best[r.bin]) org = best[r.bin];
      else if (r.name) org = tryDecode(r.name) || `Наименование не читается в выгрузке (БИН ${r.bin})`;
      else org = r.bin ? `Без наименования (БИН ${r.bin})` : 'Без наименования и БИН';
      const ch = cfg.channels.includes(r.channel) ? r.channel : 'Не указан';
      return {
        id: r.id, date: r.date, year: r.date.slice(0, 4), month: r.date.slice(0, 7),
        amount: Math.round(r.amount * 100) / 100, payment: Math.round(r.payment * 100) / 100,
        bin: r.bin, key: r.bin || ('нет БИН: ' + org), org,
        branch: r.branch, director: dirOf[r.branch] || 'Не закреплён',
        channel: ch,
        list_type: r.listType === 'MT102' ? 'MT102' : 'Без списка',
        posting: r.posting, insis: r.where === 'ИНСИС' ? 'ИНСИС' : '',
        ref: r.ref, purpose: r.purpose.replace(/^:86:\s*Референс\s*\d+\s*/, '').slice(0, 400),
      };
    });

    if (!reportDate) reportDate = rows.reduce((m, r) => (r.date > m ? r.date : m), '');
    const unassigned = new Set(rows.filter((r) => r.director === 'Не закреплён').map((r) => r.branch));
    if (unassigned.size) warnings.push('Регионы без директора: ' + Array.from(unassigned).join(', ') + '. Добавьте их в js/config.js.');

    return { rows, reportDate, sheets: use.map((t) => t.name), warnings };
  };
})();
