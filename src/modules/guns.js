/* =====================================================================
   وحدة إدارة البنادق — GN
   البيانات: localStorage gun_g (البنادق) / gun_o (عمليات التسليم والاستلام) / gun_s (الإعدادات)
   الصور: IndexedDB fsdb_gun_atts — تدخل النسخة الاحتياطية عبر BACKUP_HOOKS
   الوحدة مستقلة تماماً: لا تقرأ ولا تكتب بيانات أي وحدة أخرى.
   ===================================================================== */
const GN = (function(){
'use strict';
const K_G = 'gun_g', K_O = 'gun_o', K_S = 'gun_s';

/* ---------- الثوابت ---------- */
const TYPES = { kalash:'بندقية كلاشنكوف', pistol:'مسدس' };
const TYPE_KEYS = Object.keys(TYPES);
// حالة العهدة: التسليم يحوّلها «مسلّمة» والاستلام يرجّعها «في المخزن»
const STATUS = {
  store: { label:'في المخزن',      pill:'ok'   },
  issued:{ label:'مسلّمة لحاملها', pill:'info' },
  out:   { label:'خارج الخدمة',    pill:'high' }
};
const STATUS_KEYS = Object.keys(STATUS);
const KIND = { issue:'تسليم', receive:'استلام' };

/* ---------- الحالة ---------- */
let guns = [], ops = [], settings = { lastBy:'' };
let view = 'dash', flashId = null;
let gf = { q:'', type:'', status:'', archived:false };            // فلاتر جدول البنادق
let of = { q:'', kind:'', gun:'', from:'', to:'' };                // فلاتر سجل العمليات
let lastRep = null;

/* ---------- أدوات ---------- */
const $id = id => document.getElementById('gn-' + id);
const notify  = (...a) => window.App ? App.notify(...a) : console.log(a);
const confirmD = o => window.App ? App.confirm(o) : Promise.resolve(window.confirm(o.title));
const vib = ms => window.App && App.vibrate(ms);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = v => Number(Math.round((Number(v) || 0) * 100) / 100).toLocaleString('ar-EG', { maximumFractionDigits:2 });
const pad = n => String(n).padStart(2, '0');
function localISO(d){ return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
const todayISO = () => localISO(new Date());
// وقت العملية بالتوقيت المحلي (بدون UTC حتى لا ينزاح اليوم)
function nowLocal(){ const d = new Date(); return `${localISO(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function fmtDate(iso){ if (!iso) return '—'; return new Intl.DateTimeFormat('ar-EG', { year:'numeric', month:'2-digit', day:'2-digit' }).format(new Date(iso.slice(0, 10) + 'T00:00:00')); }
function fmtDT(s){ if (!s) return '—'; const d = new Date(s.length <= 16 ? s + ':00' : s); return isNaN(d) ? s : new Intl.DateTimeFormat('ar-EG', { year:'numeric', month:'2-digit', day:'2-digit', hour:'numeric', minute:'2-digit' }).format(d); }
const newId = p => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
// أرقام عربية (٠١٢٣) ← إنجليزية، وتجاهل المسافات والشرطات في مقارنة رقم البندقية
const toEn = s => String(s ?? '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
const normNo = s => toEn(s).replace(/[\s\-_.\/]/g, '').toLowerCase();
const intVal = v => { const t = toEn(v).replace(/[,٬\s]/g, ''); if (!/^\d+$/.test(t)) return null; return parseInt(t, 10); };
function markInvalid(el, title, msg){
  if (!el) return;
  el.classList.remove('invalid'); void el.offsetWidth; el.classList.add('invalid'); el.focus();
  const off = () => el.classList.remove('invalid');
  el.addEventListener('input', off, { once:true }); el.addEventListener('change', off, { once:true });
  if (title) notify({ type:'error', title, msg, log:false });
}
const gIco = size => ico('guns', size);
// رقم البندقية يُعرض من اليسار لليمين حتى لا تنقلب الشرطات في RTL
const ltr = t => t ? `<bdi dir="ltr">${esc(t)}</bdi>` : '—';
const nextNo = list => list.reduce((m, r) => Math.max(m, +r.no || 0), 0) + 1;
const opCode = n => 'OP-' + String(n).padStart(4, '0');

/* ---------- الحفظ والتحميل ---------- */
function save(){
  try {
    localStorage.setItem(K_G, JSON.stringify(guns));
    localStorage.setItem(K_O, JSON.stringify(ops));
    localStorage.setItem(K_S, JSON.stringify(settings));
  } catch(e){
    notify({ type:'error', title:'تعذّر الحفظ على الجهاز', msg: e.name === 'QuotaExceededError' ? 'مساحة التخزين في المتصفح ممتلئة. نزّل نسخة احتياطية وافرغ مساحة.' : 'السبب: ' + e.message, page:'guns', duration:0 });
    return false;
  }
  window.App && App.refresh();
  return true;
}
function load(){
  const read = (k, def) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v ?? def; } catch(e){ return def; } };
  guns = read(K_G, []); ops = read(K_O, []); settings = Object.assign({ lastBy:'' }, read(K_S, {}));
  if (!Array.isArray(guns)) guns = [];
  if (!Array.isArray(ops)) ops = [];
  guns.forEach(g => { g.log = g.log || []; });
}

/* ---------- الصور (IndexedDB) ---------- */
const ATT_DB = 'fsdb_gun_atts', ATT_STORE = 'atts';
const urlCache = new Map();
function attOpen(){
  return new Promise((res, rej) => {
    const q = indexedDB.open(ATT_DB, 1);
    q.onupgradeneeded = () => { if (!q.result.objectStoreNames.contains(ATT_STORE)) q.result.createObjectStore(ATT_STORE); };
    q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
  });
}
function attTx(mode, fn){
  return attOpen().then(db => new Promise((res, rej) => {
    const tx = db.transaction(ATT_STORE, mode), req = fn(tx.objectStore(ATT_STORE));
    tx.oncomplete = () => res(req && 'result' in req ? req.result : undefined);
    tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error);
  }));
}
const attPut = (key, blob) => attTx('readwrite', st => st.put(blob, key));
const attGet = key => attTx('readonly', st => st.get(key));
const attDel = key => attTx('readwrite', st => st.delete(key));
const attKey = () => 'ga_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
function b64ToBlob(dataUrl){
  const head = String(dataUrl).slice(0, 60), mime = (head.match(/^data:([^;,]+)/) || [, 'application/octet-stream'])[1];
  const bin = atob(String(dataUrl).slice(String(dataUrl).indexOf(',') + 1));
  const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new Blob([u], { type:mime });
}
function blobToDataUrl(blob){ return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); }); }
async function attUrl(key){
  if (!key) return '';
  if (urlCache.has(key)) return urlCache.get(key);
  let blob = null; try { blob = await attGet(key); } catch(e){}
  if (!blob) return '';
  const u = URL.createObjectURL(blob); urlCache.set(key, u); return u;
}
async function storePhoto(file){
  let blob = file;
  if (window.App && App.compressImage){ try { blob = b64ToBlob(await App.compressImage(file, 1600, 0.78)); } catch(e){ blob = file; } }
  const key = attKey();
  await attPut(key, blob);
  return { key, name:file.name || 'صورة', type:blob.type || file.type, size:blob.size };
}
function hydrateImages(root){
  (root || document).querySelectorAll('img[data-att]').forEach(async img => {
    const u = await attUrl(img.dataset.att);
    if (u) img.src = u; else img.closest('.gn-photo')?.classList.add('none');
  });
}
// النسخة الاحتياطية: الصور نفسها تُضمَّن وتُعاد عند الاستعادة
async function backupCollect(){
  const atts = {};
  for (const g of guns) if (g.photo && !atts[g.photo.key]){ try { const b = await attGet(g.photo.key); if (b) atts[g.photo.key] = await blobToDataUrl(b); } catch(e){} }
  return Object.keys(atts).length ? { atts } : null;
}
async function backupApply(obj){
  if (!obj || !obj.atts) return;
  for (const [k, d] of Object.entries(obj.atts)){ try { await attPut(k, b64ToBlob(d)); } catch(e){} }
}

/* ---------- المنطق ---------- */
const gById = id => guns.find(g => g.id === id);
const activeGuns = () => guns.filter(g => !g.archived);
const statusPill = s => { const m = STATUS[s] || STATUS.store; return `<span class="pill ${m.pill}">${m.label}</span>`; };
const typeLabel = t => TYPES[t] || t || '—';
function numberTaken(no, exceptId){ const n = normNo(no); return n && guns.find(g => g.id !== exceptId && normNo(g.number) === n); }
function logEvent(g, text, by){ g.log.push({ at:new Date().toISOString(), text, by: by || settings.lastBy || '' }); }
function gunMatches(g, f){
  if (!!g.archived !== !!f.archived) return false;
  if (f.type && g.type !== f.type) return false;
  if (f.status && g.status !== f.status) return false;
  if (f.q){
    const t = toEn(f.q).toLowerCase().trim(), n = normNo(f.q);
    if (!((n && normNo(g.number).includes(n)) || [g.holder, g.holderTitle, g.country].some(x => toEn(x).toLowerCase().includes(t)) || typeLabel(g.type).includes(f.q.trim()))) return false;
  }
  return true;
}
// العمليات مرتبة من الأحدث للأقدم
const byAtDesc = (a, b) => (b.at || '').localeCompare(a.at || '') || (b.no || 0) - (a.no || 0);
const gunOps = id => ops.filter(o => o.gunId === id).sort(byAtDesc);
function opMatches(o, f){
  if (f.kind && o.kind !== f.kind) return false;
  if (f.gun && o.gunId !== f.gun) return false;
  const day = (o.at || '').slice(0, 10);
  if (f.from && day < f.from) return false;
  if (f.to && day > f.to) return false;
  if (f.q){
    const t = toEn(f.q).toLowerCase().trim(), n = normNo(f.q);
    if (!((n && normNo(o.gSnap?.number).includes(n)) || [o.from, o.to, o.notes, o.by, o.code].some(x => toEn(x).toLowerCase().includes(t)))) return false;
  }
  return true;
}
function counts(){
  const act = activeGuns(), c = { total:act.length, rounds:act.reduce((s, g) => s + (+g.rounds || 0), 0) };
  TYPE_KEYS.forEach(k => c[k] = act.filter(g => g.type === k).length);
  STATUS_KEYS.forEach(k => c['s_' + k] = act.filter(g => g.status === k).length);
  return c;
}

/* ---------- الواجهة ---------- */
const VIEWS = [['dash', 'لوحة الإحصائيات', 'chart'], ['list', 'البنادق', 'guns'], ['ops', 'سجل التسليم والاستلام', 'outbox'], ['rep', 'التقارير', 'checklist']];
function buildUI(){
  const root = document.getElementById('page-guns');
  root.removeAttribute('data-placeholder');
  root.innerHTML = `
  <div class="mk-head" style="--tint:var(--accent-soft)">
    <div class="tile">${gIco()}</div>
    <div class="grow"><h2>إدارة البنادق</h2><p>سجلات البنادق وحاملوها وعدد الطلقات، وسجل التسليم والاستلام لكل عهدة</p></div>
    <div class="mk-tools">
      <button class="btn btn-primary" onclick="GN.openGunForm()">بندقية جديدة</button>
      <button class="btn" onclick="GN.openOpForm(null,'issue')">تسليم</button>
      <button class="btn" onclick="GN.openOpForm(null,'receive')">استلام</button>
    </div>
  </div>
  <div class="mk-tabs" role="tablist">${VIEWS.map(([v, l, i]) => `<button class="mk-tab${v === 'dash' ? ' active' : ''}" id="gn-tab-${v}" role="tab" onclick="GN.showView('${v}')">${v === 'list' ? gIco(24) : ico(i)}${l}</button>`).join('')}</div>

  <section class="mk-view active" id="gn-view-dash">
    <div class="mk-kpis gn-kpis" id="gn-kpis"></div>
    <div class="mk-card mk-pad mk-section" id="gn-dash-recent"></div>
  </section>

  <section class="mk-view" id="gn-view-list">
    <div class="mk-toolbar gn-toolbar">
      <input class="mk-inp" type="search" id="gn-q" placeholder="ابحث برقم البندقية أو اسم الحامل أو النوع…" oninput="GN.applyFilter()">
      <select class="mk-inp" id="gn-f-type" onchange="GN.applyFilter()"><option value="">كل الأنواع</option>${TYPE_KEYS.map(k => `<option value="${k}">${TYPES[k]}</option>`).join('')}</select>
      <select class="mk-inp" id="gn-f-status" onchange="GN.applyFilter()"><option value="">كل حالات العهدة</option>${STATUS_KEYS.map(k => `<option value="${k}">${STATUS[k].label}</option>`).join('')}</select>
      <label class="gn-check"><input type="checkbox" id="gn-f-arch" onchange="GN.applyFilter()"> المؤرشفة</label>
    </div>
    <div class="mk-card mk-table-card">
      <div class="mk-table-head"><h3>البنادق <span class="pill info num" id="gn-count">0</span></h3>
        <div class="row"><button class="btn btn-sm" onclick="GN.showAll()">عرض الكل</button><button class="btn btn-sm" onclick="GN.printList()">طباعة النتائج</button><button class="btn btn-sm btn-primary" onclick="GN.openGunForm()">بندقية جديدة</button></div></div>
      <div class="mk-scroll"><table class="mk-table gn-table"><thead><tr><th>رقم البندقية</th><th>اسم الحامل</th><th>النوع</th><th>عدد الطلقات</th><th>الصورة</th><th>حالة السجل</th><th></th></tr></thead><tbody id="gn-body"></tbody></table></div>
    </div>
  </section>

  <section class="mk-view" id="gn-view-ops">
    <div class="mk-toolbar gn-toolbar">
      <input class="mk-inp" type="search" id="gn-oq" placeholder="ابحث برقم البندقية أو اسم المسلِّم أو المستلم أو الملاحظات…" oninput="GN.applyOpFilter()">
      <select class="mk-inp" id="gn-of-kind" onchange="GN.applyOpFilter()"><option value="">كل العمليات</option><option value="issue">تسليم</option><option value="receive">استلام</option></select>
      <select class="mk-inp" id="gn-of-gun" onchange="GN.applyOpFilter()"></select>
      <input class="mk-inp" type="date" id="gn-of-from" title="من تاريخ" onchange="GN.applyOpFilter()">
      <input class="mk-inp" type="date" id="gn-of-to" title="إلى تاريخ" onchange="GN.applyOpFilter()">
    </div>
    <div class="mk-card mk-table-card">
      <div class="mk-table-head"><h3>سجل التسليم والاستلام <span class="pill info num" id="gn-ocount">0</span></h3>
        <div class="row"><button class="btn btn-sm" onclick="GN.printOps()">طباعة السجل</button><button class="btn btn-sm btn-primary" onclick="GN.openOpForm(null,'issue')">تسليم</button><button class="btn btn-sm btn-primary" onclick="GN.openOpForm(null,'receive')">استلام</button></div></div>
      <div class="mk-scroll"><table class="mk-table gn-table"><thead><tr><th>العملية</th><th>رقم البندقية</th><th>النوع</th><th>التسليم من</th><th>الاستلام بواسطة</th><th>التاريخ والوقت</th><th>الطلقات</th><th>ملاحظات</th><th>سجّلها</th></tr></thead><tbody id="gn-obody"></tbody></table></div>
    </div>
  </section>

  <section class="mk-view" id="gn-view-rep">
    <div class="mk-card mk-pad mk-section">
      <div class="mk-grid gn-rep-form">
        <div class="mk-field"><label for="gn-rp-kind">التقرير</label><select class="mk-inp" id="gn-rp-kind" onchange="GN.syncRepForm()">
          <option value="list">جدول البنادق</option><option value="ops">السجل التاريخي للعمليات</option><option value="gun">حركة بندقية محددة</option></select></div>
        <div class="mk-field"><label for="gn-rp-q">بحث</label><input class="mk-inp" id="gn-rp-q" type="search" placeholder="رقم أو اسم…"></div>
        <div class="mk-field"><label for="gn-rp-type">النوع</label><select class="mk-inp" id="gn-rp-type"><option value="">كل الأنواع</option>${TYPE_KEYS.map(k => `<option value="${k}">${TYPES[k]}</option>`).join('')}</select></div>
        <div class="mk-field"><label for="gn-rp-status">حالة العهدة</label><select class="mk-inp" id="gn-rp-status"><option value="">كل الحالات</option>${STATUS_KEYS.map(k => `<option value="${k}">${STATUS[k].label}</option>`).join('')}</select></div>
        <div class="mk-field"><label for="gn-rp-kindop">نوع العملية</label><select class="mk-inp" id="gn-rp-kindop"><option value="">الكل</option><option value="issue">تسليم</option><option value="receive">استلام</option></select></div>
        <div class="mk-field"><label for="gn-rp-gun" id="gn-rp-gun-l">البندقية</label><select class="mk-inp" id="gn-rp-gun"></select></div>
        <div class="mk-field"><label for="gn-rp-from">من تاريخ</label><input class="mk-inp" type="date" id="gn-rp-from"></div>
        <div class="mk-field"><label for="gn-rp-to">إلى تاريخ</label><input class="mk-inp" type="date" id="gn-rp-to"></div>
      </div>
      <div class="mk-btns"><button class="btn btn-primary" onclick="GN.runReport()">عرض التقرير</button><label class="gn-check"><input type="checkbox" id="gn-rp-arch"> تشمل المؤرشفة</label></div>
    </div>
    <div id="gn-rp-out"><div class="mk-card mk-pad"><div class="gn-empty">${ico('checklist', 52)}<b>اختر التقرير واضغط «عرض التقرير»</b><p>ابحث وفلتر قبل الطباعة. كل تقرير محسوب من السجلات المحفوظة، ويُطبع أو يُحفظ PDF أو يُصدَّر Excel.</p></div></div></div>
  </section>`;
}
function showView(v, silent){
  view = v;
  VIEWS.forEach(([k]) => { const t = $id('tab-' + k); t.classList.toggle('active', k === v); t.setAttribute('aria-selected', k === v); });
  VIEWS.forEach(([k]) => $id('view-' + k).classList.toggle('active', k === v));
  render();
  if (silent !== true) vib(8);
}
function render(){
  if (view === 'dash') renderDash();
  else if (view === 'list') renderList();
  else if (view === 'ops') renderOps();
  else if (view === 'rep') renderRepView();
}
const titleOptions = () => [...new Set([...guns.map(g => g.holderTitle), ...ops.map(o => o.toTitle)].filter(Boolean))].map(x => `<option value="${esc(x)}">`).join('');
const gunOptions = (sel, all) => guns.filter(g => all || !g.archived || g.id === sel).slice().sort((a, b) => normNo(a.number).localeCompare(normNo(b.number), 'en', { numeric:true }))
  .map(g => `<option value="${g.id}"${g.id === sel ? ' selected' : ''}>${esc(g.number)} — ${esc(typeLabel(g.type))}${g.holder ? ' — ' + esc(g.holder) : ''}${g.archived ? ' (مؤرشفة)' : ''}</option>`).join('');
const emptyState = (title, msg, btn) => `<div class="gn-empty">${gIco(56)}<b>${title}</b><p>${msg}</p>${btn || ''}</div>`;

/* ---------- لوحة الإحصائيات ---------- */
function renderDash(){
  const c = counts();
  const card = (label, val, cls, onclick) => `<button class="mk-card mk-kpi ${cls}" onclick="${onclick}"><small>${label}</small><b class="num">${num(val)}</b></button>`;
  $id('kpis').innerHTML =
    card('إجمالي السجلات', c.total, 'info', "GN.filterList({})") +
    TYPE_KEYS.map(k => card(TYPES[k], c[k], '', `GN.filterList({type:'${k}'})`)).join('') +
    card('إجمالي الطلقات المسجلة', c.rounds, 'good', "GN.filterList({})") +
    STATUS_KEYS.map(k => card(STATUS[k].label, c['s_' + k], k === 'out' ? 'bad' : k === 'issued' ? 'warn' : 'good', `GN.filterList({status:'${k}'})`)).join('');
  const recent = ops.slice().sort(byAtDesc).slice(0, 6);
  $id('dash-recent').innerHTML = `<div class="mk-title"><span>آخر عمليات التسليم والاستلام</span><button class="btn btn-sm" onclick="GN.showView('ops')">السجل كاملاً</button></div>` +
    (recent.length ? `<div class="gn-mini">${recent.map(o => `<div class="gn-mini-row"><span class="pill ${o.kind === 'issue' ? 'info' : 'ok'}">${KIND[o.kind]}</span><b class="num">${ltr(o.gSnap?.number)}</b><span>${esc(o.kind === 'issue' ? o.to : o.from) || '—'}</span><span class="muted num">${fmtDT(o.at)}</span></div>`).join('')}</div>`
      : guns.length ? '<p class="muted">لا توجد عمليات بعد. سجّل أول تسليم من زر «تسليم».</p>'
      : emptyState('لا توجد بنادق مسجّلة بعد', 'ابدأ بإضافة أول بندقية، ثم سجّل تسليمها واستلامها.', '<button class="btn btn-primary" onclick="GN.openGunForm()">إضافة بندقية</button>'));
}
function filterList(f){
  showView('list', true);
  gf = Object.assign({ q:'', type:'', status:'', archived:false }, f);
  $id('q').value = gf.q; $id('f-type').value = gf.type; $id('f-status').value = gf.status; $id('f-arch').checked = gf.archived;
  renderList();
}
function showAll(){ filterList({}); vib(6); }

/* ---------- جدول البنادق ---------- */
function applyFilter(){
  gf = { q:$id('q').value.trim(), type:$id('f-type').value, status:$id('f-status').value, archived:$id('f-arch').checked };
  renderList();
}
const filteredGuns = f => guns.filter(g => gunMatches(g, f)).sort((a, b) => normNo(a.number).localeCompare(normNo(b.number), 'en', { numeric:true }));
function renderList(){
  const list = filteredGuns(gf);
  $id('count').textContent = num(list.length);
  const body = $id('body');
  if (!list.length){
    body.innerHTML = `<tr><td colspan="7" class="mk-empty">${guns.length ? 'لا توجد نتائج مطابقة للبحث أو الفلتر.' : 'لا توجد بنادق مسجّلة بعد. اضغط «بندقية جديدة».'}</td></tr>`;
    return;
  }
  body.innerHTML = list.map(g => `<tr class="${g.id === flashId ? 'row-new' : ''}${g.archived ? ' gn-arch' : ''}" onclick="GN.openDetails('${g.id}')">
    <td class="num"><b>${ltr(g.number)}</b></td><td>${esc(g.holder) || '<span class="muted">—</span>'}${g.holder && g.holderTitle ? `<small class="gn-sub">${esc(g.holderTitle)}</small>` : ''}</td><td>${esc(typeLabel(g.type))}${g.country ? `<small class="gn-sub">${esc(g.country)}</small>` : ''}</td><td class="num">${num(g.rounds)}</td>
    <td><span class="gn-photo sm${g.photo ? '' : ' none'}">${g.photo ? `<img data-att="${esc(g.photo.key)}" alt="صورة البندقية ${esc(g.number)}">` : ''}${gIco(22)}</span></td>
    <td>${g.archived ? '<span class="pill">مؤرشفة</span>' : statusPill(g.status)}</td>
    <td><div class="acts" onclick="event.stopPropagation()">
      ${g.archived ? '' : g.status === 'issued' ? `<button class="ib" title="استلام" aria-label="استلام" onclick="GN.openOpForm('${g.id}','receive')">📥</button>` : g.status === 'store' ? `<button class="ib" title="تسليم" aria-label="تسليم" onclick="GN.openOpForm('${g.id}','issue')">📤</button>` : ''}
      <button class="ib" title="تعديل" aria-label="تعديل" onclick="GN.openGunForm('${g.id}')">✏️</button>
      <button class="ib" title="التفاصيل وسجل الحركة" aria-label="التفاصيل" onclick="GN.openDetails('${g.id}')">📄</button></div></td></tr>`).join('');
  flashId = null;
  hydrateImages(body);
}

/* ---------- نموذج البندقية (إضافة / تعديل) ---------- */
function openGunForm(id){
  vib(10);
  const ex = id ? gById(id) : null;
  const f = (k, d = '') => esc(ex ? (ex[k] ?? d) : d);
  const html = `
    <div class="mk-form-head">${gIco(40)}<div><h3>${ex ? 'تعديل بيانات البندقية' : 'بندقية جديدة'}</h3><p>${ex ? 'كل تعديل يُحفظ في سجل البندقية، وعمليات التسليم السابقة لا تتغيّر.' : 'رقم البندقية لا يتكرر.'}</p></div></div>
    <div class="gn-form-photo">
      <div class="gn-photo big${ex && ex.photo ? '' : ' none'}" id="gn-f-photo-box">${ex && ex.photo ? `<img data-att="${esc(ex.photo.key)}" alt="">` : ''}${gIco(48)}</div>
      <div class="gn-photo-btns">
        <label class="btn btn-sm">${ex && ex.photo ? 'تغيير الصورة' : 'صورة البندقية'}<input type="file" accept="image/*" hidden id="gn-f-photo"></label>
        <button type="button" class="btn btn-sm btn-ghost" id="gn-f-photo-rm"${ex && ex.photo ? '' : ' hidden'}>إزالة الصورة</button>
      </div>
    </div>
    <div class="mk-grid">
      <div class="mk-field"><label for="gn-f-number">رقم البندقية <i>*</i></label><input class="mk-inp num" id="gn-f-number" placeholder="مثال: AK-12345" value="${f('number')}"></div>
      <div class="mk-field"><label for="gn-f-type">نوع البندقية <i>*</i></label><select class="mk-inp" id="gn-f-type">${TYPE_KEYS.map(k => `<option value="${k}"${(ex ? ex.type : 'kalash') === k ? ' selected' : ''}>${TYPES[k]}</option>`).join('')}</select></div>
      <div class="mk-field"><label for="gn-f-holder">اسم حامل البندقية</label><input class="mk-inp" id="gn-f-holder" list="gn-holder-dl" placeholder="فارغ = في المخزن" value="${f('holder')}"><datalist id="gn-holder-dl">${[...new Set([...guns.map(g => g.holder), ...ops.map(o => o.to), ...ops.map(o => o.from)].filter(Boolean))].map(x => `<option value="${esc(x)}">`).join('')}</datalist></div>
      <div class="mk-field"><label for="gn-f-htitle">المسمى الوظيفي لحامل البندقية</label><input class="mk-inp" id="gn-f-htitle" list="gn-title-dl" placeholder="مثال: حارس، رقيب، ضابط مناوب" value="${f('holderTitle')}"><datalist id="gn-title-dl">${titleOptions()}</datalist></div>
      <div class="mk-field"><label for="gn-f-country">بلد صنع البندقية</label><input class="mk-inp" id="gn-f-country" list="gn-country-dl" placeholder="مثال: روسيا" value="${f('country')}"><datalist id="gn-country-dl">${[...new Set(['روسيا', 'الصين', 'بلغاريا', 'رومانيا', 'مصر', 'النمسا', 'ألمانيا', 'الولايات المتحدة', ...guns.map(g => g.country)].filter(Boolean))].map(x => `<option value="${esc(x)}">`).join('')}</datalist></div>
      <div class="mk-field"><label for="gn-f-rounds">عدد الطلقات المسجلة</label><input class="mk-inp num" id="gn-f-rounds" inputmode="numeric" placeholder="0" value="${ex ? (ex.rounds ?? 0) : ''}"></div>
      <div class="mk-field"><label for="gn-f-status">حالة السجل</label><select class="mk-inp" id="gn-f-status">${STATUS_KEYS.map(k => `<option value="${k}"${(ex ? ex.status : 'store') === k ? ' selected' : ''}>${STATUS[k].label}</option>`).join('')}</select></div>
      <div class="mk-field"><label for="gn-f-by">اسم المستخدم</label><input class="mk-inp" id="gn-f-by" placeholder="اسمك" value="${esc(settings.lastBy)}"></div>
    </div>
    <div class="mk-field" style="margin-top:12px"><label for="gn-f-notes">ملاحظات</label><input class="mk-inp" id="gn-f-notes" placeholder="اختياري" value="${f('notes')}"></div>
    <div class="actions"><button class="btn btn-primary" data-save data-autofocus>${ex ? 'حفظ التعديل' : 'إضافة البندقية'}</button><button class="btn" data-cancel>إلغاء</button></div>`;
  const sheet = App.sheet(html, { cls:'wide' });
  const ov = sheet.ov, q = s => ov.querySelector(s);
  hydrateImages(ov);
  // اختيار حامل بدون تغيير الحالة يدوياً ← «مسلّمة»، ومسحه ← «في المخزن»
  q('#gn-f-holder').addEventListener('input', () => { const h = q('#gn-f-holder').value.trim(), st = q('#gn-f-status'); if (st.value !== 'out') st.value = h ? 'issued' : 'store'; });
  let photo = ex ? ex.photo || null : null, photoChanged = false;
  q('#gn-f-photo').addEventListener('change', async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    if (!/^image\//.test(file.type)) return notify({ type:'error', title:'الملف ليس صورة', msg:'اختر صورة بصيغة JPG أو PNG.', log:false });
    try {
      photo = await storePhoto(file); photoChanged = true;
      const box = q('#gn-f-photo-box'); box.classList.remove('none');
      box.innerHTML = `<img alt="" src="${await attUrl(photo.key)}">${gIco(48)}`;
      q('#gn-f-photo-rm').hidden = false;
    } catch(err){ notify({ type:'error', title:'تعذّر حفظ الصورة', msg:'السبب: ' + (err.message || err) + '. أعد المحاولة بصورة أصغر.', log:false }); }
  });
  q('#gn-f-photo-rm').onclick = () => { photo = null; photoChanged = true; const box = q('#gn-f-photo-box'); box.classList.add('none'); box.innerHTML = gIco(48); q('#gn-f-photo-rm').hidden = true; };
  q('[data-cancel]').onclick = () => sheet.close();
  q('[data-save]').onclick = () => {
    const val = s => q(s).value.trim();
    const number = toEn(val('#gn-f-number')), type = q('#gn-f-type').value, holder = val('#gn-f-holder'), status = q('#gn-f-status').value;
    if (!number) return markInvalid(q('#gn-f-number'), 'رقم البندقية مطلوب', 'اكتب الرقم المحفور على البندقية.');
    const dup = numberTaken(number, ex && ex.id);
    if (dup) return markInvalid(q('#gn-f-number'), 'رقم البندقية مسجّل مسبقاً', `الرقم ${number} مسجّل لـ${typeLabel(dup.type)}${dup.holder ? ' بعهدة ' + dup.holder : ''}${dup.archived ? ' (مؤرشفة)' : ''}.`);
    const roundsRaw = val('#gn-f-rounds'), rounds = roundsRaw ? intVal(roundsRaw) : 0;
    if (rounds == null || rounds < 0) return markInvalid(q('#gn-f-rounds'), 'عدد الطلقات غير صحيح', 'اكتب رقماً صحيحاً موجباً أو ٠.');
    if (status === 'issued' && !holder) return markInvalid(q('#gn-f-holder'), 'اسم الحامل مطلوب', 'البندقية «مسلّمة» لازم يكون لها حامل. أو غيّر الحالة إلى «في المخزن».');
    const by = val('#gn-f-by'); if (by) settings.lastBy = by;
    const data = { number, type, country:val('#gn-f-country'), holder: status === 'store' ? '' : holder, holderTitle: status === 'store' ? '' : val('#gn-f-htitle'), rounds, status, notes:val('#gn-f-notes') };
    const now = new Date().toISOString();
    if (ex){
      const L = { number:'الرقم', type:'النوع', country:'بلد الصنع', holder:'الحامل', holderTitle:'المسمى الوظيفي', rounds:'الطلقات', status:'الحالة', notes:'الملاحظات' };
      const show = (k, v) => k === 'type' ? typeLabel(v) : k === 'status' ? STATUS[v]?.label : v;
      const changes = Object.keys(L).filter(k => String(ex[k] ?? '') !== String(data[k] ?? '')).map(k => k === 'notes' ? L[k] : `${L[k]}: ${show(k, ex[k]) || '—'} ← ${show(k, data[k]) || '—'}`);
      if (photoChanged){ if (ex.photo && (!photo || photo.key !== ex.photo.key)) attDel(ex.photo.key).catch(() => {}); ex.photo = photo; changes.push('الصورة'); }
      Object.assign(ex, data, { updatedAt:now });
      if (changes.length) logEvent(ex, 'تعديل البيانات: ' + changes.join('، '), by);
      flashId = ex.id;
      save(); sheet.close(); render();
      notify({ type:'success', title:'تم حفظ بيانات البندقية', msg:`${number}${changes.length ? ' — التغييرات مسجّلة في سجل البندقية.' : ''}`, page:'guns' });
    } else {
      const g = { id:newId('gun'), no:nextNo(guns), ...data, photo, archived:false, log:[], createdAt:now, updatedAt:now, by };
      logEvent(g, `إضافة البندقية — ${typeLabel(type)}، ${num(rounds)} طلقة${g.holder ? '، بعهدة ' + g.holder : ''}`, by);
      guns.push(g); flashId = g.id;
      // مضافة ومسلّمة لحاملها ← عملية تسليم تلقائية حتى يطابق السجل حالة البندقية
      if (g.status === 'issued'){
        const no = nextNo(ops);
        ops.push({ id:newId('op'), no, code:opCode(no), gunId:g.id, gSnap:{ number:g.number, type:g.type }, kind:'issue', from: by || 'المخزن', to:g.holder, toTitle:g.holderTitle || '',
          at:nowLocal(), rounds, prevRounds:rounds, notes:'تسليم عند إضافة البندقية', by, auto:true, statusBefore:'store', holderBefore:'', statusAfter:'issued', holderAfter:g.holder, createdAt:now });
        logEvent(g, `تسليم ${opCode(no)} تلقائي عند الإضافة ← ${g.holder}`, by);
      }
      save(); sheet.close();
      if (view !== 'list') showView('list', true); else render();
      notify({ type:'success', title:`تمت إضافة البندقية ${number}`, msg:`${typeLabel(type)} — ${STATUS[status].label}${g.status === 'issued' ? '. سُجّل تسليمها لـ' + g.holder + ' في سجل التسليم والاستلام' : ''}.`, page:'guns', duration:7000,
        action: status === 'store' ? { label:'تسليمها لحامل', fn:() => openOpForm(g.id, 'issue') } : { label:'عرض التفاصيل', fn:() => openDetails(g.id) } });
    }
  };
}

/* ---------- عملية تسليم / استلام ---------- */
// تسليم: من المخزن (أو من الحامل الحالي) إلى حامل جديد ← «مسلّمة»
// استلام: من الحامل إلى المخزن ← «في المخزن». عدد الطلقات في العملية يصير عدد البندقية.
function openOpForm(gunId, kind){
  vib(10);
  if (!activeGuns().length) return notify({ type:'warning', title:'لا توجد بنادق مسجّلة', msg:'أضف البندقية أولاً ثم سجّل تسليمها.', action:{ label:'بندقية جديدة', fn:() => openGunForm() } });
  kind = kind === 'receive' ? 'receive' : 'issue';
  const eligible = g => !g.archived && (kind === 'issue' ? g.status !== 'out' : g.status === 'issued');
  const g0 = gunId ? gById(gunId) : null;
  const opts = guns.filter(eligible).sort((a, b) => normNo(a.number).localeCompare(normNo(b.number), 'en', { numeric:true }))
    .map(g => `<option value="${g.id}"${g0 && g.id === g0.id ? ' selected' : ''}>${esc(g.number)} — ${esc(typeLabel(g.type))}${g.holder ? ' — بعهدة ' + esc(g.holder) : ' — في المخزن'}</option>`).join('');
  if (!opts) return notify({ type:'warning', title: kind === 'issue' ? 'لا توجد بندقية متاحة للتسليم' : 'لا توجد بندقية مسلّمة لاستلامها', msg: kind === 'issue' ? 'كل البنادق خارج الخدمة أو مؤرشفة.' : 'كل البنادق في المخزن حالياً.', log:false });
  const html = `
    <div class="mk-form-head">${gIco(40)}<div><h3>تسجيل ${KIND[kind]}</h3><p>${kind === 'issue' ? 'تسليم البندقية لحاملها — تصير «مسلّمة لحاملها».' : 'استلام البندقية من حاملها — ترجع «في المخزن».'} العملية تبقى في السجل ولا تُحذف.</p></div></div>
    <div class="mk-grid">
      <div class="mk-field wide2"><label for="gn-o-gun">البندقية <i>*</i></label><select class="mk-inp" id="gn-o-gun">${g0 && eligible(g0) ? '' : '<option value="">— اختر البندقية —</option>'}${opts}</select></div>
      <div class="mk-field"><label for="gn-o-from">التسليم من (الشخص المسلِّم) <i>*</i></label><input class="mk-inp" id="gn-o-from" list="gn-names-dl"></div>
      <div class="mk-field"><label for="gn-o-to">الاستلام بواسطة (الشخص المستلم) <i>*</i></label><input class="mk-inp" id="gn-o-to" list="gn-names-dl"><datalist id="gn-names-dl">${[...new Set([...guns.map(g => g.holder), ...ops.map(o => o.to), ...ops.map(o => o.from), settings.lastBy].filter(Boolean))].map(x => `<option value="${esc(x)}">`).join('')}</datalist></div>
      <div class="mk-field" id="gn-o-title-f"${kind === 'issue' ? '' : ' hidden'}><label for="gn-o-title">المسمى الوظيفي للمستلم</label><input class="mk-inp" id="gn-o-title" list="gn-otitle-dl" placeholder="مثال: حارس"><datalist id="gn-otitle-dl">${titleOptions()}</datalist></div>
      <div class="mk-field"><label for="gn-o-at">تاريخ ووقت العملية <i>*</i></label><input class="mk-inp" type="datetime-local" id="gn-o-at" value="${nowLocal()}"></div>
      <div class="mk-field"><label for="gn-o-rounds">عدد الطلقات <i>*</i></label><input class="mk-inp num" id="gn-o-rounds" inputmode="numeric"></div>
      <div class="mk-field"><label for="gn-o-by">اسم المستخدم المسجِّل</label><input class="mk-inp" id="gn-o-by" value="${esc(settings.lastBy)}"></div>
    </div>
    <div class="gn-hint" id="gn-o-hint"></div>
    <div class="mk-field" style="margin-top:12px"><label for="gn-o-notes">ملاحظات إدارية</label><textarea class="mk-inp" id="gn-o-notes" placeholder="اختياري"></textarea></div>
    <div class="actions"><button class="btn btn-primary" data-save>تسجيل ${KIND[kind]}</button><button class="btn" data-cancel>إلغاء</button></div>`;
  const sheet = App.sheet(html, { cls:'wide' });
  const ov = sheet.ov, q = s => ov.querySelector(s);
  // تعبئة تلقائية حسب البندقية: الطلقات الحالية، والمسلِّم/المستلم المتوقع
  const fill = () => {
    const g = gById(q('#gn-o-gun').value);
    q('#gn-o-rounds').value = g ? (g.rounds ?? 0) : '';
    if (kind === 'issue'){ q('#gn-o-from').value = g && g.status === 'issued' ? g.holder : settings.lastBy; q('#gn-o-to').value = ''; }
    else { q('#gn-o-from').value = g ? g.holder : ''; q('#gn-o-to').value = settings.lastBy; }
    hint();
  };
  const hint = () => {
    const g = gById(q('#gn-o-gun').value), r = intVal(q('#gn-o-rounds').value), h = q('#gn-o-hint');
    if (!g){ h.hidden = true; return; }
    const diff = r != null && r !== (+g.rounds || 0) ? ` — الطلقات: ${num(g.rounds)} ← <b>${num(r)}</b>` : ` — الطلقات: ${num(g.rounds)}`;
    h.innerHTML = `${typeLabel(g.type)} · الحالة الآن: ${STATUS[g.status].label}${g.holder ? ' بعهدة ' + esc(g.holder) : ''}${diff}` + (kind === 'issue' && g.status === 'issued' ? '<br><b>البندقية مسلّمة حالياً</b> — التسليم ينقل العهدة مباشرة للمستلم الجديد.' : '');
    h.hidden = false;
  };
  q('#gn-o-gun').addEventListener('change', fill);
  q('#gn-o-rounds').addEventListener('input', hint);
  fill();
  setTimeout(() => (q('#gn-o-gun').value ? q(kind === 'issue' ? '#gn-o-to' : '#gn-o-rounds') : q('#gn-o-gun')).focus(), 80);
  q('[data-cancel]').onclick = () => sheet.close();
  q('[data-save]').onclick = () => {
    const val = s => q(s).value.trim();
    const g = gById(q('#gn-o-gun').value), from = val('#gn-o-from'), to = val('#gn-o-to'), at = q('#gn-o-at').value;
    if (!g) return markInvalid(q('#gn-o-gun'), 'اختر البندقية', 'كل عملية لازم ترتبط ببندقية.');
    if (!from) return markInvalid(q('#gn-o-from'), 'اسم المسلِّم مطلوب', 'اكتب اسم الشخص الذي سلّم البندقية.');
    if (!to) return markInvalid(q('#gn-o-to'), 'اسم المستلم مطلوب', 'اكتب اسم الشخص الذي استلم البندقية.');
    if (kind === 'issue' && g.status === 'issued' && to === g.holder) return markInvalid(q('#gn-o-to'), 'المستلم هو الحامل الحالي', `البندقية أصلاً بعهدة ${g.holder}.`);
    if (!at) return markInvalid(q('#gn-o-at'), 'تاريخ ووقت العملية مطلوب', '');
    if (at.slice(0, 10) > todayISO()) return markInvalid(q('#gn-o-at'), 'التاريخ في المستقبل', 'سجّل العملية بعد حدوثها.');
    const rounds = intVal(val('#gn-o-rounds'));
    if (rounds == null || rounds < 0) return markInvalid(q('#gn-o-rounds'), 'عدد الطلقات غير صحيح', 'اكتب العدد الفعلي وقت العملية (رقم صحيح، ويمكن ٠).');
    const by = val('#gn-o-by'); if (by) settings.lastBy = by;
    const now = new Date().toISOString();
    const before = { status:g.status, holder:g.holder || '', rounds:+g.rounds || 0 };
    const toTitle = kind === 'issue' ? val('#gn-o-title') : '';
    const op = { id:newId('op'), no:nextNo(ops), code:opCode(nextNo(ops)), gunId:g.id, gSnap:{ number:g.number, type:g.type }, kind, from, to, toTitle, at, rounds, prevRounds:before.rounds,
      notes:val('#gn-o-notes'), by, statusBefore:before.status, holderBefore:before.holder, createdAt:now };
    g.status = kind === 'issue' ? 'issued' : 'store';
    g.holder = kind === 'issue' ? to : '';
    g.holderTitle = toTitle;
    g.rounds = rounds; g.updatedAt = now;
    op.statusAfter = g.status; op.holderAfter = g.holder;
    ops.push(op);
    logEvent(g, `${KIND[kind]} ${op.code}: ${from} ← ${to}، ${num(rounds)} طلقة${rounds !== before.rounds ? ` (كانت ${num(before.rounds)})` : ''}`, by);
    flashId = op.id;
    save(); sheet.close(); render();
    notify({ type:'success', title:`تم تسجيل ${KIND[kind]} البندقية ${g.number}`, page:'guns', duration:8000,
      msg:`${kind === 'issue' ? 'صارت بعهدة ' + to : 'رجعت إلى المخزن'} — ${num(rounds)} طلقة. العملية ${op.code} محفوظة في السجل.`,
      action:{ label:'طباعة سند العملية', fn:() => printOp(op.id) } });
  };
}

/* ---------- سجل العمليات ---------- */
function applyOpFilter(){
  of = { q:$id('oq').value.trim(), kind:$id('of-kind').value, gun:$id('of-gun').value, from:$id('of-from').value, to:$id('of-to').value };
  renderOps();
}
function filterOps(f){
  showView('ops', true);
  of = Object.assign({ q:'', kind:'', gun:'', from:'', to:'' }, f);
  renderOps();
  $id('oq').value = of.q; $id('of-kind').value = of.kind; $id('of-gun').value = of.gun; $id('of-from').value = of.from; $id('of-to').value = of.to;
}
const opRoundsCell = o => o.prevRounds != null && o.prevRounds !== o.rounds ? `${num(o.prevRounds)} ← <b>${num(o.rounds)}</b>` : `<b>${num(o.rounds)}</b>`;
function opRows(list){
  return list.map(o => { const gone = !gById(o.gunId);
    return `<tr class="${o.id === flashId ? 'row-new' : ''}" onclick="GN.openOp('${o.id}')">
    <td><span class="pill ${o.kind === 'issue' ? 'info' : 'ok'}">${KIND[o.kind]}</span><small class="gn-sub num">${ltr(o.code)}</small></td>
    <td class="num"><b>${ltr(o.gSnap?.number)}</b>${gone ? '<small class="gn-sub">محذوفة</small>' : ''}</td><td>${esc(typeLabel(o.gSnap?.type))}</td>
    <td>${esc(o.from)}</td><td>${esc(o.to)}${o.toTitle ? `<small class="gn-sub">${esc(o.toTitle)}</small>` : ''}</td><td class="num">${fmtDT(o.at)}</td><td class="num">${opRoundsCell(o)}</td>
    <td class="gn-notes-cell">${esc(o.notes) || '<span class="muted">—</span>'}</td><td>${esc(o.by) || '—'}</td></tr>`; }).join('');
}
function renderOps(){
  const sel = $id('of-gun'), cur = sel.value || of.gun;
  sel.innerHTML = '<option value="">كل البنادق</option>' + gunOptions(cur, true); sel.value = cur;
  const list = ops.filter(o => opMatches(o, of)).sort(byAtDesc);
  $id('ocount').textContent = num(list.length);
  $id('obody').innerHTML = list.length ? opRows(list) : `<tr><td colspan="9" class="mk-empty">${ops.length ? 'لا توجد عمليات مطابقة.' : 'لا توجد عمليات تسليم أو استلام بعد.'}</td></tr>`;
  flashId = null;
}
function openOp(id){
  const o = ops.find(x => x.id === id); if (!o) return;
  const g = gById(o.gunId);
  const sheet = App.sheet(`<div class="mk-form-head">${gIco(40)}<div><h3>${KIND[o.kind]} ${esc(o.code)}</h3><p>البندقية ${ltr(o.gSnap?.number)} — ${esc(typeLabel(o.gSnap?.type))}${g ? '' : ' (محذوفة من السجلات)'}</p></div></div>
    <div class="gn-detail">
      <div><small>التسليم من</small><b>${esc(o.from)}</b></div><div><small>الاستلام بواسطة</small><b>${esc(o.to)}${o.toTitle ? ` <span class="muted">(${esc(o.toTitle)})</span>` : ''}</b></div>
      <div><small>التاريخ والوقت</small><b class="num">${fmtDT(o.at)}</b></div><div><small>عدد الطلقات</small><b class="num">${opRoundsCell(o)}</b></div>
      <div><small>الحالة قبل ← بعد</small><b>${STATUS[o.statusBefore]?.label || '—'} ← ${STATUS[o.statusAfter]?.label || '—'}</b></div><div><small>سجّلها</small><b>${esc(o.by) || '—'}</b></div>
    </div>${o.notes ? `<div class="gn-notes"><small>ملاحظات إدارية</small><p>${esc(o.notes)}</p></div>` : ''}
    <div class="actions"><button class="btn btn-primary" data-print>طباعة سند العملية</button>${g ? '<button class="btn" data-gun>حركة البندقية</button>' : ''}<button class="btn btn-ghost" data-close>إغلاق</button></div>`);
  const q = s => sheet.ov.querySelector(s);
  q('[data-close]').onclick = () => sheet.close();
  q('[data-print]').onclick = () => printOp(o.id);
  if (q('[data-gun]')) q('[data-gun]').onclick = () => { sheet.close(); openDetails(g.id); };
}

/* ---------- تفاصيل البندقية وتاريخ حركتها ---------- */
function openDetails(id){
  const g = gById(id); if (!g) return;
  vib(8);
  const list = gunOps(g.id);
  const sheet = App.sheet(`
    <div class="gn-det-head">
      <div class="gn-photo big${g.photo ? '' : ' none'}">${g.photo ? `<img data-att="${esc(g.photo.key)}" alt="">` : ''}${gIco(56)}</div>
      <div class="grow"><h3 class="num">${ltr(g.number)}</h3><p>${esc(typeLabel(g.type))}</p><div class="gn-badges">${g.archived ? '<span class="pill">مؤرشفة</span>' : statusPill(g.status)}</div></div>
    </div>
    <div class="gn-detail">
      <div><small>اسم الحامل</small><b>${esc(g.holder) || '— (في المخزن)'}</b></div><div><small>المسمى الوظيفي</small><b>${esc(g.holderTitle) || '—'}</b></div>
      <div><small>بلد الصنع</small><b>${esc(g.country) || '—'}</b></div><div><small>عدد الطلقات المسجلة</small><b class="num">${num(g.rounds)}</b></div>
      <div><small>عدد العمليات</small><b class="num">${num(list.length)}</b></div><div><small>آخر عملية</small><b class="num">${list[0] ? KIND[list[0].kind] + ' — ' + fmtDT(list[0].at) : '—'}</b></div>
      <div><small>تاريخ الإضافة</small><b class="num">${fmtDate((g.createdAt || '').slice(0, 10))}</b></div><div><small>أضافها</small><b>${esc(g.by) || '—'}</b></div>
    </div>${g.notes ? `<div class="gn-notes"><small>ملاحظات</small><p>${esc(g.notes)}</p></div>` : ''}
    <div class="mk-title" style="margin-top:14px"><span>تاريخ حركة البندقية</span><span class="pill info num">${num(list.length)}</span></div>
    ${list.length ? `<div class="mk-scroll"><table class="mk-table gn-table"><thead><tr><th>العملية</th><th>من</th><th>إلى</th><th>التاريخ والوقت</th><th>الطلقات</th><th>ملاحظات</th></tr></thead><tbody>
      ${list.map(o => `<tr><td><span class="pill ${o.kind === 'issue' ? 'info' : 'ok'}">${KIND[o.kind]}</span></td><td>${esc(o.from)}</td><td>${esc(o.to)}</td><td class="num">${fmtDT(o.at)}</td><td class="num">${opRoundsCell(o)}</td><td>${esc(o.notes) || '—'}</td></tr>`).join('')}</tbody></table></div>`
      : '<p class="muted">لا توجد عمليات تسليم أو استلام لهذه البندقية بعد.</p>'}
    ${g.log.length ? `<details class="gn-log"><summary>سجل التعديلات (${num(g.log.length)})</summary><ol>${g.log.slice().reverse().map(l => `<li><span class="num">${fmtDT(l.at)}</span> — ${esc(l.text)}${l.by ? ` <small>(${esc(l.by)})</small>` : ''}</li>`).join('')}</ol></details>` : ''}
    <div class="actions gn-actions">
      ${g.archived ? '' : g.status === 'issued' ? '<button class="btn btn-primary" data-op="receive">استلام</button>' : g.status === 'store' ? '<button class="btn btn-primary" data-op="issue">تسليم</button>' : ''}
      <button class="btn" data-edit>تعديل</button><button class="btn" data-print>طباعة</button>
      <button class="btn" data-arch>${g.archived ? 'استعادة من الأرشيف' : 'أرشفة'}</button>
      <button class="btn btn-danger" data-del>حذف</button><button class="btn btn-ghost" data-close>إغلاق</button></div>`, { cls:'wide' });
  const q = s => sheet.ov.querySelector(s);
  hydrateImages(sheet.ov);
  q('[data-close]').onclick = () => sheet.close();
  q('[data-edit]').onclick = () => { sheet.close(); openGunForm(g.id); };
  q('[data-print]').onclick = () => printGun(g.id);
  q('[data-arch]').onclick = () => { sheet.close(); toggleArchive(g.id); };
  q('[data-del]').onclick = () => { sheet.close(); deleteGun(g.id); };
  const opBtn = q('[data-op]'); if (opBtn) opBtn.onclick = () => { sheet.close(); openOpForm(g.id, opBtn.dataset.op); };
}

/* ---------- الأرشفة والحذف (العمليات السابقة لا تُحذف أبداً) ---------- */
async function toggleArchive(id){
  const g = gById(id); if (!g) return;
  if (!g.archived){
    const ok = await confirmD({ title:`أرشفة البندقية ${g.number}؟`, msg:'تختفي من الجدول والإحصائيات، ويبقى سجلها وعملياتها محفوظة وتظهر في التقارير. تقدر ترجعها في أي وقت.', okText:'أرشفة', cancelText:'رجوع', danger:true });
    if (!ok) return;
  }
  const was = g.archived;
  g.archived = !was; g.updatedAt = new Date().toISOString();
  logEvent(g, g.archived ? 'أرشفة البندقية' : 'استعادة البندقية من الأرشيف');
  save(); render();
  notify({ type:'success', title: g.archived ? 'تمت أرشفة البندقية' : 'تمت استعادة البندقية', msg:g.number, page:'guns', duration:8000,
    action:{ label:'تراجع', fn:() => { g.archived = was; logEvent(g, 'تراجع'); save(); render(); notify({ type:'info', title:'تم التراجع', log:false }); } } });
}
// الحذف النهائي يزيل البندقية وكل عملياتها من السجل حتى لا يبقى أثر يسبب لبساً (للإخفاء المؤقت: «أرشفة»)
async function deleteGun(id){
  const g = gById(id); if (!g) return;
  const mine = ops.filter(o => o.gunId === g.id), n = mine.length;
  const ok = await confirmD({ title:`حذف البندقية ${g.number} نهائياً؟`, danger:true, okText:'حذف نهائي', cancelText:'رجوع',
    msg: `تُحذف البندقية${n ? ` ومعها ${num(n)} عملية تسليم واستلام من السجل` : ''} ولا تظهر بعدها في أي جدول أو تقرير. إذا بدك تخفيها فقط استعمل «أرشفة». تقدر تتراجع مباشرة بعد الحذف.` });
  if (!ok) return;
  const idx = guns.indexOf(g), prevOps = ops.slice();
  guns.splice(idx, 1);
  ops = ops.filter(o => o.gunId !== g.id);
  if (g.photo) urlCache.delete(g.photo.key);
  save(); render();
  notify({ type:'success', title:'تم حذف البندقية نهائياً', msg:`${g.number}${n ? ` — وحُذفت عملياتها (${num(n)}) من السجل.` : ''}`, page:'guns', duration:9000,
    action:{ label:'تراجع', fn:() => { guns.splice(idx, 0, g); ops = prevOps; save(); render(); notify({ type:'info', title:'تمت استعادة البندقية وعملياتها', log:false }); } } });
}

/* ---------- التقارير ---------- */
function syncRepForm(){
  const k = $id('rp-kind').value, show = (id, on) => { $id(id).closest('.mk-field').hidden = !on; };
  show('rp-type', k === 'list'); show('rp-status', k === 'list');
  show('rp-kindop', k !== 'list'); show('rp-from', k !== 'list'); show('rp-to', k !== 'list');
  show('rp-gun', k !== 'list'); show('rp-q', k !== 'gun');
  $id('rp-arch').closest('.gn-check').hidden = k !== 'list';
  $id('rp-gun-l').innerHTML = k === 'gun' ? 'البندقية <i>*</i>' : 'البندقية';
}
function renderRepView(){
  const sel = $id('rp-gun'), cur = sel.value;
  sel.innerHTML = '<option value="">كل البنادق</option>' + gunOptions(cur, true); sel.value = cur;
  syncRepForm();
}
const T = { no:{ h:'رقم البندقية', t:'ltr' } };
function buildReport(kind, f){
  const per = f.from || f.to ? `الفترة: ${f.from ? fmtDate(f.from) : 'البداية'} ← ${f.to ? fmtDate(f.to) : 'اليوم'}` : 'كل الفترات';
  const opCols = [{ h:'العملية', t:'text' }, { h:'رقم العملية', t:'ltr' }, T.no, { h:'نوع البندقية', t:'text' }, { h:'التسليم من', t:'text' }, { h:'الاستلام بواسطة', t:'text' }, { h:'المسمى الوظيفي للمستلم', t:'text' }, { h:'التاريخ والوقت', t:'dt' }, { h:'الطلقات', t:'num' }, { h:'ملاحظات إدارية', t:'text' }, { h:'سجّلها', t:'text' }];
  const opRow = o => [KIND[o.kind], o.code, o.gSnap?.number, typeLabel(o.gSnap?.type), o.from, o.to, o.toTitle || '', o.at, o.rounds, o.notes || '', o.by || ''];
  if (kind === 'list'){
    const list = filteredGuns({ q:f.q, type:f.type, status:f.status, archived:false }).concat(f.archived ? filteredGuns({ q:f.q, type:f.type, status:f.status, archived:true }) : []);
    const sub = [f.q ? `بحث: «${f.q}»` : '', f.type ? TYPES[f.type] : '', f.status ? STATUS[f.status].label : ''].filter(Boolean).join(' · ') || 'كل البنادق';
    return { title:'تقرير جدول البنادق', sub, kpis:[['عدد السجلات', list.length, 'num'], ...TYPE_KEYS.map(k => [TYPES[k], list.filter(g => g.type === k).length, 'num']), ['إجمالي الطلقات', list.reduce((s, g) => s + (+g.rounds || 0), 0), 'num'], ...STATUS_KEYS.map(k => [STATUS[k].label, list.filter(g => g.status === k).length, 'num'])],
      sections:[{ title:'البنادق', cols:[T.no, { h:'اسم الحامل', t:'text' }, { h:'المسمى الوظيفي', t:'text' }, { h:'النوع', t:'text' }, { h:'بلد الصنع', t:'text' }, { h:'عدد الطلقات', t:'num' }, { h:'حالة السجل', t:'text' }, { h:'آخر عملية', t:'dt' }],
        rows:list.map(g => { const l = gunOps(g.id)[0]; return [g.number, g.holder || '', g.holderTitle || '', typeLabel(g.type), g.country || '', +g.rounds || 0, STATUS[g.status]?.label + (g.archived ? ' (مؤرشفة)' : ''), l ? l.at : '']; }),
        foot:['الإجمالي', '', '', '', '', list.reduce((s, g) => s + (+g.rounds || 0), 0), '', ''] }] };
  }
  if (kind === 'ops'){
    const list = ops.filter(o => opMatches(o, { q:f.q, kind:f.kind, gun:f.gun, from:f.from, to:f.to })).sort(byAtDesc);
    return { title:'السجل التاريخي لعمليات التسليم والاستلام', sub:per + (f.q ? ` · بحث: «${f.q}»` : ''), kpis:[['عدد العمليات', list.length, 'num'], ['تسليم', list.filter(o => o.kind === 'issue').length, 'num'], ['استلام', list.filter(o => o.kind === 'receive').length, 'num']],
      sections:[{ title:'العمليات', cols:opCols, rows:list.map(opRow) }] };
  }
  if (kind === 'gun'){
    const g = gById(f.gun); if (!g) return { error:'اختر البندقية أولاً.' };
    const list = ops.filter(o => opMatches(o, { kind:f.kind, gun:g.id, from:f.from, to:f.to })).sort(byAtDesc);
    return { title:`حركة البندقية ${g.number}`, sub:per, kpis:[['عدد العمليات', list.length, 'num'], ['الطلقات الحالية', +g.rounds || 0, 'num']],
      sections:[
        { title:'بيانات البندقية', cols:[{ h:'البند', t:'text' }, { h:'القيمة', t:'text' }], rows:[['رقم البندقية', g.number], ['النوع', typeLabel(g.type)], ['بلد الصنع', g.country || '—'], ['اسم الحامل', g.holder || 'في المخزن'], ['المسمى الوظيفي', g.holderTitle || '—'], ['حالة السجل', STATUS[g.status]?.label + (g.archived ? ' (مؤرشفة)' : '')], ['عدد الطلقات المسجلة', String(+g.rounds || 0)]] },
        { title:'تاريخ الحركة', cols:opCols, rows:list.map(opRow) }] };
  }
  return { error:'تقرير غير معروف' };
}
function fmtCell(v, t){
  if (v === '' || v == null) return '—';
  if (t === 'num') return num(v);
  if (t === 'dt') return fmtDT(v);
  if (t === 'ltr') return ltr(String(v));
  return esc(v);
}
function reportHTML(rep, print){
  const kpis = `<div class="${print ? 'kpis' : 'mk-kpis'}">${rep.kpis.map(([l, v, t]) => print ? `<div class="kpi"><div class="kv">${fmtCell(v, t)}</div><div class="kl">${esc(l)}</div></div>` : `<div class="mk-card mk-kpi"><small>${esc(l)}</small><b class="num">${fmtCell(v, t)}</b></div>`).join('')}</div>`;
  const secs = rep.sections.map(s => {
    const row = (cells, cls) => `<tr${cls ? ` class="${cls}"` : ''}>${cells.map((c, i) => `<td${s.cols[i] && s.cols[i].t === 'num' ? ' class="num"' : ''}>${cls && typeof c === 'string' ? esc(c) : fmtCell(c, s.cols[i] && s.cols[i].t)}</td>`).join('')}</tr>`;
    const body = s.rows.length ? s.rows.map(r => row(r)).join('') : `<tr><td colspan="${s.cols.length}" style="text-align:center">لا توجد بيانات</td></tr>`;
    return `${print ? `<h2>${esc(s.title)}</h2>` : `<div class="mk-title" style="margin-top:14px"><span>${esc(s.title)}</span><span class="pill info num">${num(s.rows.length)}</span></div>`}
      ${print ? '' : '<div class="mk-card mk-table-card"><div class="mk-scroll">'}<table class="${print ? '' : 'mk-table gn-table gn-rep-table'}"><thead><tr>${s.cols.map(c => `<th>${esc(c.h)}</th>`).join('')}</tr></thead><tbody>${body}${s.foot && s.rows.length ? row(s.foot, 'tot') : ''}</tbody></table>${print ? '' : '</div></div>'}`;
  }).join('');
  return kpis + secs;
}
function readRep(){
  return { kind:$id('rp-kind').value, q:$id('rp-q').value.trim(), type:$id('rp-type').value, status:$id('rp-status').value, kind2:$id('rp-kindop').value,
    gun:$id('rp-gun').value, from:$id('rp-from').value, to:$id('rp-to').value, archived:$id('rp-arch').checked };
}
function runReport(){
  const f = readRep();
  if (f.kind === 'gun' && !f.gun) return markInvalid($id('rp-gun'), 'اختر البندقية', 'تقرير الحركة يحتاج بندقية محددة.');
  if (f.from && f.to && f.from > f.to) return markInvalid($id('rp-to'), 'الفترة غير صحيحة', '«إلى» لازم يكون بعد «من».');
  const rep = buildReport(f.kind, { ...f, kind:f.kind2 });
  if (rep.error) return notify({ type:'error', title:'تعذّر إنشاء التقرير', msg:rep.error, log:false });
  lastRep = rep;
  $id('rp-out').innerHTML = `<div class="gn-rep-head"><div><h3>${esc(rep.title)}</h3><p class="muted">${esc(rep.sub)} — أُنشئ ${fmtDT(nowLocal())}</p></div>
    <div class="row"><button class="btn btn-sm" onclick="GN.exportReportExcel()">Excel</button><button class="btn btn-sm btn-primary" onclick="GN.printCurrentReport()">طباعة / PDF</button></div></div>${reportHTML(rep, false)}`;
  vib(8);
}
function printRep(rep){
  const body = `<h1>${esc(rep.title)}</h1><div class="sub">${esc(rep.sub)} — تاريخ الإنشاء ${fmtDT(nowLocal())}</div>${reportHTML(rep, true)}
    <div class="sig"><div class="s">أمين المخزن${settings.lastBy ? ': ' + esc(settings.lastBy) : ''}</div><div class="s">المسؤول المباشر</div><div class="s">اعتماد المدير</div></div>`;
  if (openPrintWindow(rep.title, body)) notify({ type:'info', title:'تم تجهيز التقرير للطباعة', msg:'اختر «حفظ بصيغة PDF» من نافذة الطباعة لو بدك ملف.', log:false });
}
function printCurrentReport(){ if (!lastRep) runReport(); if (lastRep) printRep(lastRep); }
// طباعة ما يظهر في الجدول/السجل الآن (بعد البحث والفلترة)
function printList(){ printRep(buildReport('list', { ...gf, archived:gf.archived })); }
function printOps(){ printRep(buildReport('ops', of)); }
function printGun(id){ printRep(buildReport('gun', { gun:id })); }
function exportReportExcel(){
  if (!lastRep) runReport(); if (!lastRep) return;
  if (typeof XLSX === 'undefined') return notify({ type:'error', title:'مكتبة Excel غير محمّلة', msg:'أعد تحميل التطبيق ثم حاول مجدداً.' });
  try {
    const wb = XLSX.utils.book_new();
    const sum = [[lastRep.title], [lastRep.sub], ['تاريخ الإنشاء', fmtDT(nowLocal())], [], ['البند', 'القيمة'], ...lastRep.kpis.map(([l, v]) => [l, v])];
    const ws0 = XLSX.utils.aoa_to_sheet(sum); ws0['!cols'] = [{ wch:28 }, { wch:22 }];
    XLSX.utils.book_append_sheet(wb, ws0, 'الملخص');
    const used = new Set(['الملخص']);
    lastRep.sections.forEach(s => {
      const aoa = [s.cols.map(c => c.h), ...s.rows.map(r => r.map((c, i) => s.cols[i] && s.cols[i].t === 'dt' && c ? String(c).replace('T', ' ') : c))];
      if (s.foot && s.rows.length) aoa.push(s.foot);
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws['!cols'] = s.cols.map(c => ({ wch: c.t === 'text' ? 24 : 16 }));
      let name = s.title.slice(0, 28), i = 2; while (used.has(name)) name = s.title.slice(0, 25) + ' ' + i++;
      used.add(name); XLSX.utils.book_append_sheet(wb, ws, name);
    });
    const fname = `${lastRep.title.replace(/[\\/:*?"<>|—]/g, '').trim().replace(/\s+/g, '_')}_${todayISO()}.xlsx`;
    const buf = XLSX.write(wb, { bookType:'xlsx', type:'array' });
    const url = URL.createObjectURL(new Blob([buf], { type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a'); a.href = url; a.download = fname; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    notify({ type:'success', title:'تم تصدير التقرير إلى Excel', msg:`${fname} — تجده في مجلد التنزيلات.`, page:'guns' });
  } catch(e){ notify({ type:'error', title:'تعذّر تصدير Excel', msg:'السبب: ' + e.message }); }
}

/* ---------- الطباعة ---------- */
function openPrintWindow(title, body){
  const w = window.open('', '_blank');
  if (!w){ notify({ type:'error', title:'المتصفح منع نافذة الطباعة', msg:'اسمح بالنوافذ المنبثقة لهذا الموقع ثم أعد المحاولة.' }); return false; }
  w.document.write(`<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><title>${esc(title)}</title>
  <style>body{font-family:'Segoe UI',Tahoma,Arial,sans-serif;direction:rtl;padding:24px;color:#111}
  h1{text-align:center;font-size:1.25rem;margin:8px 0 2px}.sub{text-align:center;color:#555;font-size:.85rem;margin-bottom:16px}
  h2{font-size:1rem;margin:22px 0 8px;padding-bottom:5px;border-bottom:2px solid #1B3B2F;color:#1B3B2F;page-break-after:avoid}
  table{width:100%;border-collapse:collapse;font-size:.82rem}thead{display:table-header-group}tr{page-break-inside:avoid}
  th{background:#1B3B2F;color:#fff;padding:7px 9px;text-align:right;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  td{border-bottom:1px solid #ddd;padding:6px 9px;vertical-align:top}
  tr.tot td{font-weight:bold;background:#e3efe8;-webkit-print-color-adjust:exact;print-color-adjust:exact}bdi{unicode-bidi:isolate}
  .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px 18px}.grid small{display:block;color:#666;font-size:.72rem}.grid b{font-size:.9rem}
  .kpis{display:flex;gap:9px;flex-wrap:wrap;margin-bottom:8px}.kpi{flex:1;min-width:105px;padding:10px;border-radius:7px;text-align:center;border:1px solid #ccc}
  .kv{font-size:1.1rem;font-weight:bold}.kl{font-size:.67rem;color:#555}
  .sig{margin-top:44px;display:flex;gap:30px;page-break-inside:avoid}.s{flex:1;text-align:center;border-top:1px solid #111;padding-top:6px;font-size:.82rem}
  .foot{margin-top:16px;font-size:.7rem;color:#888;text-align:center}@media print{body{padding:0}@page{size:A4;margin:14mm}}</style></head><body>
  ${window.App ? App.letterheadHTML() : ''}${body}
  <div class="foot">مُصدر إلكترونياً من النظام الإداري الموحّد — ${fmtDT(nowLocal())}</div>
  <script>window.onload=()=>window.print();<\/script></body></html>`);
  w.document.close();
  return true;
}
// سند عملية تسليم/استلام بالترويسة وخانات التوقيع
function printOp(id){
  const o = ops.find(x => x.id === id); if (!o) return;
  const cell = (l, v) => `<div><small>${l}</small><b>${v || '—'}</b></div>`;
  const body = `<h1>سند ${KIND[o.kind]} بندقية</h1><div class="sub">رقم العملية ${esc(o.code)} — ${fmtDT(o.at)}</div>
    <div class="grid">${cell('رقم البندقية', ltr(o.gSnap?.number))}${cell('نوع البندقية', esc(typeLabel(o.gSnap?.type)))}${cell('نوع العملية', KIND[o.kind])}
      ${cell('التسليم من', esc(o.from))}${cell('الاستلام بواسطة', esc(o.to) + (o.toTitle ? ' — ' + esc(o.toTitle) : ''))}${cell('عدد الطلقات', num(o.rounds))}
      ${cell('الحالة بعد العملية', STATUS[o.statusAfter]?.label)}${cell('سجّلها', esc(o.by))}${cell('ملاحظات إدارية', esc(o.notes))}</div>
    <p style="margin-top:22px;font-size:.9rem">أقرّ أنا الموقّع أدناه ب${o.kind === 'issue' ? 'استلام' : 'تسليم'} البندقية الموضحة أعلاه مع عدد الطلقات المذكور بحالة سليمة.</p>
    <div class="sig"><div class="s">المسلِّم: ${esc(o.from)}</div><div class="s">المستلم: ${esc(o.to)}</div><div class="s">أمين المخزن</div></div>`;
  if (openPrintWindow('سند ' + KIND[o.kind] + ' ' + o.code, body)) notify({ type:'info', title:'تم تجهيز سند العملية', msg:'اختر «حفظ بصيغة PDF» لو بدك ملف.', log:false });
}

/* ---------- تنبيهات الشاشة الرئيسية ---------- */
function alerts(){
  const out = activeGuns().filter(g => g.status === 'out');
  return out.length ? [{ severity:'mid', title: out.length === 1 ? 'بندقية خارج الخدمة' : `${num(out.length)} بنادق خارج الخدمة`, subtitle:out.slice(0, 4).map(g => g.number).join('، '), onOpen:() => filterList({ status:'out' }) }] : [];
}

/* ---------- التهيئة ---------- */
function init(){ buildUI(); load(); render(); }
function onShow(){ render(); }

return {
  init, onShow, alerts, showView, applyFilter, filterList, showAll, openGunForm, openOpForm, applyOpFilter, filterOps, openOp, openDetails,
  toggleArchive, deleteGun, syncRepForm, runReport, printCurrentReport, exportReportExcel, printList, printOps, printGun, printOp, buildReport,
  backupCollect, backupApply,
  _data:{ get guns(){ return guns; }, get ops(){ return ops; }, get settings(){ return settings; } }
};
})();

window.NotificationRegistry = window.NotificationRegistry || {};
NotificationRegistry.guns = () => GN.alerts();
(window.MODULE_INITS = window.MODULE_INITS || []).push(GN.init);
(window.BACKUP_HOOKS = window.BACKUP_HOOKS || {}).guns = { collect:GN.backupCollect, apply:GN.backupApply };
