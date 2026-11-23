/*
 * Console d'administration KÓNÉCT, pour l'équipe, sur ordinateur.
 * Même session que l'application (stockage local « konect.session »), double vérification obligatoire pour y entrer.
 * Toutes les actions passent par l'API d'administration : rôles, motifs et journal d'audit sont contrôlés par le serveur.
 */
'use strict';
(() => {
  const app = document.getElementById('app');
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* stockage indisponible */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* stockage indisponible */ } },
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const fcfa = (n) => `${new Intl.NumberFormat('fr-FR').format(Math.round(n || 0)).replace(/ | /g, ' ')} FCFA`;
  const date = (d) => (d ? new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const day = (d) => (d ? new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : '—');
  const MARK = '<svg viewBox="0 0 512 512" aria-hidden="true"><path d="M168 128v256M168 268l152-140M214 226l122 158" fill="none" stroke="currentColor" stroke-width="54" stroke-linecap="round" stroke-linejoin="round"/><circle cx="372" cy="140" r="26" fill="#e9b7c2"/></svg>';

  /* ---------- Session et API ---------- */
  let session = store.get('konect.session');
  const setSession = (s) => { session = s; s ? store.set('konect.session', s) : store.del('konect.session'); };
  let me = null;
  let mfa = null;
  let refreshing = null;
  const refresh = () =>
    (refreshing ??= fetch('/v1/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: session?.refreshToken }) })
      .then(async (r) => { if (!r.ok) return false; const t = await r.json(); setSession({ ...session, accessToken: t.accessToken, refreshToken: t.refreshToken }); return true; })
      .catch(() => false)
      .finally(() => setTimeout(() => (refreshing = null), 0)));
  async function api(path, { method = 'GET', body, retry = true } = {}) {
    const headers = {};
    if (session?.accessToken) headers.Authorization = `Bearer ${session.accessToken}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let res;
    try {
      res = await fetch(`/v1${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    } catch {
      throw new Error(location.protocol === 'file:'
        ? 'Cette page est ouverte depuis un fichier de l’ordinateur : ouvrez-la depuis l’adresse du serveur KÓNÉCT, par exemple https://votre-service.onrender.com/console.'
        : 'Pas de connexion au serveur KÓNÉCT. S’il vient d’être mis en ligne ou s’il était en veille, attendez une minute puis réessayez.');
    }
    if (!res.ok && !(res.headers.get('content-type') || '').includes('json')) {
      throw new Error(res.status === 404 || res.status === 405
        ? 'Cette page n’est pas servie par le serveur KÓNÉCT (site statique ou mauvaise adresse) : ouvrez l’adresse du service web, par exemple https://votre-service.onrender.com/console.'
        : `Le serveur KÓNÉCT ne répond pas correctement (erreur ${res.status}). S’il démarre, attendez une minute ; sinon, consultez son journal chez l’hébergeur.`);
    }
    if (res.status === 401 && retry && session?.refreshToken && (await refresh())) return api(path, { method, body, retry: false });
    if (res.status === 401 && !path.startsWith('/auth')) { setSession(null); boot(); throw new Error('Session expirée.'); }
    if (!res.ok) {
      const e = (await res.json().catch(() => ({}))).error ?? { code: `HTTP_${res.status}`, message: 'Le serveur ne répond pas.' };
      if (['MFA_REQUIRED', 'MFA_SETUP_REQUIRED'].includes(e.code)) { mfa = null; boot(); }
      const msg = Array.isArray(e.details) && e.code === 'VALIDATION_FAILED' ? `${e.message} ${e.details.join(' · ')}` : e.message;
      throw Object.assign(new Error(msg), e, { status: res.status });
    }
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }
  const openFile = async (url) => {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${session?.accessToken}` } });
    if (!r.ok) return toast('Fichier inaccessible.', true);
    window.open(URL.createObjectURL(await r.blob()), '_blank', 'noopener');
  };

  /* ---------- Petits outils d'interface ---------- */
  const toast = (msg, bad = false) => {
    document.querySelector('.toast')?.remove();
    const t = Object.assign(document.createElement('div'), { className: `toast${bad ? ' bad' : ''}`, textContent: msg });
    t.setAttribute('role', 'status');
    document.body.append(t);
    setTimeout(() => t.remove(), 3600);
  };
  const busy = async (btn, fn) => {
    if (btn) { btn.disabled = true; btn.classList.add('wait'); }
    try { return await fn(); } catch (e) { toast(e.message || 'Erreur.', true); return undefined; } finally { if (btn) { btn.disabled = false; btn.classList.remove('wait'); } }
  };
  /** Fenêtre de saisie ; renvoie les valeurs du formulaire, ou null. */
  const modal = (title, text, fields, { ok = 'Valider', danger = false } = {}) =>
    new Promise((resolve) => {
      const veil = Object.assign(document.createElement('div'), { className: 'veil m' });
      const box = Object.assign(document.createElement('form'), { className: 'modal' });
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      box.innerHTML = `<h2>${esc(title)}</h2>${text ? `<p class="muted">${esc(text)}</p>` : ''}${fields
        .map((f) => `<label class="f" for="m-${f.name}">${esc(f.label)}</label>${f.type === 'textarea' ? `<textarea class="i" id="m-${f.name}" name="${f.name}" ${f.required === false ? '' : 'required'} minlength="${f.min ?? 4}" placeholder="${esc(f.placeholder || '')}"></textarea>` : f.type === 'select' ? `<select class="i" id="m-${f.name}" name="${f.name}">${f.options.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select>` : `<input class="i" id="m-${f.name}" name="${f.name}" type="${f.type || 'text'}" value="${esc(f.value ?? '')}" ${f.required === false ? '' : 'required'} ${f.min !== undefined && f.type !== 'number' ? `minlength="${f.min}"` : ''} placeholder="${esc(f.placeholder || '')}">`}`)
        .join('')}<div class="acts"><button type="button" class="btn ghost" data-x>Annuler</button><button class="btn${danger ? ' danger' : ''}">${esc(ok)}</button></div>`;
      const close = (v) => { veil.remove(); box.remove(); document.removeEventListener('keydown', key); resolve(v); };
      const key = (e) => e.key === 'Escape' && close(null);
      document.addEventListener('keydown', key);
      veil.onclick = () => close(null);
      box.querySelector('[data-x]').onclick = () => close(null);
      box.onsubmit = (e) => { e.preventDefault(); close(Object.fromEntries(new FormData(box))); };
      document.body.append(box, veil);
      box.querySelector('input,textarea,select')?.focus();
    });
  const reason = (title, text = 'Le motif est inscrit au journal d’audit.', ok = 'Confirmer', danger = false) =>
    modal(title, text, [{ name: 'reason', label: 'Motif', type: 'textarea', placeholder: 'Pourquoi cette action ?' }], { ok, danger }).then((v) => v?.reason?.trim() || null);
  /** Volet de droite pour un dossier (commande, livreur…). */
  let drawerClose = null;
  const drawer = (html, onMount) => {
    drawerClose?.();
    const veil = Object.assign(document.createElement('div'), { className: 'veil' });
    const d = Object.assign(document.createElement('aside'), { className: 'drawer' });
    d.setAttribute('role', 'dialog');
    d.setAttribute('aria-modal', 'true');
    d.innerHTML = html;
    const close = () => { drawerClose = null; d.classList.add('out'); veil.classList.add('out'); setTimeout(() => { d.remove(); veil.remove(); }, 220); document.removeEventListener('keydown', key); };
    const key = (e) => e.key === 'Escape' && !document.querySelector('.modal') && close();
    document.addEventListener('keydown', key);
    veil.onclick = close;
    d.addEventListener('click', (e) => e.target.closest('[data-close]') && close());
    document.body.append(veil, d);
    drawerClose = close;
    onMount?.(d, close);
    d.querySelector('[data-close]')?.focus();
  };
  const pill = (text, tone = '') => `<span class="pill ${tone}">${esc(text)}</span>`;
  const table = (cols, rows, { click } = {}) =>
    rows.length
      ? `<div class="table-wrap"><table class="t"><thead><tr>${cols.map((c) => `<th class="${c.num ? 'num' : c.acts ? 'acts' : ''}">${esc(c.h)}</th>`).join('')}</tr></thead><tbody>${rows
          .map((r, i) => `<tr${click ? ` class="click" data-row="${i}"` : ''}>${cols.map((c) => `<td class="${c.num ? 'num' : c.acts ? 'acts' : ''}">${c.v(r)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table></div>`
      : '<div class="empty"><strong>Rien à afficher</strong>Changez la recherche ou le filtre.</div>';
  const bindRows = (root, rows, fn) => root.querySelectorAll('tr[data-row]').forEach((tr) => tr.addEventListener('click', (e) => { if (!e.target.closest('button, a')) fn(rows[+tr.dataset.row]); }));
  const seg = (name, options, current) => `<div class="seg" data-seg="${name}">${options.map(([v, l]) => `<button type="button" data-v="${esc(v)}" class="${v === current ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>`;
  const qs = () => new URLSearchParams(location.hash.split('?')[1] || '');
  const setQs = (patch) => {
    const q = qs();
    for (const [k, v] of Object.entries(patch)) v === '' || v === null || v === undefined ? q.delete(k) : q.set(k, v);
    location.hash = `${location.hash.split('?')[0]}${q.toString() ? `?${q}` : ''}`;
  };
  const bindTools = (root) => {
    root.querySelectorAll('[data-seg]').forEach((s) => s.querySelectorAll('button').forEach((b) => (b.onclick = () => setQs({ [s.dataset.seg]: b.dataset.v }))));
    const search = root.querySelector('[data-search]');
    if (search) {
      let t = 0;
      search.oninput = () => { clearTimeout(t); t = setTimeout(() => setQs({ q: search.value.trim() }), 380); };
      if (document.activeElement === document.body && search.value) { search.focus(); search.setSelectionRange(search.value.length, search.value.length); }
    }
  };
  const tone = (s) => (['delivered', 'collected', 'sent', 'paid_manually', 'issued', 'refunded', 'active', 'approved'].includes(s) ? 'ok' : ['rejected', 'cancelled', 'failed', 'suspended', 'removed'].includes(s) ? 'bad' : ['requested', 'sending', 'open', 'answered', 'pending', 'needs_review', 'placed'].includes(s) ? 'warn' : '');
  const csv = (name, header, rows) => {
    const line = (a) => a.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';');
    const blob = new Blob(['﻿' + [line(header), ...rows.map(line)].join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
    a.click();
  };

  /* ---------- Entrée : connexion, double vérification ---------- */
  async function boot() {
    drawerClose?.();
    if (!session) return loginView();
    try {
      me = await api('/me');
      mfa = await api('/me/mfa');
    } catch (e) {
      if (e.status === 403 && e.code !== 'MFA_REQUIRED') return deniedView();
      if (!session) return loginView();
      app.innerHTML = `<p class="boot">${esc(e.message)}</p>`;
      return;
    }
    if (!mfa.staff) return deniedView();
    if (!mfa.enrolled) return enrollView();
    if (!mfa.sessionVerified) return verifyView();
    render();
  }

  const gate = (inner) => {
    app.innerHTML = `<div class="gate"><div class="gate-side"><div class="brand">${MARK}<div><b>KÓNÉCT</b><small>Console de l’équipe</small></div></div>
      <div><h1>La plateforme, de bout en bout.</h1><p>Vérifier les livreurs et les boutiques, suivre les commissions perçues, trancher les litiges, régler les versements. Chaque action est signée et inscrite au journal.</p></div>
      <p class="small">Accès réservé à l’équipe KÓNÉCT · double vérification obligatoire</p></div><div class="gate-form">${inner}</div></div>`;
    return app.querySelector('.gate-form');
  };

  function loginView() {
    let phone = '';
    let email = '';
    let sentTo = '';
    let needEmail = false;
    const step1 = () => {
      const f = gate(`<form id="g1"><h2>Connexion</h2><p class="muted">${needEmail ? 'Première connexion avec ce numéro : indiquez votre adresse e-mail, le code y sera envoyé.' : 'Votre numéro d’équipe ; un code arrive par e-mail.'}</p><label class="f" for="ph">Téléphone</label><input class="i" id="ph" inputmode="tel" autocomplete="tel" placeholder="01 97 12 34 56" required value="${esc(phone)}">${needEmail ? `<label class="f" for="em">Adresse e-mail</label><input class="i" id="em" type="email" autocomplete="email" required value="${esc(email)}">` : ''}<button class="btn">Recevoir le code</button></form>`);
      f.querySelector('#g1').onsubmit = (e) => {
        e.preventDefault();
        phone = f.querySelector('#ph').value.trim();
        email = f.querySelector('#em')?.value.trim() || '';
        busy(e.submitter, async () => {
          try {
            const r = await api('/auth/otp/request', { method: 'POST', body: { phone, ...(email && { email }) } });
            sentTo = r.email || email;
            step2();
          } catch (err) {
            if (err.code === 'EMAIL_REQUIRED') { needEmail = true; step1(); f.ownerDocument.querySelector('#em')?.focus(); return; }
            throw err;
          }
        });
      };
      f.querySelector(needEmail ? '#em' : '#ph').focus();
    };
    const step2 = () => {
      const f = gate(`<form id="g2"><h2>Code reçu par e-mail</h2><p class="muted">Envoyé à ${esc(sentTo)}. Regardez aussi dans les courriers indésirables.</p><input class="i code-input" id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required placeholder="······"><button class="btn">Se connecter</button><button type="button" class="btn ghost" data-back>Changer de numéro</button></form>`);
      f.querySelector('[data-back]').onclick = step1;
      f.querySelector('#g2').onsubmit = (e) => {
        e.preventDefault();
        busy(e.submitter, async () => { const t = await api('/auth/otp/verify', { method: 'POST', body: { phone, code: f.querySelector('#code').value.trim() } }); setSession({ accessToken: t.accessToken, refreshToken: t.refreshToken }); boot(); });
      };
      f.querySelector('#code').focus();
    };
    step1();
  }

  function deniedView() {
    const f = gate(`<h2>Accès réservé</h2><p class="muted">Ce compte n’a pas de rôle dans l’équipe KÓNÉCT. Un administrateur peut vous en donner un depuis la console.</p><button class="btn ghost" data-out>Se déconnecter</button>`);
    f.querySelector('[data-out]').onclick = logout;
  }

  async function enrollView() {
    const f = gate(`<h2>Activer la double vérification</h2><p class="muted">Obligatoire pour la console. Installez une application d’authentification (Google Authenticator, Microsoft Authenticator, 2FAS…), puis scannez ce code.</p><div id="setup"><p class="muted">Préparation…</p></div>
      <form id="g3"><label class="f" for="mc">Code à 6 chiffres affiché par l’application</label><input class="i code-input" id="mc" inputmode="numeric" maxlength="6" required placeholder="······"><button class="btn">Activer</button></form>`);
    try {
      const s = await api('/me/mfa/setup', { method: 'POST' });
      let qr = '';
      try {
        await new Promise((ok, ko) => { const el = Object.assign(document.createElement('script'), { src: 'vendor/qrcode.js', onload: ok, onerror: ko }); document.head.append(el); });
        const q = window.qrcode(0, 'M');
        q.addData(s.otpauthUrl);
        q.make();
        qr = q.createSvgTag({ cellSize: 4, margin: 1, scalable: true });
      } catch { /* sans QR : la clé se saisit à la main */ }
      f.querySelector('#setup').innerHTML = `<div class="qr-setup">${qr ? `<div class="qr">${qr}</div>` : ''}<div><div class="small muted">Ou saisissez cette clé :</div><div class="secret mono">${esc(s.secret.replace(/(.{4})/g, '$1 ').trim())}</div></div></div>`;
    } catch (e) {
      f.querySelector('#setup').innerHTML = `<div class="banner bad">${esc(e.message)}</div>`;
    }
    f.querySelector('#g3').onsubmit = (e) => {
      e.preventDefault();
      busy(e.submitter, async () => { await api('/me/mfa/enable', { method: 'POST', body: { code: f.querySelector('#mc').value.trim() } }); toast('Double vérification activée.'); boot(); });
    };
  }

  function verifyView() {
    const f = gate(`<form id="g4"><h2>Double vérification</h2><p class="muted">Entrez le code à 6 chiffres de votre application d’authentification. Valable 12 heures sur cet appareil.</p><input class="i code-input" id="vc" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required placeholder="······"><button class="btn">Vérifier</button><button type="button" class="btn ghost" data-out>Se déconnecter</button></form>`);
    f.querySelector('[data-out]').onclick = logout;
    const input = f.querySelector('#vc');
    const go = (btn) => busy(btn, async () => { await api('/me/mfa/verify', { method: 'POST', body: { code: input.value.trim() } }); boot(); });
    f.querySelector('#g4').onsubmit = (e) => { e.preventDefault(); go(e.submitter); };
    input.addEventListener('input', () => input.value.length === 6 && go(f.querySelector('#g4 .btn')));
    input.focus();
  }

  async function logout() {
    if (session?.refreshToken) await fetch('/v1/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: session.refreshToken }) }).catch(() => null);
    setSession(null);
    me = mfa = null;
    location.hash = '';
    boot();
  }

  /* ---------- Cadre et navigation ---------- */
  const NAV = [
    ['Pilotage', [['tableau', 'Tableau de bord'], ['commissions', 'Commissions perçues']]],
    ['Opérations', [['verifications', 'Vérifications', 'documentsPending'], ['livreurs', 'Livreurs'], ['boutiques', 'Boutiques'], ['commandes', 'Commandes'], ['litiges', 'Litiges', 'claimsOpen'], ['argent', 'Argent', 'payoutsWaiting'], ['factures', 'Factures', 'invoicesAttention'], ['produits', 'Produits']]],
    ['Plateforme', [['comptes', 'Comptes'], ['equipe', 'Équipe'], ['reglages', 'Réglages'], ['journal', 'Journal'], ['securite', 'Sécurité']]],
  ];
  const pages = {};
  let todo = {};
  const page = (key) => location.hash.slice(2).split('?')[0] || 'tableau';

  async function render() {
    const key = page();
    const view = pages[key] ? key : 'tableau';
    app.innerHTML = `<div class="shell"><nav class="rail" aria-label="Console"><div class="brand">${MARK}<div><b>KÓNÉCT</b><small>Console</small></div></div>
      ${NAV.map(([g, items]) => `<div class="nav-group nav"><span>${esc(g)}</span>${items.map(([k, l, c]) => `<a href="#/${k}" class="${k === view ? 'on' : ''}"${k === view ? ' aria-current="page"' : ''}>${esc(l)}${c && todo[c] ? `<span class="n">${todo[c]}</span>` : ''}</a>`).join('')}</div>`).join('')}
      <div class="me"><div><b>${esc(me?.fullName || 'Équipe')}</b></div><div class="muted">${esc(me?.phone || '')} · ${esc((me?.roles || []).filter((r) => !['client', 'driver'].includes(r)).join(', '))}</div><button class="btn ghost sm" data-out>Se déconnecter</button></div></nav>
      <main id="main"><p class="muted">Chargement…</p></main></div>`;
    app.querySelector('[data-out]').onclick = logout;
    const main = app.querySelector('#main');
    // Compteurs « à traiter » du menu, rafraîchis à chaque page (sans bloquer l'affichage).
    if (view !== 'tableau') api('/admin/reports/summary').then((s) => { todo = s.todo; paintBadges(); }).catch(() => null);
    try {
      await pages[view](main);
    } catch (e) {
      main.innerHTML = `<div class="head"><h1>Impossible d’afficher cette page</h1></div><div class="banner bad">${esc(e.message)}</div>`;
    }
  }
  window.addEventListener('hashchange', () => { if (me && mfa?.sessionVerified) render(); });
  const paintBadges = () =>
    app.querySelectorAll('.nav a').forEach((a) => {
      const k = a.getAttribute('href').slice(2);
      const c = NAV.flatMap(([, i]) => i).find(([x]) => x === k)?.[2];
      if (c) { a.querySelector('.n')?.remove(); if (todo[c]) a.insertAdjacentHTML('beforeend', `<span class="n">${todo[c]}</span>`); }
    });
  const head = (title, sub = '', tools = '') => `<div class="head"><div><h1>${esc(title)}</h1>${sub ? `<p>${sub}</p>` : ''}</div><div class="tools">${tools}</div></div>`;
  const period = () => {
    const d = Number(qs().get('jours') || 30);
    const to = new Date();
    return { days: d, from: new Date(to.getTime() - d * 86400_000).toISOString(), to: to.toISOString() };
  };
  const periodSeg = () => seg('jours', [['7', '7 jours'], ['30', '30 jours'], ['90', '90 jours'], ['365', '12 mois']], String(period().days));

  /* ---------- Tableau de bord ---------- */
  pages.tableau = async (main) => {
    const p = period();
    const [s, byDay, ledger] = await Promise.all([
      api(`/admin/reports/summary?from=${p.from}&to=${p.to}`),
      api(`/admin/reports/commissions?group=day&from=${p.from}&to=${p.to}`),
      api('/admin/ledger/check').catch(() => null),
    ]);
    todo = s.todo;
    // Une barre par jour de la période, y compris les jours sans commande.
    const map = new Map(byDay.rows.map((r) => [r.key, r.total]));
    const days = [];
    for (let i = Math.min(p.days, 90) - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400_000);
      const k = d.toLocaleDateString('en-CA', { timeZone: 'Africa/Porto-Novo' });
      days.push([k, map.get(k) || 0]);
    }
    const max = Math.max(1, ...days.map(([, v]) => v));
    main.innerHTML = `${head('Tableau de bord', `Du ${day(p.from)} au ${day(p.to)}.`, periodSeg())}
      <div class="dash">
        <div class="panel hero-figure"><div class="label">Commissions perçues</div><div class="big">${fcfa(s.commissions.total)}</div>
          <div class="split"><span>Sur les ventes <b>${fcfa(s.commissions.shop)}</b></span><span>Sur les courses <b>${fcfa(s.commissions.driver)}</b></span></div>
          <div class="bars" role="img" aria-label="Commissions par jour">${days.map(([k, v]) => `<i class="${v ? '' : 'zero'}" style="height:${v ? Math.max(4, (v / max) * 100) : 2}%" title="${esc(k)} : ${esc(fcfa(v))}"></i>`).join('')}</div>
          <div class="bars-legend"><span>${esc(day(days[0]?.[0]))}</span><span>${esc(day(days[days.length - 1]?.[0]))}</span></div></div>
        <div class="panel"><h2>À traiter</h2><div class="todo">
          ${[['verifications', 'Pièces à vérifier', s.todo.documentsPending], ['litiges', 'Réclamations ouvertes', s.todo.claimsOpen], ['argent', 'Versements à valider', s.todo.payoutsWaiting], ['factures', 'Factures en échec', s.todo.invoicesAttention]].map(([k, l, n]) => `<a href="#/${k}"><span>${l}</span><span class="count${n ? '' : ' zero'}">${n}</span></a>`).join('')}</div></div>
      </div>
      <div class="grid2" style="margin-top:16px">
        <div class="panel"><h2>Ventes</h2><ul class="ledger-list">
          <li><span>Commandes remises</span><b>${s.orders.completed}</b></li><li><span>Volume payé par les clients</span><b>${fcfa(s.sales.gmv)}</b></li>
          <li><span>dont articles</span><b>${fcfa(s.sales.items)}</b></li><li><span>dont livraisons</span><b>${fcfa(s.sales.deliveryFees)}</b></li>
          <li><span>Panier moyen</span><b>${fcfa(s.sales.averageBasket)}</b></li><li><span>Commandes passées</span><b>${s.orders.placed}</b></li></ul></div>
        <div class="panel"><h2>Incidents et argent</h2><ul class="ledger-list">
          <li><span>Commandes refusées</span><b>${s.orders.rejected}</b></li><li><span>Colis signalés absents</span><b>${s.orders.missing} · ${fcfa(s.refunds.missing)}</b></li>
          <li><span>Remboursements de réclamations</span><b>${fcfa(s.refunds.claims)}</b></li><li><span>dont pris en charge par KÓNÉCT</span><b>${fcfa(s.refunds.platformCost)}</b></li>
          <li><span>Versements payés</span><b>${fcfa(s.payouts.paid)}</b></li><li><span>Nouveaux comptes · boutiques</span><b>${s.growth.newUsers} · ${s.growth.newShops}</b></li></ul></div>
        ${ledger ? `<div class="panel"><h2>Grand livre ${pill(ledger.balanced && ledger.fundsCoverWallets ? 'Équilibré' : 'À vérifier', ledger.balanced && ledger.fundsCoverWallets ? 'ok' : 'bad')}</h2><ul class="ledger-list">
          <li><span>Fonds chez FedaPay</span><b>${fcfa(ledger.fedapayFunds)}</b></li><li><span>Portefeuilles des clients</span><b>${fcfa(ledger.walletsTotal)}</b></li>
          <li><span>Dû aux boutiques</span><b>${fcfa(ledger.shopsOwed)}</b></li><li><span>Dû aux livreurs</span><b>${fcfa(ledger.driversOwed)}</b></li>
          <li><span>Commandes en cours (bloqué)</span><b>${fcfa(ledger.escrow)}</b></li><li><span>Versements en cours</span><b>${fcfa(ledger.payoutsPending)}</b></li></ul></div>` : ''}
      </div>`;
    bindTools(main);
    paintBadges();
  };

  /* ---------- Commissions ---------- */
  pages.commissions = async (main) => {
    const p = period();
    const group = qs().get('par') || 'day';
    const r = await api(`/admin/reports/commissions?group=${group}&from=${p.from}&to=${p.to}`);
    const total = r.rows.reduce((a, x) => ({ orders: a.orders + x.orders, items: a.items + x.items, shop: a.shop + x.shopCommission, driver: a.driver + x.driverCommission }), { orders: 0, items: 0, shop: 0, driver: 0 });
    main.innerHTML = `${head('Commissions perçues', `Commandes remises du ${day(p.from)} au ${day(p.to)}, même calcul que le règlement de chaque commande.`, `${seg('par', [['day', 'Par jour'], ['month', 'Par mois'], ['shop', 'Par boutique']], group)}${periodSeg()}<button class="btn ghost" data-csv>Exporter (CSV)</button>`)}
      <div class="panel">${table(
        [
          { h: group === 'shop' ? 'Boutique' : group === 'month' ? 'Mois' : 'Jour', v: (x) => esc(group === 'shop' ? x.label : group === 'month' ? x.label : day(x.label)) },
          { h: 'Commandes', num: true, v: (x) => x.orders },
          { h: 'Ventes (articles)', num: true, v: (x) => fcfa(x.items) },
          { h: 'Sur les ventes', num: true, v: (x) => fcfa(x.shopCommission) },
          { h: 'Sur les courses', num: true, v: (x) => fcfa(x.driverCommission) },
          { h: 'Total', num: true, v: (x) => `<b>${fcfa(x.total)}</b>` },
        ],
        r.rows,
      )}${r.rows.length ? `<div class="pad row between"><span class="muted">${total.orders} commandes · ${fcfa(total.items)} de ventes</span><b style="font-size:18px;color:var(--wine)">${fcfa(total.shop + total.driver)}</b></div>` : ''}</div>`;
    bindTools(main);
    main.querySelector('[data-csv]').onclick = () => csv(`commissions-${group}.csv`, ['Clé', 'Commandes', 'Ventes', 'Commission ventes', 'Commission courses', 'Total'], r.rows.map((x) => [x.label, x.orders, x.items, x.shopCommission, x.driverCommission, x.total]));
  };

  /* ---------- Vérifications ---------- */
  pages.verifications = async (main) => {
    const type = qs().get('type') || '';
    const list = await api(`/admin/verifications?limit=100${type ? `&subjectType=${type}` : ''}`);
    main.innerHTML = `${head('Vérifications', 'Pièces déposées par les boutiques et les livreurs, les plus anciennes d’abord. Un livreur reçoit des courses quand toutes ses pièces sont acceptées.', seg('type', [['', 'Toutes'], ['driver', 'Livreurs'], ['shop', 'Boutiques']], type))}
      <div class="panel">${table(
        [
          { h: 'Pour', v: (d) => `${esc(d.subjectName || '—')}<span class="sub">${d.subjectType === 'shop' ? 'Boutique' : 'Livreur'}</span>` },
          { h: 'Pièce', v: (d) => esc(d.docLabel) },
          { h: 'Déposée', v: (d) => date(d.submittedAt) },
          { h: '', acts: true, v: (d) => `<button class="btn ghost sm" data-file="${esc(d.fileUrl)}">Voir</button>${d.subjectType === 'driver' ? `<button class="btn ghost sm" data-driver="${esc(d.subjectId)}">Dossier</button>` : ''}<button class="btn ok sm" data-ok="${d.id}">Accepter</button><button class="btn danger sm" data-no="${d.id}">Refuser</button>` },
        ],
        list,
      )}</div>`;
    bindTools(main);
    bindDocActions(main, () => render());
    main.querySelectorAll('[data-driver]').forEach((b) => (b.onclick = () => driverDrawer(b.dataset.driver)));
  };
  const bindDocActions = (root, after) => {
    root.querySelectorAll('[data-file]').forEach((b) => (b.onclick = () => openFile(b.dataset.file)));
    root.querySelectorAll('[data-ok]').forEach((b) => (b.onclick = () => busy(b, async () => { await api(`/admin/documents/${b.dataset.ok}/decision`, { method: 'POST', body: { decision: 'approve' } }); toast('Pièce acceptée.'); after(); })));
    root.querySelectorAll('[data-no]').forEach((b) => (b.onclick = async () => {
      const r = await reason('Refuser la pièce', 'Le motif est montré à la personne, qui pourra déposer une nouvelle pièce.', 'Refuser', true);
      if (r) busy(b, async () => { await api(`/admin/documents/${b.dataset.no}/decision`, { method: 'POST', body: { decision: 'reject', reason: r } }); toast('Pièce refusée.'); after(); });
    }));
  };

  /* ---------- Livreurs ---------- */
  pages.livreurs = async (main) => {
    const state = qs().get('etat') || 'pending';
    const q = qs().get('q') || '';
    const list = await api(`/admin/drivers?state=${state}&limit=100${q ? `&q=${encodeURIComponent(q)}` : ''}`);
    main.innerHTML = `${head('Livreurs', 'Identité, véhicule, pièces, zones et confiance. Ouvrez un dossier pour valider les informations fournies.', `<input class="i search" data-search placeholder="Nom, téléphone, plaque" value="${esc(q)}" aria-label="Rechercher">${seg('etat', [['pending', 'À vérifier'], ['verified', 'Vérifiés'], ['all', 'Tous']], state)}`)}
      <div class="panel">${table(
        [
          { h: 'Livreur', v: (d) => `<b>${esc(d.name || 'Sans nom')}</b><span class="sub">${esc(d.phone)}</span>` },
          { h: 'Véhicule', v: (d) => `${esc(d.vehicleType)}<span class="sub mono">${esc(d.plate)}</span>` },
          { h: 'Zone', v: (d) => esc(d.homeZone) },
          { h: 'Pièces', v: (d) => `${d.documents.approved} acceptée(s)${d.documents.pending ? ` · ${pill(`${d.documents.pending} à voir`, 'warn')}` : ''}${d.documents.rejected ? ` · ${pill(`${d.documents.rejected} refusée(s)`, 'bad')}` : ''}` },
          { h: 'Confiance', v: (d) => (d.trust ? `${pill(d.trust.label, d.trust.level === 'watch' ? 'bad' : d.trust.level === 'new' ? '' : 'ok')}${d.trust.level !== 'new' ? ` <span class="muted">${d.trust.score}</span>` : ''}` : '—') },
          { h: 'État', v: (d) => (d.status === 'suspended' ? pill('Suspendu', 'bad') : d.verified ? pill('Vérifié', 'ok') : pill('En attente', 'warn')) },
        ],
        list,
        { click: true },
      )}</div>`;
    bindTools(main);
    bindRows(main, list, (d) => driverDrawer(d.id));
  };
  async function driverDrawer(id) {
    const d = await api(`/admin/drivers/${id}`).catch((e) => { toast(e.message, true); return null; });
    if (!d) return;
    drawer(
      `<header><div><h2>${esc(d.name || 'Livreur')}</h2><div class="muted">${esc(d.phone)} · inscrit le ${day(d.createdAt)}</div></div><button class="btn ghost sm" data-close>Fermer</button></header>
      <section><div class="row wrap" style="gap:8px">${d.status === 'suspended' ? pill('Compte suspendu', 'bad') : pill('Compte actif', 'ok')}${d.verified ? pill(`Vérifié le ${day(d.verifiedAt)}`, 'ok') : pill('Pas encore vérifié', 'warn')}${pill(`Confiance : ${d.trust.label}${d.trust.level !== 'new' ? ` · ${d.trust.score}` : ''}`, d.trust.level === 'watch' ? 'bad' : 'wine')}</div>
        ${d.suspendedReason ? `<p class="muted small">Motif de suspension : ${esc(d.suspendedReason)}</p>` : ''}</section>
      <section><h3>Informations fournies</h3><dl class="kv"><dt>Véhicule</dt><dd>${esc(d.vehicleType)}</dd><dt>Plaque</dt><dd class="mono">${esc(d.plate)}</dd><dt>Paiement</dt><dd>${esc(d.payout.method.toUpperCase())} · ${esc(d.payout.number)}</dd><dt>Zones</dt><dd>${d.zones.map((z) => esc(z.name)).join(', ') || '—'}</dd><dt>Courses livrées</dt><dd>${d.deliveries.delivered}</dd><dt>Note moyenne</dt><dd>${d.trust.rating.average ? `${String(d.trust.rating.average).replace('.', ',')} / 5 (${d.trust.rating.count} avis)` : 'Pas encore d’avis'}</dd><dt>Incidents</dt><dd>${d.trust.upheldClaims}</dd>${d.deliveries.returnsPending ? `<dt>Colis à rapporter</dt><dd>${pill(String(d.deliveries.returnsPending), 'warn')}</dd>` : ''}</dl></section>
      <section><h3>Pièces</h3>${d.documents.length ? d.documents.map((x) => `<div class="doc-row"><div><b>${esc(x.docLabel)}</b><div class="muted small">Déposée le ${date(x.submittedAt)}${x.reason ? ` · ${esc(x.reason)}` : ''}</div></div><div class="row">${pill(x.status === 'approved' ? 'Acceptée' : x.status === 'rejected' ? 'Refusée' : 'À vérifier', tone(x.status))}<button class="btn ghost sm" data-file="${esc(x.fileUrl)}">Voir</button>${x.status === 'pending' ? `<button class="btn ok sm" data-ok="${x.id}">Accepter</button><button class="btn danger sm" data-no="${x.id}">Refuser</button>` : ''}</div></div>`).join('') : '<p class="muted">Aucune pièce déposée.</p>'}</section>
      <section><h3>Dernières courses</h3>${d.deliveries.recent.length ? table([{ h: 'Commande', v: (r) => esc(r.number) }, { h: 'État', v: (r) => pill(r.status === 'delivered' ? 'Livrée' : r.status === 'cancelled' ? 'Annulée' : r.status, tone(r.status)) + (r.returnStatus ? ` ${pill(r.returnStatus === 'pending' ? 'Retour à faire' : 'Rapporté', r.returnStatus === 'pending' ? 'warn' : 'ok')}` : '') }, { h: 'Date', v: (r) => day(r.deliveredAt || r.createdAt) }, { h: 'Course', num: true, v: (r) => fcfa(r.fee) }], d.deliveries.recent) : '<p class="muted">Aucune course.</p>'}</section>
      <section class="row">${d.status === 'suspended' ? '<button class="btn" data-react>Réactiver le compte</button>' : '<button class="btn danger" data-susp>Suspendre le compte</button>'}</section>`,
      (el, close) => {
        bindDocActions(el, () => { close(); driverDrawer(id); });
        el.querySelector('[data-susp]')?.addEventListener('click', async (e) => { const r = await reason('Suspendre ce livreur', 'Il ne reçoit plus de course et ne peut plus se connecter.', 'Suspendre', true); if (r) busy(e.target, async () => { await api(`/admin/users/${id}/suspend`, { method: 'POST', body: { reason: r } }); toast('Compte suspendu.'); close(); driverDrawer(id); }); });
        el.querySelector('[data-react]')?.addEventListener('click', async (e) => { const r = await reason('Réactiver ce livreur'); if (r) busy(e.target, async () => { await api(`/admin/users/${id}/reactivate`, { method: 'POST', body: { reason: r } }); toast('Compte réactivé.'); close(); driverDrawer(id); }); });
      },
    );
  }

  /* ---------- Boutiques ---------- */
  pages.boutiques = async (main) => {
    const q = qs().get('q') || '';
    const st = qs().get('etat') || '';
    const r = await api(`/admin/shops?limit=100${q ? `&q=${encodeURIComponent(q)}` : ''}${st === 'suspended' ? '&status=suspended' : st === 'unverified' ? '&verified=false' : ''}`);
    main.innerHTML = `${head('Boutiques', '', `<input class="i search" data-search placeholder="Nom de la boutique" value="${esc(q)}" aria-label="Rechercher">${seg('etat', [['', 'Toutes'], ['unverified', 'Non vérifiées'], ['suspended', 'Suspendues']], st)}`)}
      <div class="panel">${table(
        [
          { h: 'Boutique', v: (s) => `<b>${esc(s.name)}</b><span class="sub">${esc(s.slug)}</span>` },
          { h: 'Zone', v: (s) => esc(s.zoneCode) },
          { h: 'Produits', num: true, v: (s) => s.activeProducts },
          { h: 'Vérification', v: (s) => (s.verified ? pill('Vérifiée', 'ok') : s.pendingDocuments ? pill(`${s.pendingDocuments} pièce(s) à voir`, 'warn') : pill('Non vérifiée')) },
          { h: 'État', v: (s) => (s.status === 'suspended' ? `${pill('Suspendue', 'bad')}<span class="sub">${esc(s.suspendedReason || '')}</span>` : pill('Active', 'ok')) },
          { h: '', acts: true, v: (s) => `<a class="btn ghost sm" href="/app/#/boutique/${esc(s.slug)}" target="_blank" rel="noopener">Voir</a>${s.status === 'suspended' ? `<button class="btn sm" data-react="${s.id}">Réactiver</button>` : `<button class="btn danger sm" data-susp="${s.id}">Suspendre</button>`}` },
        ],
        r.items,
      )}</div>`;
    bindTools(main);
    main.querySelectorAll('[data-susp]').forEach((b) => (b.onclick = async () => { const x = await reason('Suspendre la boutique', 'Elle disparaît de la marketplace ; les commandes en cours restent à traiter.', 'Suspendre', true); if (x) busy(b, async () => { await api(`/admin/shops/${b.dataset.susp}/suspend`, { method: 'POST', body: { reason: x } }); toast('Boutique suspendue.'); render(); }); }));
    main.querySelectorAll('[data-react]').forEach((b) => (b.onclick = async () => { const x = await reason('Réactiver la boutique'); if (x) busy(b, async () => { await api(`/admin/shops/${b.dataset.react}/reactivate`, { method: 'POST', body: { reason: x } }); toast('Boutique réactivée.'); render(); }); }));
  };

  /* ---------- Commandes ---------- */
  const ORDER_FILTERS = [['', 'Toutes'], ['placed', 'En attente'], ['in_delivery', 'En livraison'], ['delivered', 'Livrées'], ['collected', 'Retirées'], ['missing', 'Colis absents'], ['cancelled', 'Annulées']];
  pages.commandes = async (main) => {
    const q = qs().get('q') || '';
    const st = qs().get('etat') || '';
    const list = await api(`/admin/orders?limit=100${q ? `&q=${encodeURIComponent(q)}` : ''}${st ? `&status=${st}` : ''}`);
    main.innerHTML = `${head('Commandes', 'Recherche par numéro, boutique ou téléphone du client.', `<input class="i search" data-search placeholder="K1234, boutique, 01 97…" value="${esc(q)}" aria-label="Rechercher">${seg('etat', ORDER_FILTERS, st)}`)}
      <div class="panel">${table(
        [
          { h: 'Commande', v: (o) => `<b>${esc(o.number)}</b><span class="sub">${o.fulfillment === 'pickup' ? 'Retrait' : 'Livraison'}</span>` },
          { h: 'Boutique', v: (o) => esc(o.shopName) },
          { h: 'Client', v: (o) => `${esc(o.client.name || 'Client')}<span class="sub">${esc(o.client.phone)}</span>` },
          { h: 'État', v: (o) => `${pill(o.statusLabel, tone(o.status))}${o.missingReportedAt ? ` ${pill('Colis absent', 'bad')}` : ''}` },
          { h: 'Date', v: (o) => date(o.createdAt) },
          { h: 'Total', num: true, v: (o) => fcfa(o.total) },
        ],
        list,
        { click: true },
      )}</div>`;
    bindTools(main);
    bindRows(main, list, (o) => orderDrawer(o.id));
  };
  async function orderDrawer(id) {
    const o = await api(`/admin/orders/${id}`).catch((e) => { toast(e.message, true); return null; });
    if (!o) return;
    const step = (l, t) => (t ? `<dt>${l}</dt><dd>${date(t)}</dd>` : '');
    drawer(
      `<header><div><h2>Commande ${esc(o.number)}</h2><div class="muted">${esc(o.shop.name)} · ${o.fulfillment === 'pickup' ? 'retrait en boutique' : 'livraison'}</div></div><button class="btn ghost sm" data-close>Fermer</button></header>
      <section><div class="row wrap">${pill(o.statusLabel, tone(o.status))}${o.missingReportedAt ? pill(`Colis absent (${o.missingStage === 'driver' ? 'chez le livreur' : 'jamais parti'})`, 'bad') : ''}${o.codeAttempts ? pill(`${o.codeAttempts} code(s) faux`, 'warn') : ''}</div>${o.closedReason ? `<p class="muted small">${esc(o.closedReason)}</p>` : ''}</section>
      <section><h3>Montants</h3><dl class="kv"><dt>Articles</dt><dd>${fcfa(o.itemsTotal)}</dd><dt>Livraison</dt><dd>${fcfa(o.deliveryFee)}</dd><dt>Total payé</dt><dd>${fcfa(o.total)}</dd><dt>Commission sur la vente</dt><dd>${fcfa(o.shopCommission)}</dd><dt>Commission sur la course</dt><dd>${fcfa(o.driverCommission)}</dd></dl></section>
      <section><h3>Articles</h3>${o.items.map((i) => `<div class="row between" style="padding:4px 0"><span>${i.quantity} × ${esc(i.name)} <span class="muted">${esc(i.variantLabel)}</span></span><span>${fcfa(i.lineTotal)}</span></div>`).join('')}</section>
      <section><h3>Personnes</h3><dl class="kv"><dt>Client</dt><dd>${esc(o.client.name || 'Client')} · ${esc(o.client.phone)}</dd><dt>Boutique</dt><dd>${esc(o.shop.name)} · ${esc(o.shop.phone)}</dd>${o.delivery?.driver ? `<dt>Livreur</dt><dd><a href="#" data-driver="${esc(o.delivery.driver.id)}">${esc(o.delivery.driver.name || 'Livreur')}</a> · ${esc(o.delivery.driver.phone)}</dd>` : ''}</dl></section>
      <section><h3>Étapes</h3><dl class="kv">${step('Passée', o.createdAt)}${step('Acceptée', o.acceptedAt)}${step('Prête', o.readyAt)}${step('Livreur assigné', o.delivery?.assignedAt)}${step('Colis retiré', o.delivery?.pickedUpAt)}${step('Remise', o.completedAt)}${step('Colis signalé absent', o.missingReportedAt)}${step('Colis rapporté', o.delivery?.returnedAt)}</dl></section>
      ${o.invoices.length ? `<section><h3>Factures</h3>${o.invoices.map((i) => `<div class="doc-row"><div><b>${esc(i.number || 'En préparation')}</b><div class="muted small">${i.type === 'FA' ? 'Avoir' : 'Vente'} · ${i.kind === 'emecef' ? 'e-MECeF' : 'KÓNÉCT'}${i.error ? ` · ${esc(i.error)}` : ''}</div></div>${pill(i.status, tone(i.status))}</div>`).join('')}</section>` : ''}
      ${o.claim ? `<section><h3>Réclamation ${esc(o.claim.number)}</h3><p>${pill(o.claim.status, tone(o.claim.status))} ${o.claim.refundAmount ? fcfa(o.claim.refundAmount) : ''}</p></section>` : ''}
      <section><h3>Écritures comptables</h3>${o.ledger.map((e) => `<div class="row between small" style="padding:3px 0"><span>${esc(e.memo)} <span class="muted mono">${esc(e.kind)}</span></span><span class="muted">${date(e.createdAt)}</span></div>`).join('') || '<p class="muted">Aucune.</p>'}</section>
      <section><h3>Journal</h3>${o.audit.map((a) => `<div class="row between small" style="padding:3px 0"><span class="mono">${esc(a.action)}</span><span class="muted">${date(a.createdAt)}</span></div>`).join('') || '<p class="muted">Rien.</p>'}</section>`,
      (el) => el.querySelector('[data-driver]')?.addEventListener('click', (e) => { e.preventDefault(); driverDrawer(e.target.dataset.driver); }),
    );
  }

  /* ---------- Litiges ---------- */
  pages.litiges = async (main) => {
    const list = await api('/admin/claims?limit=100');
    main.innerHTML = `${head('Litiges', 'Réclamations des clients après réception. La boutique répond, l’équipe tranche : remboursement sur le portefeuille du client, ou refus motivé.')}
      <div class="panel">${table(
        [
          { h: 'Réclamation', v: (c) => `<b>${esc(c.number)}</b><span class="sub">${esc(c.orderNumber)} · ${esc(c.shopName)}</span>` },
          { h: 'Motif', v: (c) => `${esc(c.reasonLabel)}<span class="sub">${esc(c.description).slice(0, 90)}</span>` },
          { h: 'Réponse de la boutique', v: (c) => (c.shopResponse ? esc(c.shopResponse).slice(0, 90) : '<span class="muted">Pas encore</span>') },
          { h: 'État', v: (c) => pill(c.statusLabel, tone(c.status)) },
          { h: 'Demandé', num: true, v: (c) => fcfa(c.requestedAmount) },
          { h: '', acts: true, v: (c) => `${c.photoUrl ? `<button class="btn ghost sm" data-file="${esc(c.photoUrl)}">Photo</button>` : ''}${['open', 'answered'].includes(c.status) ? `<button class="btn sm" data-decide="${c.id}">Trancher</button>` : ''}` },
        ],
        list,
      )}</div>`;
    main.querySelectorAll('[data-file]').forEach((b) => (b.onclick = () => openFile(b.dataset.file)));
    main.querySelectorAll('[data-decide]').forEach((b) => (b.onclick = async () => {
      const c = list.find((x) => x.id === b.dataset.decide);
      const v = await modal(`Trancher ${c.number}`, `${c.orderNumber} · ${c.shopName} · ${fcfa(c.requestedAmount)} demandés sur ${fcfa(c.orderTotal)}.`, [
        { name: 'outcome', label: 'Décision', type: 'select', options: [['refund', 'Rembourser le client'], ['reject', 'Refuser la réclamation']] },
        { name: 'amount', label: 'Montant remboursé (FCFA)', type: 'number', value: c.requestedAmount, required: false },
        { name: 'chargedTo', label: 'Pris sur', type: 'select', options: [['shop', 'Le solde de la boutique'], ['platform', 'KÓNÉCT (geste commercial)']] },
        { name: 'note', label: 'Explication, lue par le client et la boutique', type: 'textarea' },
      ]);
      if (!v) return;
      busy(b, async () => {
        await api(`/admin/claims/${c.id}/decision`, { method: 'POST', body: v.outcome === 'refund' ? { outcome: 'refund', amount: Math.round(+v.amount), chargedTo: v.chargedTo, note: v.note } : { outcome: 'reject', note: v.note } });
        toast('Décision enregistrée.');
        render();
      });
    }));
  };

  /* ---------- Argent ---------- */
  pages.argent = async (main) => {
    const st = qs().get('etat') || '';
    const list = await api(`/admin/payouts?limit=100${st ? `&status=${st}` : ''}`);
    main.innerHTML = `${head('Argent', 'Versements aux boutiques et aux livreurs, retraits des clients. Envoi par FedaPay (versements activés par le support FedaPay), ou paiement à la main avec sa référence.', seg('etat', [['', 'Tous'], ['requested', 'À valider'], ['sending', 'En cours'], ['sent', 'Versés'], ['failed', 'En échec']], st))}
      <div class="panel">${table(
        [
          { h: 'Versement', v: (p) => `<b>${esc(p.number)}</b><span class="sub">${p.beneficiaryType === 'shop' ? 'Boutique' : p.beneficiaryType === 'client' ? 'Retrait client' : 'Livreur'}</span>` },
          { h: 'Bénéficiaire', v: (p) => `${esc(p.beneficiaryName || '')}<span class="sub">${esc(p.recipientName)}</span>` },
          { h: 'Mobile Money', v: (p) => `${esc(p.method.toUpperCase())}<span class="sub">${esc(p.phone)}</span>` },
          { h: 'État', v: (p) => `${pill(p.statusLabel, tone(p.status))}${p.reason ? `<span class="sub">${esc(p.reason)}</span>` : ''}${p.manualReference ? `<span class="sub">Réf. ${esc(p.manualReference)}</span>` : ''}` },
          { h: 'Demandé', v: (p) => date(p.createdAt) },
          { h: 'Montant', num: true, v: (p) => `<b>${fcfa(p.amount)}</b>` },
          { h: '', acts: true, v: (p) => (p.status === 'requested' ? `${p.method !== 'celtiis' ? `<button class="btn sm" data-send="${p.id}">Envoyer</button>` : ''}<button class="btn ghost sm" data-manual="${p.id}">Payé à la main</button><button class="btn danger sm" data-refuse="${p.id}">Refuser</button>` : p.status === 'sending' ? `<button class="btn ghost sm" data-sync="${p.id}">Relire</button>` : '') },
        ],
        list,
      )}</div>`;
    bindTools(main);
    const after = (msg) => { toast(msg); render(); };
    main.querySelectorAll('[data-send]').forEach((b) => (b.onclick = () => busy(b, async () => { await api(`/admin/payouts/${b.dataset.send}/approve`, { method: 'POST' }); after('Envoi lancé par FedaPay.'); })));
    main.querySelectorAll('[data-sync]').forEach((b) => (b.onclick = () => busy(b, async () => { await api(`/admin/payouts/${b.dataset.sync}/sync`, { method: 'POST' }); after('État relu chez FedaPay.'); })));
    main.querySelectorAll('[data-manual]').forEach((b) => (b.onclick = async () => { const v = await modal('Versement payé à la main', 'Indiquez la référence du paiement (numéro de transaction Mobile Money).', [{ name: 'reference', label: 'Référence', min: 3 }]); if (v) busy(b, async () => { await api(`/admin/payouts/${b.dataset.manual}/paid-manually`, { method: 'POST', body: { reference: v.reference } }); after('Versement marqué payé.'); }); }));
    main.querySelectorAll('[data-refuse]').forEach((b) => (b.onclick = async () => { const r = await reason('Refuser le versement', 'L’argent revient au solde du bénéficiaire ; le motif lui est montré.', 'Refuser', true); if (r) busy(b, async () => { await api(`/admin/payouts/${b.dataset.refuse}/reject`, { method: 'POST', body: { reason: r } }); after('Versement refusé.'); }); }));
  };

  /* ---------- Factures ---------- */
  pages.factures = async (main) => {
    const st = qs().get('etat') || '';
    const list = await api(`/admin/invoices?limit=100${st ? `&status=${st}` : ''}`);
    main.innerHTML = `${head('Factures', 'Facture normalisée e-MECeF quand la boutique a renseigné son IFU et son jeton, sinon facture KÓNÉCT. Une facture « à vérifier » a peut-être été certifiée par la DGI : contrôlez dans l’espace e-MECeF de la boutique avant de relancer.', seg('etat', [['', 'Toutes'], ['failed', 'En échec'], ['needs_review', 'À vérifier'], ['issued', 'Émises']], st))}
      <div class="panel">${table(
        [
          { h: 'Facture', v: (i) => `<b>${esc(i.number || 'En préparation')}</b><span class="sub">${esc(i.typeLabel)}</span>` },
          { h: 'Commande', v: (i) => `${esc(i.orderNumber)}<span class="sub">${esc(i.shopName)}</span>` },
          { h: 'Type', v: (i) => `${pill(i.kind === 'emecef' ? 'e-MECeF' : 'KÓNÉCT', i.kind === 'emecef' ? 'ok' : 'wine')}${i.test ? ` ${pill('test')}` : ''}` },
          { h: 'État', v: (i) => `${pill(i.statusLabel, tone(i.status))}${i.error ? `<span class="sub">${esc(i.error)}</span>` : ''}` },
          { h: 'Montant', num: true, v: (i) => fcfa(i.total) },
          { h: '', acts: true, v: (i) => `${i.shareToken ? `<a class="btn ghost sm" href="/app/#/f/${esc(i.shareToken)}" target="_blank" rel="noopener">Voir</a>` : ''}${['failed', 'needs_review'].includes(i.status) ? `<button class="btn sm" data-retry="${i.id}">Relancer</button>` : ''}` },
        ],
        list,
      )}</div>`;
    bindTools(main);
    main.querySelectorAll('[data-retry]').forEach((b) => (b.onclick = () => busy(b, async () => { await api(`/admin/invoices/${b.dataset.retry}/retry`, { method: 'POST' }); toast('Facture relancée.'); setTimeout(render, 1200); })));
  };

  /* ---------- Produits ---------- */
  pages.produits = async (main) => {
    const q = qs().get('q') || '';
    const st = qs().get('etat') || '';
    const list = await api(`/admin/products?limit=100${q ? `&q=${encodeURIComponent(q)}` : ''}${st ? `&status=${st}` : ''}`);
    main.innerHTML = `${head('Produits', 'Modération du catalogue : un produit retiré disparaît de la marketplace, avec un motif montré à la boutique.', `<input class="i search" data-search placeholder="Produit ou boutique" value="${esc(q)}" aria-label="Rechercher">${seg('etat', [['', 'Tous'], ['active', 'En vente'], ['removed', 'Retirés']], st)}`)}
      <div class="panel">${table(
        [
          { h: 'Produit', v: (p) => `<b>${esc(p.name)}</b>${p.removedReason ? `<span class="sub">${esc(p.removedReason)}</span>` : ''}` },
          { h: 'Boutique', v: (p) => esc(p.shopName) },
          { h: 'État', v: (p) => pill(p.status === 'active' ? 'En vente' : p.status === 'removed' ? 'Retiré' : p.status === 'hidden' ? 'Masqué' : 'Archivé', tone(p.status)) },
          { h: 'Prix', num: true, v: (p) => fcfa(p.price) },
          { h: '', acts: true, v: (p) => `<a class="btn ghost sm" href="/app/#/produit/${esc(p.id)}" target="_blank" rel="noopener">Voir</a>${p.status === 'removed' ? `<button class="btn sm" data-restore="${p.id}">Rétablir</button>` : `<button class="btn danger sm" data-remove="${p.id}">Retirer</button>`}` },
        ],
        list,
      )}</div>`;
    bindTools(main);
    main.querySelectorAll('[data-remove]').forEach((b) => (b.onclick = async () => { const r = await reason('Retirer ce produit', 'Le motif est montré à la boutique.', 'Retirer', true); if (r) busy(b, async () => { await api(`/admin/products/${b.dataset.remove}/remove`, { method: 'POST', body: { reason: r } }); toast('Produit retiré.'); render(); }); }));
    main.querySelectorAll('[data-restore]').forEach((b) => (b.onclick = async () => { const r = await reason('Rétablir ce produit'); if (r) busy(b, async () => { await api(`/admin/products/${b.dataset.restore}/restore`, { method: 'POST', body: { reason: r } }); toast('Produit rétabli.'); render(); }); }));
  };

  /* ---------- Comptes ---------- */
  pages.comptes = async (main) => {
    const q = qs().get('q') || '';
    const st = qs().get('etat') || '';
    const r = await api(`/admin/users?limit=100${q ? `&q=${encodeURIComponent(q)}` : ''}${st ? `&status=${st}` : ''}`);
    const types = { client: 'Client', seller: 'Vendeur', driver: 'Livreur' };
    main.innerHTML = `${head('Comptes', '', `<input class="i search" data-search placeholder="Nom, téléphone ou e-mail" value="${esc(q)}" aria-label="Rechercher">${seg('etat', [['', 'Tous'], ['suspended', 'Suspendus']], st)}`)}
      <div class="panel">${table(
        [
          { h: 'Compte', v: (u) => `<b>${esc(u.fullName || 'Sans nom')}</b><span class="sub">${esc(u.phone)}${u.email ? ` · ${esc(u.email)}` : ''}</span>` },
          { h: 'Profil', v: (u) => esc(types[u.accountType] || u.accountType) },
          { h: 'Rôles d’équipe', v: (u) => u.roles.filter((x) => !['client', 'driver'].includes(x)).map((x) => pill(x, 'wine')).join(' ') || '<span class="muted">—</span>' },
          { h: 'Inscrit', v: (u) => day(u.createdAt) },
          { h: 'État', v: (u) => (u.status === 'suspended' ? `${pill('Suspendu', 'bad')}<span class="sub">${esc(u.suspendedReason || '')}</span>` : pill('Actif', 'ok')) },
          { h: '', acts: true, v: (u) => `<button class="btn ghost sm" data-mail="${u.id}" data-cur="${esc(u.email || '')}">E-mail</button>${u.id === me.id ? '' : u.status === 'suspended' ? `<button class="btn sm" data-react="${u.id}">Réactiver</button>` : `<button class="btn danger sm" data-susp="${u.id}">Suspendre</button>`}` },
        ],
        r.items,
      )}</div>`;
    bindTools(main);
    main.querySelectorAll('[data-susp]').forEach((b) => (b.onclick = async () => { const x = await reason('Suspendre ce compte', 'La personne est déconnectée et ne peut plus agir.', 'Suspendre', true); if (x) busy(b, async () => { await api(`/admin/users/${b.dataset.susp}/suspend`, { method: 'POST', body: { reason: x } }); toast('Compte suspendu.'); render(); }); }));
    main.querySelectorAll('[data-react]').forEach((b) => (b.onclick = async () => { const x = await reason('Réactiver ce compte'); if (x) busy(b, async () => { await api(`/admin/users/${b.dataset.react}/reactivate`, { method: 'POST', body: { reason: x } }); toast('Compte réactivé.'); render(); }); }));
    // Personne qui a perdu l'accès à son adresse : les codes de connexion partiront à la nouvelle.
    main.querySelectorAll('[data-mail]').forEach((b) => (b.onclick = async () => {
      const v = await modal('Changer l’adresse e-mail', `Les codes de connexion partiront à la nouvelle adresse${b.dataset.cur ? ` (actuelle : ${esc(b.dataset.cur)})` : ''}. Vérifiez d’abord l’identité de la personne.`, [
        { name: 'email', label: 'Nouvelle adresse', type: 'email', placeholder: 'vous@exemple.com' },
        { name: 'reason', label: 'Motif', type: 'textarea', placeholder: 'Pourquoi ce changement ?' },
      ], { ok: 'Changer' });
      if (v?.email && v?.reason) busy(b, async () => { await api(`/admin/users/${b.dataset.mail}/email`, { method: 'POST', body: { email: v.email.trim(), reason: v.reason.trim() } }); toast('Adresse changée.'); render(); });
    }));
  };

  /* ---------- Équipe ---------- */
  const ROLES = [['admin', 'Administrateur'], ['finance', 'Finance'], ['support', 'Support'], ['moderation', 'Modération']];
  pages.equipe = async (main) => {
    const team = await api('/admin/team');
    main.innerHTML = `${head('Équipe', 'Rôles : administrateur (tout), finance (argent, commissions), support (comptes, vérifications, litiges), modération (catalogue, avis).', '<button class="btn" data-add>Ajouter un membre</button>')}
      <div class="panel">${table(
        [
          { h: 'Membre', v: (m) => `<b>${esc(m.name || 'Sans nom')}</b><span class="sub">${esc(m.phone)}</span>` },
          { h: 'Rôles', v: (m) => m.roles.map((r) => `${pill(ROLES.find(([k]) => k === r)?.[1] || r, 'wine')}${m.id !== me.id ? ` <button class="btn ghost sm" data-revoke="${m.id}" data-role="${r}" aria-label="Retirer le rôle ${esc(r)}">×</button>` : ''}`).join(' ') },
          { h: 'Double vérification', v: (m) => (m.mfaEnabledAt ? pill(`Active depuis le ${day(m.mfaEnabledAt)}`, 'ok') : pill('Pas activée', 'warn')) },
          { h: '', acts: true, v: (m) => `<button class="btn ghost sm" data-grant="${m.id}">Ajouter un rôle</button>${m.mfaEnabledAt && m.id !== me.id ? `<button class="btn ghost sm" data-reset="${m.id}">Réinitialiser la double vérification</button>` : ''}` },
        ],
        team,
      )}</div>`;
    const change = (userId, role, action, btn) => reason(action === 'grant' ? 'Donner ce rôle' : 'Retirer ce rôle').then((r) => r && busy(btn, async () => { await api(`/admin/users/${userId}/roles`, { method: 'POST', body: { role, action, reason: r } }); toast('Rôles mis à jour.'); render(); }));
    main.querySelectorAll('[data-revoke]').forEach((b) => (b.onclick = () => change(b.dataset.revoke, b.dataset.role, 'revoke', b)));
    main.querySelectorAll('[data-grant]').forEach((b) => (b.onclick = async () => { const v = await modal('Ajouter un rôle', '', [{ name: 'role', label: 'Rôle', type: 'select', options: ROLES }]); if (v) change(b.dataset.grant, v.role, 'grant', b); }));
    main.querySelectorAll('[data-reset]').forEach((b) => (b.onclick = async () => { const r = await reason('Réinitialiser la double vérification', 'Pour un téléphone perdu : la personne devra l’activer de nouveau à sa prochaine connexion.', 'Réinitialiser', true); if (r) busy(b, async () => { await api(`/admin/users/${b.dataset.reset}/mfa/reset`, { method: 'POST', body: { reason: r } }); toast('Double vérification réinitialisée.'); render(); }); }));
    main.querySelector('[data-add]').onclick = async (e) => {
      const v = await modal('Ajouter un membre', 'La personne doit déjà avoir un compte KÓNÉCT (elle s’est connectée une fois).', [{ name: 'phone', label: 'Téléphone', placeholder: '01 97 12 34 56', min: 8 }, { name: 'role', label: 'Rôle', type: 'select', options: ROLES }]);
      if (!v) return;
      const found = (await api(`/admin/users?q=${encodeURIComponent(v.phone.replace(/\s/g, '').slice(-8))}&limit=5`)).items;
      if (found.length !== 1) return toast(found.length ? 'Plusieurs comptes correspondent : précisez le numéro.' : 'Aucun compte avec ce numéro.', true);
      change(found[0].id, v.role, 'grant', e.target);
    };
  };

  /* ---------- Réglages ---------- */
  pages.reglages = async (main) => {
    const get = (p) => api(p).catch(() => null);
    const [cr, dl, po, mail, fp, wl, tf, lg] = await Promise.all(['/admin/commission-rates', '/admin/settings/delays', '/admin/settings/payouts', '/admin/settings/email', '/admin/settings/fedapay', '/admin/settings/wallet', '/admin/delivery/tariffs', '/legal'].map(get));
    const tx = (name, label, value, ph = '') => `<label class="f" for="r-${name}">${label}</label><input class="i" id="r-${name}" name="${name}" value="${esc(value ?? '')}" placeholder="${esc(ph)}">`;
    const t = tf?.current ?? tf?.suggested;
    const n = (name, label, value, step = '1') => `<label class="f" for="r-${name}">${label}</label><input class="i" id="r-${name}" name="${name}" type="number" step="${step}" value="${esc(value ?? '')}">`;
    main.innerHTML = `${head('Réglages', 'Chaque changement demande un motif et s’inscrit au journal.')}
      <div class="grid2">
        <form class="panel" id="cr"><h2>Commissions</h2><div class="pad"><p class="muted" style="margin-top:0">En vigueur : ventes ${cr?.current?.shop ? `<b>${cr.current.shop.rateBps / 100} %</b>` : 'non fixée'} · courses ${cr?.current?.driver ? `<b>${cr.current.driver.rateBps / 100} %</b>` : 'non fixée'}. Un nouveau taux vaut pour les commandes passées ensuite.</p>
          <label class="f" for="r-kind">Sur</label><select class="i" id="r-kind" name="kind"><option value="shop">Les ventes des boutiques</option><option value="driver">Les courses des livreurs</option></select>${n('pct', 'Taux (%)', '', '0.01')}<button class="btn" style="margin-top:14px">Fixer le taux</button></div></form>
        <form class="panel" id="dl"><h2>Délais</h2><div class="pad">${n('driverInvitationSeconds', 'Réponse du livreur (s)', dl?.driverInvitationSeconds)}${n('preparationMinutes', 'Préparation (min)', dl?.preparationMinutes)}${n('pickupBufferMinutes', 'Retrait du colis (min)', dl?.pickupBufferMinutes)}${n('averageSpeedKmh', 'Vitesse moyenne (km/h)', dl?.averageSpeedKmh, 'any')}${n('claimWindowHours', 'Délai de réclamation (h)', dl?.claimWindowHours)}${n('missingReportMinutes', 'Colis absent signalable après (min)', dl?.missingReportMinutes)}<button class="btn" style="margin-top:14px">Enregistrer</button></div></form>
        <form class="panel" id="po"><h2>Versements et retraits</h2><div class="pad">${n('minAmount', 'Versement minimum boutiques et livreurs (FCFA)', po?.minAmount)}${n('clientMinAmount', 'Retrait client minimum (FCFA)', po?.clientMinAmount)}${n('clientDailyMax', 'Retraits client sur 24 h (FCFA)', po?.clientDailyMax)}${n('depositFeePct', 'Frais FedaPay sur les dépôts (%)', (po?.fees?.depositBps ?? 0) / 100, '0.01')}${n('payoutFeePct', 'Frais FedaPay sur les versements (%)', (po?.fees?.payoutBps ?? 0) / 100, '0.01')}<p class="hint">D’après votre contrat FedaPay. Les frais sont comptés en charge de KÓNÉCT : le client reçoit toujours le montant entier.</p><label class="check"><input type="checkbox" name="autoSendClient" ${po?.autoSendClient !== false ? 'checked' : ''}> Envoyer tout de suite les retraits des clients (MTN, Moov) vers leur propre numéro</label><button class="btn" style="margin-top:14px">Enregistrer</button></div></form>
        <form class="panel" id="tf"><h2>Tarif de livraison</h2><div class="pad"><p class="muted" style="margin-top:0">${tf?.current ? 'Tarif en vigueur.' : 'Aucun tarif en vigueur : proposition modérée.'}</p>${[['baseFee', 'Prix de départ (FCFA)'], ['includedKm', 'Km inclus'], ['perKmFee', 'Prix par km en plus'], ['minFee', 'Plancher'], ['maxFee', 'Plafond'], ['roundingStep', 'Arrondi'], ['roadFactor', 'Coefficient de détour'], ['maxDistanceKm', 'Distance max (km)']].map(([k, l]) => n(k, l, t?.[k], 'any')).join('')}<button class="btn" style="margin-top:14px">Appliquer</button></div></form>
        <form class="panel" id="wl"><h2>Portefeuille</h2><div class="pad"><label class="check"><input type="checkbox" name="depositsEnabled" ${wl?.depositsEnabled ? 'checked' : ''}> Dépôts ouverts</label>${n('minDeposit', 'Dépôt minimum (FCFA)', wl?.minDeposit)}${n('maxDeposit', 'Dépôt maximum (FCFA)', wl?.maxDeposit)}${n('maxBalance', 'Solde maximum (FCFA)', wl?.maxBalance)}<button class="btn" style="margin-top:14px">Enregistrer</button></div></form>
        <form class="panel" id="fp"><h2>Paiements FedaPay</h2><div class="pad"><p class="muted" style="margin-top:0">${fp?.configured ? `Configuré en ${esc(fp.environment)}, clé ${esc(fp.secretKey)}.` : 'Non configuré.'} Notifications à déclarer chez FedaPay : <span class="mono">${esc(fp?.webhookUrl || '')}</span></p>
          <label class="f" for="r-env">Environnement</label><select class="i" id="r-env" name="environment"><option value="sandbox" ${fp?.environment === 'sandbox' ? 'selected' : ''}>Essai (sandbox)</option><option value="live" ${fp?.environment === 'live' ? 'selected' : ''}>Réel (live)</option></select>
          <label class="f" for="r-sk">Clé secrète</label><input class="i" id="r-sk" name="secretKey" type="password" autocomplete="off" placeholder="${esc(fp?.secretKey || 'sk_…')}">
          <label class="f" for="r-wh">Secret des notifications</label><input class="i" id="r-wh" name="webhookSecret" type="password" autocomplete="off" placeholder="${esc(fp?.webhookSecret || 'wh_…')}">
          <button class="btn" style="margin-top:14px">Enregistrer</button></div></form>
        <form class="panel" id="mail"><h2>E-mails (codes de connexion)</h2><div class="pad"><p class="muted" style="margin-top:0">${mail?.sendsRealEmail ? `En service : Brevo, depuis ${esc(mail.from || '?')}.` : '<b>Aucun e-mail réel</b> : seul le premier administrateur peut se connecter (code écrit dans le journal du serveur).'}</p>
          <label class="f" for="r-bk">Clé d’API Brevo</label><input class="i" id="r-bk" name="brevoApiKey" type="password" autocomplete="off" placeholder="${esc(mail?.brevo?.apiKey || 'xkeysib-…')}">
          <label class="f" for="r-mf">Adresse d’expédition (vérifiée chez Brevo)</label><input class="i" id="r-mf" name="from" type="email" value="${esc(mail?.from || '')}" placeholder="connexion@votre-domaine">
          <label class="f" for="r-mn">Nom d’expéditeur</label><input class="i" id="r-mn" name="fromName" value="${esc(mail?.fromName || 'KÓNÉCT')}">
          <div class="btns" style="margin-top:14px"><button class="btn">Enregistrer</button><button type="button" class="btn ghost" data-mailtest>Envoyer un e-mail de test</button></div></div></form>
        <form class="panel" id="lg"><h2>Mentions légales</h2><div class="pad"><p class="muted" style="margin-top:0">${lg?.complete ? 'Complètes : les pages légales les affichent.' : '<b>À compléter</b> : les pages légales affichent un avertissement tant que l’éditeur, l’adresse, le contact, le directeur de la publication et l’hébergeur manquent.'}</p>
          ${tx('companyName', 'Raison sociale', lg?.companyName, 'KONECT SARL')}${tx('legalForm', 'Forme juridique', lg?.legalForm, 'SARL, SA, entreprise individuelle…')}${tx('rccm', 'RCCM', lg?.rccm, 'RB/COT/…')}${tx('ifu', 'IFU (13 chiffres)', lg?.ifu)}${tx('address', 'Adresse du siège', lg?.address)}${tx('phone', 'Téléphone de contact', lg?.phone)}${tx('email', 'E-mail de contact', lg?.email)}${tx('director', 'Directeur ou directrice de la publication', lg?.director)}${tx('hostName', 'Hébergeur', lg?.hostName, 'Nom de l’hébergeur du serveur')}${tx('hostAddress', 'Adresse de l’hébergeur', lg?.hostAddress)}${tx('apdpReference', 'Récépissé APDP', lg?.apdpReference, 'Une fois la déclaration faite')}${tx('termsVersion', 'Version des conditions', lg?.termsVersion)}
          <p class="hint">Changer la version demande à chaque utilisateur d’accepter de nouveau les conditions.</p><button class="btn" style="margin-top:14px">Enregistrer</button></div></form>
      </div>`;
    const nums = (f, keys) => Object.fromEntries(keys.map((k) => [k, Number(f.get(k))]));
    const on = (id, fn) => main.querySelector(`#${id}`).addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = await reason('Motif du changement');
      if (!r) return;
      const f = new FormData(e.target);
      busy(e.submitter, async () => { await fn(f, r); toast('Enregistré.'); render(); });
    });
    on('cr', (f, r) => api('/admin/commission-rates', { method: 'POST', body: { kind: f.get('kind'), rateBps: Math.round(Number(f.get('pct')) * 100), reason: r } }));
    on('dl', (f, r) => api('/admin/settings/delays', { method: 'PUT', body: { ...nums(f, ['driverInvitationSeconds', 'preparationMinutes', 'pickupBufferMinutes', 'averageSpeedKmh', 'claimWindowHours', 'missingReportMinutes']), reason: r } }));
    on('po', (f, r) => api('/admin/settings/payouts', { method: 'PUT', body: { ...nums(f, ['minAmount', 'clientMinAmount', 'clientDailyMax']), depositFeeBps: Math.round(Number(f.get('depositFeePct')) * 100), payoutFeeBps: Math.round(Number(f.get('payoutFeePct')) * 100), autoSendClient: Boolean(f.get('autoSendClient')), reason: r } }));
    on('lg', (f, r) => api('/admin/settings/legal', { method: 'PUT', body: { ...Object.fromEntries(['companyName', 'legalForm', 'rccm', 'ifu', 'address', 'phone', 'email', 'director', 'hostName', 'hostAddress', 'apdpReference', 'termsVersion'].map((k) => [k, String(f.get(k) || '').trim()])), reason: r } }));
    on('tf', (f, r) => api('/admin/delivery/tariffs', { method: 'POST', body: { ...nums(f, ['baseFee', 'includedKm', 'perKmFee', 'minFee', 'maxFee', 'roundingStep', 'roadFactor', 'maxDistanceKm']), reason: r } }));
    on('wl', (f, r) => api('/admin/settings/wallet', { method: 'PUT', body: { depositsEnabled: Boolean(f.get('depositsEnabled')), ...nums(f, ['minDeposit', 'maxDeposit', 'maxBalance']), reason: r } }));
    on('fp', (f, r) => api('/admin/settings/fedapay', { method: 'PUT', body: { environment: f.get('environment'), secretKey: f.get('secretKey') || undefined, webhookSecret: f.get('webhookSecret') || undefined, reason: r } }));
    on('mail', (f, r) => api('/admin/settings/email', { method: 'PUT', body: { provider: 'brevo', brevoApiKey: f.get('brevoApiKey') || undefined, from: String(f.get('from') || '').trim(), fromName: String(f.get('fromName') || '').trim(), reason: r } }));
    main.querySelector('[data-mailtest]').onclick = (e) => busy(e.target, async () => {
      const to = me?.email;
      if (!to) return toast('Votre compte n’a pas d’adresse e-mail.', true);
      await api('/admin/settings/email/test', { method: 'POST', body: { email: to } });
      toast(`E-mail de test envoyé à ${to}.`);
    });
  };

  /* ---------- Journal ---------- */
  pages.journal = async (main) => {
    const action = qs().get('action') || '';
    const type = qs().get('cible') || '';
    const r = await api(`/admin/audit-logs?limit=100${action ? `&action=${encodeURIComponent(action)}` : ''}${type ? `&targetType=${encodeURIComponent(type)}` : ''}`);
    main.innerHTML = `${head('Journal', 'Toutes les actions sensibles, avec leur auteur, leur motif et l’adresse IP. Le journal ne se modifie pas.', `${seg('cible', [['', 'Tout'], ['order', 'Commandes'], ['payout', 'Versements'], ['user', 'Comptes'], ['shop', 'Boutiques'], ['settings', 'Réglages'], ['invoice', 'Factures']], type)}<input class="i search" data-act placeholder="Action exacte (ex. mfa.failed)" value="${esc(action)}" aria-label="Filtrer par action">`)}
      <div class="panel">${table(
        [
          { h: 'Quand', v: (l) => date(l.createdAt) },
          { h: 'Action', v: (l) => `<span class="mono">${esc(l.action)}</span>` },
          { h: 'Par', v: (l) => (l.actor ? `${esc(l.actor.name || '')}<span class="sub">${esc(l.actor.phone || '')}</span>` : '<span class="muted">Système</span>') },
          { h: 'Cible', v: (l) => `${esc(l.targetType)}<span class="sub mono">${esc(String(l.targetId || '').slice(0, 8))}</span>` },
          { h: 'Motif', v: (l) => esc(l.reason || '') },
          { h: 'IP', v: (l) => `<span class="mono">${esc(l.ip || '')}</span>` },
        ],
        r.items,
      )}</div>`;
    bindTools(main);
    const a = main.querySelector('[data-act]');
    a.onchange = () => setQs({ action: a.value.trim() });
  };

  /* ---------- Sécurité ---------- */
  pages.securite = async (main) => {
    const [p, team] = await Promise.all([api('/admin/settings/security').catch(() => null), api('/admin/team').catch(() => [])]);
    main.innerHTML = `${head('Sécurité', 'Double vérification de l’équipe, sessions et règles d’accès.')}
      <div class="grid2">
        <div class="panel"><h2>Ma double vérification ${pill('Active', 'ok')}</h2><div class="pad"><dl class="kv"><dt>Activée le</dt><dd>${date(mfa.enabledAt)}</dd><dt>Cette session</dt><dd>vérifiée jusqu’au ${date(mfa.sessionExpiresAt)}</dd></dl><p class="muted small">Téléphone perdu ? Un autre administrateur réinitialise votre double vérification depuis la page Équipe.</p></div></div>
        ${p ? `<div class="panel"><h2>Règle de l’équipe ${pill(p.required ? 'Obligatoire' : 'Conseillée', p.required ? 'ok' : 'warn')}</h2><div class="pad"><p style="margin-top:0">${p.enrolledCount} membre(s) sur ${p.staffCount} l’ont activée.</p>
          <p class="muted small">Obligatoire : un membre qui ne l’a pas activée ne peut plus rien faire dans l’administration, ni ici ni dans l’application, tant qu’il ne l’a pas activée dans cette console.</p>
          <button class="btn ${p.required ? 'ghost' : ''}" data-policy="${p.required ? 'off' : 'on'}">${p.required ? 'Rendre facultative' : 'Rendre obligatoire pour toute l’équipe'}</button></div></div>` : ''}
        <div class="panel"><h2>Membres sans double vérification</h2><div class="pad">${team.filter((m) => !m.mfaEnabledAt).map((m) => `<div class="doc-row"><span>${esc(m.name || m.phone)}</span>${pill(m.roles.join(', '), 'wine')}</div>`).join('') || '<p class="muted" style="margin:0">Toute l’équipe l’a activée.</p>'}</div></div>
        <div class="panel"><h2>Bonnes pratiques en place</h2><div class="pad"><ul style="margin:0;padding-left:18px;line-height:1.7"><li>Connexion par code reçu par e-mail, puis code de l’application d’authentification (valable 12 h par appareil).</li><li>Un même code ne sert qu’une fois ; 5 erreurs bloquent 15 minutes.</li><li>Chaque action d’administration exige le bon rôle et, pour les décisions, un motif inscrit au journal.</li><li>Les clés (FedaPay, Brevo, e-MECeF, double vérification) sont gardées chiffrées et jamais réaffichées.</li></ul></div></div>
      </div>`;
    main.querySelector('[data-policy]')?.addEventListener('click', async (e) => {
      const on = e.target.dataset.policy === 'on';
      const r = await reason(on ? 'Rendre la double vérification obligatoire' : 'Rendre la double vérification facultative');
      if (r) busy(e.target, async () => { await api('/admin/settings/security', { method: 'PUT', body: { required: on, reason: r } }); toast('Règle mise à jour.'); render(); });
    });
  };

  boot();
})();
