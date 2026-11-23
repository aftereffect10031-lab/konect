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

// Bouton de téléchargement Android, seulement si l'application a été construite sur le serveur.
fetch('KONECT.apk', { method: 'HEAD' }).then((r) => { if (r.ok) document.querySelectorAll('[data-apk]').forEach((el) => (el.hidden = false)); }).catch(() => null);
