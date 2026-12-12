/* V107 — Home page as the clinic's front page:
 * - News slider (image + headline), changes every 7 seconds, stops while someone
 *   is reading or hovering. Management adds / edits / hides / deletes news with images.
 * - Quick links to every page the person can open.
 * The existing live numbers and notifications stay underneath.
 */
(() => {
  const C = window.Clinic;
  if (!C) return;

  const ar = () => C.lang === 'ar';
  const txt = (en, a) => (ar() ? a : en);
  const canManage = () => C.hasRole('owner') || C.hasRole('manager') || C.hasRole('deputy_manager');
  const BUCKET = 'clinic-news';
  const ROTATE_MS = 7000;

  // ---------- quick links ----------
  const LINKS = [
    ['appointments', 'Bookings', 'الحجوزات', 'Book & manage appointments', 'احجز وأدِر المواعيد', 'c-blue'],
    ['doctor-appointments', 'My appointments', 'مواعيدي', 'Your booked patients', 'مرضاك المحجوزون', 'c-blue'],
    ['reception', 'Reception desk', 'الاستقبال', 'Check in & send to doctor', 'تسجيل الوصول والإرسال للطبيب', 'c-green'],
    ['today-clinic', "Today's clinic", 'عيادة اليوم', 'Patients waiting now', 'المرضى المنتظرون الآن', 'c-green'],
    ['patients', 'Patients', 'المرضى', 'Search & open patient files', 'ابحث وافتح ملفات المرضى', 'c-teal'],
    ['previous-patients-import', 'Previous patients', 'المرضى السابقون', 'Add old patients & Excel', 'إضافة المرضى القدامى و Excel', 'c-teal'],
    ['finance', 'Finance', 'المالية', 'Cases, income & closing', 'الحالات والدخل والإغلاق', 'c-amber'],
    ['secretary-daily-close', 'Daily closing', 'الإغلاق اليومي', 'Close the day’s cash', 'إغلاق نقدية اليوم', 'c-amber'],
    ['schedules', "Doctors' schedules", 'جداول الأطباء', 'Working hours & days off', 'ساعات العمل والإجازات', 'c-purple'],
    ['attendance', 'Attendance', 'الحضور والانصراف', 'Check in, shifts & leave', 'الحضور والورديات والإجازات', 'c-purple'],
    ['logistics', 'Clinic needs', 'احتياجات العيادة', 'Supplies & requests', 'المستلزمات والطلبات', 'c-rose'],
    ['clinic-chat', 'Clinic chat', 'محادثات العيادة', 'Message the team', 'راسل الفريق', 'c-slate'],
    ['reports', 'Reports', 'التقارير', 'Numbers & trends', 'الأرقام والمؤشرات', 'c-slate']
  ];

  function quickLinksHtml() {
    const nav = document.getElementById('navigation');
    const allowed = new Set([...(nav?.querySelectorAll('[data-page]') || [])].map(b => b.dataset.page));
    const icons = window.ClinicIcons || {};
    const items = LINKS.filter(([page]) => allowed.has(page));
    if (!items.length) return '';
    return `
      <section class="home-links" id="homeQuickLinks">
        <h3 class="home-section-title">${txt('Quick access', 'وصول سريع')}</h3>
        <div class="home-links-grid">
          ${items.map(([page, en, a, dEn, dAr, color]) => `
            <button type="button" class="home-link ${color}" data-home-go="${page}">
              <span class="home-link-icon">${icons[page] || icons.default || ''}</span>
              <span class="home-link-copy">
                <strong>${C.escape(txt(en, a))}</strong>
                <small>${C.escape(txt(dEn, dAr))}</small>
              </span>
            </button>`).join('')}
        </div>
      </section>`;
  }

  // ---------- news data ----------
  let news = [];
  let loadedAt = 0;
  // path -> {url, until}. Kept in localStorage for ~24 h: the same link lets the
  // browser reuse the photo it already downloaded instead of fetching it again.
  const URL_KEY = 'clinic_news_urls_v1';
  const urlCache = new Map(Object.entries((() => {
    try { return JSON.parse(localStorage.getItem(URL_KEY) || '{}'); } catch { return {}; }
  })()).filter(([, v]) => v && v.until > Date.now()));
  const saveUrls = () => {
    try { localStorage.setItem(URL_KEY, JSON.stringify(Object.fromEntries(urlCache))); } catch {}
  };

  // Shrink a photo in the browser before upload: max 1600 px, WebP (JPEG fallback).
  async function shrinkImage(blob) {
    if (!blob || blob.type === 'image/gif') return blob;
    let bmp;
    try { bmp = await createImageBitmap(blob); } catch { return blob; }
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    if (scale === 1 && blob.size < 300 * 1024) { bmp.close?.(); return blob; }
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close?.();
    const toBlob = (type, q) => new Promise(r => canvas.toBlob(r, type, q));
    let out = await toBlob('image/webp', 0.82);
    if (!out || out.type !== 'image/webp') out = await toBlob('image/jpeg', 0.85);
    return out && out.size < blob.size ? out : blob;
  }

  async function uploadPhoto(blob) {
    const small = await shrinkImage(blob);
    const ext = small.type === 'image/webp' ? 'webp' : small.type === 'image/jpeg' ? 'jpg'
      : small.type === 'image/png' ? 'png' : small.type === 'image/gif' ? 'gif' : 'jpg';
    const path = `${crypto.randomUUID()}.${ext}`;
    const up = await C.sb.storage.from(BUCKET).upload(path, small, {
      contentType: small.type || 'image/jpeg', cacheControl: '31536000', upsert: false
    });
    if (up.error) throw up.error;
    return path;
  }

  // One-time background clean-up (management only): shrink large photos uploaded before V110.
  let optimizing = false;
  async function optimizeOldPhotos() {
    if (optimizing || !canManage() || sessionStorage.getItem('clinic_news_optimized')) return;
    optimizing = true;
    let changed = false;
    try {
      for (const n of news) {
        if (!n.image_path || /\.webp$/i.test(n.image_path)) continue;
        const url = imgUrl(n);
        if (!url) continue;
        const blob = await fetch(url).then(r => (r.ok ? r.blob() : null)).catch(() => null);
        if (!blob || blob.size < 450 * 1024) continue;
        const path = await uploadPhoto(blob);
        const { error } = await C.sb.from('clinic_news').update({ image_path: path }).eq('id', n.id);
        if (error) { await C.sb.storage.from(BUCKET).remove([path]); continue; }
        await C.sb.storage.from(BUCKET).remove([n.image_path]);
        changed = true;
      }
      sessionStorage.setItem('clinic_news_optimized', '1');
    } catch (e) {
      console.warn('News photo optimisation skipped', e);
    } finally {
      optimizing = false;
    }
    if (changed && newsEl?.isConnected) refreshNewsBlock(true);
  }

  async function loadNews(force) {
    if (!force && Date.now() - loadedAt < 5 * 60000) return news;
    const { data, error } = await C.sb
      .from('clinic_news')
      .select('*')
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) { console.warn('News unavailable', error); news = []; return news; }
    news = data || [];
    loadedAt = Date.now();

    const need = news.map(n => n.image_path).filter(p => p && !(urlCache.get(p)?.until > Date.now()));
    if (need.length) {
      const { data: signed } = await C.sb.storage.from(BUCKET).createSignedUrls(need, 26 * 3600);
      (signed || []).forEach(s => {
        if (s.signedUrl) urlCache.set(s.path, { url: s.signedUrl, until: Date.now() + 24 * 3600 * 1000 });
      });
      saveUrls();
    }
    setTimeout(optimizeOldPhotos, 1500);
    return news;
  }

  const imgUrl = n => (n.image_path ? urlCache.get(n.image_path)?.url || '' : '');
  const visible = () => news.filter(n => n.is_published);

  function shortDate(v) {
    try { return C.formatDate(v); } catch { return ''; }
  }

  // ---------- slider (one persistent element survives the 12/30 s silent refresh) ----------
  let newsEl = null;
  let index = 0;
  let timer = null;
  let hold = false; // reading or hovering

  function stop() { clearInterval(timer); timer = null; }
  function start() {
    stop();
    if (visible().length < 2) return;
    timer = setInterval(() => {
      if (hold || document.hidden || !newsEl?.isConnected) return;
      show(index + 1);
    }, ROTATE_MS);
  }

  function show(i) {
    const list = visible();
    if (!list.length || !newsEl) return;
    index = (i + list.length) % list.length;
    newsEl.querySelectorAll('.news-slide').forEach((s, k) => s.classList.toggle('active', k === index));
    newsEl.querySelectorAll('.news-dot').forEach((d, k) => d.classList.toggle('active', k === index));
    newsEl.querySelectorAll('.news-headline').forEach((h, k) => h.classList.toggle('active', k === index));
    const bar = newsEl.querySelector('.news-progress i');
    if (bar) { bar.style.animation = 'none'; void bar.offsetWidth; bar.style.animation = ''; }
  }

  function buildNews() {
    const list = visible();
    const el = document.createElement('section');
    el.className = 'home-news';
    el.id = 'homeNews';

    if (!list.length) {
      if (!canManage()) return null;
      el.innerHTML = `
        <div class="news-empty">
          <div>
            <strong>${txt('Clinic news', 'أخبار العيادة')}</strong>
            <p>${txt('Share announcements with the whole team — with a photo, headline and text.',
                      'شارك الإعلانات مع كل الفريق — بصورة وعنوان ونص.')}</p>
          </div>
          <button type="button" class="primary-button compact" data-news-manage>+ ${txt('Add first news', 'أضف أول خبر')}</button>
        </div>`;
      el.querySelector('[data-news-manage]').onclick = () => editNews(null);
      return el;
    }

    el.innerHTML = `
      <div class="news-hero" tabindex="0">
        ${list.map((n, k) => `
          <article class="news-slide ${k === index ? 'active' : ''}" data-news-open="${n.id}">
            <div class="news-media">${imgUrl(n)
              ? `<div class="news-bg" style="background-image:url(&quot;${C.escape(imgUrl(n))}&quot;)"></div><img src="${C.escape(imgUrl(n))}" alt="">`
              : `<div class="news-noimg">📰</div>`}</div>
            <div class="news-caption">
              <span class="news-tag">${txt('CLINIC NEWS', 'أخبار العيادة')}</span>
              <h3 dir="auto">${C.escape(n.title)}</h3>
              ${n.body ? `<p dir="auto">${C.escape(n.body.replace(/\s+/g, ' ').slice(0, 140))}${n.body.length > 140 ? '…' : ''}</p>` : ''}
              <small>${shortDate(n.created_at)} • ${txt('Click to read', 'اضغط للقراءة')}</small>
            </div>
          </article>`).join('')}
        ${list.length > 1 ? `
          <button type="button" class="news-arrow prev" aria-label="previous">‹</button>
          <button type="button" class="news-arrow next" aria-label="next">›</button>
          <div class="news-dots">${list.map((_, k) => `<button type="button" class="news-dot ${k === index ? 'active' : ''}" data-news-dot="${k}"></button>`).join('')}</div>
          <div class="news-progress"><i></i></div>` : ''}
      </div>
      <aside class="news-side">
        <div class="news-side-head">
          <strong>${txt('Latest', 'آخر الأخبار')}</strong>
          ${canManage() ? `<button type="button" class="secondary-button compact" data-news-manage>⚙ ${txt('Manage news', 'إدارة الأخبار')}</button>` : ''}
        </div>
        <div class="news-headlines">
          ${list.map((n, k) => `
            <button type="button" class="news-headline ${k === index ? 'active' : ''}" data-news-pick="${k}">
              ${imgUrl(n) ? `<img src="${C.escape(imgUrl(n))}" alt="">` : '<span class="news-thumb">📰</span>'}
              <span><strong dir="auto">${C.escape(n.title)}</strong><small>${shortDate(n.created_at)}</small></span>
            </button>`).join('')}
        </div>
      </aside>`;

    markWhenLoaded(el);
    const hero = el.querySelector('.news-hero');
    hero.addEventListener('mouseenter', () => { hold = true; hero.classList.add('paused'); });
    hero.addEventListener('mouseleave', () => { hold = false; hero.classList.remove('paused'); });
    el.querySelector('.news-arrow.prev')?.addEventListener('click', e => { e.stopPropagation(); show(index + (ar() ? 1 : -1)); start(); });
    el.querySelector('.news-arrow.next')?.addEventListener('click', e => { e.stopPropagation(); show(index + (ar() ? -1 : 1)); start(); });
    el.querySelectorAll('[data-news-dot]').forEach(d => d.onclick = e => { e.stopPropagation(); show(Number(d.dataset.newsDot)); start(); });
    el.querySelectorAll('[data-news-pick]').forEach(b => b.onclick = () => { show(Number(b.dataset.newsPick)); start(); });
    el.querySelectorAll('[data-news-open]').forEach(s => s.onclick = () => openReader(s.dataset.newsOpen));
    el.querySelector('[data-news-manage]')?.addEventListener('click', manageNews);
    return el;
  }

  function markWhenLoaded(root) {
    root.querySelectorAll('img').forEach(img => {
      img.decoding = 'async';
      const done = () => {
        img.classList.add('ready');
        img.parentElement?.querySelector('.news-bg')?.classList.add('ready');
      };
      if (img.complete && img.naturalWidth) done();
      else img.addEventListener('load', done, { once: true });
    });
  }

  async function refreshNewsBlock(force) {
    await loadNews(force);
    const fresh = buildNews();
    if (newsEl?.isConnected) {
      if (fresh) newsEl.replaceWith(fresh); else newsEl.remove();
    }
    newsEl = fresh;
    if (index >= visible().length) index = 0;
    show(index);
    start();
  }

  // ---------- reader ----------
  function openReader(id) {
    const n = news.find(x => x.id === id);
    if (!n) return;
    hold = true;
    C.showModal({
      title: txt('Clinic news', 'أخبار العيادة'),
      wide: true,
      body: `
        <article class="news-reader">
          ${imgUrl(n) ? `<img src="${C.escape(imgUrl(n))}" alt="">` : ''}
          <h2 dir="auto">${C.escape(n.title)}</h2>
          <small class="muted">${shortDate(n.created_at)}</small>
          ${n.body ? `<div class="news-reader-body" dir="auto">${C.escape(n.body)}</div>` : ''}
          ${canManage() ? `<div class="form-actions"><button type="button" class="secondary-button compact" data-reader-edit>✎ ${txt('Edit', 'تعديل')}</button></div>` : ''}
        </article>`,
      onOpen: root => {
        root.querySelector('[data-reader-edit]')?.addEventListener('click', () => editNews(n));
      }
    });
    watchModalClose();
  }

  // Resume rotation when the modal closes.
  function watchModalClose() {
    const root = document.getElementById('modalRoot');
    if (!root) return;
    const obs = new MutationObserver(() => {
      if (root.classList.contains('hidden') || !root.innerHTML.trim()) {
        hold = false;
        obs.disconnect();
      }
    });
    obs.observe(root, { attributes: true, childList: true });
  }

  // ---------- management ----------
  async function manageNews() {
    await loadNews(true);
    hold = true;
    C.showModal({
      title: txt('Manage clinic news', 'إدارة أخبار العيادة'),
      wide: true,
      body: `
        <div class="news-manage">
          <div class="form-actions"><button type="button" class="primary-button compact" data-news-add>+ ${txt('Add news', 'إضافة خبر')}</button></div>
          ${news.length ? news.map((n, k) => `
            <div class="news-manage-row ${n.is_published ? '' : 'hidden-news'}">
              ${imgUrl(n) ? `<img src="${C.escape(imgUrl(n))}" alt="">` : '<span class="news-thumb">📰</span>'}
              <div class="news-manage-main">
                <strong dir="auto">${C.escape(n.title)}</strong>
                <small>${shortDate(n.created_at)} • ${n.is_published ? txt('Shown', 'ظاهر') : txt('Hidden', 'مخفي')}</small>
              </div>
              <div class="news-manage-actions">
                <button type="button" class="table-action" data-move="${n.id}" data-dir="-1" ${k === 0 ? 'disabled' : ''} title="${txt('Move up', 'لأعلى')}">↑</button>
                <button type="button" class="table-action" data-move="${n.id}" data-dir="1" ${k === news.length - 1 ? 'disabled' : ''} title="${txt('Move down', 'لأسفل')}">↓</button>
                <button type="button" class="table-action" data-toggle="${n.id}">${n.is_published ? txt('Hide', 'إخفاء') : txt('Show', 'إظهار')}</button>
                <button type="button" class="table-action" data-edit="${n.id}">${txt('Edit', 'تعديل')}</button>
                <button type="button" class="table-action danger-outline" data-del="${n.id}">${txt('Delete', 'حذف')}</button>
              </div>
            </div>`).join('') : `<div class="empty-state">${txt('No news yet.', 'لا توجد أخبار بعد.')}</div>`}
        </div>`,
      onOpen: root => {
        root.querySelector('[data-news-add]').onclick = () => editNews(null);
        root.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => editNews(news.find(x => x.id === b.dataset.edit)));
        root.querySelectorAll('[data-toggle]').forEach(b => b.onclick = async () => {
          const n = news.find(x => x.id === b.dataset.toggle);
          const { error } = await C.sb.from('clinic_news').update({ is_published: !n.is_published, updated_at: new Date().toISOString() }).eq('id', n.id);
          if (error) return C.toast(error.message, 'error');
          await refreshNewsBlock(true); manageNews();
        });
        root.querySelectorAll('[data-move]').forEach(b => b.onclick = async () => {
          const k = news.findIndex(x => x.id === b.dataset.move);
          const j = k + Number(b.dataset.dir);
          if (j < 0 || j >= news.length) return;
          const order = news.slice();
          [order[k], order[j]] = [order[j], order[k]];
          const results = await Promise.all(order.map((n, i) =>
            C.sb.from('clinic_news').update({ sort_order: i }).eq('id', n.id)));
          const err = results.find(r => r.error)?.error;
          if (err) return C.toast(err.message, 'error');
          await refreshNewsBlock(true); manageNews();
        });
        root.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
          const n = news.find(x => x.id === b.dataset.del);
          if (!confirm(txt(`Delete “${n.title}” permanently?`, `حذف «${n.title}» نهائياً؟`))) return;
          const { error } = await C.sb.from('clinic_news').delete().eq('id', n.id);
          if (error) return C.toast(error.message, 'error');
          if (n.image_path) await C.sb.storage.from(BUCKET).remove([n.image_path]);
          await refreshNewsBlock(true); manageNews();
        });
      }
    });
    watchModalClose();
  }

  function editNews(n) {
    hold = true;
    let file = null;
    C.showModal({
      title: n ? txt('Edit news', 'تعديل الخبر') : txt('Add news', 'إضافة خبر'),
      wide: true,
      body: `
        <form id="newsForm" class="news-form">
          <label class="news-image-pick">
            <span class="news-image-preview">${n && imgUrl(n) ? `<img src="${C.escape(imgUrl(n))}" alt="">` : `<em>🖼 ${txt('Choose a photo (optional)', 'اختر صورة (اختياري)')}</em>`}</span>
            <input id="newsImage" type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden>
          </label>
          ${n?.image_path ? `<label class="inline-check"><input id="newsRemoveImage" type="checkbox"> ${txt('Remove photo', 'إزالة الصورة')}</label>` : ''}
          <label>${txt('Headline', 'العنوان')}
            <input id="newsTitle" class="control" dir="auto" maxlength="200" required value="${C.escape(n?.title || '')}">
          </label>
          <label>${txt('Text', 'النص')}
            <textarea id="newsBody" class="control" dir="auto" rows="7" maxlength="5000">${C.escape(n?.body || '')}</textarea>
          </label>
          <label class="inline-check"><input id="newsPublished" type="checkbox" ${n ? (n.is_published ? 'checked' : '') : 'checked'}> ${txt('Show on the home page', 'إظهار في الصفحة الرئيسية')}</label>
          <div class="form-actions"><button class="primary-button compact" type="submit">${txt('Save', 'حفظ')}</button></div>
        </form>`,
      onOpen: root => {
        const input = root.querySelector('#newsImage');
        input.onchange = () => {
          file = input.files?.[0] || null;
          if (!file) return;
          if (file.size > 5 * 1024 * 1024) {
            file = null; input.value = '';
            return C.toast(txt('Photo must be under 5 MB.', 'يجب أن تكون الصورة أقل من 5 ميجا.'), 'error');
          }
          root.querySelector('.news-image-preview').innerHTML = `<img src="${URL.createObjectURL(file)}" alt="">`;
        };
        root.querySelector('#newsForm').onsubmit = async e => {
          e.preventDefault();
          const btn = root.querySelector('[type=submit]');
          btn.disabled = true;
          try {
            let image_path = n?.image_path || null;
            const oldPath = image_path;
            if (root.querySelector('#newsRemoveImage')?.checked) image_path = null;
            if (file) {
              image_path = await uploadPhoto(file);
            }
            const row = {
              title: root.querySelector('#newsTitle').value.trim(),
              body: root.querySelector('#newsBody').value.trim() || null,
              is_published: root.querySelector('#newsPublished').checked,
              image_path,
              updated_at: new Date().toISOString()
            };
            const res = n
              ? await C.sb.from('clinic_news').update(row).eq('id', n.id)
              : await C.sb.from('clinic_news').insert({ ...row, sort_order: -Math.floor(Date.now() / 1000) });
            if (res.error) throw res.error;
            if (oldPath && oldPath !== image_path) await C.sb.storage.from(BUCKET).remove([oldPath]);
            C.closeModal();
            C.toast(txt('News saved', 'تم حفظ الخبر'));
            index = 0;
            await refreshNewsBlock(true);
          } catch (err) {
            C.toast(err.message, 'error');
          } finally {
            btn.disabled = false;
          }
        };
      }
    });
    watchModalClose();
  }

  // ---------- page wrapper ----------
  const previous = window.ClinicPages?.dashboard;
  if (typeof previous !== 'function') return;

  window.ClinicPages.dashboard = async function (params = {}) {
    const result = await previous(params);
    const main = document.getElementById('mainContent');
    const welcome = main?.querySelector('.dashboard-welcome');
    if (!welcome) return result;

    // Greeting in the reader's language.
    const h2 = welcome.querySelector('h2');
    if (h2 && C.profile) h2.textContent = C.localizedPersonName(C.profile);

    if (!params.silent || !newsEl) {
      await loadNews(!params.silent);
      newsEl = buildNews();
      if (index >= visible().length) index = 0;
      start();
    }
    if (newsEl) {
      welcome.after(newsEl);
      show(index);
    }
    (newsEl || welcome).insertAdjacentHTML('afterend', quickLinksHtml());
    main.querySelectorAll('[data-home-go]').forEach(b => b.onclick = () => C.route(b.dataset.homeGo));
    return result;
  };
})();
