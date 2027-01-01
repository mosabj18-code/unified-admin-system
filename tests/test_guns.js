// إدارة البنادق: الأيقونة والإضافة ومنع التكرار والصور والبحث والتسليم والاستلام والسجل والأرشفة والحذف والإحصائيات والتقارير والحفظ
const { chromium } = require('playwright');
const SHOT = n => { const p = require('path'), f = require('fs'); const d = process.env.SHOT_DIR || p.join(__dirname, '..', 'screenshots'); f.mkdirSync(d, { recursive:true }); return p.join(d, n); };
const URL = (process.env.BASE_URL || 'http://localhost:8765') + '/unified-admin/index.html';
let pass = 0, fail = [];
const ok = (c, m) => { if (c) pass++; else fail.push(m); console.log((c ? '  ✔ ' : '  ✘ ') + m); };
(async () => {
const b = await chromium.launch({ ...(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {}) });
const ctx = await b.newContext({ viewport:{ width:390, height:844 } });
const p = await ctx.newPage(); const errs = [];
// تاريخ ثابت حتى لا تتغيّر النتائج مع مرور الوقت
await p.clock.setFixedTime(new Date('2026-12-30T10:00:00'));
p.on('console', m => { if (m.type() === 'error' && !/403|favicon|Failed to load resource/.test(m.text())) errs.push(m.text()); });
p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
await p.goto(URL); await p.waitForTimeout(800);
await p.evaluate(() => {
  localStorage.setItem('unified_settings', JSON.stringify({ onboarded:true, installNever:true, lastSeenVersion:'9.9.9', haptics:false }));
  sessionStorage.setItem('installShown', '1');
  ['gun_g','gun_o','gun_s'].forEach(k => localStorage.removeItem(k));
});
await p.reload(); await p.waitForTimeout(1500);
const clean = async () => { for (let k = 0; k < 3; k++){ await p.keyboard.press('Escape'); await p.waitForTimeout(100); } await p.evaluate(() => { document.querySelectorAll('.overlay').forEach(e => e.remove()); document.getElementById('toasts').innerHTML = ''; }); };
await clean();
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const G = () => p.evaluate(() => GN._data.guns);
const O = () => p.evaluate(() => GN._data.ops);

// ١. الأيقونة في القائمة: مسطّحة بنفس مقاس الأقسام، وباقي القائمة كما هي
const nav = await p.evaluate(() => {
  const btn = document.querySelector('#sbNav .nav-item[data-page="guns"]'), other = document.querySelector('#sbNav .nav-item[data-page="custody"] .i3d, #sbNav .nav-item[data-page="custody"] .i3d-fb');
  const svg = btn && btn.querySelector('svg.i3d-flat');
  return { label: btn && btn.textContent.trim(), svg:!!svg, w: svg && svg.getBoundingClientRect().width, ow: other && other.getBoundingClientRect().width, flat: document.querySelectorAll('#sbNav svg.i3d-flat').length };
});
ok(/إدارة البنادق/.test(nav.label || ''), 'عنصر «إدارة البنادق» في القائمة الجانبية');
ok(nav.svg && nav.w === nav.ow, `أيقونة مسطّحة بنفس مقاس الأقسام (${nav.w}/${nav.ow})`);
ok(nav.flat === 2, 'الأيقونات المسطّحة فقط للمركبات والبنادق — باقي القائمة لم تتغيّر');

// ٢. لوحة الإحصائيات فارغة بلا أرقام تجريبية
await p.evaluate(() => App.switchModule('guns')); await p.waitForTimeout(400);
ok(await p.evaluate(() => document.querySelector('#page-guns h2').textContent.trim() === 'إدارة البنادق'), 'عنوان القسم');
ok(await p.evaluate(() => [...document.querySelectorAll('#gn-kpis b')].every(x => x.textContent.trim() === '٠')), 'كل الإحصائيات صفر بدون بيانات');
ok(await p.locator('#gn-dash-recent .gn-empty').count() === 1, 'حالة فارغة مع زر إضافة');

// ٣. إضافة بندقية مع صورة، والحقل الإلزامي
const addGun = async (o, photo) => {
  await p.evaluate(() => GN.openGunForm()); await p.waitForTimeout(250);
  for (const [id, v] of Object.entries(o)){ if (id === 'type' || id === 'status') await p.selectOption('.overlay #gn-f-' + id, v); else await p.fill('.overlay #gn-f-' + id, String(v)); }
  if (photo){ await p.setInputFiles('.overlay #gn-f-photo', { name:'gun.png', mimeType:'image/png', buffer:PNG }); await p.waitForTimeout(500); }
  await p.locator('.overlay [data-save]').click(); await p.waitForTimeout(350);
};
await p.evaluate(() => GN.openGunForm()); await p.waitForTimeout(250);
const typeOpts = await p.$$eval('.overlay #gn-f-type option', o => o.map(x => x.textContent));
ok(typeOpts.join('|') === 'بندقية كلاشنكوف|مسدس', 'قائمة النوع: كلاشنكوف ومسدس');
await p.locator('.overlay [data-save]').click(); await p.waitForTimeout(150);
ok(await p.evaluate(() => document.querySelector('.overlay #gn-f-number').classList.contains('invalid')), 'رقم البندقية إلزامي (الحقل يتلوّن أحمر)');
await clean();
await addGun({ number:'AK-1001', type:'kalash', rounds:'30', by:'أمين المخزن' }, true);
let g = await G();
ok(g.length === 1 && g[0].number === 'AK-1001' && g[0].rounds === 30 && g[0].status === 'store' && !g[0].holder, 'البندقية محفوظة: في المخزن بـ٣٠ طلقة');
ok(g[0].photo && g[0].photo.key, 'الصورة محفوظة ومربوطة بالسجل');
await clean();
// منع التكرار حتى مع اختلاف الحروف والمسافات والأرقام العربية
await addGun({ number:'ak ١٠٠١', type:'pistol' });
ok((await G()).length === 1 && await p.evaluate(() => document.querySelector('.overlay #gn-f-number').classList.contains('invalid')), 'رقم مكرر (بأرقام عربية ومسافة) مرفوض');
await clean();
// حامل بدون اختيار الحالة ← «مسلّمة» تلقائياً
await addGun({ number:'P-2002', type:'pistol', holder:'أحمد محمود', htitle:'رقيب مناوب', country:'النمسا', rounds:'12' });
await clean();
// مضافة ومسلّمة لحاملها ← تسليم تلقائي في السجل
let o0 = await O();
ok(o0.length === 1 && o0[0].kind === 'issue' && o0[0].to === 'أحمد محمود' && o0[0].toTitle === 'رقيب مناوب' && o0[0].auto && o0[0].rounds === 12, 'إضافة بندقية مسلّمة تسجّل تسليمها تلقائياً في السجل');
await addGun({ number:'AK-1003', type:'kalash', rounds:'0', status:'out', notes:'تالفة' });
await clean();
g = await G();
ok(g[1].status === 'issued' && g[1].holder === 'أحمد محمود', 'إدخال اسم الحامل يجعلها «مسلّمة لحاملها»');
ok(g[1].holderTitle === 'رقيب مناوب' && g[1].country === 'النمسا', 'حفظ المسمى الوظيفي وبلد الصنع');
ok((await O()).length === 1, 'البندقية المضافة في المخزن لا تُنشئ عملية');
ok(g[2].status === 'out', 'حالة «خارج الخدمة»');

// ٤. الجدول والبحث والتصفية
await p.evaluate(() => GN.showView('list')); await p.waitForTimeout(150);
const heads = await p.$$eval('#page-guns #gn-view-list thead th', t => t.map(x => x.textContent));
ok(heads.slice(0, 6).join('|') === 'رقم البندقية|اسم الحامل|النوع|عدد الطلقات|الصورة|حالة السجل', 'أعمدة الجدول حسب الطلب');
ok(await p.locator('#gn-body img[data-att]').count() === 1 && await p.evaluate(() => /^blob:/.test(document.querySelector('#gn-body img[data-att]').src)), 'الصورة تظهر في الجدول');
const rows = async q => { await p.fill('#gn-q', q); await p.waitForTimeout(100); return p.locator('#gn-body tr[onclick]').count(); };
ok(await rows('1001') === 1, 'البحث برقم البندقية');
ok(await rows('أحمد') === 1, 'البحث باسم الحامل');
ok(await rows('مسدس') === 1, 'البحث بنوع البندقية');
ok(await rows('رقيب') === 1, 'البحث بالمسمى الوظيفي');
ok(/رقيب مناوب/.test(await p.textContent('#gn-body')) && /النمسا/.test(await p.textContent('#gn-body')), 'الجدول يعرض المسمى الوظيفي وبلد الصنع');
await rows('');
await p.selectOption('#gn-f-status', 'store'); await p.waitForTimeout(100);
ok(await p.locator('#gn-body tr[onclick]').count() === 1, 'تصفية حسب حالة العهدة');
await p.selectOption('#gn-f-type', 'kalash'); await p.selectOption('#gn-f-status', ''); await p.waitForTimeout(100);
ok(await p.locator('#gn-body tr[onclick]').count() === 2, 'تصفية حسب النوع');
await p.evaluate(() => GN.showAll()); await p.waitForTimeout(100);
ok(await p.locator('#gn-body tr[onclick]').count() === 3, '«عرض الكل» يرجع كل السجلات');
await p.screenshot({ path:SHOT('guns_list_mobile.png') });

// ٥. تسليم: من المخزن إلى حامل، والطلقات تتحدّث
const id1 = g[0].id;
await p.evaluate(id => GN.openOpForm(id, 'issue'), id1); await p.waitForTimeout(300);
ok(await p.inputValue('.overlay #gn-o-from') === 'أمين المخزن' && await p.inputValue('.overlay #gn-o-rounds') === '30', 'التسليم يعبّي المسلِّم والطلقات الحالية تلقائياً');
await p.locator('.overlay [data-save]').click(); await p.waitForTimeout(150);
ok(await p.evaluate(() => document.querySelector('.overlay #gn-o-to').classList.contains('invalid')), 'اسم المستلم إلزامي');
ok(await p.isVisible('.overlay #gn-o-title'), 'نموذج التسليم فيه المسمى الوظيفي للمستلم');
await p.fill('.overlay #gn-o-to', 'خالد يوسف'); await p.fill('.overlay #gn-o-title', 'حارس'); await p.fill('.overlay #gn-o-rounds', '28'); await p.fill('.overlay #gn-o-notes', 'مناوبة ليلية');
await p.fill('.overlay #gn-o-at', '2026-12-29T08:15'); await p.waitForTimeout(80);
ok(/٣٠ ← ٢٨/.test(await p.textContent('.overlay #gn-o-hint')), 'التلميح يعرض تغيّر الطلقات ٣٠ ← ٢٨');
await p.screenshot({ path:SHOT('guns_issue_mobile.png') });
await p.locator('.overlay [data-save]').click(); await p.waitForTimeout(350);
g = await G(); let o = (await O()).filter(x => x.gunId === id1);
ok(g[0].status === 'issued' && g[0].holder === 'خالد يوسف' && g[0].holderTitle === 'حارس' && g[0].rounds === 28, 'بعد التسليم: مسلّمة لخالد يوسف (حارس) بـ٢٨ طلقة');
ok(o.length === 1 && o[0].kind === 'issue' && o[0].toTitle === 'حارس' && o[0].from === 'أمين المخزن' && o[0].to === 'خالد يوسف' && o[0].at === '2026-12-29T08:15' && o[0].rounds === 28 && o[0].prevRounds === 30 && o[0].notes === 'مناوبة ليلية' && o[0].by === 'أمين المخزن', 'العملية محفوظة بكل حقولها التسعة');
ok(o[0].gSnap.number === 'AK-1001' && o[0].gSnap.type === 'kalash', 'العملية تحفظ رقم البندقية ونوعها وقتها');
await clean();

// ٦. استلام: من الحامل إلى المخزن
await p.evaluate(id => GN.openOpForm(id, 'receive'), id1); await p.waitForTimeout(300);
ok(!(await p.isVisible('.overlay #gn-o-title')), 'نموذج الاستلام بلا مسمى وظيفي');
ok(await p.inputValue('.overlay #gn-o-from') === 'خالد يوسف', 'الاستلام يعبّي المسلِّم = الحامل الحالي');
await p.fill('.overlay #gn-o-rounds', '28'); await p.fill('.overlay #gn-o-at', '2026-12-30T07:40');
await p.locator('.overlay [data-save]').click(); await p.waitForTimeout(350);
g = await G(); o = (await O()).filter(x => x.gunId === id1);
ok(g[0].status === 'store' && !g[0].holder && !g[0].holderTitle && o.length === 2 && o[1].kind === 'receive', 'بعد الاستلام: في المخزن بلا حامل ولا مسمى، وعمليتان للبندقية');
await clean();
// لا استلام لبندقية في المخزن
await p.evaluate(() => GN.openOpForm(null, 'receive')); await p.waitForTimeout(250);
ok(await p.evaluate(() => ![...document.querySelectorAll('.overlay #gn-o-gun option')].some(x => /AK-1001/.test(x.textContent))), 'قائمة الاستلام لا تعرض بندقية موجودة في المخزن');
await clean();

// ٧. سجل التسليم والاستلام: البحث والتصفية وتاريخ الحركة
await p.evaluate(() => GN.showView('ops')); await p.waitForTimeout(150);
const orows = () => p.locator('#gn-obody tr[onclick]').count();
ok(await orows() === 3, 'السجل يعرض العمليات الثلاث (منها التسليم التلقائي)');
await p.selectOption('#gn-of-kind', 'issue'); await p.waitForTimeout(80); ok(await orows() === 2, 'تصفية السجل بنوع العملية');
await p.selectOption('#gn-of-kind', ''); await p.fill('#gn-oq', 'مناوبة'); await p.waitForTimeout(80); ok(await orows() === 1, 'البحث في الملاحظات');
await p.fill('#gn-oq', ''); await p.dispatchEvent('#gn-oq', 'input');
await p.fill('#gn-of-from', '2026-12-30'); await p.dispatchEvent('#gn-of-from', 'change'); await p.waitForTimeout(80); ok(await orows() === 2, 'تصفية السجل بالتاريخ');
await p.fill('#gn-of-from', ''); await p.dispatchEvent('#gn-of-from', 'change');
await p.evaluate(id => GN.openDetails(id), id1); await p.waitForTimeout(300);
ok(await p.locator('.overlay .gn-table tbody tr').count() === 2, 'تفاصيل البندقية تعرض تاريخ حركتها');
await p.screenshot({ path:SHOT('guns_details_mobile.png') });
await clean();

// ٨. تعديل البيانات لا يغيّر العمليات السابقة
await p.evaluate(id => GN.openGunForm(id), id1); await p.waitForTimeout(250);
await p.fill('.overlay #gn-f-number', 'AK-1001-B'); await p.fill('.overlay #gn-f-rounds', '25');
await p.locator('.overlay [data-save]').click(); await p.waitForTimeout(300); await clean();
g = await G(); o = (await O()).filter(x => x.gunId === id1);
ok(g[0].number === 'AK-1001-B' && /الرقم: AK-1001 ← AK-1001-B/.test(g[0].log.at(-1).text), 'التعديل مسجّل في سجل البندقية');
ok(o.every(x => x.gSnap.number === 'AK-1001') && o.length === 2, 'العمليات السابقة باقية برقمها وقتها');

// ٩. الإحصائيات
await p.evaluate(() => GN.showView('dash')); await p.waitForTimeout(150);
const kpi = n => p.evaluate(n => [...document.querySelectorAll('#gn-kpis .mk-kpi')].find(x => x.querySelector('small').textContent === n).querySelector('b').textContent.trim(), n);
ok(await kpi('إجمالي السجلات') === '٣' && await kpi('بندقية كلاشنكوف') === '٢' && await kpi('مسدس') === '١', 'الإحصائيات: الإجمالي وعدد كل نوع');
ok(await kpi('إجمالي الطلقات المسجلة') === '٣٧', 'إجمالي الطلقات = ٢٥ + ١٢ + ٠ = ٣٧');
ok(await kpi('في المخزن') === '١' && await kpi('مسلّمة لحاملها') === '١' && await kpi('خارج الخدمة') === '١', 'عدد السجلات حسب حالة العهدة');
await p.locator('#gn-kpis .mk-kpi', { hasText:'مسدس' }).click(); await p.waitForTimeout(150);
ok(await p.evaluate(() => document.getElementById('gn-view-list').classList.contains('active') && document.getElementById('gn-f-type').value === 'pistol'), 'الضغط على بطاقة يفتح الجدول مفلتراً');
await clean(); await p.evaluate(() => GN.showView('dash')); await p.waitForTimeout(100);
await p.screenshot({ path:SHOT('guns_dash_mobile.png'), fullPage:true });

// ١٠. الأرشفة مع تراجع، والحذف النهائي مع بقاء العمليات
await p.evaluate(id => { GN.toggleArchive(id); }, id1); await p.waitForTimeout(250);
await p.locator('.overlay [data-ok]').click(); await p.waitForTimeout(250);
ok((await G())[0].archived === true, 'الأرشفة بعد تأكيد');
ok(await kpi('إجمالي السجلات') === '٢', 'المؤرشفة لا تدخل الإحصائيات');
await p.evaluate(id => { GN.toggleArchive(id); }, id1); await p.waitForTimeout(250);
ok((await G())[0].archived === false, 'استعادة من الأرشيف');
await clean();
await p.evaluate(id => { GN.deleteGun(id); }, id1); await p.waitForTimeout(250);
ok(/ومعها ٢ عملية تسليم واستلام من السجل/.test(await p.textContent('.overlay')), 'تأكيد الحذف يوضح أن عملياتها تُحذف من السجل');
await p.locator('.overlay [data-ok]').click(); await p.waitForTimeout(300);
ok((await G()).length === 2 && (await O()).length === 1 && !(await O()).some(x => x.gunId === id1), 'الحذف النهائي: البندقية وعملياتها حُذفت من السجل');
await p.evaluate(() => GN.showView('ops')); await p.waitForTimeout(150);
ok(!/AK-1001/.test(await p.textContent('#gn-obody')) && await p.locator('#gn-obody tr[onclick]').count() === 1, 'البندقية المحذوفة لا تظهر نهائياً في السجل');
await p.locator('#toasts button', { hasText:'تراجع' }).first().click(); await p.waitForTimeout(250);
ok((await G()).length === 3 && (await O()).length === 3, 'التراجع عن الحذف يعيد البندقية وعملياتها');
await clean();

// ١١. الحفظ بعد إعادة التشغيل
await p.reload(); await p.waitForTimeout(1500); await clean();
await p.evaluate(() => App.switchModule('guns')); await p.evaluate(() => GN.showView('list')); await p.waitForTimeout(500);
ok((await G()).length === 3 && (await O()).length === 3, 'البيانات باقية بعد إعادة فتح البرنامج');
ok(await p.evaluate(() => /^blob:/.test(document.querySelector('#gn-body img[data-att]')?.src || '')), 'الصورة باقية ومربوطة بعد إعادة الفتح');

// ١٢. التقارير والطباعة وExcel
await p.evaluate(() => GN.showView('rep')); await p.waitForTimeout(150);
await p.selectOption('#gn-rp-kind', 'list'); await p.fill('#gn-rp-q', 'أحمد');
await p.locator('#gn-view-rep button', { hasText:'عرض التقرير' }).click(); await p.waitForTimeout(200);
ok(await p.locator('#gn-rp-out tbody tr:not(.tot)').count() === 1, 'البحث قبل الطباعة: تقرير الجدول بنتيجة واحدة');
await p.selectOption('#gn-rp-kind', 'gun'); await p.waitForTimeout(80);
await p.locator('#gn-view-rep button', { hasText:'عرض التقرير' }).click(); await p.waitForTimeout(150);
ok(await p.evaluate(() => document.getElementById('gn-rp-gun').classList.contains('invalid')), 'تقرير الحركة يطلب اختيار البندقية');
await p.selectOption('#gn-rp-gun', id1); await p.locator('#gn-view-rep button', { hasText:'عرض التقرير' }).click(); await p.waitForTimeout(200);
ok(/حركة البندقية AK-1001-B/.test(await p.textContent('#gn-rp-out')) && await p.evaluate(() => document.querySelectorAll('#gn-rp-out .mk-table-card')[1].querySelectorAll('tbody tr').length) === 2, 'تقرير حركة بندقية محددة');
await p.selectOption('#gn-rp-kind', 'ops'); await p.selectOption('#gn-rp-gun', ''); await p.fill('#gn-rp-q', '');
await p.locator('#gn-view-rep button', { hasText:'عرض التقرير' }).click(); await p.waitForTimeout(200);
ok(/السجل التاريخي/.test(await p.textContent('#gn-rp-out')) && await p.locator('#gn-rp-out tbody tr').count() === 3, 'السجل التاريخي للعمليات');
let pop = ctx.waitForEvent('page');
await p.evaluate(() => GN.printCurrentReport());
let w = await pop; await w.waitForLoadState('domcontentloaded');
const ph = await w.content();
ok(/dir="rtl"/.test(ph) && /السجل التاريخي/.test(ph) && /تاريخ الإنشاء/.test(ph) && /خالد يوسف/.test(ph), 'الطباعة: RTL وعنوان وتاريخ إنشاء وبيانات');
await w.close();
pop = ctx.waitForEvent('page');
await p.evaluate(() => GN.printOp(GN._data.ops[0].id));
w = await pop; await w.waitForLoadState('domcontentloaded');
ok(/سند تسليم بندقية/.test(await w.content()), 'طباعة سند عملية التسليم');
await w.close();
const dl = await p.evaluate(async () => {
  const oClick = HTMLAnchorElement.prototype.click; let info = null;
  HTMLAnchorElement.prototype.click = function(){ info = { name:this.download, href:this.href }; };
  GN.exportReportExcel(); HTMLAnchorElement.prototype.click = oClick;
  const wb = await XLSX.read(await (await fetch(info.href)).arrayBuffer(), { type:'array' });
  return { name:info.name, sheets:wb.SheetNames, rows:XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[1]], { header:1 }).length };
});
ok(/\.xlsx$/.test(dl.name) && dl.sheets[0] === 'الملخص' && dl.rows === 4, 'تصدير Excel: ملخص + العمليات (' + dl.name + ')');

// ١٣. النسخة الاحتياطية تشمل البيانات والصورة، والإعدادات لا تُعدّ سجلات
const bk = await p.evaluate(async () => {
  const oURL = URL.createObjectURL, oClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function(){};
  const r = await new Promise(res => { URL.createObjectURL = blob => { blob.text().then(res); return oURL(blob); }; App.exportBackup({ silent:true, prefix:'t' }); });
  URL.createObjectURL = oURL; HTMLAnchorElement.prototype.click = oClick;
  return JSON.parse(r);
});
ok(bk.modules.guns && JSON.parse(bk.modules.guns.gun_g).length === 3 && JSON.parse(bk.modules.guns.gun_o).length === 3, 'النسخة الاحتياطية فيها البنادق والعمليات');
ok(bk.blobs && bk.blobs.guns && Object.keys(bk.blobs.guns.atts).length === 1, 'صورة البندقية داخل النسخة الاحتياطية');
await p.evaluate(() => App.switchModule('home')); await p.waitForTimeout(300);
ok(/٦ سجل/.test(await p.evaluate(() => [...document.querySelectorAll('.mod-card')].find(c => c.textContent.includes('إدارة البنادق'))?.textContent || '')), 'بطاقة القسم بالرئيسية: ٦ سجلات (٣ بنادق + ٣ عمليات)');

// لقطة كمبيوتر
await p.setViewportSize({ width:1280, height:860 }); await p.waitForTimeout(300); await clean();
await p.evaluate(() => { App.switchModule('guns'); GN.showView('ops'); }); await p.waitForTimeout(300);
await p.screenshot({ path:SHOT('guns_ops_desktop.png') });

console.log('\n=== نجح (' + pass + ') === فشل (' + fail.length + ') ===');
fail.forEach(f => console.log('  - ' + f));
console.log('\n=== أخطاء الكونسول ===\n' + (errs.length ? errs.join('\n') : 'لا يوجد'));
await b.close();
process.exit(fail.length || errs.length ? 1 : 0);
})();
