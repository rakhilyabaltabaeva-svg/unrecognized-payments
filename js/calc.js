/* Расчёты дашборда: чистые функции над строками платежей. */
(function () {
  const NP = window.NP;
  const sum = (a) => a.reduce((t, r) => t + Number(r.amount), 0);
  const pct = (x, t) => (t ? Math.round(x / t * 1000) / 10 : 0);
  const uniq = (a) => new Set(a).size;

  NP.calc = {};

  /** Контекст отчёта: годы, текущий год, месяц отчёта */
  NP.calc.context = (rows, reportDate) => {
    const years = Array.from(new Set(rows.map((r) => r.year))).sort();
    const cur = reportDate.slice(0, 4);
    return { years, cur, next: String(Number(cur) + 1), month: Number(reportDate.slice(5, 7)), reportDate };
  };

  /** Фильтрация. withYear=false — без фильтра по году (для динамики по годам) */
  NP.calc.filter = (rows, f, withYear = true) => {
    const q = String(f.q || '').trim().toLowerCase();
    return rows.filter((r) =>
      (!f.dir || r.director === f.dir) &&
      (!f.branch || r.branch === f.branch) &&
      (!f.channel || r.channel === f.channel) &&
      (!withYear || !f.year || r.year === f.year) &&
      (!q || r.org.toLowerCase().includes(q) || r.bin.includes(q)));
  };

  NP.calc.kpi = (sel, ctx) => {
    const old = sel.filter((r) => r.year < ctx.cur);
    const cur = sel.filter((r) => r.year === ctx.cur);
    const byBranch = {};
    sel.forEach((r) => { byBranch[r.branch] = (byBranch[r.branch] || 0) + r.amount; });
    const top = Object.entries(byBranch).sort((a, b) => b[1] - a[1])[0];
    const total = sum(sel);
    return {
      amount: Math.round(total), count: sel.length, orgs: uniq(sel.map((r) => r.key)),
      mt102: sel.filter((r) => r.list_type === 'MT102').length,
      old_amount: Math.round(sum(old)), old_count: old.length, old_share: pct(sum(old), total),
      new_amount: Math.round(sum(cur)), new_count: cur.length,
      top_branch: top ? top[0] : '—',
    };
  };

  NP.calc.byYear = (selAll, ctx) => ctx.years.map((y) => {
    const v = selAll.filter((r) => r.year === y);
    const ch = (c) => Math.round(sum(v.filter((r) => r.channel === c)));
    return { year: y, amount: Math.round(sum(v)), count: v.length, orgs: uniq(v.map((r) => r.key)), ch_str: ch('СТР'), ch_aul: ch('ТОО Аулетты'), ch_na: ch('Не указан') };
  });

  const groupBy = (sel, keyFn, extra) => {
    const total = sum(sel);
    const g = {};
    sel.forEach((r) => {
      const k = keyFn(r);
      const o = g[k] = g[k] || { key: k, amount: 0, count: 0, set: new Set(), ...extra(r) };
      o.amount += r.amount; o.count += 1; o.set.add(r.key);
    });
    return Object.values(g).map((o) => {
      const { set, ...rest } = o;
      return { ...rest, amount: Math.round(o.amount), orgs: set.size, share: pct(o.amount, total) };
    }).sort((a, b) => b.amount - a.amount);
  };

  NP.calc.byDir = (sel) => groupBy(sel, (r) => r.director, (r) => ({ director: r.director }));
  NP.calc.byChannel = (sel) => groupBy(sel, (r) => r.channel, (r) => ({ channel: r.channel }));
  NP.calc.byBranch = (sel) => groupBy(sel, (r) => r.branch, (r) => ({ branch: r.branch, director: r.director }));

  /** Регион × год, в тыс. ₸, с итогами по директору */
  NP.calc.matrix = (selAll, ctx) => {
    const blank = () => { const o = { total: 0, count: 0 }; ctx.years.forEach((y) => { o[y] = 0; }); return o; };
    const dirs = {};
    selAll.forEach((r) => {
      const d = dirs[r.director] = dirs[r.director] || { sum: blank(), branches: {} };
      const b = d.branches[r.branch] = d.branches[r.branch] || blank();
      [d.sum, b].forEach((o) => { o[r.year] += r.amount; o.total += r.amount; o.count += 1; });
    });
    const k = (o) => { const out = { total: Math.round(o.total / 1000), count: o.count }; ctx.years.forEach((y) => { out[y] = Math.round(o[y] / 1000); }); return out; };
    const rows = [];
    Object.entries(dirs).sort((a, b) => b[1].sum.total - a[1].sum.total).forEach(([dir, d]) => {
      rows.push({ label: 'Итого · ' + dir, kind: 'sub', ...k(d.sum) });
      Object.entries(d.branches).sort((a, b) => b[1].total - a[1].total).forEach(([br, o]) => rows.push({ label: br, kind: 'branch', ...k(o) }));
    });
    return rows;
  };

  /** Параметры прогноза по всей выгрузке */
  NP.calc.fcParams = (rows, ctx) => {
    const cur = Number(ctx.cur);
    const prev = [String(cur - 1), String(cur - 2)];
    const after = sum(rows.filter((r) => prev.includes(r.year) && Number(r.month.slice(5)) > ctx.month));
    const upto = sum(rows.filter((r) => prev.includes(r.year) && Number(r.month.slice(5)) <= ctx.month));
    const season = upto ? 1 + after / upto : 1;
    const a = sum(rows.filter((r) => r.year === String(cur - 4)));
    const b = sum(rows.filter((r) => r.year === String(cur - 1)));
    const trend = a && b ? Math.pow(b / a, 1 / 3) - 1 : 0;
    return { season, rest_pct: Math.round((season - 1) * 1000) / 10, trend_pct: Math.round(trend * 1000) / 10, trendFrom: String(cur - 4), trendTo: String(cur - 1), seasonYears: prev.slice().reverse().join('–') };
  };

  /** Фокус по компаниям и прогноз */
  NP.calc.focus = (sel, ctx, params) => {
    const cfg = NP.config;
    const s = params.season;
    const g = {};
    sel.forEach((r) => {
      const o = g[r.key] = g[r.key] || { key: r.key, bin: r.bin, org: r.org, director: r.director, br: {}, ch: {}, yr: {}, nolist: 0, n: 0, n_cur: 0, last: '' };
      o.br[r.branch] = (o.br[r.branch] || 0) + 1;
      o.ch[r.channel] = (o.ch[r.channel] || 0) + 1;
      o.yr[r.year] = (o.yr[r.year] || 0) + r.amount;
      o.n += 1;
      if (r.year === ctx.cur) o.n_cur += 1;
      if (r.list_type === 'Без списка') o.nolist += 1;
      if (r.date > o.last) o.last = r.date;
    });
    const prevYear = String(Number(ctx.cur) - 1);
    return Object.values(g).map((o) => {
      const old = ctx.years.filter((y) => y < ctx.cur).reduce((t, y) => t + (o.yr[y] || 0), 0);
      const yc = o.yr[ctx.cur] || 0;
      const fc = yc * s;
      const end = old + yc + yc * (s - 1) + fc;
      const nYears = ctx.years.filter((y) => (o.yr[y] || 0) > 0).length;
      const nolistShare = o.nolist / o.n;
      const tags = [];
      if (old >= cfg.bigTail) tags.push('Крупный хвост');
      if (nYears >= cfg.chronicYears) tags.push('Хронический');
      if (fc >= cfg.growthMin && fc > cfg.growthRatio * (o.yr[prevYear] || 0) && nYears > 1) tags.push('Рост');
      if (nYears === 1 && yc > 0) tags.push('Новый');
      const acts = [];
      if (old >= cfg.bigTail) acts.push(`Акт сверки по платежам до ${ctx.cur} г., запросить списки за прошлые периоды`);
      if (nYears >= cfg.chronicYears && nolistShare >= 0.5) acts.push('Наладить ежемесячную отправку списка застрахованных вместе с платежом');
      if (nYears >= cfg.chronicYears && nolistShare < 0.5) acts.push('Списки приходят, но не сходятся: сверить ИИН и суммы в реестре MT102');
      if (nYears === 1 && yc > 0) acts.push('Связаться с бухгалтерией: получить список застрахованных, согласовать назначение платежа');
      if (tags.includes('Рост') && acts.length < 2) acts.push(`Рост в ${ctx.cur}: проверить изменения в штате и обновить список`);
      if (!acts.length) acts.push('Распознать по назначению платежа или запросить список');
      const yearsObj = {};
      ctx.years.forEach((y) => { yearsObj[y] = Math.round((o.yr[y] || 0) / 100) / 10; });
      return {
        key: o.key, bin: o.bin, org: o.org, director: o.director,
        branch: Object.entries(o.br).sort((a, b) => b[1] - a[1])[0][0],
        channel: Object.entries(o.ch).sort((a, b) => b[1] - a[1])[0][0],
        old: Math.round(old), cur: Math.round(yc), fc: Math.round(fc), end: Math.round(end),
        amount: Math.round(old + yc), count: o.n, last: o.last, years: nYears, byYear: yearsObj,
        priority: end >= cfg.priorityA ? 'A' : (end >= cfg.priorityB ? 'B' : 'C'),
        tags: tags.join(', '), action: acts.slice(0, 2).join('. '),
        rough: o.n_cur > 0 && o.n_cur < 3,
      };
    }).sort((a, b) => b.end - a.end);
  };

  NP.calc.insights = (sel, focus, ctx, params) => {
    const total = sum(sel);
    const old = sum(sel.filter((r) => r.year < ctx.cur));
    const veryOld = sum(sel.filter((r) => Number(r.year) <= Number(ctx.cur) - 4));
    const yc = sel.filter((r) => r.year === ctx.cur);
    const recentMonths = [ctx.month - 2, ctx.month - 1, ctx.month].filter((m) => m > 0);
    const recent = sum(yc.filter((r) => recentMonths.includes(Number(r.month.slice(5)))));
    const top20 = focus.map((f) => f.amount).sort((a, b) => b - a).slice(0, 20).reduce((t, v) => t + v, 0);
    const chronic = focus.filter((f) => f.years >= NP.config.chronicYears);
    const insis = sel.filter((r) => r.insis === 'ИНСИС');
    const posted = sel.filter((r) => r.posting === 'Проведен');
    const nochan = sel.filter((r) => r.channel === 'Не указан');
    const fcBase = focus.reduce((t, f) => t + f.fc, 0);
    const end = focus.reduce((t, f) => t + f.end, 0);
    const A = focus.filter((f) => f.priority === 'A');
    return {
      total: Math.round(total), old_share: pct(old, total), very_old: Math.round(veryOld),
      top20_share: pct(top20, total),
      chronic_count: chronic.length, chronic_share: pct(chronic.reduce((t, f) => t + f.amount, 0), total),
      nolist_share: pct(sum(sel.filter((r) => r.list_type === 'Без списка')), total),
      recent_amount: Math.round(recent), recent_share: pct(recent, sum(yc)), recent_months: recentMonths,
      insis_count: insis.length, insis_amount: Math.round(sum(insis)),
      posted_count: posted.length, posted_amount: Math.round(sum(posted)),
      nochan_amount: Math.round(sum(nochan)), nochan_share: pct(sum(nochan), total),
      fc_base: Math.round(fcBase), fc_trend: Math.round(fcBase * (1 + params.trend_pct / 100)),
      end: Math.round(end), end_growth: pct(end - total, total),
      a_count: A.length, a_share: pct(A.reduce((t, f) => t + f.end, 0), end),
      b_count: focus.filter((f) => f.priority === 'B').length,
      c_count: focus.filter((f) => f.priority === 'C').length,
      grow_count: focus.filter((f) => f.tags.includes('Рост')).length,
      new_count: focus.filter((f) => f.tags.includes('Новый')).length,
    };
  };
})();
