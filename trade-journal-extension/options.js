// Options page: default provider, API keys, model names, connection test, backup.
import { DEFAULT_SETTINGS, MODEL_SUGGESTIONS, PROVIDERS } from './lib/constants.js';
import { hydrateIcons } from './lib/icons.js';
import { $, $$, escapeHtml, fa, openJournal, toast } from './lib/ui.js';
import { getSettings, saveSettings } from './lib/settings.js';
import { listModels, AiError } from './lib/ai.js';
import { exportBackup, importWithConfirm } from './lib/backup.js';

const form = $('#settings-form');
const cleanModel = (v) => v.trim().replace(/^models\//, '');

function fillDatalist(provider, models = []) {
  const all = [...new Set([...models, ...MODEL_SUGGESTIONS[provider]])];
  $(`#${provider}-models`).innerHTML = all.map((m) => `<option value="${escapeHtml(m)}">`).join('');
}

function updateStatus() {
  for (const p of Object.keys(PROVIDERS)) {
    const has = Boolean($(`#${p}Key`).value.trim());
    const el = $(`#${p}-status`);
    el.textContent = has ? 'کلید وارد شده' : 'بدون کلید';
    el.className = `status ${has ? 'ok' : 'missing'}`;
  }
}

function setDirty(dirty) {
  $('#save-state').textContent = dirty ? 'تغییرات ذخیره نشده‌اند.' : 'همهٔ تغییرات ذخیره شده‌اند.';
}

function readForm() {
  return {
    provider: form.elements.provider.value === 'grok' ? 'grok' : 'gemini',
    geminiKey: $('#geminiKey').value.trim(),
    geminiModel: cleanModel($('#geminiModel').value) || DEFAULT_SETTINGS.geminiModel,
    grokKey: $('#grokKey').value.trim(),
    grokModel: cleanModel($('#grokModel').value) || DEFAULT_SETTINGS.grokModel,
  };
}

async function load() {
  const s = await getSettings();
  const radio = $(`input[name="provider"][value="${s.provider}"]`, form);
  if (radio) radio.checked = true;
  $('#geminiKey').value = s.geminiKey;
  $('#geminiModel').value = s.geminiModel;
  $('#grokKey').value = s.grokKey;
  $('#grokModel').value = s.grokModel;
  fillDatalist('gemini');
  fillDatalist('grok');
  updateStatus();
  setDirty(false);
}

form.addEventListener('input', () => {
  updateStatus();
  setDirty(true);
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const values = readForm();
  await saveSettings(values);
  $('#geminiModel').value = values.geminiModel;
  $('#grokModel').value = values.grokModel;
  setDirty(false);
  toast('تنظیمات ذخیره شد.', 'success');
});

// Show/hide API keys
$$('[data-toggle]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const input = $(`#${btn.dataset.toggle}`);
    input.type = input.type === 'password' ? 'text' : 'password';
  });
});

// Connection test: lists models with the typed key and checks the chosen model is there.
$$('[data-test]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const provider = btn.dataset.test;
    const box = $(`#${provider}-result`);
    const key = $(`#${provider}Key`).value.trim();
    const model = cleanModel($(`#${provider}Model`).value);
    btn.classList.add('busy');
    btn.disabled = true;
    box.hidden = true;
    try {
      const models = await listModels(provider, key);
      fillDatalist(provider, models);
      const found = models.includes(model);
      box.className = `test-result ${found ? 'ok' : 'warn'}`;
      box.innerHTML = found
        ? `کلید معتبر است و مدل «<span dir="ltr">${escapeHtml(model)}</span>» در دسترس است.`
        : `کلید معتبر است، ولی مدل «<span dir="ltr">${escapeHtml(model || '—')}</span>» در فهرست مدل‌های ${provider === 'grok' ? 'دارای ورودی تصویر ' : ''}این کلید نیست. یکی از مدل‌های زیر را در فیلد «نام مدل» انتخاب کنید.
           <div class="models">${models.slice(0, 20).map(escapeHtml).join(' · ') || '—'}</div>`;
    } catch (err) {
      const e = err instanceof AiError ? err : new AiError(String(err?.message || err));
      box.className = 'test-result error';
      box.innerHTML = `<div>${escapeHtml(e.message)}</div>${e.hint ? `<div class="hint">${escapeHtml(e.hint)}</div>` : ''}`;
    } finally {
      box.hidden = false;
      btn.classList.remove('busy');
      btn.disabled = false;
    }
  });
});

// Backup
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
    if (n) toast(`${fa(n)} معامله وارد شد.`, 'success');
  } catch (err) {
    toast(err.message, 'error');
  }
});

$('#open-journal').addEventListener('click', () => openJournal());

hydrateIcons();
load();
