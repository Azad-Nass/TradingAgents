// Side panel: new trade form, screenshot, save, AI analysis and recent trades.
import { RESULTS, DIRECTIONS } from './lib/constants.js';
import { icons, hydrateIcons } from './lib/icons.js';
import { $, escapeHtml, fa, price, formatDateTime, formatRR, openJournal, openOptions, toast } from './lib/ui.js';
import { extractTradeFromImage } from './lib/ai.js';
import { getAllTrades, putTrade, newTradeId, onTradesChanged } from './lib/db.js';
import { getSettings } from './lib/settings.js';
import { computeStats, plannedRR } from './lib/stats.js';
import { captureCurrentTab, detectChartContext, makeThumbnail, imageFromClipboard, normalizeImage, tradeImages } from './lib/image.js';
import { createTradeForm } from './lib/trade-form.js';
import { mountAnalysis } from './lib/analysis-view.js';

let tradeForm = null;
let analysisView = null;

function show(view) {
  for (const name of ['home', 'form', 'result']) $(`#view-${name}`).hidden = name !== view;
  $('#form-actions').hidden = view !== 'form';
  $('#result-actions').hidden = view !== 'result';
  $('#new-trade-label').textContent = tradeForm ? 'ادامهٔ معاملهٔ نیمه‌کاره' : 'معامله جدید';
  window.scrollTo({ top: 0 });
}

// ---------- Home ----------

async function renderHome() {
  let trades = [];
  try {
    trades = await getAllTrades();
  } catch (err) {
    toast(`خواندن اطلاعات ناموفق بود: ${err.message}`, 'error');
  }
  const s = computeStats(trades);
  $('#mini-stats').innerHTML = [
    ['معاملات', fa(s.total)],
    ['نرخ برد', s.winRate === null ? '—' : `${fa(Math.round(s.winRate * 100))}٪`],
    ['میانگین R:R', s.avgRR === null ? '—' : `<span dir="ltr">${formatRR(s.avgRR)}</span>`],
  ].map(([label, value]) => `<div class="mini-stat"><div class="label">${label}</div><div class="value">${value}</div></div>`).join('');

  const list = $('#recent-list');
  if (!trades.length) {
    list.innerHTML = `<li class="empty">${icons.chart}<div>هنوز معامله‌ای ثبت نشده است.</div></li>`;
    return;
  }
  list.innerHTML = trades.slice(0, 6).map((t) => `
    <li><button type="button" class="recent-item" data-id="${escapeHtml(t.id)}">
      ${t.thumb || tradeImages(t)[0]
        ? `<img class="recent-thumb" src="${escapeHtml(t.thumb || tradeImages(t)[0])}" alt="">`
        : `<span class="recent-thumb placeholder">${icons.image}</span>`}
      <span class="recent-main">
        <span class="recent-top">
          <span class="symbol" dir="ltr">${escapeHtml(t.symbol)}</span>
          <span class="badge dir-${t.direction}">${DIRECTIONS[t.direction]?.short || ''}</span>
          <span class="spacer"></span>
          <span class="badge res-${t.result}">${RESULTS[t.result]?.short || ''}</span>
        </span>
        <span class="recent-sub" style="display:block">${formatDateTime(t.date)}${t.analysis?.lesson ? ` · ${escapeHtml(t.analysis.lesson)}` : ''}</span>
      </span>
    </button></li>`).join('');
}

// ---------- Form ----------

async function captureForForm() {
  try {
    const { dataUrl, onTradingView } = await captureCurrentTab();
    if (onTradingView) {
      toast('اسکرین‌شات چارت گرفته شد.', 'success');
      tradeForm?.prefill(await detectChartContext());
    } else {
      toast('تب فعلی TradingView نیست؛ از همین تب اسکرین‌شات گرفته شد.', 'warn');
    }
    return dataUrl;
  } catch (err) {
    toast(err.message, 'error');
    return null;
  }
}

/** Reads the trade values from the screenshot with the provider chosen in the footer. */
function extractForForm(images, known, provider) {
  if (provider) $('#form-provider').value = provider; // a switch in the error box also applies to the analysis
  return extractTradeFromImage(images, $('#form-provider').value, { known });
}

async function openForm({ fresh = false } = {}) {
  if (fresh && tradeForm) {
    tradeForm.destroy();
    tradeForm = null;
  }
  if (!tradeForm) {
    tradeForm = createTradeForm($('#form-host'), { capture: captureForForm, extract: extractForForm });
    const settings = await getSettings();
    $('#form-provider').value = settings.provider;
    tradeForm.prefill(await detectChartContext());
  }
  show('form');
}

let saving = false;

async function save(analyze) {
  const form = tradeForm;
  if (!form || saving) return;
  saving = true;
  const buttons = [$('#save-only'), $('#save-analyze')];
  buttons.forEach((b) => { b.disabled = true; });
  try {
    // Screenshot attached but numbers empty: read them from the image first.
    if (form.needsAutoFill()) {
      const read = await form.autoFill();
      if (!read.ok || form !== tradeForm) return; // the error box offers retry / other provider
    }
    const { ok, data } = form.validate();
    if (!ok) return;
    const now = new Date().toISOString();
    const trade = { id: newTradeId(), createdAt: now, ...data, thumb: await makeThumbnail(data.images[0]), analysis: null };
    await putTrade(trade);
    tradeForm.destroy();
    tradeForm = null;
    renderHome();
    if (analyze) {
      if (!trade.images.length) toast('بدون اسکرین‌شات، تحلیل فقط بر اساس اعداد و توضیحات انجام می‌شود.', 'warn');
      showResult(trade, $('#form-provider').value);
    } else {
      toast('معامله ذخیره شد.', 'success');
      show('home');
    }
  } catch (err) {
    toast(`ذخیره ناموفق بود: ${err.message}`, 'error');
  } finally {
    saving = false;
    buttons.forEach((b) => { b.disabled = false; });
  }
}

// ---------- Result ----------

let resultTradeId = null;

function renderSummary(t) {
  const rr = plannedRR(t);
  $('#result-summary').innerHTML = `
    <span class="symbol" dir="ltr">${escapeHtml(t.symbol)}</span>
    <span class="badge dir-${t.direction}">${DIRECTIONS[t.direction]?.short || ''}</span>
    ${t.timeframe ? `<span class="badge tf" dir="ltr">${escapeHtml(t.timeframe)}</span>` : ''}
    <span class="badge res-${t.result}">${RESULTS[t.result]?.label || ''}</span>
    <span class="rr" dir="ltr">R:R <b>${formatRR(rr)}</b></span>
    ${t.autoFilled?.length ? `
      <div class="auto-note">${icons.sparkle}<span>از تصویر خوانده شد:
        ورود <b dir="ltr">${price(t.entry)}</b> · حد ضرر <b dir="ltr">${price(t.sl)}</b> · حد سود <b dir="ltr">${price(t.tp)}</b>.
        اگر اشتباه است، در ژورنال ویرایش کنید.</span></div>` : ''}`;
}

function showResult(trade, provider) {
  analysisView?.abort();
  resultTradeId = trade.id;
  renderSummary(trade);
  analysisView = mountAnalysis($('#result-analysis'), trade, { onUpdate: renderHome });
  show('result');
  if (provider) analysisView.run(provider);
}

// ---------- Wiring ----------

hydrateIcons();

$('#open-journal').addEventListener('click', () => openJournal());
$('#see-all').addEventListener('click', () => openJournal());
$('#open-options').addEventListener('click', openOptions);
$('#new-trade').addEventListener('click', () => openForm());
$('#form-back').addEventListener('click', () => show('home'));
$('#form-clear').addEventListener('click', () => openForm({ fresh: true }));
$('#save-only').addEventListener('click', () => save(false));
$('#save-analyze').addEventListener('click', () => save(true));
$('#result-back').addEventListener('click', () => show('home'));
$('#result-new').addEventListener('click', () => openForm({ fresh: true }));
$('#result-journal').addEventListener('click', () => openJournal(resultTradeId || ''));

// Pasting an image on the home screen starts a new trade with that image.
document.addEventListener('paste', async (e) => {
  if ($('#view-home').hidden) return;
  const file = imageFromClipboard(e);
  if (!file) return;
  e.preventDefault();
  await openForm();
  try {
    if (tradeForm.addImage(await normalizeImage(file))) toast('تصویر چسبانده شد.', 'success');
  } catch (err) {
    toast(err.message, 'error');
  }
});

$('#recent-list').addEventListener('click', (e) => {
  const item = e.target.closest('[data-id]');
  if (item) openJournal(item.dataset.id);
});

onTradesChanged(renderHome);
renderHome();
show('home');
