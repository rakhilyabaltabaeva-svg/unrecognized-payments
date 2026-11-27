/* Интерфейс дашборда */
(function () {
  const NP = window.NP;
  const C = NP.calc;
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const NB = ' ';
  const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];

  const fmt = {
    int: (n) => d3.format(',.0f')(n).replace(/,/g, NB),
    dec1: (n) => (n ? d3.format(',.1f')(n).replace(/,/g, NB).replace('.', ',') : ''),
    pct: (n) => String(n).replace('.', ',') + '%',
    short: (n) => {
      const a = Math.abs(n);
      if (a >= 1e6) return (n / 1e6).toFixed(1).replace('.', ',') + NB + 'млн';
      if (a >= 1e3) return Math.round(n / 1e3) + NB + 'тыс';
      return String(Math.round(n));
    },
    date: (s) => (s ? s.slice(8, 10) + '.' + s.slice(5, 7) + '.' + s.slice(0, 4) : ''),
  };

  const S = {
    rows: [], ctx: null, params: null, warnings: [],
    f: { dir: '', branch: '', channel: '', year: '', q: '', org: '' },
    orgLimit: NP.config.pageOrgs, orgSort: 'amount', orgDir: -1,
    focusLimit: NP.config.pageFocus, focusPri: '', focusTag: '',
    last: {},
  };

  /* ---------- Загрузка файла ---------- */
  function showError(msg) { const e = $('#upload-error'); e.textContent = msg; e.hidden = !msg; }

  function loadFile(file) {
    showError('');
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const res = NP.parseWorkbook(reader.result);
        if (!res.rows.length) throw new Error('В файле не найдено ни одного платежа.');
        S.rows = res.rows;
        S.ctx = C.context(res.rows, res.reportDate);
        S.params = C.fcParams(res.rows, S.ctx);
        S.warnings = res.warnings;
        S.f = { dir: '', branch: '', channel: '', year: '', q: '', org: '' };
        $('#f-q').value = '';
        setupControls();
        $('#upload').hidden = true;
        $('#dash').hidden = false;
        render();
        window.scrollTo(0, 0);
      } catch (e) {
        console.error(e);
        showError('Не удалось прочитать файл: ' + e.message);
      }
    };
    reader.onerror = () => showError('Не удалось открыть файл.');
    reader.readAsArrayBuffer(file);
  }

  $('#file').addEventListener('change', (e) => { if (e.target.files[0]) loadFile(e.target.files[0]); });
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => { if (e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]); });
  $('#reload').addEventListener('click', () => { $('#dash').hidden = true; $('#upload').hidden = false; $('#file').value = ''; S.rows = []; });

  /* ---------- Фильтры ---------- */
  function fillSelect(sel, values, value) {
    sel.replaceChildren(new Option('Все', ''), ...values.map((v) => new Option(v, v)));
    sel.value = value || '';
  }

  function setupControls() {
    const dirs = Object.keys(NP.config.directors).filter((d) => S.rows.some((r) => r.director === d));
    if (S.rows.some((r) => r.director === 'Не закреплён')) dirs.push('Не закреплён');
    fillSelect($('#f-dir'), dirs, '');
    fillSelect($('#f-channel'), ['СТР', 'ТОО Аулетты', 'Не указан'], '');
    fillSelect($('#f-year'), S.ctx.years, '');
    const w = $('#warnings');
    w.textContent = S.warnings.join(' ');
    w.hidden = !S.warnings.length;
  }

  function setF(patch) {
    Object.assign(S.f, patch);
    if ('dir' in patch || 'branch' in patch || 'channel' in patch || 'q' in patch) S.orgLimit = NP.config.pageOrgs;
    render();
  }
  const toggleF = (k, v) => setF({ [k]: S.f[k] === v ? '' : v });

  $('#f-dir').addEventListener('change', (e) => setF({ dir: e.target.value, branch: '', org: '' }));
  $('#f-branch').addEventListener('change', (e) => setF({ branch: e.target.value, org: '' }));
  $('#f-channel').addEventListener('change', (e) => setF({ channel: e.target.value }));
  $('#f-year').addEventListener('change', (e) => setF({ year: e.target.value }));
  let qt;
  $('#f-q').addEventListener('input', (e) => { clearTimeout(qt); qt = setTimeout(() => setF({ q: e.target.value.trim() }), 300); });
  $('#f-reset').addEventListener('click', () => { $('#f-q').value = ''; setF({ dir: '', branch: '', channel: '', year: '', q: '', org: '' }); });

  /* ---------- Подсказка ---------- */
  const tipEl = $('#tip');
  function tipShow(ev, head, lines) {
    tipEl.replaceChildren();
    const h = document.createElement('div'); h.className = 't-h'; h.textContent = head; tipEl.appendChild(h);
    lines.forEach((l) => { const d = document.createElement('div'); d.className = 't-m'; d.textContent = l; tipEl.appendChild(d); });
    tipEl.hidden = false;
    const w = tipEl.offsetWidth, h2 = tipEl.offsetHeight;
    tipEl.style.left = Math.max(4, Math.min(window.innerWidth - w - 4, ev.clientX + 12)) + 'px';
    tipEl.style.top = Math.max(4, ev.clientY - h2 - 10) + 'px';
  }
  const tipHide = () => { tipEl.hidden = true; };

  function msg(el, text) {
    el.replaceChildren();
    const m = document.createElement('div'); m.className = 'np-msg'; m.textContent = text; el.appendChild(m);
  }

  /* ---------- Тексты и числа ---------- */
  function fillTexts(src) {
    $$('[data-k]').forEach((el) => {
      const obj = src[el.dataset.src];
      if (!obj) return;
      const v = obj[el.dataset.k];
      if (v === undefined) return;
      const f = fmt[el.dataset.f];
      el.textContent = f ? f(v) : String(v);
    });
  }

  /* ---------- Горизонтальные столбцы ---------- */
  function hbar(el, rows, o) {
    if (!rows.length) { msg(el, 'Нет данных при выбранных фильтрах.'); return; }
    const W = Math.max(260, el.clientWidth), rowH = 40, padR = 150;
    const x = d3.scaleLinear().domain([0, d3.max(rows, (r) => r.amount) || 1]).range([0, W - padR]);
    el.replaceChildren();
    const svg = d3.select(el).append('svg').attr('width', W).attr('height', rows.length * rowH).attr('role', 'img').attr('aria-label', o.aria);
    const g = svg.selectAll('g').data(rows).join('g').attr('class', 'clickable')
      .attr('transform', (d, i) => `translate(0,${i * rowH})`)
      .classed('dim', (d) => o.active && d[o.key] !== o.active)
      .on('click', (e, d) => o.onClick(d))
      .on('mousemove', (e, d) => tipShow(e, o.label(d), o.tip(d))).on('mouseleave', tipHide);
    g.append('rect').attr('width', W).attr('height', rowH).attr('fill', 'transparent');
    g.append('text').attr('class', 'lbl').attr('y', 13).text(o.label);
    g.append('rect').attr('y', 19).attr('height', 14).attr('rx', 2).attr('width', (d) => Math.max(2, x(d.amount))).style('fill', (d) => (o.color ? o.color(d) : 'var(--c0)'));
    g.append('text').attr('x', (d) => Math.max(2, x(d.amount)) + 6).attr('y', 30).text(o.value);
  }

  /* ---------- Остаток по годам ---------- */
  function yearChart(el, rows) {
    if (!rows.some((r) => r.amount)) { msg(el, 'Нет данных при выбранных фильтрах.'); return; }
    const W = Math.max(280, el.clientWidth), H = 300, m = { t: 28, r: 8, b: 44, l: 64 };
    const keys = ['ch_str', 'ch_aul', 'ch_na'], names = ['СТР', 'ТОО Аулетты', 'Не указан'], cols = ['var(--c0)', 'var(--c1)', 'var(--c2)'];
    const x = d3.scaleBand().domain(rows.map((r) => r.year)).range([m.l, W - m.r]).padding(0.28);
    const y = d3.scaleLinear().domain([0, d3.max(rows, (r) => r.amount) || 1]).nice().range([H - m.b, m.t]);
    el.replaceChildren();
    const svg = d3.select(el).append('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', 'Остаток по годам поступления с разбивкой по каналам');
    svg.append('g').attr('class', 'grid').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickSize(-(W - m.l - m.r)).tickFormat('')).call((g) => g.select('.domain').remove());
    svg.append('g').attr('class', 'axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat(fmt.short)).call((g) => g.select('.domain').remove());
    svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickSize(0)).call((g) => g.select('.domain').remove()).selectAll('text').attr('dy', '1.2em');
    d3.stack().keys(keys)(rows).forEach((layer, i) => {
      svg.append('g').selectAll('rect').data(layer).join('rect').attr('class', 'clickable')
        .attr('x', (d) => x(d.data.year)).attr('width', x.bandwidth())
        .attr('y', (d) => y(d[1])).attr('height', (d) => Math.max(0, y(d[0]) - y(d[1]))).style('fill', cols[i])
        .classed('dim', (d) => S.f.year && d.data.year !== S.f.year)
        .on('click', (e, d) => toggleF('year', d.data.year))
        .on('mousemove', (e, d) => tipShow(e, d.data.year + ' · ' + names[i], [fmt.int(d.data[keys[i]]) + ' ₸ из ' + fmt.int(d.data.amount) + ' ₸', 'Платежей: ' + fmt.int(d.data.count) + ', организаций: ' + fmt.int(d.data.orgs)]))
        .on('mouseleave', tipHide);
    });
    svg.append('g').selectAll('text').data(rows).join('text').attr('class', 'lbl').attr('text-anchor', 'middle')
      .attr('x', (d) => x(d.year) + x.bandwidth() / 2).attr('y', (d) => y(d.amount) - 6).text((d) => (d.amount ? fmt.short(d.amount) : ''));
    svg.append('g').selectAll('text').data(rows).join('text').attr('text-anchor', 'middle')
      .attr('x', (d) => x(d.year) + x.bandwidth() / 2).attr('y', H - m.b + 34).text((d) => fmt.int(d.count) + ' пл.');
  }

  /* ---------- Топ-15 по прогнозу ---------- */
  function focusChart(el, focus) {
    const rows = focus.slice(0, 15);
    if (!rows.length) { msg(el, 'Нет данных при выбранных фильтрах.'); return; }
    const W = Math.max(280, el.clientWidth), rowH = 42, padR = 90;
    const x = d3.scaleLinear().domain([0, d3.max(rows, (r) => r.end) || 1]).range([0, W - padR]);
    const cols = ['var(--bad)', 'var(--c0)', 'var(--muted-bar)'];
    el.replaceChildren();
    const svg = d3.select(el).append('svg').attr('width', W).attr('height', rows.length * rowH).attr('role', 'img').attr('aria-label', '15 компаний с наибольшим ожидаемым остатком');
    const g = svg.selectAll('g').data(rows).join('g').attr('class', 'clickable').attr('transform', (d, i) => `translate(0,${i * rowH})`)
      .on('click', (e, d) => openOrg(d.key))
      .on('mousemove', (e, d) => tipShow(e, d.org, [
        d.branch + ' · ' + d.director + ' · приоритет ' + d.priority,
        'Хвост прошлых лет: ' + fmt.int(d.old) + ' ₸',
        S.ctx.cur + ': ' + fmt.int(d.cur) + ' ₸',
        'Прогноз (остаток ' + S.ctx.cur + ' + ' + S.ctx.next + '): ' + fmt.int(d.end - d.old - d.cur) + ' ₸',
        'К концу ' + S.ctx.next + ' без расчистки: ' + fmt.int(d.end) + ' ₸',
      ])).on('mouseleave', tipHide);
    g.append('rect').attr('width', W).attr('height', rowH).attr('fill', 'transparent');
    const maxCh = Math.max(20, Math.floor(W / 7.2));
    g.append('text').attr('class', 'lbl').attr('y', 13).text((d) => { const t = d.priority + ' · ' + d.org; return t.length > maxCh ? t.slice(0, maxCh - 1) + '…' : t; });
    const segs = (d) => [[0, d.old], [d.old, d.old + d.cur], [d.old + d.cur, d.end]];
    [0, 1, 2].forEach((i) => g.append('rect').attr('y', 19).attr('height', 14)
      .attr('x', (d) => x(segs(d)[i][0])).attr('width', (d) => Math.max(0, x(segs(d)[i][1]) - x(segs(d)[i][0]))).style('fill', cols[i]));
    g.append('text').attr('x', (d) => x(d.end) + 6).attr('y', 30).text((d) => fmt.short(d.end));
  }

  /* ---------- Таблицы ---------- */
  const td = (tr, text, cls) => { const c = document.createElement('td'); if (cls) c.className = cls; c.textContent = text; tr.appendChild(c); return c; };
  const th = (tr, text, cls, sortKey) => { const c = document.createElement('th'); if (cls) c.className = cls; c.textContent = text; if (sortKey) c.dataset.sort = sortKey; tr.appendChild(c); return c; };
  const emptyRow = (tb, cols, text) => { const tr = document.createElement('tr'); const c = td(tr, text, 'np-msg'); c.colSpan = cols; tb.appendChild(tr); };
  const linkCell = (tr, text, key) => {
    const c = document.createElement('td'); c.className = 'org';
    const b = document.createElement('button'); b.type = 'button'; b.className = 'np-link'; b.textContent = text;
    b.addEventListener('click', () => openOrg(key));
    c.appendChild(b); tr.appendChild(c);
  };

  function matrixTable(rows) {
    const years = S.ctx.years;
    const hr = document.createElement('tr');
    th(hr, 'Регион'); years.forEach((y) => th(hr, y, 'num')); th(hr, 'Всего', 'num'); th(hr, 'Платежей', 'num');
    $('#matrix-head').replaceChildren(hr);
    const tb = $('#matrix-body'); tb.replaceChildren();
    if (!rows.length) { emptyRow(tb, years.length + 3, 'Нет данных при выбранных фильтрах.'); return; }
    const max = d3.max(rows.filter((r) => r.kind === 'branch'), (r) => d3.max(years, (y) => r[y])) || 1;
    rows.forEach((r) => {
      const tr = document.createElement('tr'); if (r.kind === 'sub') tr.className = 'sub';
      td(tr, r.label);
      years.forEach((y) => {
        const c = td(tr, r[y] ? fmt.int(r[y]) : '', 'num');
        if (r.kind === 'branch' && r[y]) c.style.background = `color-mix(in srgb, var(--c0) ${Math.round(6 + 64 * Math.sqrt(r[y] / max))}%, transparent)`;
      });
      td(tr, fmt.int(r.total), 'num'); td(tr, fmt.int(r.count), 'num');
      tb.appendChild(tr);
    });
  }

  function orgsTable(focus) {
    const years = S.ctx.years;
    const hr = document.createElement('tr');
    th(hr, 'Организация', '', 'org'); th(hr, 'БИН'); th(hr, 'Регион', '', 'branch'); th(hr, 'Директор'); th(hr, 'Канал');
    years.forEach((y) => th(hr, y, 'num', 'y:' + y));
    th(hr, 'Платежей', 'num', 'count'); th(hr, 'Остаток, ₸', 'num', 'amount'); th(hr, 'Последний', '', 'last');
    hr.querySelectorAll('th[data-sort]').forEach((h) => {
      h.classList.toggle('sorted', h.dataset.sort === S.orgSort);
      h.addEventListener('click', () => {
        const k = h.dataset.sort;
        if (S.orgSort === k) S.orgDir *= -1; else { S.orgSort = k; S.orgDir = (k === 'org' || k === 'branch') ? 1 : -1; }
        orgsTable(S.last.focus);
      });
    });
    $('#orgs-head').replaceChildren(hr);
    const tb = $('#orgs-body'); tb.replaceChildren();
    if (!focus.length) { emptyRow(tb, years.length + 8, 'Нет организаций при выбранных фильтрах.'); $('#orgs-shown').textContent = ''; $('#orgs-more').hidden = true; $('#orgs-all').hidden = true; return; }
    const val = (r) => (S.orgSort.startsWith('y:') ? r.byYear[S.orgSort.slice(2)] : r[S.orgSort]);
    const rows = focus.slice().sort((a, b) => {
      const va = val(a), vb = val(b);
      return (typeof va === 'number' ? va - vb : String(va).localeCompare(String(vb), 'ru')) * S.orgDir;
    });
    rows.slice(0, S.orgLimit).forEach((r) => {
      const tr = document.createElement('tr'); if (S.f.org === r.key) tr.className = 'picked';
      linkCell(tr, r.org, r.key);
      td(tr, r.bin); td(tr, r.branch); td(tr, r.director); td(tr, r.channel);
      years.forEach((y) => td(tr, fmt.dec1(r.byYear[y]), 'num'));
      td(tr, fmt.int(r.count), 'num'); td(tr, fmt.int(r.amount), 'num'); td(tr, fmt.date(r.last));
      tb.appendChild(tr);
    });
    $('#orgs-shown').textContent = 'Показано ' + Math.min(rows.length, S.orgLimit) + ' из ' + rows.length;
    $('#orgs-more').hidden = $('#orgs-all').hidden = rows.length <= S.orgLimit;
  }
  $('#orgs-more').addEventListener('click', () => { S.orgLimit += NP.config.pageOrgs; orgsTable(S.last.focus); });
  $('#orgs-all').addEventListener('click', () => { S.orgLimit = 1e9; orgsTable(S.last.focus); });

  const focusRows = () => S.last.focus.filter((r) => (!S.focusPri || r.priority === S.focusPri) && (!S.focusTag || r.tags.includes(S.focusTag)));
  function focusTable() {
    const tb = $('#focus-body'); tb.replaceChildren();
    const rows = focusRows();
    if (!rows.length) { emptyRow(tb, 11, 'Нет компаний при выбранных фильтрах.'); $('#focus-shown').textContent = ''; $('#focus-more').hidden = true; return; }
    rows.slice(0, S.focusLimit).forEach((r) => {
      const tr = document.createElement('tr'); if (S.f.org === r.key) tr.className = 'picked';
      const p = td(tr, r.priority, 'pri pri-' + r.priority);
      p.title = r.priority === 'A' ? 'Ожидаемый остаток ≥ 1 млн ₸' : (r.priority === 'B' ? '300 тыс – 1 млн ₸' : 'до 300 тыс ₸');
      linkCell(tr, r.org, r.key);
      td(tr, r.branch); td(tr, r.director);
      td(tr, r.old ? fmt.int(r.old) : '', 'num'); td(tr, r.cur ? fmt.int(r.cur) : '', 'num');
      td(tr, r.fc ? fmt.int(r.fc) + (r.rough ? ' *' : '') : '', 'num'); td(tr, fmt.int(r.end), 'num strong');
      td(tr, String(r.years), 'num'); td(tr, r.tags, 'tags'); td(tr, r.action, 'action');
      tb.appendChild(tr);
    });
    $('#focus-shown').textContent = 'Показано ' + Math.min(rows.length, S.focusLimit) + ' из ' + rows.length + ' · * — грубый прогноз (1–2 платежа в текущем году)';
    $('#focus-more').hidden = rows.length <= S.focusLimit;
  }
  $('#focus-pri').addEventListener('change', (e) => { S.focusPri = e.target.value; S.focusLimit = NP.config.pageFocus; focusTable(); });
  $('#focus-tag').addEventListener('change', (e) => { S.focusTag = e.target.value; S.focusLimit = NP.config.pageFocus; focusTable(); });
  $('#focus-more').addEventListener('click', () => { S.focusLimit += NP.config.pageFocus; focusTable(); });
  $('#focus-csv').addEventListener('click', () => {
    const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const head = ['Приоритет', 'Организация', 'БИН', 'Регион', 'Директор', 'Хвост прошлых лет', S.ctx.cur, 'Прогноз ' + S.ctx.next, 'К концу ' + S.ctx.next, 'Лет с долгом', 'Признаки', 'Что сделать'];
    const lines = [head.map(q).join(';')].concat(focusRows().map((r) => [r.priority, r.org, r.bin, r.branch, r.director, r.old, r.cur, r.fc, r.end, r.years, r.tags, r.action].map(q).join(';')));
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'фокус-компании.csv'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  /* ---------- Платежи компании ---------- */
  function openOrg(key) {
    setF({ org: S.f.org === key ? '' : key });
    if (S.f.org) setTimeout(() => $('#org-payments').scrollIntoView({ behavior: 'smooth' }), 50);
  }
  $('#org-close').addEventListener('click', () => setF({ org: '' }));
  function orgPayments() {
    const sec = $('#org-payments');
    sec.hidden = !S.f.org;
    if (!S.f.org) return;
    const rows = S.rows.filter((r) => r.key === S.f.org).sort((a, b) => (a.date < b.date ? 1 : -1));
    $('#org-name').textContent = rows[0] ? rows[0].org : '';
    const tb = $('#pay-body'); tb.replaceChildren();
    rows.forEach((r) => {
      const tr = document.createElement('tr');
      td(tr, fmt.date(r.date)); td(tr, r.id); td(tr, fmt.int(r.amount), 'num'); td(tr, fmt.int(r.payment), 'num');
      td(tr, r.list_type); td(tr, r.posting); td(tr, r.channel); td(tr, r.ref); td(tr, r.purpose, 'purpose');
      tb.appendChild(tr);
    });
  }

  /* ---------- Отрисовка ---------- */
  function render() {
    if (!S.rows.length) return;
    const ctx = S.ctx;
    const sel = C.filter(S.rows, S.f, true);
    const selAll = C.filter(S.rows, S.f, false);
    const kpi = C.kpi(sel, ctx);
    const focus = C.focus(sel, ctx, S.params);
    const ins = C.insights(sel, focus, ctx, S.params);
    S.last = { focus };

    const rm = ins.recent_months.map((m) => MONTHS[m - 1]);
    const ctxText = {
      ...ctx,
      reportDateRu: fmt.date(ctx.reportDate),
      veryOldTo: String(Number(ctx.cur) - 4),
      chronicYears: String(NP.config.chronicYears),
      nYears: String(ctx.years.length),
      recentLabel: rm.length > 1 ? rm[0] + '–' + rm[rm.length - 1] + ' ' + ctx.cur + ' г.' : (rm[0] || '') + ' ' + ctx.cur + ' г.',
    };
    fillTexts({ kpi, ins, par: S.params, ctx: ctxText });

    // Регионы зависят от директора
    const branches = Array.from(new Set(S.rows.filter((r) => !S.f.dir || r.director === S.f.dir).map((r) => r.branch))).sort((a, b) => a.localeCompare(b, 'ru'));
    fillSelect($('#f-branch'), branches, S.f.branch);
    ['dir', 'channel', 'year'].forEach((k) => { $('#f-' + k).value = S.f[k]; });

    yearChart($('#year-chart'), C.byYear(selAll, ctx));
    hbar($('#dir-chart'), C.byDir(sel), {
      key: 'director', active: S.f.dir, aria: 'Остаток по региональным директорам', label: (d) => d.director,
      value: (d) => fmt.short(d.amount) + ' (' + fmt.int(d.count) + ')',
      tip: (d) => [fmt.int(d.amount) + ' ₸ · ' + fmt.pct(d.share), 'Платежей: ' + fmt.int(d.count) + ', организаций: ' + fmt.int(d.orgs)],
      onClick: (d) => setF({ dir: S.f.dir === d.director ? '' : d.director, branch: '', org: '' }),
    });
    const chCol = { 'СТР': 'var(--c0)', 'ТОО Аулетты': 'var(--c1)', 'Не указан': 'var(--c2)' };
    hbar($('#ch-chart'), C.byChannel(sel), {
      key: 'channel', active: S.f.channel, aria: 'Остаток по каналам', label: (d) => d.channel,
      value: (d) => fmt.short(d.amount) + ' · ' + fmt.pct(d.share), color: (d) => chCol[d.channel],
      tip: (d) => [fmt.int(d.amount) + ' ₸ · ' + fmt.pct(d.share), 'Платежей: ' + fmt.int(d.count)],
      onClick: (d) => toggleF('channel', d.channel),
    });
    hbar($('#branch-chart'), C.byBranch(sel), {
      key: 'branch', active: S.f.branch, aria: 'Остаток по регионам', label: (d) => d.branch + ' · ' + d.director,
      value: (d) => fmt.short(d.amount) + ' (' + fmt.int(d.count) + ')',
      tip: (d) => [fmt.int(d.amount) + ' ₸', 'Платежей: ' + fmt.int(d.count) + ', организаций: ' + fmt.int(d.orgs)],
      onClick: (d) => setF({ branch: S.f.branch === d.branch ? '' : d.branch, org: '' }),
    });
    focusChart($('#focus-chart'), focus);
    matrixTable(C.matrix(selAll, ctx));
    focusTable();
    orgsTable(focus);
    orgPayments();
  }

  let rt;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(render, 150); });
})();
