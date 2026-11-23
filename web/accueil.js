/* Page d'accueil : QR de l'écran d'exemple et parcours de l'argent (étapes cliquables, défilement unique à l'arrivée). */
'use strict';
(() => {
  try {
    const q = window.qrcode(0, 'M');
    q.addData(`${location.origin}${location.pathname.replace(/[^/]*$/, '')}index.html#/remise/K1990/4821`);
    q.make();
    document.getElementById('qr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  } catch {
    /* sans QR, l'écran garde le code à 4 chiffres */
  }

  const track = document.getElementById('track');
  const items = [...track.querySelectorAll('li')];
  const texts = [...document.querySelectorAll('[data-text]')];
  let auto = null;
  const show = (i) => {
    track.style.setProperty('--p', String(i / (items.length - 1)));
    items.forEach((li, k) => {
      li.classList.toggle('on', k === i);
      li.classList.toggle('done', k < i);
      li.querySelector('button').setAttribute('aria-pressed', String(k === i));
    });
    texts.forEach((p, k) => (p.hidden = k !== i));
  };
  items.forEach((li, i) => li.querySelector('button').addEventListener('click', () => { clearInterval(auto); show(i); }));
  show(0);

  // La pièce fait le parcours une fois, quand la section apparaît ; ensuite la personne choisit l'étape.
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reduced && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      let i = 0;
      auto = setInterval(() => { i += 1; show(i); if (i >= items.length - 1) clearInterval(auto); }, 2600);
    }, { threshold: 0.5 });
    io.observe(track);
  }
})();

/* ---------- Installer l'application ---------- */
// Fichier Android, seulement s'il a été construit sur le serveur.
fetch('KONECT.apk', { method: 'HEAD' }).then((r) => { if (r.ok) document.querySelectorAll('[data-apk]').forEach((el) => (el.hidden = false)); }).catch(() => null);

(() => {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(ua);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const get = document.getElementById('telecharger');
  // Le téléphone de la personne d'abord ; sur ordinateur, les deux, avec un code QR à scanner.
  if (ios || android) {
    const mine = get.querySelector(`[data-os="${ios ? 'ios' : 'android'}"]`);
    mine.classList.add('here');
    mine.parentElement.insertBefore(mine, get.querySelector('.os'));
  } else {
    const box = get.querySelector('[data-desktop]');
    box.hidden = false;
    try {
      const q = window.qrcode(0, 'M');
      q.addData(`${location.origin}${location.pathname}#telecharger`);
      q.make();
      document.getElementById('get-qr').innerHTML = q.createSvgTag({ cellSize: 5, margin: 0, scalable: true });
    } catch {
      box.hidden = true;
    }
  }

  // Installation directe proposée par le navigateur (Chrome, Edge, Samsung Internet…).
  let prompt = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => null);
  const btn = get.querySelector('[data-install]');
  const help = get.querySelector('[data-install-help]');
  const done = get.querySelector('[data-installed]');
  const installed = () => { done.hidden = false; help.hidden = true; btn.textContent = 'Ouvrir KÓNÉCT'; btn.onclick = () => (location.href = 'index.html'); };
  if (standalone) installed();
  window.addEventListener('appinstalled', installed);
  btn.onclick = async () => {
    if (prompt) {
      prompt.prompt();
      const { outcome } = await prompt.userChoice.catch(() => ({ outcome: 'dismissed' }));
      prompt = null;
      if (outcome === 'accepted') installed();
      return;
    }
    if (!android && !ios) {
      get.querySelector('[data-desktop]').scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    help.hidden = false;
  };
})();
