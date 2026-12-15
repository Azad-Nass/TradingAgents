// Journal page: all trades, filters, stats, repeated mistakes, detail view, backup.
import { RESULTS, DIRECTIONS } from './lib/constants.js';
import { icons, hydrateIcons } from './lib/icons.js';
import { $, escapeHtml, fa, price, formatDateTime, formatRR, formatR, openOptions, toast } from './lib/ui.js';
import { getAllTrades, getTrade, putTrade, deleteTrade, onTradesChanged } from './lib/db.js';
import { computeStats, plannedRR, realizedR } from './lib/stats.js';
import { createTradeForm } from './lib/trade-form.js';
import { extractTradeFromImage } from './lib/ai.js';
import { getSettings } from './lib/settings.js';
import { mountAnalysis, scorePill } from './lib/analysis-view.js';
import { makeThumbnail, tradeImages } from './lib/image.js';
import { exportBackup, importWithConfirm } from './lib/backup.js';

let allTrades = [];
let filtered = [];
let openTradeId = null;
let editForm = null;

const filterEls = {
  symbol: $('#f-symbol'),
  result: $('#f-result'),
  from: $('#f-from'),
  to: $('#f-to'),
};

// ---------- Data & filters ----------

async function load() {
  try {
    allTrades = await getAllTrades();
  } catch (err) {
    toast(`خواندن اطلاعات ناموفق بود: ${err.message}`, 'error');
    allTrades = [];
  }
  renderSymbolOptions();
  applyFilters();
}

function renderSymbolOptions() {
  const current = filterEls.symbol.value;
  const symbols = [...new Set(allTrades.map((t) => t.symbol).filter(Boolean))].sort();
  filterEls.symbol.innerHTML = `<option value="">همهٔ نمادها</option>${symbols
    .map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`)
    .join('')}`;
  filterEls.symbol.value = symbols.includes(current) ? current : '';
}

function applyFilters() {
  const symbol = filterEls.symbol.value;
  const result = filterEls.result.value;
  const from = filterEls.from.value ? new Date(`${filterEls.from.value}T00:00:00`) : null;
  const to = filterEls.to.value ? new Date(`${filterEls.to.value}T23:59:59.999`) : null;
  filtered = allTrades.filter((t) => {
    if (symbol && t.symbol !== symbol) return false;
    if (result && t.result !== result) return false;
    const d = new Date(t.date);
    if (from && d < from) return false;
    if (to && d > to) return false;
    return true;
  });
  const isFiltered = Boolean(symbol || result || from || to);
  $('#f-count').textContent = isFiltered
    ? `${fa(filtered.length)} از ${fa(allTrades.length)} معامله`
    : `${fa(allTrades.length)} معامله`;
  $('#f-reset').hidden = !isFiltered;
  renderStats(computeStats(filtered));
  renderGrid();
}

// ---------- Stats ----------

function tile(label, value, sub = '') {
  return `<div class="tile"><div class="tile-label">${label}</div><div class="tile-value">${value}</div>${sub ? `<div class="tile-sub">${sub}</div>` : ''}</div>`;
}

function renderStats(s) {
  $('#stat-tiles').innerHTML = [
    tile('تعداد معاملات', fa(s.total), `${fa(s.analyzed)} معامله تحلیل شده`),
    tile('نرخ برد', s.winRate === null ? '—' : `${fa(Math.round(s.winRate * 100))}٪`,
      `${fa(s.wins)} برد · ${fa(s.losses)} باخت (سربه‌سر حساب نمی‌شود)`),
    tile('میانگین ریسک به ریوارد', s.avgRR === null ? '—' : `<span dir="ltr">${formatRR(s.avgRR)}</span>`, 'بر اساس حد ضرر و حد سود برنامه‌ریزی‌شده'),
    tile('مجموع نتیجه', s.totalR === null ? '—' : `<span dir="ltr">${formatR(s.totalR)}</span>`, 'بر حسب R (ریسک هر معامله = 1R)'),
  ].join('');

  // Result distribution: thin segmented bar + legend
  const order = ['tp', 'sl', 'be', 'manual'];
  if (!s.total) {
    $('#results-body').innerHTML = '<p class="muted small">هنوز داده‌ای نیست.</p>';
  } else {
    const seg = order
      .filter((k) => s.counts[k])
      .map((k) => `<span class="seg-${k}" style="flex:${s.counts[k]}" title="${RESULTS[k].label}: ${fa(s.counts[k])} (${fa(Math.round((s.counts[k] / s.total) * 100))}٪)"></span>`)
      .join('');
    const legend = order.map((k) => `
      <li><span class="swatch seg-${k}"></span><span>${RESULTS[k].label}</span>
        <span class="count">${fa(s.counts[k])}</span>
        <span class="pct">${fa(Math.round((s.counts[k] / s.total) * 100))}٪</span></li>`).join('');
    $('#results-body').innerHTML = `<div class="segbar" role="img" aria-label="توزیع نتایج">${seg}</div><ul class="legend">${legend}</ul>`;
  }

  // Most repeated mistakes: horizontal bars, share of analysed trades
  $('#mistakes-sub').textContent = s.analyzed ? `از ${fa(s.analyzed)} معاملهٔ تحلیل‌شده` : '';
  if (!s.analyzed) {
    $('#mistakes-body').innerHTML = '<p class="muted small">هنوز معامله‌ای با AI تحلیل نشده است. بعد از تحلیل، اشتباه‌های تکراری اینجا شمرده می‌شوند.</p>';
  } else if (!s.mistakes.length) {
    $('#mistakes-body').innerHTML = `<p class="muted small">در معاملات تحلیل‌شده اشتباه مشخصی ثبت نشده است.</p>`;
  } else {
    const rows = s.mistakes.slice(0, 8).map((m) => {
      const pct = Math.round(m.share * 100);
      return `
        <li class="bar-row">
          <span class="bar-label">${escapeHtml(m.label)}</span>
          <span class="bar-area" title="${escapeHtml(m.label)}: ${fa(m.count)} بار، در ${fa(pct)}٪ معاملات تحلیل‌شده">
            <span class="bar-fill" style="--w:${m.share.toFixed(4)}"></span>
            <span class="bar-value">${fa(m.count)}</span>
          </span>
        </li>`;
    }).join('');
    const clean = s.cleanTrades ? `<p class="clean-note">${fa(s.cleanTrades)} معامله بدون اشتباه مشخص بود (نتیجهٔ طبیعی بازار).</p>` : '';
    $('#mistakes-body').innerHTML = `<ol class="bars">${rows}</ol>${clean}`;
  }
}

// ---------- Grid ----------

function renderGrid() {
  const grid = $('#trade-grid');
  if (!allTrades.length) {
    grid.innerHTML = `<div class="empty">${icons.chart}<div>هنوز معامله‌ای ثبت نشده است.</div>
      <div class="small">کنار چارت TradingView، آیکون افزونه را بزنید و در پنل کناری «معامله جدید» را انتخاب کنید.</div></div>`;
    return;
  }
  if (!filtered.length) {
    grid.innerHTML = `<div class="empty">${icons.chart}<div>معامله‌ای با این فیلترها پیدا نشد.</div></div>`;
    return;
  }
  grid.innerHTML = filtered.map((t) => {
    const imgs = tradeImages(t);
    const thumb = t.thumb || imgs[0];
    const lesson = t.analysis?.lesson;
    return `
      <button type="button" class="trade-card" data-id="${escapeHtml(t.id)}">
        <div class="thumb">${thumb ? `<img src="${escapeHtml(thumb)}" alt="" loading="lazy" decoding="async">` : icons.image}
          ${imgs.length > 1 ? `<span class="img-count" title="${fa(imgs.length)} تصویر">${icons.image}${fa(imgs.length)}</span>` : ''}</div>
        <div class="card-body">
          <div class="card-row">
            <span class="symbol" dir="ltr">${escapeHtml(t.symbol)}</span>
            <span class="badge dir-${t.direction}">${DIRECTIONS[t.direction]?.short || ''}</span>
            ${t.timeframe ? `<span class="badge tf" dir="ltr">${escapeHtml(t.timeframe)}</span>` : ''}
            <span class="spacer"></span>
            <span class="badge res-${t.result}">${RESULTS[t.result]?.short || ''}</span>
          </div>
          <div class="card-meta"><span>${formatDateTime(t.date)}</span>${scorePill(t.analysis?.score, { compact: true })}<span dir="ltr">R:R ${formatRR(plannedRR(t))}</span></div>
          <div class="card-lesson${lesson ? '' : ' none'}">${lesson ? escapeHtml(lesson) : (t.analysis?.text ? 'تحلیل شده' : 'هنوز تحلیل نشده')}</div>
        </div>
      </button>`;
  }).join('');
}

// ---------- Detail ----------

const dialog = $('#detail');

function detailHeader(t, { editing = false } = {}) {
  return `
    <header class="detail-head">
      <span class="symbol" dir="ltr">${escapeHtml(t.symbol)}</span>
      <span class="badge dir-${t.direction}">${DIRECTIONS[t.direction]?.label || ''}</span>
      ${t.timeframe ? `<span class="badge tf" dir="ltr">${escapeHtml(t.timeframe)}</span>` : ''}
      <span class="badge res-${t.result}">${RESULTS[t.result]?.label || ''}</span>
      ${editing ? '<span class="muted small">— ویرایش</span>' : ''}
      <div class="detail-head-actions">
        ${editing ? '' : `
          <button type="button" class="btn btn-sm" data-act="edit">${icons.edit}<span>ویرایش</span></button>
          <button type="button" class="btn btn-sm btn-danger" data-act="delete">${icons.trash}<span>حذف</span></button>`}
        <button type="button" class="icon-btn" data-act="close" title="بستن" aria-label="بستن" autofocus>${icons.close}</button>
      </div>
    </header>`;
}

function renderDetail(t) {
  editForm?.destroy();
  editForm = null;
  const r = realizedR(t);
  const imgs = tradeImages(t);
  const rows = [
    ['قیمت ورود', `<span dir="ltr">${price(t.entry)}</span>`],
    ['حد ضرر', `<span dir="ltr">${price(t.sl)}</span>`],
    ['حد سود', `<span dir="ltr">${price(t.tp)}</span>`],
    ['ریسک به ریوارد', `<span dir="ltr">${formatRR(plannedRR(t))}</span>`],
    ...(t.result === 'manual' ? [['قیمت خروج', `<span dir="ltr">${price(t.exitPrice)}</span>`]] : []),
    ['نتیجه', `<span dir="ltr">${formatR(r)}</span>`],
    ['تاریخ', `<span>${formatDateTime(t.date)}</span>`],
  ];
  dialog.innerHTML = `
    ${detailHeader(t)}
    <div class="detail-content">
      <div class="detail-top">
        <div class="detail-media">${imgs.length
          ? `<img class="detail-main" src="${escapeHtml(imgs[0])}" alt="اسکرین‌شات معامله" data-act="zoom" title="بزرگ‌نمایی">
             ${imgs.length > 1 ? `<div class="detail-thumbs">${imgs.map((src, i) => `
               <button type="button" class="detail-thumb${i === 0 ? ' active' : ''}" data-act="pick" aria-label="تصویر ${fa(i + 1)}">
                 <img src="${escapeHtml(src)}" alt=""><span>${fa(i + 1)}</span></button>`).join('')}</div>` : ''}`
          : `<div class="empty">${icons.image}<div>تصویری ثبت نشده است.</div></div>`}</div>
        <div>
          <dl class="kv">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
          ${t.autoFilled?.length ? `<p class="auto-note">${icons.sparkle}<span>این اعداد با AI از روی تصویر خوانده شده‌اند؛ اگر اشتباه است «ویرایش» را بزنید.</span></p>` : ''}
          <div class="notes">
            <div class="note"><h4>دلیل ورود</h4><p>${t.reason ? escapeHtml(t.reason) : '<span class="muted">—</span>'}</p></div>
            ${t.news ? `<div class="note"><h4>نکتهٔ خبری</h4><p>${escapeHtml(t.news)}</p></div>` : ''}
          </div>
        </div>
      </div>
      <section class="detail-analysis">
        <h3>${icons.sparkle}<span>تحلیل هوش مصنوعی</span></h3>
        <div class="analysis" id="detail-analysis"></div>
      </section>
    </div>`;
  mountAnalysis($('#detail-analysis', dialog), t, { onUpdate: () => load() });
}

function renderEdit(t) {
  dialog.innerHTML = `
    ${detailHeader(t, { editing: true })}
    <div class="detail-content"><div class="edit-wrap" id="edit-host"></div></div>
    <div class="edit-actions">
      <button type="button" class="btn" data-act="cancel-edit">انصراف</button>
      <button type="button" class="btn btn-primary" data-act="save-edit">${icons.check}<span>ذخیرهٔ تغییرات</span></button>
    </div>`;
  editForm = createTradeForm($('#edit-host', dialog), {
    trade: t,
    extract: async (images, known, provider) => extractTradeFromImage(images, provider || (await getSettings()).provider, { known }),
  });
}

async function openDetail(id) {
  const t = await getTrade(id);
  if (!t) {
    toast('این معامله پیدا نشد.', 'error');
    history.replaceState(null, '', location.pathname);
    return;
  }
  openTradeId = id;
  renderDetail(t);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  history.replaceState(null, '', `#trade=${encodeURIComponent(id)}`);
}

async function saveEdit() {
  const { ok, data } = editForm.validate();
  if (!ok) return;
  const old = await getTrade(openTradeId);
  if (!old) return;
  const firstChanged = data.images[0] !== tradeImages(old)[0];
  const updated = {
    ...old,
    ...data,
    thumb: firstChanged ? await makeThumbnail(data.images[0]) : old.thumb || null,
  };
  await putTrade(updated);
  toast('تغییرات ذخیره شد.', 'success');
  renderDetail(updated);
  load();
}

dialog.addEventListener('click', async (e) => {
  if (e.target === dialog) { dialog.close(); return; } // click on backdrop
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const act = btn.dataset.act;
  if (act === 'close') dialog.close();
  if (act === 'pick') {
    $('.detail-main', dialog).src = $('img', btn).src;
    dialog.querySelectorAll('.detail-thumb').forEach((b) => b.classList.toggle('active', b === btn));
  }
  if (act === 'zoom') {
    const box = $('#lightbox');
    $('img', box).src = btn.src;
    box.showModal();
  }
  if (act === 'edit') {
    const t = await getTrade(openTradeId);
    if (t) renderEdit(t);
  }
  if (act === 'cancel-edit') {
    const t = await getTrade(openTradeId);
    if (t) renderDetail(t);
  }
  if (act === 'save-edit') {
    btn.disabled = true;
    try { await saveEdit(); } catch (err) { toast(`ذخیره ناموفق بود: ${err.message}`, 'error'); } finally { btn.disabled = false; }
  }
  if (act === 'delete') {
    if (!confirm('این معامله برای همیشه حذف شود؟')) return;
    await deleteTrade(openTradeId);
    dialog.close();
    toast('معامله حذف شد.', 'success');
    load();
  }
});

dialog.addEventListener('close', () => {
  editForm?.destroy();
  editForm = null;
  openTradeId = null;
  history.replaceState(null, '', location.pathname);
});

$('#lightbox').addEventListener('click', () => $('#lightbox').close());

function openFromHash() {
  const m = location.hash.match(/^#trade=(.+)$/);
  if (m) openDetail(decodeURIComponent(m[1]));
}

// ---------- Backup ----------

$('#export').addEventListener('click', async () => {
  try {
    const n = await exportBackup();
    toast(`فایل پشتیبان با ${fa(n)} معامله ساخته شد.`, 'success');
  } catch (err) {
    toast(`ساخت فایل پشتیبان ناموفق بود: ${err.message}`, 'error');
  }
});

$('#import').addEventListener('click', () => $('#import-file').click());
$('#import-file').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const n = await importWithConfirm(file);
    if (n) {
      toast(`${fa(n)} معامله وارد شد.`, 'success');
      load();
    }
  } catch (err) {
    toast(err.message, 'error');
  }
});

// ---------- Wiring ----------

hydrateIcons();
filterEls.result.innerHTML = `<option value="">همهٔ نتایج</option>${Object.entries(RESULTS)
  .map(([k, r]) => `<option value="${k}">${r.label}</option>`).join('')}`;
for (const el of Object.values(filterEls)) el.addEventListener('change', applyFilters);
$('#f-reset').addEventListener('click', () => {
  for (const el of Object.values(filterEls)) el.value = '';
  applyFilters();
});
$('#settings').addEventListener('click', openOptions);
$('#trade-grid').addEventListener('click', (e) => {
  const card = e.target.closest('[data-id]');
  if (card) openDetail(card.dataset.id);
});
window.addEventListener('hashchange', openFromHash);
onTradesChanged(load);

load().then(openFromHash);
