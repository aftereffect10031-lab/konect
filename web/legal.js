/* Pages légales : remplit l'éditeur, l'hébergeur et la version des conditions depuis la console (GET /v1/legal). */
(async () => {
  const r = await fetch('/v1/legal').then((x) => (x.ok ? x.json() : null)).catch(() => null);
  if (!r) return;
  for (const el of document.querySelectorAll('[data-l]')) {
    const v = r[el.dataset.l];
    if (v) el.textContent = v;
  }
  for (const el of document.querySelectorAll('[data-if]')) el.hidden = !r[el.dataset.if];
  if (!r.complete) document.querySelector('.notice')?.classList.add('on');
  const when = r.updatedAt ? new Date(r.updatedAt) : null;
  const u = document.querySelector('[data-updated]');
  if (u && when) u.textContent = when.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
})();
