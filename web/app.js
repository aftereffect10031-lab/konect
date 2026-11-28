/* KÓNÉCT — socle de l'application web : session, appels à l'API, profils et espaces, navigation animée, composants. */
'use strict';
const K = (window.K = {});

/* ---------- Outils ---------- */
K.esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
K.fcfa = (n) => `${new Intl.NumberFormat('fr-FR').format(Math.round(n || 0)).replace(/ | /g, ' ')} FCFA`;
K.km = (n) => `${Number(n).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km`;
K.date = (d) => new Date(d).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
K.day = (d) => new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
K.store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* stockage indisponible */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* stockage indisponible */ } },
};
K.uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => ((Math.random() * 16) | 0).toString(16)));
K.left = (end) => {
  const ms = new Date(end) - Date.now();
  if (ms <= 0) return 'terminée';
  const h = Math.floor(ms / 3600000), d = Math.floor(h / 24), m = Math.floor((ms % 3600000) / 60000);
  return d >= 1 ? `${d} j ${h % 24} h` : h >= 1 ? `${h} h ${m} min` : `${m} min`;
};
const motion = matchMedia('(prefers-reduced-motion: reduce)');
K.reduced = () => motion.matches;
/** Petite vibration de confirmation (Android) ; sans effet ailleurs. */
K.haptic = (pattern = 8) => { try { navigator.vibrate?.(pattern); } catch { /* non pris en charge */ } };

const P = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
K.icon = {
  home: P('<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>'),
  bag: P('<path d="M5 8h14l-1 12H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>'),
  wallet: P('<rect x="3" y="6" width="18" height="14" rx="3"/><path d="M16 13h2M3 10h18"/>'),
  box: P('<path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10"/>'),
  user: P('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'),
  back: P('<path d="M15 5l-7 7 7 7"/>'),
  chev: P('<path d="M9 5l7 7-7 7"/>'),
  check: P('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  share: P('<path d="M12 3v13M7 8l5-5 5 5"/><path d="M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/>'),
  store: P('<path d="M4 9l1.5-5h13L20 9"/><path d="M4 9h16v11H4z"/><path d="M9 20v-6h6v6"/>'),
  tag: P('<path d="M3 12V3h9l9 9-9 9z"/><circle cx="7.5" cy="7.5" r="1.5"/>'),
  bike: P('<circle cx="6" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><path d="M6 17l4-8h5l3 8M10 9 8 5H5"/>'),
  grid: P('<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>'),
  shield: P('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>'),
  gear: P('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  bell: P('<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10 21a2 2 0 0 0 4 0"/>'),
  phone: P('<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>'),
  pin: P('<path d="M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/>'),
  coin: P('<circle cx="12" cy="12" r="9"/><path d="M14.5 9.5c-.5-1-1.5-1.5-2.5-1.5-1.7 0-3 1-3 2.2 0 2.8 6 1.6 6 4.4 0 1.3-1.3 2.4-3 2.4-1.2 0-2.3-.6-2.8-1.6M12 6.5v11"/>'),
  logout: P('<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11"/>'),
  alert: P('<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17.5v.5"/>'),
  send: P('<path d="M4 12 20 4l-6 16-3-7z"/><path d="M11 13l9-9"/>'),
  qr: P('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 17h3v3"/>'),
  scan: P('<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M4 12h16"/>'),
  doc: P('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>'),
  x: P('<path d="M6 6l12 12M18 6 6 18"/>'),
};
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4L2.8 9.5l6.4-.8z"/></svg>';
/** Note moyenne et score de confiance, en une ligne. */
K.trustBadge = (t, { compact = false } = {}) => {
  if (!t) return '';
  const r = t.rating?.average ? `<span class="rating">${STAR}${String(t.rating.average).replace('.', ',')}<small>(${t.rating.count})</small></span>` : '';
  const score = t.level === 'new' ? '' : ` · ${t.score}`;
  return `<span class="trust lvl-${t.level}">${r}<span class="tl">${K.icon.shield}${K.esc(t.label)}${score}</span></span>${compact ? '' : ''}`;
};
/** Cinq étoiles à toucher ; la valeur se lit dans data-value. */
K.stars = (name, value = 0) => `<div class="stars" data-stars="${name}" data-value="${value}" role="radiogroup" aria-label="Note sur 5">${[1, 2, 3, 4, 5].map((i) => `<button type="button" data-v="${i}" class="${i <= value ? 'on' : ''}" aria-label="${i} sur 5">${STAR}</button>`).join('')}</div>`;
K.starsRead = (n) => `<span class="stars ro">${[1, 2, 3, 4, 5].map((i) => `<i class="${i <= n ? 'on' : ''}">${STAR}</i>`).join('')}</span>`;
document.addEventListener('click', (e) => {
  const b = e.target.closest('.stars:not(.ro) [data-v]');
  if (!b) return;
  const box = b.parentElement;
  box.dataset.value = b.dataset.v;
  box.querySelectorAll('[data-v]').forEach((x) => x.classList.toggle('on', +x.dataset.v <= +b.dataset.v));
  K.haptic(6);
});
/** Le K de KÓNÉCT, dessiné comme l'icône de l'application. */
K.mark = `<svg viewBox="0 0 512 512" aria-hidden="true"><path d="M168 128v256M168 268l152-140M214 226l122 158" fill="none" stroke="currentColor" stroke-width="54" stroke-linecap="round" stroke-linejoin="round"/><circle cx="372" cy="140" r="26" fill="#e9b7c2"/></svg>`;

/* ---------- Session et API ---------- */
K.session = K.store.get('konect.session');
K.setSession = (s) => { K.session = s; s ? K.store.set('konect.session', s) : K.store.del('konect.session'); };
let refreshing = null;
async function refresh() {
  if (!K.session?.refreshToken) return false;
  refreshing ??= fetch('/v1/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: K.session.refreshToken }) })
    .then(async (r) => {
      if (!r.ok) { K.setSession(null); return false; }
      const t = await r.json();
      K.setSession({ ...K.session, accessToken: t.accessToken, refreshToken: t.refreshToken });
      return true;
    })
    .finally(() => setTimeout(() => (refreshing = null), 0));
  return refreshing;
}
K.api = async function api(path, { method = 'GET', body, form, retry = true } = {}) {
  const headers = {};
  if (K.session?.accessToken) headers.Authorization = `Bearer ${K.session.accessToken}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(`/v1${path}`, { method, headers, body: form ?? (body !== undefined ? JSON.stringify(body) : undefined) });
  } catch {
    throw Object.assign(new Error(location.protocol === 'file:' ? 'Ouvrez KÓNÉCT depuis l’adresse du serveur (https://…/app/), pas depuis un fichier de l’ordinateur.' : 'Pas de connexion. Vérifiez votre réseau puis réessayez.'), { code: 'NETWORK' });
  }
  if (!res.ok && !(res.headers.get('content-type') || '').includes('json')) {
    throw Object.assign(new Error(res.status === 404 || res.status === 405 ? 'Cette page n’est pas reliée au serveur KÓNÉCT : ouvrez l’adresse du service web (https://…/app/).' : `Le service ne répond pas (erreur ${res.status}). Réessayez dans une minute.`), { code: `HTTP_${res.status}`, status: res.status });
  }
  if (res.status === 401 && retry && K.session?.refreshToken && (await refresh())) return api(path, { method, body, form, retry: false });
  if (res.status === 401 && !path.startsWith('/auth')) { K.setSession(null); K.me = null; K.go('#/connexion'); }
  if (!res.ok) {
    const e = (await res.json().catch(() => ({}))).error ?? { code: `HTTP_${res.status}`, message: 'Le service ne répond pas. Réessayez.' };
    if (e.code === 'MFA_REQUIRED' && retry && (await K.mfaPrompt())) return api(path, { method, body, form, retry: false });
    const msg = Array.isArray(e.details) && e.code === 'VALIDATION_FAILED' ? `${e.message} ${e.details.join(' · ')}` : e.message;
    throw Object.assign(new Error(msg), e, { status: res.status });
  }
  // Une réponse vide (204, ou « aucune course en cours ») vaut null.
  const text = await res.text();
  return text ? JSON.parse(text) : null;
};
/** Fichier privé (pièce justificative) : lu avec le jeton puis ouvert. */
K.openFile = async (url) => {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${K.session?.accessToken}` } });
  if (!r.ok) return K.toast('Fichier inaccessible.', true);
  window.open(URL.createObjectURL(await r.blob()), '_blank');
};

/* ---------- Composants ---------- */
/** Message bref, en haut de l'écran, qui s'ouvre comme une île. */
K.toast = (msg, bad = false) => {
  document.querySelector('.island')?.remove();
  const t = document.createElement('div');
  t.className = `island${bad ? ' bad' : ''}`;
  t.setAttribute('role', 'status');
  t.innerHTML = `<span class="ic">${bad ? '!' : K.icon.check}</span><span class="tx">${K.esc(msg)}</span>`;
  document.body.append(t);
  K.haptic(bad ? [12, 50, 12] : 8);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 400); }, 3400);
};
K.fail = (e) => K.toast(e?.message ?? 'Une erreur est survenue.', true);

/** Feuille qui monte du bas ; se ferme d'un geste vers le bas, d'un tap à côté ou par [data-close]. */
K.sheet = (html, onMount) => {
  const bg = Object.assign(document.createElement('div'), { className: 'sheet-bg' });
  bg.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><div class="grab" aria-hidden="true"><i></i></div>${html}</div>`;
  const sheet = bg.querySelector('.sheet');
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    sheet.style.transform = '';
    bg.classList.add('out');
    setTimeout(() => bg.remove(), K.reduced() ? 0 : 280);
  };
  bg.addEventListener('click', (e) => { if (e.target === bg || e.target.closest('[data-close]')) close(); });
  // Glisser la poignée (ou le titre) vers le bas : la feuille suit le doigt, avec une résistance vers le haut.
  let y0 = null, dy = 0, t0 = 0;
  sheet.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.grab, .sheet > h2:first-of-type')) return;
    y0 = e.clientY; dy = 0; t0 = performance.now();
    sheet.setPointerCapture(e.pointerId);
    sheet.classList.add('drag');
  });
  sheet.addEventListener('pointermove', (e) => {
    if (y0 === null) return;
    dy = e.clientY - y0;
    sheet.style.transform = `translateY(${dy > 0 ? dy : -Math.sqrt(-dy) * 2.5}px)`;
  });
  const release = () => {
    if (y0 === null) return;
    y0 = null;
    sheet.classList.remove('drag');
    const fast = dy / Math.max(1, performance.now() - t0) > 0.6;
    if (dy > 120 || (fast && dy > 30)) close();
    else sheet.style.transform = '';
  };
  sheet.addEventListener('pointerup', release);
  sheet.addEventListener('pointercancel', release);
  document.body.append(bg);
  onMount?.(sheet, close);
  sheet.querySelector('input,select,textarea')?.focus({ preventScroll: true });
  return close;
};
K.confirm = (title, text, label = 'Confirmer') =>
  new Promise((resolve) => {
    K.sheet(`<h2>${K.esc(title)}</h2><p class="muted">${K.esc(text)}</p><div class="btns"><button class="btn ghost" data-close>Annuler</button><button class="btn" data-ok>${K.esc(label)}</button></div>`, (el, close) => {
      el.querySelector('[data-ok]').onclick = () => { close(); resolve(true); };
      el.closest('.sheet-bg').addEventListener('click', (e) => { if (e.target.closest('[data-close]') || e.target.classList.contains('sheet-bg')) resolve(false); });
    });
  });
K.prompt = (title, label, { placeholder = '', type = 'text', hint = '' } = {}) =>
  new Promise((resolve) => {
    K.sheet(`<h2>${K.esc(title)}</h2><label class="f">${K.esc(label)}</label><input class="i" type="${type}" placeholder="${K.esc(placeholder)}">${hint ? `<p class="hint">${K.esc(hint)}</p>` : ''}<div class="btns" style="margin-top:16px"><button class="btn ghost" data-close>Annuler</button><button class="btn" data-ok>Valider</button></div>`, (el, close) => {
      const input = el.querySelector('input');
      const ok = () => { close(); resolve(input.value.trim()); };
      el.querySelector('[data-ok]').onclick = ok;
      input.addEventListener('keydown', (e) => e.key === 'Enter' && ok());
      el.closest('.sheet-bg').addEventListener('click', (e) => { if (e.target.closest('[data-close]') || e.target.classList.contains('sheet-bg')) resolve(null); });
    });
  });
K.busy = async (btn, fn) => {
  if (btn) { btn.disabled = true; btn.classList.add('wait'); }
  try { return await fn(); } catch (e) { K.fail(e); } finally { if (btn) { btn.disabled = false; btn.classList.remove('wait'); } }
};
K.share = async ({ title, text, url }) => {
  if (navigator.share) { try { await navigator.share({ title, text, url }); return; } catch { return; } }
  try { await navigator.clipboard.writeText(text || url); K.toast('Lien copié : collez-le sur WhatsApp, Facebook ou TikTok.'); } catch { K.prompt('Lien à partager', 'Copiez ce lien', { placeholder: url }); }
};
/* ---------- Codes QR ---------- */
const scripts = {};
/** Charge une bibliothèque de vendor/ au premier besoin. */
K.loadScript = (src) =>
  (scripts[src] ??= new Promise((ok, ko) => {
    const el = Object.assign(document.createElement('script'), { src, async: true });
    el.onload = ok;
    el.onerror = () => { delete scripts[src]; ko(new Error('Chargement impossible : vérifiez la connexion.')); };
    document.head.append(el);
  }));
/** Code QR en SVG du texte donné. */
K.qr = async (text, label = '') => {
  await K.loadScript('vendor/qrcode.js');
  const q = window.qrcode(0, 'M');
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true, alt: label || undefined });
};
/** Lien de remise : lu par le scanner de l'application, ou ouvert par l'appareil photo du livreur. */
K.handoverLink = (number, code) => `${location.origin}${location.pathname}#/remise/${encodeURIComponent(number)}/${code}`;
K.readHandover = (text) => {
  const m = /remise\/([A-Za-z0-9-]+)\/(\d{4})(?![0-9])/.exec(String(text || ''));
  return m ? { number: decodeURIComponent(m[1]), code: m[2] } : null;
};
/**
 * Lit un code QR avec la caméra arrière (détecteur du navigateur, sinon jsQR).
 * Renvoie le texte lu, '' si la personne préfère saisir le code, null si elle ferme.
 */
K.scan = ({ title = 'Scanner le QR du client', hint = 'Visez le code QR affiché sur son téléphone.' } = {}) =>
  new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'scan';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', title);
    el.innerHTML = `<video playsinline muted aria-hidden="true"></video>
      <div class="scan-frame" aria-hidden="true"><i></i><i></i><i></i><i></i><b></b></div>
      <div class="scan-top"><button class="scan-x" data-x aria-label="Fermer">${K.icon.x}</button><strong>${K.esc(title)}</strong></div>
      <div class="scan-bottom"><p data-msg>${K.esc(hint)}</p><button class="btn block quiet" data-manual>Saisir le code à 4 chiffres</button></div>`;
    document.body.append(el);
    let stream = null, done = false, timer = 0;
    const finish = (v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      document.removeEventListener('keydown', esc);
      el.classList.add('out');
      setTimeout(() => el.remove(), K.reduced() ? 0 : 260);
      resolve(v);
    };
    const esc = (e) => e.key === 'Escape' && finish(null);
    document.addEventListener('keydown', esc);
    el.querySelector('[data-x]').onclick = () => finish(null);
    el.querySelector('[data-manual]').onclick = () => finish('');
    const msg = el.querySelector('[data-msg]');
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Ce téléphone ne permet pas de scanner ici : saisissez le code.');
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
        if (done) return stream.getTracks().forEach((t) => t.stop());
        const video = el.querySelector('video');
        video.srcObject = stream;
        await video.play();
        let detect;
        const native = 'BarcodeDetector' in window && (await window.BarcodeDetector.getSupportedFormats?.().catch(() => []))?.includes('qr_code');
        if (native) {
          const bd = new window.BarcodeDetector({ formats: ['qr_code'] });
          detect = async () => (await bd.detect(video))[0]?.rawValue;
        } else {
          await K.loadScript('vendor/jsQR.js');
          const c = document.createElement('canvas');
          const ctx = c.getContext('2d', { willReadFrequently: true });
          detect = async () => {
            const w = video.videoWidth, h = video.videoHeight;
            if (!w) return null;
            const k = Math.min(1, 720 / Math.max(w, h));
            c.width = Math.round(w * k);
            c.height = Math.round(h * k);
            ctx.drawImage(video, 0, 0, c.width, c.height);
            const img = ctx.getImageData(0, 0, c.width, c.height);
            return window.jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data;
          };
        }
        el.classList.add('live');
        const loop = async () => {
          if (done) return;
          try {
            const v = video.readyState >= 2 ? await detect() : null;
            if (v) {
              K.haptic(18);
              el.classList.add('hit');
              return setTimeout(() => finish(v), K.reduced() ? 0 : 240);
            }
          } catch { /* image illisible : on continue */ }
          timer = setTimeout(loop, 140);
        };
        loop();
      } catch (e) {
        msg.textContent = e?.name === 'NotAllowedError' ? 'Caméra refusée : autorisez-la dans les réglages du téléphone, ou saisissez le code.' : e?.message || 'Caméra indisponible : saisissez le code.';
        el.classList.add('nocam');
      }
    })();
  });
/**
 * Remise au client par QR (ou code saisi) : renvoie le code à envoyer au serveur et le canal, ou null.
 * Le QR d'une autre commande est refusé avant tout envoi.
 */
K.handover = async (orderNumber) => {
  const read = await K.scan();
  if (read === null) return null;
  if (read === '') {
    const c = await K.prompt('Remise au client', 'Code à 4 chiffres affiché par le client', { type: 'tel', placeholder: '····' });
    return c ? { code: c.replace(/\D/g, ''), via: 'code' } : null;
  }
  const h = K.readHandover(read);
  if (!h) { K.toast('Ce QR n’est pas un code de remise KÓNÉCT.', true); return null; }
  if (h.number !== orderNumber) { K.toast(`Ce QR est celui de la commande ${h.number}, pas de ${orderNumber}.`, true); return null; }
  return { code: h.code, via: 'qr' };
};

/* ---------- Double vérification de l'équipe ---------- */
let mfaAsking = null;
/** Demande le code de l'application d'authentification ; vrai si la session est vérifiée. */
K.mfaPrompt = () =>
  (mfaAsking ??= new Promise((resolve) => {
    K.sheet(`<h2>Double vérification</h2><p class="muted">Entrez le code à 6 chiffres affiché par votre application d’authentification.</p>
      <input class="i code-input" id="mfa" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="······">
      <div class="btns" style="margin-top:16px"><button class="btn ghost" data-close>Annuler</button><button class="btn" data-ok>Vérifier</button></div>`, (el, close) => {
      const input = el.querySelector('#mfa');
      let ok = false;
      const go = (e) => K.busy(e?.target, async () => {
        await K.api('/me/mfa/verify', { method: 'POST', body: { code: input.value.trim() }, retry: false });
        ok = true;
        close();
        resolve(true);
      });
      el.querySelector('[data-ok]').onclick = go;
      input.addEventListener('input', () => input.value.length === 6 && go());
      el.closest('.sheet-bg').addEventListener('click', (e) => { if (!ok && (e.target.closest('[data-close]') || e.target.classList.contains('sheet-bg'))) resolve(false); });
    });
  }).finally(() => (mfaAsking = null)));

K.position = () =>
  new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Ce téléphone ne donne pas sa position.'));
    navigator.geolocation.getCurrentPosition((p) => resolve({ latitude: +p.coords.latitude.toFixed(6), longitude: +p.coords.longitude.toFixed(6) }), () => reject(new Error('Position refusée : autorisez la localisation ou placez l’épingle sur la carte.')), { enableHighAccuracy: true, timeout: 12000 });
  });

/** Carte pour placer une épingle : clic ou bouton « Ma position ». */
K.pinPicker = (el, start, onChange) => {
  const center = start ? [start.latitude, start.longitude] : [6.3654, 2.4183];
  const map = L.map(el, { zoomControl: true }).setView(center, start ? 16 : 13);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
  let marker = start ? L.marker(center).addTo(map) : null;
  const set = (lat, lng) => {
    const p = { latitude: +lat.toFixed(6), longitude: +lng.toFixed(6) };
    marker ? marker.setLatLng([lat, lng]) : (marker = L.marker([lat, lng]).addTo(map));
    onChange(p);
  };
  map.on('click', (e) => set(e.latlng.lat, e.latlng.lng));
  setTimeout(() => map.invalidateSize(), 150);
  setTimeout(() => map.invalidateSize(), 600);
  return { map, set: (p) => { set(p.latitude, p.longitude); map.setView([p.latitude, p.longitude], 16); } };
};

/* ---------- Profils et espaces ---------- */
// Chaque compte a un profil choisi à l'inscription. Il ne voit que son espace, plus la page générale (la marketplace).
K.PROFILES = {
  client: { label: 'Client', account: 'Compte client', text: 'J’achète dans les boutiques, livré ou à retirer', icon: 'bag' },
  seller: { label: 'Vendeur', account: 'Compte vendeur', text: 'Je vends mes produits et je gère ma boutique', icon: 'store' },
  driver: { label: 'Livreur', account: 'Compte livreur', text: 'Je livre les commandes et je suis payé à la course', icon: 'bike' },
};
const STAFF = ['admin', 'support', 'finance', 'moderation'];
K.HOME = { client: '#/', shop: '#/b', driver: '#/l', admin: '#/a' };
K.me = null;
K.loadMe = async () => { K.me = K.session ? await K.api('/me').catch(() => null) : null; return K.me; };
/** Espaces du compte connecté : celui de son profil ; l'équipe d'une boutique et l'administration en plus si besoin. */
K.spaces = (me = K.me) => {
  if (!me) return ['client'];
  const list = [];
  if (me.roles?.some((r) => STAFF.includes(r))) list.push('admin');
  list.push({ seller: 'shop', driver: 'driver' }[me.accountType] || 'client');
  if (me.shops?.length && !list.includes('shop')) list.push('shop');
  return list;
};
K.space = () => { const s = K.store.get('konect.space'); const list = K.spaces(); return list.includes(s) ? s : list[0]; };
K.setSpace = (s) => K.store.set('konect.space', s);
K.home = () => K.HOME[K.space()];
/** Le compte peut-il acheter ? (visiteur ou client) */
K.canBuy = () => !K.me || K.me.accountType === 'client';

const NAVS = {
  visitor: [['#/', 'Accueil', 'home'], ['#/panier', 'Panier', 'bag'], ['#/bienvenue', 'Connexion', 'user']],
  client: [['#/', 'Accueil', 'home'], ['#/panier', 'Panier', 'bag'], ['#/commandes', 'Commandes', 'box'], ['#/portefeuille', 'Portefeuille', 'wallet'], ['#/compte', 'Compte', 'user']],
  shop: [['#/', 'Accueil', 'home'], ['#/b', 'Tableau', 'grid'], ['#/b/commandes', 'Commandes', 'box'], ['#/b/produits', 'Produits', 'tag'], ['#/compte', 'Compte', 'user']],
  driver: [['#/', 'Accueil', 'home'], ['#/l', 'Courses', 'bike'], ['#/l/gains', 'Gains', 'coin'], ['#/l/profil', 'Profil', 'shield'], ['#/compte', 'Compte', 'user']],
  admin: [['#/a', 'Vérifier', 'shield'], ['#/a/litiges', 'Litiges', 'alert'], ['#/a/argent', 'Argent', 'coin'], ['#/a/reglages', 'Réglages', 'gear'], ['#/compte', 'Compte', 'user']],
};
const GENERAL = /^#\/($|\?|produit\/|boutique\/|promos)/;
/** Onglet allumé : la correspondance la plus longue ; les pages de la marketplace allument « Accueil ». */
const activeTab = (nav, here) => {
  let best = -1, len = -1;
  nav.forEach(([h], i) => {
    const hit = h === '#/' ? GENERAL.test(here) : here === h || here.startsWith(`${h}/`) || here.startsWith(`${h}?`);
    if (hit && h.length > len) { best = i; len = h.length; }
  });
  return best;
};

K.layout = ({ title, back, actions = '', wide = false, body }) => {
  const key = K.session ? K.space() : 'visitor';
  const nav = NAVS[key];
  const here = location.hash || '#/';
  const on = activeTab(nav, here);
  const cartCount = K.canBuy() ? (K.store.get('konect.cart') || []).reduce((s, l) => s + l.qty, 0) : 0;
  const unread = K.me?.unreadNotifications || 0;
  const large = !back;
  const lead = back === true
    ? `<button class="iconbtn" data-back aria-label="Retour">${K.icon.back}</button>`
    : back ? `<a class="iconbtn" href="${back}" data-back-to aria-label="Retour">${K.icon.back}</a>` : `<span class="brand" aria-label="KÓNÉCT">${K.mark}</span>`;
  return `<div class="app${wide ? ' wide' : ''}">
    <header class="top${large ? ' has-large' : ''}">${lead}<h1 class="ttl">${K.esc(title)}</h1><div class="acts">${actions}
      ${K.session ? `<a class="iconbtn" href="#/notifications" aria-label="Notifications">${K.icon.bell}${unread ? `<span class="dot">${unread}</span>` : ''}</a>` : ''}</div></header>
    <main>${large ? `<h1 class="large">${K.esc(title)}</h1>` : ''}${body}</main>
    <nav class="tabbar" aria-label="Navigation" data-key="${key}" style="--n:${nav.length}"><span class="blob" aria-hidden="true"></span>${nav
      .map(([h, label, ic], i) => `<a href="${h}" class="${i === on ? 'on' : ''}"${i === on ? ' aria-current="page"' : ''}>${K.icon[ic]}<span>${label}</span>${h === '#/panier' && cartCount ? `<span class="dot">${cartCount}</span>` : ''}</a>`)
      .join('')}</nav></div>`;
};

/* ---------- Effets : fond liquide, titre qui se replie, onglet liquide, entrées de page ---------- */
const liquid = () => {
  if (document.querySelector('.liquid')) return;
  const el = Object.assign(document.createElement('div'), { className: 'liquid', ariaHidden: 'true' });
  el.innerHTML = '<i></i><i></i><i></i>';
  document.body.prepend(el);
};
let lastTab = null;
const mountChrome = (root, dir) => {
  const app = root.querySelector('.app');
  if (!app) { lastTab = null; return; }
  if (dir && !K.reduced()) app.classList.add(`enter-${dir}`);
  const nav = app.querySelector('.tabbar');
  if (!nav) return;
  const links = [...nav.querySelectorAll('a')];
  const i = links.findIndex((a) => a.classList.contains('on'));
  const blob = nav.querySelector('.blob');
  const prev = lastTab;
  lastTab = i >= 0 ? { key: nav.dataset.key, i } : null;
  if (i < 0) { blob.style.opacity = '0'; return; }
  const at = (idx) => ({ x: links[idx].offsetLeft, w: links[idx].offsetWidth });
  const to = at(i);
  blob.style.width = `${to.w}px`;
  blob.style.transform = `translateX(${to.x}px)`;
  if (!prev || prev.key !== nav.dataset.key || prev.i === i || K.reduced() || !blob.animate) return;
  // La goutte s'étire vers le nouvel onglet puis se reforme, comme une bulle de liquide.
  const from = at(prev.i);
  const stretch = 1 + Math.min(0.7, (Math.abs(to.x - from.x) / to.w) * 0.32);
  blob.animate(
    [
      { transform: `translateX(${from.x}px) scale(1, 1)` },
      { transform: `translateX(${from.x + (to.x - from.x) * 0.55}px) scale(${stretch}, 0.82)`, offset: 0.42 },
      { transform: `translateX(${to.x + (to.x > from.x ? 3 : -3)}px) scale(0.94, 1.06)`, offset: 0.72 },
      { transform: `translateX(${to.x}px) scale(1, 1)` },
    ],
    { duration: 620, easing: 'cubic-bezier(.25,.8,.3,1)' },
  );
};
const onScroll = () => {
  const head = document.querySelector('.top');
  if (!head) return;
  const large = document.querySelector('main > .large');
  const y = large ? large.getBoundingClientRect().bottom : 0;
  head.classList.toggle('scrolled', large ? y < head.offsetHeight + 6 : window.scrollY > 4);
  // Tirer vers le bas en haut de page grossit légèrement le grand titre, comme sur iPhone.
  if (large) large.style.transform = window.scrollY < 0 ? `scale(${1 + Math.min(0.08, -window.scrollY / 900)})` : '';
};
window.addEventListener('scroll', onScroll, { passive: true });

/* ---------- Navigation ---------- */
const routes = [];
K.route = (pattern, view, opts = {}) => routes.push({ re: new RegExp(`^${pattern.replace(/:\w+/g, '([^/]+)')}$`), view, ...opts });
K.go = (hash) => { if (location.hash === hash) render(); else location.hash = hash; };
K.cleanup = [];
K.onLeave = (fn) => K.cleanup.push(fn);

// Sens de l'animation : on avance (glisse depuis la droite), on revient (depuis la gauche), on change d'onglet (fondu).
let stack = [];
let tabTap = false;
let seq = 0;
document.addEventListener('click', (e) => {
  if (e.target.closest('.tabbar a')) { tabTap = true; K.haptic(6); }
  if (e.target.closest('[data-back]')) { stack.length > 1 ? history.back() : K.go(K.session ? K.home() : '#/'); }
});
const direction = (hash) => {
  if (tabTap) { tabTap = false; stack = [hash]; return 'fade'; }
  if (stack[stack.length - 1] === hash) return null;
  if (stack.length > 1 && stack[stack.length - 2] === hash) { stack.pop(); return 'pop'; }
  stack.push(hash);
  if (stack.length > 40) stack.shift();
  return stack.length > 1 ? 'push' : 'fade';
};

async function render() {
  if (K.desktopGate) return;
  const my = ++seq;
  K.cleanup.splice(0).forEach((fn) => { try { fn(); } catch { /* rien */ } });
  const hash = location.hash || '#/';
  const path = hash.slice(1).split('?')[0] || '/';
  const root = document.getElementById('root');
  for (const r of routes) {
    const m = path.match(r.re);
    if (!m) continue;
    if (r.auth !== false && !K.session) { K.store.set('konect.after', hash); return K.go(K.store.get('konect.intent') ? '#/connexion' : '#/bienvenue'); }
    if (K.session && !K.me) await K.loadMe();
    // Inscription commencée mais pas terminée : on la reprend.
    if (K.session && K.me && !K.me.profileComplete && !r.onboarding) return K.go('#/connexion');
    // Conditions d'utilisation pas encore acceptées (ou nouvelle version) : on les demande une fois.
    if (K.session && K.me?.terms && !K.me.terms.accepted && !r.onboarding) K.askTerms();
    if (r.space && K.session) {
      if (!K.spaces().includes(r.space)) return K.go(K.home());
      K.setSpace(r.space);
    }
    const dir = direction(hash);
    // Le contenu actuel reste affiché pendant le chargement ; l'indicateur n'apparaît que si l'attente dure.
    const wait = setTimeout(() => { if (my === seq) root.innerHTML = '<div class="loader" aria-label="Chargement"><i></i><i></i><i></i></div>'; }, 280);
    try {
      await r.view(root, ...m.slice(1).map(decodeURIComponent));
    } catch (e) {
      if (my === seq) root.innerHTML = K.layout({ title: 'Oups', back: '#/', body: `<div class="empty"><strong>Impossible d’afficher cette page</strong>${K.esc(e.message)}</div>` });
    } finally {
      clearTimeout(wait);
    }
    if (my !== seq) return;
    if (dir) window.scrollTo(0, 0);
    mountChrome(root, dir);
    onScroll();
    return;
  }
  K.go('#/');
}
window.addEventListener('hashchange', render);

/* ---------- Bienvenue : choix du profil ---------- */
const goo = `<svg class="goo" viewBox="0 0 400 320" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs>
    <filter id="kgoo"><feGaussianBlur in="SourceGraphic" stdDeviation="16" result="b"/><feColorMatrix in="b" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 26 -11"/></filter>
    <linearGradient id="kliq" x1="0" y1="0" x2="1" y2="1" gradientUnits="objectBoundingBox"><stop offset="0" stop-color="#f3c6d0"/><stop offset=".45" stop-color="#c2526d"/><stop offset="1" stop-color="#7d1f35"/></linearGradient>
  </defs>
  <g filter="url(#kgoo)" fill="url(#kliq)"><circle class="g1" cx="150" cy="150" r="74"/><circle class="g2" cx="255" cy="130" r="58"/><circle class="g3" cx="210" cy="215" r="46"/><circle class="g4" cx="95" cy="235" r="30"/><circle class="g5" cx="320" cy="215" r="26"/></g>
</svg>`;
K.route('/bienvenue', async (root) => {
  if (K.session) return K.go(K.home());
  let pick = K.store.get('konect.intent');
  root.innerHTML = `<div class="welcome">
    <div class="w-hero">${goo}<div class="w-mark">${K.mark}</div></div>
    <div class="w-body">
      <h1>Bienvenue sur KÓNÉCT</h1>
      <p>Les boutiques de votre quartier, livrées ou à retirer. Pour commencer, dites-nous qui vous êtes.</p>
      <div class="roles" role="radiogroup" aria-label="Votre profil">${Object.entries(K.PROFILES)
        .map(([k, p], i) => `<button type="button" class="role${pick === k ? ' on' : ''}" role="radio" aria-checked="${pick === k}" data-role="${k}" style="--i:${i}"><span class="ri">${K.icon[p.icon]}</span><span class="rt"><b>Je suis ${p.label.toLowerCase()}</b><small>${p.text}</small></span><span class="rc">${K.icon.check}</span></button>`)
        .join('')}</div>
      <button class="btn block light" id="go" ${pick ? '' : 'disabled'}>Continuer</button>
      <div class="w-links"><button class="link" data-act="login">J’ai déjà un compte</button><a class="link" href="#/">Voir la marketplace</a><a class="link" href="accueil.html">Comment ça marche</a></div>
    </div></div>`;
  const go = root.querySelector('#go');
  root.querySelectorAll('[data-role]').forEach((b) => (b.onclick = () => {
    pick = b.dataset.role;
    K.store.set('konect.intent', pick);
    root.querySelectorAll('[data-role]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); });
    go.disabled = false;
    K.haptic(10);
  }));
  go.onclick = () => K.go('#/connexion');
  root.querySelector('[data-act=login]').onclick = () => { K.store.del('konect.intent'); K.go('#/connexion'); };
}, { auth: false, onboarding: true });

/* ---------- Inscription et connexion ---------- */
K.route('/connexion', async (root) => {
  let email = '';
  let accepted = false;
  let intent = K.store.get('konect.intent');
  const steps = (n) => `<div class="progress" aria-hidden="true">${[1, 2, 3].map((i) => `<i class="${i < n ? 'done' : i === n ? 'now' : ''}"></i>`).join('')}</div>`;
  const shell = (n, inner) => {
    const p = intent && K.PROFILES[intent];
    root.innerHTML = `<div class="auth"><div class="auth-top"><button class="iconbtn" data-act="prev" aria-label="Retour">${K.icon.back}</button>${steps(n)}</div>
      <div class="auth-body" style="--k:${n}">${p ? `<button class="pill" data-act="role">${K.icon[p.icon]}<span>Inscription ${p.label.toLowerCase()}</span><u>Changer</u></button>` : ''}${inner}</div></div>`;
    root.querySelector('[data-act=role]')?.addEventListener('click', () => K.go('#/bienvenue'));
  };
  const step1 = () => {
    shell(1, `<h1>${intent ? 'Votre adresse e-mail' : 'Connexion'}</h1><p class="muted">Nous vous envoyons un code par e-mail. Pas de mot de passe à retenir : si vous n’avez pas encore de compte, il est créé avec cette adresse.</p>
      <form id="f1"><label class="f" for="em">Adresse e-mail</label><input class="i" id="em" type="email" inputmode="email" autocomplete="email" autocapitalize="none" spellcheck="false" placeholder="vous@exemple.com" required value="${K.esc(email)}">
      <label class="consent"><input type="checkbox" id="terms" required ${accepted ? 'checked' : ''}><span>J’accepte les <a href="cgu.html" target="_blank" rel="noopener">conditions d’utilisation</a> et la <a href="confidentialite.html" target="_blank" rel="noopener">politique de confidentialité</a>.</span></label>
      <button class="btn block" style="margin-top:18px">Recevoir le code</button></form>`);
    root.querySelector('[data-act=prev]').onclick = () => K.go('#/bienvenue');
    root.querySelector('#f1').onsubmit = (e) => {
      e.preventDefault();
      email = root.querySelector('#em').value.trim();
      accepted = root.querySelector('#terms').checked;
      K.busy(e.submitter, async () => {
        const r = await K.api('/auth/otp/request', { method: 'POST', body: { email } });
        email = r.email || email;
        step2();
      });
    };
  };
  const step2 = () => {
    shell(2, `<h1>Entrez le code</h1><p class="muted">Envoyé à ${K.esc(email)}. Il expire dans 5 minutes. Pensez à regarder dans les courriers indésirables.</p>
      <form id="f2"><input class="i code-input" id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required aria-label="Code à 6 chiffres">
      <button class="btn block" style="margin-top:18px">Valider</button></form><button class="link" id="again" style="margin-top:16px">Changer d’adresse ou renvoyer le code</button>`);
    root.querySelector('[data-act=prev]').onclick = step1;
    root.querySelector('#again').onclick = step1;
    root.querySelector('#f2').onsubmit = (e) => {
      e.preventDefault();
      K.busy(e.submitter, async () => {
        const r = await K.api('/auth/otp/verify', { method: 'POST', body: { email, code: root.querySelector('#code').value, acceptTerms: accepted } });
        K.setSession({ accessToken: r.accessToken, refreshToken: r.refreshToken });
        K.store.del('konect.space');
        await K.loadMe();
        if (!r.user.profileComplete) return step3();
        done(true);
      });
    };
  };
  const step3 = () => {
    shell(3, `<h1>${intent ? 'Votre nom' : 'Terminez votre inscription'}</h1><p class="muted">${intent === 'seller' ? 'Les clients verront ce nom à côté de votre boutique.' : intent === 'driver' ? 'Les boutiques et les clients verront ce nom pendant vos courses.' : 'Les boutiques et les livreurs verront ce nom.'}</p>
      <form id="f3"><label class="f" for="nm">Prénom et nom</label><input class="i" id="nm" autocomplete="name" required minlength="2" value="${K.esc(K.me?.fullName || '')}">
      <label class="f" for="ph">Numéro de téléphone</label><div class="phone"><span>+229</span><input class="i" id="ph" inputmode="tel" autocomplete="tel" placeholder="01 97 12 34 56" required value="${K.esc((K.me?.phone || '').replace(/^\+229\s?/, ''))}"></div>
      <p class="muted small" style="margin:6px 0 0">Pour Mobile Money, et pour que la boutique et le livreur puissent vous joindre.</p>
      ${intent ? '' : `<label class="f">Vous êtes</label><div class="seg" id="who">${Object.entries(K.PROFILES).map(([k, p]) => `<button type="button" data-k="${k}">${p.label}</button>`).join('')}</div>`}
      <button class="btn block" style="margin-top:18px">Créer mon compte</button></form>`);
    root.querySelector('[data-act=prev]').onclick = () => K.go('#/bienvenue');
    root.querySelectorAll('#who [data-k]').forEach((b) => (b.onclick = () => { intent = b.dataset.k; root.querySelectorAll('#who [data-k]').forEach((x) => x.classList.toggle('on', x === b)); K.haptic(8); }));
    root.querySelector('#f3').onsubmit = (e) => {
      e.preventDefault();
      if (!intent) return K.toast('Choisissez votre profil : client, vendeur ou livreur.', true);
      K.busy(e.submitter, async () => {
        await K.api('/me', { method: 'PATCH', body: { fullName: root.querySelector('#nm').value, phone: root.querySelector('#ph').value, accountType: intent } });
        await K.loadMe();
        K.store.del('konect.intent');
        K.store.del('konect.space');
        if (intent === 'seller') { K.toast('Compte vendeur créé. Présentez maintenant votre boutique.'); return K.go('#/b/creer'); }
        if (intent === 'driver') { K.toast('Compte livreur créé. Ajoutez votre véhicule et vos zones.'); return K.go('#/l/profil'); }
        K.toast('Bienvenue sur KÓNÉCT !');
        done(false);
      });
    };
  };
  const allowed = (h) => {
    if (GENERAL.test(h)) return true;
    const sp = /^#\/b([/?]|$)/.test(h) ? 'shop' : /^#\/l([/?]|$)/.test(h) ? 'driver' : /^#\/a([/?]|$)/.test(h) ? 'admin' : /^#\/(panier|commandes?|portefeuille|adresses)/.test(h) ? 'client' : null;
    return sp === null || K.spaces().includes(sp);
  };
  const done = (returning) => {
    const after = K.store.get('konect.after');
    K.store.del('konect.after');
    const wanted = K.store.get('konect.intent');
    K.store.del('konect.intent');
    if (returning && wanted && wanted !== K.me.accountType) K.toast(`Vous êtes connecté avec votre ${K.PROFILES[K.me.accountType].account.toLowerCase()}.`);
    // On revient sur la page demandée seulement si elle appartient à l'espace du compte.
    K.go(after && allowed(after) ? after : K.home());
  };
  if (K.session && K.me && !K.me.profileComplete) step3();
  else if (K.session) K.go(K.home());
  else step1();
}, { auth: false, onboarding: true });

/* ---------- Compte, notifications ---------- */
K.route('/compte', async (root) => {
  const me = await K.loadMe();
  const spaces = K.spaces(me);
  const names = { client: ['Acheter', 'Marketplace, panier, commandes'], shop: ['Ma boutique', me.shops.map((s) => s.name).join(', ') || 'Boutique à créer'], driver: ['Mes courses', me.driver?.verified ? 'Profil vérifié' : 'Profil à compléter'], admin: ['Administration', me.roles.filter((r) => STAFF.includes(r)).join(', ')] };
  const links = {
    client: [['#/adresses', 'Mes adresses', 'pin'], ['#/portefeuille', 'Mon portefeuille', 'wallet']],
    seller: [['#/b/boutique', 'Ma fiche boutique', 'store'], ['#/b/versements', 'Solde et versements', 'coin'], ['#/b/facturation', 'Facturation', 'doc'], ['#/b/promos', 'Promotions', 'tag'], ['#/b/equipe', 'Équipe', 'user'], ['#/b/verification', 'Vérification', 'shield']],
    driver: [['#/l/profil', 'Profil et pièces', 'shield'], ['#/l/gains', 'Mes gains et versements', 'coin']],
  }[me.accountType] || [];
  const initials = (me.fullName || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  root.innerHTML = K.layout({
    title: 'Compte',
    body: `<div class="card glass profile"><div class="avatar">${K.esc(initials)}</div><div class="grow"><div class="name">${K.esc(me.fullName || 'Sans nom')}</div><div class="muted small">${K.esc(me.email || '')}</div>${me.phone ? `<div class="muted small">${K.esc(me.phone)}</div>` : ''}<span class="tag soft" style="margin-top:6px">${K.icon[K.PROFILES[me.accountType]?.icon || 'user']}${K.PROFILES[me.accountType]?.account || 'Compte'}</span></div><button class="btn sm quiet" data-act="name">Modifier</button></div>
      ${me.status === 'suspended' ? `<div class="banner warn" style="margin-top:12px">Compte suspendu : ${K.esc(me.suspendedReason)}</div>` : ''}
      ${spaces.length > 1 ? `<div class="section"><div class="section-head"><h3>Mes espaces</h3></div><div class="list">${spaces
        .map((k) => `<a class="li" href="${K.HOME[k]}" data-space="${k}"><div class="grow"><div class="t">${K.esc(names[k][0])}</div><div class="s">${K.esc(names[k][1])}</div></div>${K.space() === k ? '<span class="tag soft">Ouvert</span>' : K.icon.chev}</a>`)
        .join('')}</div></div>` : ''}
      ${links.length ? `<div class="section"><div class="list">${links.map(([h, t, ic]) => `<a class="li" href="${h}"><span class="lic">${K.icon[ic]}</span><div class="grow t">${t}</div>${K.icon.chev}</a>`).join('')}</div></div>` : ''}
      <div class="section"><div class="list"><a class="li" href="#/notifications"><span class="lic">${K.icon.bell}</span><div class="grow t">Notifications</div>${me.unreadNotifications ? `<span class="tag">${me.unreadNotifications}</span>` : K.icon.chev}</a>
      ${K.push.supported() ? `<label class="li" for="pushsw"><span class="lic">${K.icon.send}</span><div class="grow"><div class="t">Sur ce téléphone</div><div class="s" id="pushst">Recevoir les alertes même application fermée</div></div><input type="checkbox" class="switch" id="pushsw"></label>` : ''}
      ${K.installPrompt ? `<button class="li" data-act="install"><span class="lic">${K.icon.share}</span><div class="grow t">Installer l’application sur ce téléphone</div></button>` : ''}</div></div>
      ${me.accountType === 'client' ? `<div class="section"><div class="list"><button class="li" data-act="billing"><span class="lic">${K.icon.doc}</span><div class="grow"><div class="t">Factures au nom d’une entreprise</div><div class="s">${me.billing?.name ? `${K.esc(me.billing.name)}${me.billing.ifu ? ` · IFU ${K.esc(me.billing.ifu)}` : ''}` : 'À votre nom pour l’instant'}</div></div>${K.icon.chev}</button></div></div>` : ''}
      <div class="section"><div class="list"><a class="li" href="cgu.html" target="_blank" rel="noopener"><div class="grow t">Conditions d’utilisation</div>${K.icon.chev}</a><a class="li" href="confidentialite.html" target="_blank" rel="noopener"><div class="grow t">Confidentialité et données personnelles</div>${K.icon.chev}</a><a class="li" href="mentions-legales.html" target="_blank" rel="noopener"><div class="grow t">Mentions légales</div>${K.icon.chev}</a></div></div>
      <button class="btn block ghost" data-act="logout" style="margin-top:22px">${K.icon.logout} Se déconnecter</button>
      <button class="link danger-link" data-act="delete" style="margin:18px auto 0;display:block">Supprimer mon compte</button>`,
  });
  root.querySelectorAll('[data-space]').forEach((a) => a.addEventListener('click', () => K.setSpace(a.dataset.space)));
  root.querySelector('[data-act=name]').onclick = () => {
    K.sheet(`<h2>Mon profil</h2><form id="pf"><label class="f" for="pn">Prénom et nom</label><input class="i" id="pn" required minlength="2" value="${K.esc(me.fullName || '')}">
      <label class="f" for="pp">Numéro de téléphone (Mobile Money)</label><div class="phone"><span>+229</span><input class="i" id="pp" inputmode="tel" required value="${K.esc((me.phone || '').replace(/^\+229\s?/, ''))}"></div>
      <p class="muted small" style="margin:6px 0 0">Adresse de connexion : ${K.esc(me.email || '')}. Pour la changer, contactez l’équipe KÓNÉCT.</p>
      <div class="btns" style="margin-top:16px"><button type="button" class="btn ghost" data-close>Annuler</button><button class="btn">Enregistrer</button></div></form>`, (el, close) => {
      el.querySelector('#pf').onsubmit = (e) => {
        e.preventDefault();
        K.busy(e.submitter, async () => { await K.api('/me', { method: 'PATCH', body: { fullName: el.querySelector('#pn').value.trim(), phone: el.querySelector('#pp').value } }); close(); K.go(location.hash); });
      };
    });
  };
  root.querySelector('[data-act=logout]').onclick = async () => {
    if (!(await K.confirm('Se déconnecter ?', 'Vous pourrez vous reconnecter avec votre adresse e-mail.', 'Se déconnecter'))) return;
    await K.api('/auth/logout', { method: 'POST', body: { refreshToken: K.session.refreshToken } }).catch(() => null);
    K.setSession(null); K.me = null;
    ['konect.space', 'konect.shop', 'konect.intent', 'konect.address', 'konect.after'].forEach(K.store.del);
    K.go('#/bienvenue');
  };
  root.querySelector('[data-act=install]')?.addEventListener('click', () => K.installPrompt.prompt());
  root.querySelector('[data-act=billing]')?.addEventListener('click', () => {
    K.sheet(`<h2>Factures au nom d’une entreprise</h2><p class="muted">Laissez vide pour recevoir vos factures à votre nom. L’IFU figure sur les factures normalisées e-MECeF.</p>
      <form id="bf"><label class="f" for="bn">Raison sociale</label><input class="i" id="bn" maxlength="100" value="${K.esc(me.billing?.name || '')}" placeholder="Ex. Sanni Distribution SARL">
      <label class="f" for="bi">IFU (13 chiffres)</label><input class="i" id="bi" inputmode="numeric" pattern="\\d{13}" maxlength="13" value="${K.esc(me.billing?.ifu || '')}" placeholder="3201912345678">
      <div class="btns" style="margin-top:16px"><button type="button" class="btn ghost" data-close>Annuler</button><button class="btn">Enregistrer</button></div></form>`, (el, close) => {
      el.querySelector('#bf').onsubmit = (e) => {
        e.preventDefault();
        K.busy(e.submitter, async () => {
          await K.api('/me', { method: 'PATCH', body: { billingName: el.querySelector('#bn').value.trim(), billingIfu: el.querySelector('#bi').value.trim() } });
          close(); K.toast('Vos prochaines factures porteront ces informations.'); K.go(location.hash);
        });
      };
    });
  });
  root.querySelector('[data-act=delete]').onclick = () => K.deleteAccount();
  const sw = root.querySelector('#pushsw');
  if (sw) {
    K.push.current().then((sub) => { sw.checked = Boolean(sub) && Notification.permission === 'granted'; }).catch(() => null);
    sw.addEventListener('change', () => K.busy(null, async () => {
      try {
        if (sw.checked) { await K.push.enable(); await K.push.test().catch(() => null); K.toast('Notifications activées : un message d’essai arrive.'); }
        else { await K.push.disable(); K.toast('Notifications coupées sur ce téléphone.'); }
      } catch (err) { sw.checked = !sw.checked; throw err; }
    }));
  }
});

/** Conditions d'utilisation à accepter (première fois ou nouvelle version) : une feuille qu'on ne peut pas ignorer. */
K.askTerms = () => {
  if (document.querySelector('.sheet [data-terms]')) return;
  K.sheet(`<h2 data-terms>Conditions d’utilisation</h2><p class="muted">${K.me.terms.acceptedVersion ? 'Nos conditions ont changé.' : 'Avant de continuer,'} lisez et acceptez les <a href="cgu.html" target="_blank" rel="noopener">conditions d’utilisation</a> et la <a href="confidentialite.html" target="_blank" rel="noopener">politique de confidentialité</a> de KÓNÉCT.</p>
    <div class="btns" style="margin-top:16px"><button class="btn" data-ok>J’accepte</button></div>`, (el, close) => {
    const bg = el.closest('.sheet-bg');
    bg.addEventListener('click', (e) => { if (e.target === bg) e.stopImmediatePropagation(); }, true);
    el.querySelector('[data-ok]').onclick = (e) => K.busy(e.target, async () => { K.me = await K.api('/me/terms', { method: 'POST' }); close(); K.toast('Merci, c’est noté.'); });
  });
};

/** Suppression de compte : définitive, refusée tant qu'il reste de l'argent ou une opération en cours (le serveur dit pourquoi). */
K.deleteAccount = () => {
  K.sheet(`<h2>Supprimer mon compte</h2><p class="muted">Votre nom, vos adresses, vos notifications et vos accès sont effacés. Les commandes et factures passées restent anonymisées, comme la loi l’exige pour la comptabilité. C’est définitif.</p>
    <form id="df"><label class="f" for="dc">Tapez SUPPRIMER pour confirmer</label><input class="i" id="dc" autocomplete="off" autocapitalize="characters" required>
    <div class="btns" style="margin-top:16px"><button type="button" class="btn ghost" data-close>Annuler</button><button class="btn danger">Supprimer</button></div></form><div id="dwhy"></div>`, (el, close) => {
    el.querySelector('#df').onsubmit = async (e) => {
      e.preventDefault();
      const btn = e.submitter; btn.disabled = true;
      try {
        await K.api('/me/delete', { method: 'POST', body: { confirm: el.querySelector('#dc').value.trim().toUpperCase() } });
        close();
        K.setSession(null); K.me = null;
        ['konect.space', 'konect.shop', 'konect.intent', 'konect.address', 'konect.after'].forEach(K.store.del);
        K.toast('Votre compte a été supprimé.');
        K.go('#/bienvenue');
      } catch (err) {
        const reasons = err?.details?.reasons;
        if (reasons?.length) el.querySelector('#dwhy').innerHTML = `<div class="banner warn" style="margin-top:14px;display:block"><b>Impossible pour l’instant :</b><ul style="margin:6px 0 0;padding-left:18px">${reasons.map((r) => `<li>${K.esc(r)}</li>`).join('')}</ul></div>`;
        else K.fail(err);
      } finally { btn.disabled = false; }
    };
  });
};

K.route('/notifications', async (root) => {
  const r = await K.api('/me/notifications?limit=50');
  root.innerHTML = K.layout({
    title: 'Notifications', back: true,
    body: r.items.length
      ? `<div class="list">${r.items.map((n) => { const href = n.link?.url || (n.link?.orderId && K.space() === 'client' ? `#/commande/${n.link.orderId}` : ''); const tag = href ? 'a' : 'div'; return `<${tag} class="li${n.readAt ? '' : ' unread'}"${href ? ` href="${K.esc(href)}"` : ''}><div class="grow"><div class="t">${K.esc(n.title)}</div><div class="s">${K.esc(n.body)}</div><div class="s">${K.date(n.createdAt)}</div></div>${href ? `<span class="chev">${K.icon.chev}</span>` : ''}</${tag}>`; }).join('')}</div>`
      : `<div class="empty"><strong>Rien de nouveau</strong>Vos commandes et vos paiements s’afficheront ici.</div>`,
  });
  for (const n of r.items.filter((x) => !x.readAt)) K.api(`/me/notifications/${n.id}/read`, { method: 'POST' }).catch(() => null);
  if (K.me) K.me.unreadNotifications = 0;
});

/* ---------- Remise ouverte depuis l'appareil photo (lien du QR) ---------- */
K.route('/remise/:number/:code', async (root, number, code) => {
  const me = await K.loadMe();
  let target = null;
  if (K.spaces(me).includes('driver')) {
    const m = await K.api('/driver/missions/current').catch(() => null);
    if (m && m.orderNumber === number && m.status === 'picked_up') target = { label: `Livraison de ${number}`, run: () => K.api(`/driver/missions/${m.id}/deliver`, { method: 'POST', body: { code, via: 'qr' } }), after: '#/l/gains' };
  }
  if (!target) {
    for (const s of me.shops || []) {
      const list = await K.api(`/shops/${s.id}/orders?state=active&limit=100`).catch(() => []);
      const o = list.find((x) => x.number === number && x.status === 'ready' && x.fulfillment === 'pickup');
      if (o) { target = { label: `Retrait de ${number} chez ${s.name}`, run: () => K.api(`/shops/${s.id}/orders/${o.id}/collect`, { method: 'POST', body: { code, via: 'qr' } }), after: `#/b/commande/${o.id}` }; break; }
    }
  }
  root.innerHTML = K.layout({
    title: 'Remise au client', back: true,
    body: target
      ? `<div class="card hero"><div class="muted">QR du client lu</div><div class="stat" style="font-size:30px">${K.esc(number)}</div><p class="muted small" style="margin:8px 0 0">${K.esc(target.label)}</p></div><button class="btn block" data-go style="margin-top:16px">Confirmer la remise</button>`
      : `<div class="empty"><strong>Rien à remettre ici</strong>Ce QR concerne la commande ${K.esc(number)}, qui n’est pas en cours pour votre compte.</div>`,
  });
  root.querySelector('[data-go]')?.addEventListener('click', (e) => K.busy(e.target, async () => { await target.run(); K.toast('Remise confirmée.'); K.go(target.after); }));
});

/* ---------- Factures ---------- */
const kv = (k, v) => (v ? `<dt>${K.esc(k)}</dt><dd>${K.esc(v)}</dd>` : '');
/** Document de facture, prêt à imprimer ou enregistrer en PDF. */
K.invoiceDoc = async (inv) => {
  const s = inv.seller || {}, b = inv.buyer || {}, e = inv.emecef;
  const shareUrl = inv.shareToken ? `${location.origin}${location.pathname}#/f/${inv.shareToken}` : '';
  const qr = e?.qrCode ? await K.qr(e.qrCode, 'QR de la facture normalisée') : shareUrl ? await K.qr(shareUrl, 'Lien de la facture') : '';
  const vat = inv.totals && Number(inv.totals.vab) > 0 ? `<div class="row between"><span>dont TVA ${K.esc(inv.totals.tb ?? 18)} % (groupe B)</span><span>${K.fcfa(inv.totals.vab)}</span></div>` : '';
  return `<article class="invoice${inv.test ? ' test' : ''}" aria-label="${K.esc(inv.typeLabel)} ${K.esc(inv.number || '')}">
    <header class="inv-head">
      <div><div class="inv-seller">${K.esc(s.name)}</div><dl class="inv-kv">${kv('Adresse', s.address)}${kv('Téléphone', s.phone)}${kv('IFU', s.ifu)}${kv('RCCM', s.rccm)}</dl></div>
      <div class="inv-title"><div class="inv-type">${K.esc(inv.typeLabel)}</div><div class="inv-num">${K.esc(inv.number || 'En préparation')}</div><div class="muted small">${inv.issuedAt ? K.date(inv.issuedAt) : ''}</div><div class="muted small">Commande ${K.esc(inv.orderNumber)}</div></div>
    </header>
    <div class="inv-kind ${inv.kind}">${K.esc(inv.kindLabel)}${inv.test ? ' · test DGI, sans valeur' : ''}</div>
    <section class="inv-buyer"><div class="muted small">Client</div><div class="t">${K.esc(b.name || 'Client')}</div>${b.phone ? `<div class="muted small">${K.esc(b.phone)}</div>` : ''}</section>
    <table class="inv-lines"><thead><tr><th>Désignation</th><th>Qté</th><th>Prix unitaire</th>${inv.kind === 'emecef' ? '<th>Groupe</th>' : ''}<th>Montant</th></tr></thead>
      <tbody>${inv.items.map((i) => `<tr><td>${K.esc(i.name)}</td><td>${i.quantity}</td><td>${K.fcfa(i.unitPrice)}</td>${inv.kind === 'emecef' ? `<td>${K.esc(i.taxGroup || '')}</td>` : ''}<td>${K.fcfa(i.total)}</td></tr>`).join('')}</tbody></table>
    <div class="inv-total"><div class="row between"><strong>Total TTC</strong><strong>${K.fcfa(inv.total)}</strong></div>${vat}<div class="row between muted small"><span>Paiement</span><span>${K.esc(inv.payment || '')}</span></div></div>
    <footer class="inv-foot">
      ${qr ? `<div class="inv-qr">${qr}</div>` : ''}
      <div class="grow">${e ? `<dl class="inv-kv">${kv('Code MECeF/DGI', e.codeMECeFDGI)}${kv('NIM', e.nim)}${kv('Compteurs', e.counters)}${kv('Date DGI', e.dateTime)}</dl>` : ''}<p class="muted small" style="margin:6px 0 0">${K.esc(inv.notice)}</p></div>
    </footer>
  </article>`;
};
const invoicePage = async (root, inv, back) => {
  const doc = inv.status === 'issued' ? await K.invoiceDoc(inv) : `<div class="empty"><strong>${K.esc(inv.statusLabel)}</strong>${inv.kind === 'emecef' ? 'La facture normalisée est en cours de certification par la DGI.' : 'La facture sera prête dans un instant.'}</div>`;
  root.innerHTML = K.layout({
    title: inv.typeLabel, back,
    body: `${doc}${inv.status === 'issued' ? `<div class="btns noprint" style="margin-top:14px"><button class="btn quiet" data-print>${K.icon.doc} Imprimer ou PDF</button>${inv.shareToken ? `<button class="btn quiet" data-share>${K.icon.share} Partager</button>` : ''}</div>` : ''}`,
  });
  root.querySelector('[data-print]')?.addEventListener('click', () => window.print());
  root.querySelector('[data-share]')?.addEventListener('click', () => K.share({ title: `${inv.typeLabel} ${inv.number}`, text: `${inv.typeLabel} ${inv.number} · ${inv.seller?.name}`, url: `${location.origin}${location.pathname}#/f/${inv.shareToken}` }));
};
K.route('/facture/:id', async (root, id) => invoicePage(root, await K.api(`/invoices/${id}`), true));
K.route('/f/:token', async (root, token) => invoicePage(root, await K.api(`/invoices/shared/${encodeURIComponent(token)}`), K.session ? true : '#/'), { auth: false });
/** Carte « Facture » d'une commande (client ou boutique). */
K.invoiceCards = (list, base = '#/facture/') =>
  list.length
    ? `<div class="list">${list.map((i) => `<a class="li" href="${base}${i.id}"><span class="lic">${K.icon.doc}</span><div class="grow"><div class="t">${K.esc(i.typeLabel)} <span style="white-space:nowrap">${K.esc(i.number || '')}</span></div><div class="s">${K.esc(i.kind === 'emecef' ? 'Normalisée e-MECeF' : 'Facture KÓNÉCT')} · ${K.esc(i.statusLabel)}${i.error ? ` · ${K.esc(i.error)}` : ''}</div></div><span class="price">${K.fcfa(i.total)}</span></a>`).join('')}</div>`
    : '';

/* ---------- Notifications sur le téléphone (Web Push) ---------- */
const b64 = (s) => Uint8Array.from(atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
K.push = {
  supported: () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
  async current() {
    if (!K.push.supported()) return null;
    const reg = await navigator.serviceWorker.getRegistration();
    return reg ? reg.pushManager.getSubscription() : null;
  },
  /** Demande l'accord, abonne ce téléphone et l'enregistre sur le serveur. */
  async enable() {
    if (!K.push.supported()) throw new Error('Ce navigateur ne reçoit pas de notifications. Installez l’application sur l’écran d’accueil puis réessayez.');
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('Notifications refusées : autorisez-les dans les réglages du téléphone.');
    const reg = await navigator.serviceWorker.ready;
    const { publicKey } = await K.api('/push/key');
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(publicKey) }));
    const j = sub.toJSON();
    await K.api('/me/push-subscriptions', { method: 'POST', body: { endpoint: j.endpoint, keys: j.keys } });
    return true;
  },
  async disable() {
    const sub = await K.push.current();
    if (!sub) return;
    await K.api('/me/push-subscriptions/remove', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => null);
    await sub.unsubscribe().catch(() => null);
  },
  test: () => K.api('/me/push-subscriptions/test', { method: 'POST' }),
};
/** Invitation à activer les notifications, affichée une fois tant que la personne n'a pas choisi. */
K.pushInvite = (text) => {
  if (!K.session || !K.push.supported() || Notification.permission !== 'default' || K.store.get('konect.push.later')) return '';
  return `<div class="card glass invite" data-push-invite><span class="lic">${K.icon.bell}</span><div class="grow"><div class="t">Notifications sur ce téléphone</div><div class="muted small">${K.esc(text)}</div></div><div class="col"><button class="btn sm" data-push="on">Activer</button><button class="link small" data-push="later">Plus tard</button></div></div>`;
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-push]');
  if (!b) return;
  const box = b.closest('[data-push-invite]');
  if (b.dataset.push === 'later') { K.store.set('konect.push.later', true); box?.remove(); return; }
  K.busy(b, async () => { await K.push.enable(); box?.remove(); K.toast('Notifications activées sur ce téléphone.'); });
});

/* ---------- Installation (PWA) ---------- */
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); K.installPrompt = e; });
if ('serviceWorker' in navigator) window.addEventListener('load', () => { try { navigator.serviceWorker.register('sw.js').catch(() => null); } catch { /* cadre sans service worker */ } });

/** Téléphone ou tablette (y compris l'application Android) : KÓNÉCT est réservée au mobile. */
K.isMobile = () => {
  const ua = navigator.userAgent;
  return /Android|iPhone|iPad|iPod|Mobile|Windows Phone/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) || (matchMedia('(pointer: coarse)').matches && matchMedia('(max-width: 1100px)').matches);
};

/** Sur ordinateur : pas d'application, un code QR pour l'ouvrir sur le téléphone. L'équipe garde sa console. */
K.showDesktopGate = async () => {
  K.desktopGate = true;
  const url = `${location.origin}${location.pathname.replace(/[^/]*$/, '')}accueil.html#telecharger`;
  document.body.classList.add('desk');
  document.getElementById('root').innerHTML = `<main class="desk-gate">
    <div class="desk-card">
      <div class="desk-logo"><svg viewBox="0 0 512 512" aria-hidden="true"><path d="M168 128v256M168 268l152-140M214 226l122 158" fill="none" stroke="currentColor" stroke-width="54" stroke-linecap="round" stroke-linejoin="round"/><circle cx="372" cy="140" r="26" fill="#e9b7c2"/></svg>KÓNÉCT</div>
      <h1>KÓNÉCT s’utilise sur téléphone</h1>
      <p>Commander, vendre et livrer se fait depuis l’application mobile, sur Android et iPhone. Scannez ce code avec l’appareil photo de votre téléphone pour l’installer.</p>
      <div class="desk-qr" id="desk-qr" role="img" aria-label="Code QR pour installer KÓNÉCT sur le téléphone"></div>
      <p class="muted small">Ou ouvrez <b>${K.esc(location.host)}</b> dans le navigateur de votre téléphone.</p>
      <div class="desk-links"><a class="btn" href="accueil.html#telecharger">Comment installer KÓNÉCT</a><a class="link" href="console.html">Espace équipe (console)</a></div>
    </div>
  </main>`;
  try {
    document.getElementById('desk-qr').innerHTML = await K.qr(url, 'Installer KÓNÉCT');
  } catch {
    /* sans QR, l'adresse reste affichée */
  }
};

/** Ouverture de l'application : sans compte, le choix du profil ; avec un compte, l'espace de son profil. */
K.start = async () => {
  if (!K.isMobile()) return K.showDesktopGate();
  liquid();
  const h = location.hash;
  if (!h || h === '#' || h === '#/') {
    if (!K.session) return K.go('#/bienvenue');
    await K.loadMe();
    if (K.me) return K.go(K.me.profileComplete ? K.home() : '#/connexion');
  }
  render();
};
