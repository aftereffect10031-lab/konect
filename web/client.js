/* KÓNÉCT — espace client : marketplace, boutique, panier, portefeuille, commandes et suivi. */
'use strict';
(() => {
  const { esc, fcfa, icon } = K;
  const cart = () => K.store.get('konect.cart') || [];
  const saveCart = (c) => K.store.set('konect.cart', c);

  const onSale = (p) => Boolean(p.discountPercent && p.compareAtPrice && p.compareAtPrice > p.price);
  const priceHtml = (p) => `<span class="price${onSale(p) ? ' sale' : ''}">${fcfa(p.price)}</span>${onSale(p) ? `<span class="was">${fcfa(p.compareAtPrice)}</span>` : ''}`;
  /** Quantité disponible, en clair : le client sait ce qu'il reste. */
  const stockLine = (n) => (n == null ? '' : n <= 0 ? '<span class="stock out">Épuisé</span>' : n <= 5 ? `<span class="stock low">Plus que ${n} en stock</span>` : `<span class="stock">${n > 999 ? 'Plus de 999' : n} en stock</span>`);
  /** Étiquette promotionnelle collée sur la photo : remise en grand, et « Promo » pour une offre limitée dans le temps. */
  const promoSticker = (p) => (onSale(p) ? `<span class="promo-sticker"><b>−${p.discountPercent} %</b>${p.promotion ? '<span>Promo</span>' : ''}</span>` : '');
  const productCard = (p, opts = {}) => `<a class="pcard${onSale(p) ? ' on-sale' : ''}${p.available === false ? ' sold-out' : ''}" href="#/produit/${p.id}">
      <div class="ph" style="${p.imageUrl ? `background-image:url('${esc(p.imageUrl)}')` : ''}">${promoSticker(p)}${p.available === false ? '<span class="out-veil">Épuisé</span>' : ''}</div>
      <div class="pb"><span class="pn">${esc(p.name)}</span><span>${priceHtml(p)}</span>${p.available === false ? '' : stockLine(p.stock)}
      ${p.promotion ? `<span class="promo-end">${esc(p.promotion.label)} · fin dans ${K.left(p.promotion.endsAt)}</span>` : ''}
      ${p.shop?.name && opts.shop !== false ? `<span class="muted small">${esc(p.shop.name)}</span>` : ''}</div></a>`;
  const shopCard = (p) => productCard(p, { shop: false });

  /* ---------- Accueil ---------- */
  K.route('/', async (root) => {
    const params = new URLSearchParams((location.hash.split('?')[1]) || '');
    const q = params.get('q') || '';
    const cat = params.get('c') || '';
    const [cats, sale, list] = await Promise.all([
      K.api('/categories'),
      q || cat ? Promise.resolve({ items: [] }) : K.api('/catalog/products?onSale=true&available=true&limit=10'),
      K.api(`/catalog/products?limit=40${q ? `&q=${encodeURIComponent(q)}` : ''}${cat ? `&category=${cat}` : ''}`),
    ]);
    const hello = K.me?.fullName ? `Bonjour ${esc(K.me.fullName.split(' ')[0])}` : 'Bienvenue sur KÓNÉCT';
    root.innerHTML = K.layout({
      title: q ? `« ${q} »` : 'Marketplace',
      body: `<p class="muted" style="margin:0 0 12px">${hello}</p>${K.me?.accountType === 'client' ? K.pushInvite('Suivez vos commandes et vos livraisons même application fermée.') : ''}
        <form class="search" id="s">${icon.tag}<input name="q" value="${esc(q)}" placeholder="Produit ou boutique" aria-label="Rechercher"></form>
        <div class="chips" style="margin-top:12px"><a class="chip${!cat ? ' on' : ''}" href="#/">Tout</a>${cats.map((c) => `<a class="chip${cat === c.code ? ' on' : ''}" href="#/?c=${c.code}">${esc(c.name)}</a>`).join('')}</div>
        ${sale.items.length ? `<div class="section sale-band"><div class="section-head"><h3>${icon.tag} Offres en cours</h3><a class="link" href="#/promos">Tout voir</a></div><div class="grid">${sale.items.slice(0, 4).map(productCard).join('')}</div></div>` : ''}
        <div class="section"><div class="section-head"><h3>${q || cat ? 'Résultats' : 'Nouveautés'}</h3></div>
        ${list.items.length ? `<div class="grid">${list.items.map(productCard).join('')}</div>` : `<div class="empty"><strong>Aucun produit trouvé</strong>Essayez un autre mot ou une autre catégorie.</div>`}</div>`,
    });
    root.querySelector('#s').onsubmit = (e) => { e.preventDefault(); const v = e.target.q.value.trim(); K.go(v ? `#/?q=${encodeURIComponent(v)}` : '#/'); };
  }, { auth: false });

  K.route('/promos', async (root) => {
    const list = await K.api('/catalog/products?onSale=true&limit=60');
    root.innerHTML = K.layout({ title: 'Offres en cours', back: '#/', body: list.items.length ? `<div class="grid">${list.items.map(productCard).join('')}</div>` : `<div class="empty"><strong>Pas d’offre en ce moment</strong>Revenez bientôt.</div>` });
  }, { auth: false });

  /* ---------- Produit ---------- */
  K.route('/produit/:id', async (root, id) => {
    const p = await K.api(`/catalog/products/${id}`);
    const firstAvail = p.variants.find((v) => v.available) ?? p.variants[0];
    let variant = firstAvail?.id;
    let qty = 1;
    const tick = () => { const el = root.querySelector('#cd'); if (el && p.promotion) el.textContent = `se termine dans ${K.left(p.promotion.endsAt)}`; };
    const stockOf = (id) => p.variants.find((v) => v.id === id)?.stock ?? 0;
    root.innerHTML = K.layout({
      title: p.shop.name,
      back: true,
      actions: `<button class="iconbtn" data-act="share" aria-label="Partager">${icon.share}</button>`,
      body: `<div class="gallery-wrap">${promoSticker(p)}<div class="gallery">${p.images.length ? p.images.map((u) => `<img src="${esc(u)}" alt="${esc(p.name)}">`).join('') : ''}</div></div>
        <h2 style="margin-top:16px">${esc(p.name)}</h2>
        <div class="row wrap big-price">${priceHtml(p)}</div>
        ${onSale(p) ? `<div class="promo-box">${icon.tag}<div class="grow"><div class="t">${p.promotion ? esc(p.promotion.label) : 'Prix réduit'}</div><div class="s">Vous économisez ${fcfa(p.compareAtPrice - p.price)}${p.promotion ? ' · <span id="cd"></span>' : ''}</div></div></div>` : ''}
        ${p.variants.length > 1 ? `<label class="f">Choix</label><div class="chips">${p.variants.map((v) => `<button class="chip${v.id === variant ? ' on' : ''}" data-v="${v.id}" ${v.available ? '' : 'disabled'}>${esc(v.label)}${v.available ? ` · ${v.stock}` : ' · épuisé'}</button>`).join('')}</div>` : ''}
        <div id="stk" style="margin-top:12px">${stockLine(stockOf(variant))}</div>
        ${K.canBuy() ? `<div class="row between" style="margin-top:16px"><div class="qty"><button data-q="-1" aria-label="Moins">−</button><span id="qty">1</span><button data-q="1" aria-label="Plus">+</button></div>
        <button class="btn grow" data-act="add" ${p.available ? '' : 'disabled'}>${p.available ? 'Ajouter au panier' : 'Épuisé'}</button></div>` : `<p class="banner" style="margin-top:16px">Les achats se font depuis un compte client. Partagez ce produit pour le faire connaître.</p>`}
        ${p.description ? `<div class="section"><h3>Description</h3><p class="muted" style="white-space:pre-line">${esc(p.description)}</p></div>` : ''}
        <a class="card flat row" href="#/boutique/${p.shop.slug}" style="margin-top:22px;text-decoration:none">${icon.store}<div class="grow"><div style="font-weight:700">${esc(p.shop.name)}${p.shop.verified ? ' <span class="tag ok">Vérifiée</span>' : ''}</div><div class="muted small">${esc(p.shop.zoneName ?? '')}${p.shop.pickupEnabled ? ' · retrait sur place possible' : ''}</div>${p.shop.trust ? `<div style="margin-top:6px">${K.trustBadge(p.shop.trust)}</div>` : ''}</div><span class="link">Voir</span></a>`,
    });
    tick();
    const t = setInterval(tick, 30000);
    K.onLeave(() => clearInterval(t));
    const maxQty = () => Math.max(1, Math.min(99, stockOf(variant)));
    root.querySelectorAll('[data-v]').forEach((b) => (b.onclick = () => {
      variant = b.dataset.v;
      root.querySelectorAll('[data-v]').forEach((x) => x.classList.toggle('on', x === b));
      root.querySelector('#stk').innerHTML = stockLine(stockOf(variant));
      qty = Math.min(qty, maxQty()); const q = root.querySelector('#qty'); if (q) q.textContent = qty;
    }));
    root.querySelectorAll('[data-q]').forEach((b) => (b.onclick = () => {
      const next = qty + Number(b.dataset.q);
      if (next > maxQty()) return K.toast(`Il en reste ${stockOf(variant)} en stock.`);
      qty = Math.max(1, next); root.querySelector('#qty').textContent = qty;
    }));
    root.querySelector('[data-act=share]').onclick = async () => K.share(await K.api(`/catalog/products/${id}/share`));
    root.querySelector('[data-act=add]')?.addEventListener('click', () => {
      const v = p.variants.find((x) => x.id === variant);
      const c = cart();
      const line = c.find((l) => l.variantId === variant);
      const left = stockOf(variant);
      if ((line?.qty ?? 0) + qty > left) return K.toast(left ? `Il en reste ${left} en stock${line ? ` : vous en avez déjà ${line.qty} dans le panier` : ''}.` : 'Ce choix est épuisé.', true);
      if (line) line.qty = Math.min(99, line.qty + qty);
      else c.push({ variantId: variant, productId: p.id, name: p.name, variantLabel: v?.label ?? '', price: p.price, image: p.images[0] ?? null, shopId: p.shop.id, shopName: p.shop.name, shopSlug: p.shop.slug, pickupEnabled: p.shop.pickupEnabled, qty });
      saveCart(c);
      K.toast('Ajouté au panier.');
      K.go(location.hash);
    });
  }, { auth: false });

  /* ---------- Boutique publique ---------- */
  K.route('/boutique/:slug', async (root, slug) => {
    const params = new URLSearchParams((location.hash.split('?')[1]) || '');
    const sc = params.get('cat') || '';
    const [d, reviews] = await Promise.all([K.api(`/catalog/shops/${slug}${sc ? `?shopCategory=${sc}` : ''}`), K.api(`/catalog/shops/${slug}/reviews`).catch(() => [])]);
    const s = d.shop;
    const so = s.socials || {};
    const socials = [['whatsapp', 'WhatsApp'], ['facebook', 'Facebook'], ['instagram', 'Instagram'], ['tiktok', 'TikTok'], ['website', 'Site web']].filter(([k]) => so[k]);
    root.innerHTML = K.layout({
      title: s.name, back: true,
      actions: `<button class="iconbtn" data-act="share" aria-label="Partager">${icon.share}</button>`,
      body: `<div class="card hero"><div class="row between"><div><div style="font-size:22px;font-weight:780">${esc(s.name)}</div><div class="muted">${esc(s.activity)}${s.zoneName ? ` · ${esc(s.zoneName)}` : ''}</div></div>${s.verified ? '<span class="tag ok">Vérifiée</span>' : ''}</div>
          ${s.description ? `<p style="margin:12px 0 0">${esc(s.description)}</p>` : ''}${s.trust ? `<div style="margin-top:12px">${K.trustBadge(s.trust)}</div>` : ''}</div>
        ${d.shopWidePromotion ? `<div class="banner promo" style="margin-top:12px"><span class="promo-sticker inline"><b>−${d.shopWidePromotion.percentOff} %</b></span><span>${esc(d.shopWidePromotion.label)} : sur toute la boutique, encore ${K.left(d.shopWidePromotion.endsAt)}</span></div>` : ''}
        <div class="card" style="margin-top:12px"><h3>Venir à la boutique</h3><dl class="kv">
          <dt>Téléphone</dt><dd><a href="tel:${esc(s.phone.replace(/\s/g, ''))}">${esc(s.phone)}</a></dd>
          ${s.hours ? `<dt>Horaires</dt><dd>${esc(s.hours)}</dd>` : ''}
          ${s.addressDetails ? `<dt>Adresse</dt><dd>${esc(s.addressDetails)}</dd>` : ''}
          <dt>Retrait</dt><dd>${s.pickupEnabled ? 'Possible sur place' : 'Livraison seulement'}</dd></dl>
          <div class="btns" style="margin-top:14px"><a class="btn sm quiet" href="tel:${esc(s.phone.replace(/\s/g, ''))}">${icon.phone} Appeler</a>${s.mapsUrl ? `<a class="btn sm quiet" href="${esc(s.mapsUrl)}" target="_blank" rel="noopener">${icon.pin} Itinéraire</a>` : ''}</div>
          ${socials.length ? `<div class="socials" style="margin-top:12px">${socials.map(([k, label]) => `<a class="chip" href="${esc(so[k])}" target="_blank" rel="noopener">${label}</a>`).join('')}</div>` : ''}</div>
        ${s.location ? `<div class="map" id="map" style="margin-top:12px;height:200px"></div>` : ''}
        <div class="section"><div class="section-head"><h3>Produits</h3><span class="muted small">${d.productCount} produit${d.productCount > 1 ? 's' : ''}</span></div>
        ${d.categories.length ? `<div class="chips"><a class="chip${!sc ? ' on' : ''}" href="#/boutique/${slug}">Tout</a>${d.categories.map((c) => `<a class="chip${sc === c.id ? ' on' : ''}" href="#/boutique/${slug}?cat=${c.id}">${esc(c.name)}</a>`).join('')}</div>` : ''}
        ${d.products.items.length ? `<div class="grid" id="pgrid" style="margin-top:8px">${d.products.items.map(shopCard).join('')}</div>${d.products.nextCursor ? `<button class="btn block quiet" id="more" style="margin-top:14px">Voir plus de produits</button>` : ''}` : `<div class="empty"><strong>Pas encore de produit ici</strong></div>`}</div>
        ${reviews.length ? `<div class="section"><div class="section-head"><h3>Avis des clients</h3><span class="muted small">${reviews.length} récent${reviews.length > 1 ? 's' : ''}</span></div><div class="list">${reviews.slice(0, 6).map((r) => `<div class="li"><div class="grow"><div class="row between"><span class="t">${esc(r.author)}</span>${K.starsRead(r.rating)}</div>${r.comment ? `<div class="s" style="margin-top:4px">${esc(r.comment)}</div>` : ''}<div class="s">${K.day(r.createdAt)}</div></div></div>`).join('')}</div></div>` : ''}`,
    });
    if (s.location && window.L) {
      const m = L.map(root.querySelector('#map'), { zoomControl: false, dragging: false, scrollWheelZoom: false }).setView([s.location.latitude, s.location.longitude], 16);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap' }).addTo(m);
      L.marker([s.location.latitude, s.location.longitude]).addTo(m);
    }
    root.querySelector('[data-act=share]').onclick = async () => K.share(await K.api(`/catalog/shops/${slug}/share`));
    // Tout le catalogue de la boutique, par pages de 40.
    let cursor = d.products.nextCursor;
    const more = root.querySelector('#more');
    if (more) more.onclick = () => K.busy(more, async () => {
      const next = await K.api(`/catalog/shops/${slug}?cursor=${encodeURIComponent(cursor)}${sc ? `&shopCategory=${sc}` : ''}`);
      root.querySelector('#pgrid').insertAdjacentHTML('beforeend', next.products.items.map(shopCard).join(''));
      cursor = next.products.nextCursor;
      if (!cursor) more.remove();
    });
  }, { auth: false });

  /* ---------- Adresses ---------- */
  K.addressForm = (onSaved) => {
    let loc = null;
    K.sheet(`<h2>Nouvelle adresse</h2><form id="af"><label class="f">Nom</label><input class="i" name="label" required placeholder="Maison, Bureau…">
      <label class="f">Quartier</label><select class="i" name="zoneCode" required id="zsel"></select>
      <label class="f">Repères pour le livreur</label><textarea class="i" name="details" required minlength="4" placeholder="Derrière la pharmacie, portail bleu"></textarea>
      <label class="f">Position sur la carte</label><div class="map" id="pick" style="height:220px"></div><p class="hint" id="lochint">Touchez la carte à l’endroit exact, ou utilisez votre position.</p>
      <div class="btns" style="margin-top:10px"><button type="button" class="btn sm quiet" id="gps">${icon.pin} Ma position</button></div>
      <button class="btn block" style="margin-top:16px">Enregistrer</button></form>`, async (el, close) => {
      const zones = await K.api('/zones');
      el.querySelector('#zsel').innerHTML = zones.map((z) => `<option value="${z.code}">${esc(z.name)} · ${esc(z.city)}</option>`).join('');
      const picker = K.pinPicker(el.querySelector('#pick'), null, (p) => { loc = p; el.querySelector('#lochint').textContent = 'Épingle placée.'; });
      el.querySelector('#gps').onclick = () => K.busy(el.querySelector('#gps'), async () => picker.set(await K.position()));
      el.querySelector('#af').onsubmit = (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.target));
        if (!loc) return K.toast('Placez l’adresse sur la carte : c’est elle qui fixe le prix de la livraison.', true);
        K.busy(e.submitter, async () => { const a = await K.api('/me/addresses', { method: 'POST', body: { ...f, location: loc } }); close(); onSaved?.(a); });
      };
    });
  };
  K.route('/adresses', async (root) => {
    const list = await K.api('/me/addresses');
    root.innerHTML = K.layout({
      title: 'Mes adresses', back: '#/compte',
      body: `${list.length ? `<div class="list">${list.map((a) => `<div class="li"><div class="grow"><div class="t">${esc(a.label)} ${a.isDefault ? '<span class="tag soft">Par défaut</span>' : ''}</div><div class="s">${esc(a.zoneName)} · ${esc(a.details)}${a.latitude == null ? ' · sans épingle' : ''}</div></div><button class="btn sm danger" data-del="${a.id}">Retirer</button></div>`).join('')}</div>` : `<div class="empty"><strong>Aucune adresse</strong>Ajoutez-en une pour vous faire livrer.</div>`}
        <button class="btn block" data-act="add" style="margin-top:16px">Ajouter une adresse</button>`,
    });
    root.querySelector('[data-act=add]').onclick = () => K.addressForm(() => K.go('#/adresses'));
    root.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => K.busy(b, async () => { await K.api(`/me/addresses/${b.dataset.del}`, { method: 'DELETE' }); K.go('#/adresses'); })));
  }, { space: 'client' });

  /* ---------- Panier ---------- */
  K.route('/panier', async (root) => {
    const c = cart();
    if (!c.length) {
      root.innerHTML = K.layout({ title: 'Panier', body: `<div class="empty"><strong>Votre panier est vide</strong>Parcourez la marketplace pour le remplir.</div><a class="btn block" href="#/">Voir les produits</a>` });
      return;
    }
    if (!K.session) {
      K.store.set('konect.after', '#/panier');
    }
    const byShop = {};
    c.forEach((l) => (byShop[l.shopId] ??= { name: l.shopName, slug: l.shopSlug, pickupEnabled: l.pickupEnabled, lines: [] }).lines.push(l));
    let mode = K.store.get('konect.mode') || 'delivery';
    const allPickup = Object.values(byShop).every((s) => s.pickupEnabled);
    if (!allPickup) mode = 'delivery';
    const [addresses, wallet] = K.session ? await Promise.all([K.api('/me/addresses'), K.api('/wallet')]) : [[], null];
    let addressId = K.store.get('konect.address') || addresses.find((a) => a.isDefault)?.id || addresses[0]?.id;
    if (!addresses.some((a) => a.id === addressId)) addressId = addresses[0]?.id;
    const quotes = {};
    if (K.session && mode === 'delivery' && addressId) {
      await Promise.all(Object.keys(byShop).map(async (shopId) => { quotes[shopId] = await K.api('/delivery/quote', { method: 'POST', body: { shopId, addressId } }).catch((e) => ({ error: e.message })); }));
    }
    const items = c.reduce((s, l) => s + l.price * l.qty, 0);
    const fees = mode === 'delivery' ? Object.values(quotes).reduce((s, q) => s + (q.fee || 0), 0) : 0;
    const quoteErr = mode === 'delivery' && Object.values(quotes).find((q) => q.error);
    const total = items + fees;
    root.innerHTML = K.layout({
      title: 'Panier',
      body: `${Object.entries(byShop).map(([shopId, s]) => `<div class="card flat" style="margin-bottom:12px"><h3 style="margin:0">${esc(s.name)}</h3>${mode === 'delivery' && quotes[shopId] ? (quotes[shopId].error ? `<span class="tag bad">${esc(quotes[shopId].error)}</span>` : `<div class="muted small">Livraison ${fcfa(quotes[shopId].fee)} · ${K.km(quotes[shopId].distanceKm)} · environ ${quotes[shopId].estimatedMinutes.total} min</div>`) : ''}
          ${s.lines.map((l) => `<div class="li" style="padding:12px 0"><div class="thumb" style="${l.image ? `background-image:url('${esc(l.image)}')` : ''}"></div><div class="grow"><div class="t">${esc(l.name)}</div><div class="s">${esc(l.variantLabel)} · ${fcfa(l.price)}</div></div><div class="qty"><button data-q="${l.variantId}|-1" aria-label="Moins">−</button><span>${l.qty}</span><button data-q="${l.variantId}|1" aria-label="Plus">+</button></div></div>`).join('')}</div>`).join('')}
        <div class="seg" style="margin-top:6px"><button data-mode="delivery" class="${mode === 'delivery' ? 'on' : ''}">Livraison</button><button data-mode="pickup" class="${mode === 'pickup' ? 'on' : ''}" ${allPickup ? '' : 'disabled title="Une boutique du panier ne propose pas le retrait"'}>Retrait en boutique</button></div>
        ${!K.session ? `<button class="btn block" data-act="signin" style="margin-top:16px">Créer mon compte client pour commander</button><button class="link" data-act="login" style="margin-top:12px;display:block">J’ai déjà un compte</button>` : mode === 'delivery' ? `<label class="f">Adresse de livraison</label>${addresses.length ? `<select class="i" id="addr">${addresses.map((a) => `<option value="${a.id}" ${a.id === addressId ? 'selected' : ''}>${esc(a.label)} · ${esc(a.zoneName)}${a.latitude == null ? ' (sans épingle)' : ''}</option>`).join('')}</select>` : ''}<button class="link" data-act="newaddr" style="margin-top:8px">Ajouter une adresse</button>` : `<p class="muted small" style="margin-top:12px">Vous recevrez un code de retrait quand la commande sera prête. Les coordonnées de chaque boutique sont dans le suivi de commande.</p>`}
        <div class="card" style="margin-top:16px"><dl class="kv"><dt>Articles</dt><dd>${fcfa(items)}</dd><dt>Livraison</dt><dd>${mode === 'delivery' ? fcfa(fees) : 'Gratuit (retrait)'}</dd>${wallet ? `<dt>Mon solde</dt><dd>${fcfa(wallet.balance)}</dd>` : ''}</dl>
          <div class="row between" style="margin-top:12px"><span class="muted">Total</span><span class="total">${fcfa(total)}</span></div>
          ${K.session ? `<button class="btn block" data-act="pay" style="margin-top:14px" ${quoteErr || (mode === 'delivery' && !addressId) ? 'disabled' : ''}>${wallet && wallet.balance < total ? `Recharger ${fcfa(total - wallet.balance)} puis payer` : `Payer ${fcfa(total)}`}</button>` : ''}
          <p class="hint">Payé depuis votre portefeuille. L’argent reste bloqué jusqu’à la remise du colis ; refus ou annulation = remboursement immédiat.</p></div>`,
    });
    root.querySelectorAll('[data-q]').forEach((b) => (b.onclick = () => {
      const [v, d] = b.dataset.q.split('|');
      const next = cart().map((l) => (l.variantId === v ? { ...l, qty: l.qty + Number(d) } : l)).filter((l) => l.qty > 0);
      saveCart(next); K.go('#/panier');
    }));
    root.querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => { K.store.set('konect.mode', b.dataset.mode); K.go('#/panier'); }));
    root.querySelector('[data-act=signin]')?.addEventListener('click', () => { K.store.set('konect.intent', 'client'); K.go('#/connexion'); });
    root.querySelector('[data-act=login]')?.addEventListener('click', () => { K.store.del('konect.intent'); K.go('#/connexion'); });
    root.querySelector('#addr')?.addEventListener('change', (e) => { K.store.set('konect.address', e.target.value); K.go('#/panier'); });
    root.querySelector('[data-act=newaddr]')?.addEventListener('click', () => K.addressForm((a) => { K.store.set('konect.address', a.id); K.go('#/panier'); }));
    root.querySelector('[data-act=pay]')?.addEventListener('click', (e) => K.busy(e.target, async () => {
      if (wallet.balance < total) { K.store.set('konect.after', '#/panier'); return K.depositSheet(total - wallet.balance); }
      const checkoutId = K.store.get('konect.checkout') || K.uuid();
      K.store.set('konect.checkout', checkoutId);
      const r = await K.api('/orders', { method: 'POST', body: { checkoutId, fulfillment: mode, addressId: mode === 'delivery' ? addressId : undefined, items: cart().map((l) => ({ variantId: l.variantId, quantity: l.qty })) } });
      saveCart([]); K.store.del('konect.checkout');
      K.toast(r.orders.length > 1 ? `${r.orders.length} commandes envoyées aux boutiques.` : 'Commande envoyée à la boutique.');
      K.go(r.orders.length === 1 ? `#/commande/${r.orders[0].id}` : '#/commandes');
    }));
  }, { space: 'client', auth: false });

  /* ---------- Portefeuille ---------- */
  K.depositSheet = (suggested) => {
    K.sheet(`<h2>Recharger mon portefeuille</h2><p class="muted">Paiement Mobile Money sur la page sécurisée de FedaPay.</p>
      <label class="f">Montant</label><input class="i" id="amt" type="number" inputmode="numeric" min="1" step="1" value="${suggested ? Math.ceil(suggested) : ''}" placeholder="5000">
      <div class="chips" style="margin-top:10px">${[2000, 5000, 10000, 20000].map((v) => `<button class="chip" data-amt="${v}">${fcfa(v)}</button>`).join('')}</div>
      <button class="btn block" id="go" style="margin-top:16px">Continuer vers le paiement</button>`, (el) => {
      el.querySelectorAll('[data-amt]').forEach((b) => (b.onclick = () => (el.querySelector('#amt').value = b.dataset.amt)));
      el.querySelector('#go').onclick = (e) => K.busy(e.target, async () => {
        const d = await K.api('/wallet/deposits', { method: 'POST', body: { amount: Number(el.querySelector('#amt').value) } });
        K.store.set('konect.deposit', d.id);
        location.href = d.paymentUrl;
      });
    });
  };
  K.route('/portefeuille', async (root) => {
    const pending = K.store.get('konect.deposit');
    if (pending) {
      const d = await K.api(`/wallet/deposits/${pending}`).catch(() => null);
      if (d && d.status !== 'pending') { K.store.del('konect.deposit'); K.toast(d.status === 'succeeded' ? `${fcfa(d.amount)} ajoutés à votre portefeuille.` : 'Le dépôt n’a pas abouti. Aucun montant n’a été prélevé.', d.status !== 'succeeded'); }
    }
    const [w, h, wf, wl] = await Promise.all([K.api('/wallet'), K.api('/wallet/history?limit=30'), K.api('/wallet/withdrawals/funds').catch(() => null), K.api('/wallet/withdrawals?limit=10').catch(() => [])]);
    root.innerHTML = K.layout({
      title: 'Portefeuille',
      body: `<div class="card hero"><div class="muted">Solde disponible</div><div class="stat" style="font-size:36px;margin-top:4px">${fcfa(w.balance)}</div>
          ${w.pendingDeposits ? `<div class="muted small" style="margin-top:6px">${w.pendingDeposits} dépôt en attente de confirmation</div>` : ''}
          <button class="btn block" data-act="dep" style="margin-top:16px;background:#fff;color:#6b1a2c" ${w.deposits.available ? '' : 'disabled'}>${w.deposits.available ? 'Recharger' : 'Recharge bientôt disponible'}</button></div>
        ${wf && (wf.available > 0 || wl.length) ? `<div class="card" style="margin-top:12px"><div class="row between"><div><div class="muted small">Remboursé, à retirer</div><div class="stat" style="font-size:26px">${fcfa(wf.available)}</div></div><span class="lic">${K.icon.send}</span></div>
          ${wf.openPayout ? `<p class="muted small" style="margin:10px 0 0">Retrait ${esc(wf.openPayout.number)} de ${fcfa(wf.openPayout.amount)} en cours.</p>` : wf.available >= wf.minPayout ? `<button class="btn block" data-act="wd" style="margin-top:12px">Retirer vers mon Mobile Money</button>` : wf.available > 0 ? `<p class="muted small" style="margin:10px 0 0">Retrait possible à partir de ${fcfa(wf.minPayout)}.</p>` : ''}
          <p class="hint" style="margin-bottom:0">L’argent remboursé (colis non reçu, réclamation) peut repartir sur votre Mobile Money. L’argent rechargé sert à vos achats.</p></div>` : ''}
        ${wl.length ? `<div class="section"><div class="section-head"><h3>Mes retraits</h3></div>${K.payoutList(wl, true)}</div>` : ''}
        <div class="section"><div class="section-head"><h3>Mouvements</h3></div>
        ${h.items.length ? `<div class="list">${h.items.map((m) => `<div class="li"><div class="grow"><div class="t">${esc(m.label)}</div><div class="s">${K.date(m.createdAt)}</div></div><span class="price" style="color:${m.amount > 0 ? 'var(--ok)' : 'var(--ink)'}">${m.amount > 0 ? '+' : '−'}${fcfa(Math.abs(m.amount))}</span></div>`).join('')}</div>` : `<div class="empty"><strong>Aucun mouvement</strong>Rechargez pour payer vos commandes en un geste.</div>`}</div>`,
    });
    root.querySelector('[data-act=dep]').onclick = () => K.depositSheet();
    K.bindPayoutCancel(root, '/wallet/withdrawals');
    root.querySelector('[data-act=wd]')?.addEventListener('click', () => withdrawSheet(wf));
  }, { space: 'client' });

  /** Retrait vers le numéro du compte : jamais vers un autre numéro. */
  const withdrawSheet = (wf) => {
    let op = 'mtn';
    const ops = [['mtn', 'MTN MoMo'], ['moov', 'Moov Money'], ['celtiis', 'Celtiis Cash']];
    K.sheet(`<h2>Retirer vers Mobile Money</h2><p class="muted">Envoyé sur le numéro de votre compte : <b>${esc(K.me?.phone || '')}</b>.</p>
      <label class="f">Montant</label><input class="i" id="wa" type="number" inputmode="numeric" min="${wf.minPayout}" max="${wf.available}" value="${wf.available}">
      <label class="f">Opérateur de ce numéro</label><div class="seg" id="op">${ops.map(([k, l]) => `<button type="button" data-op="${k}" class="${k === op ? 'on' : ''}">${l}</button>`).join('')}</div>
      <p class="hint" id="opn"></p>
      <button class="btn block" id="ws" style="margin-top:14px">Retirer ${fcfa(wf.available)}</button>`, (el, close) => {
      const note = () => { el.querySelector('#opn').textContent = op === 'celtiis' ? 'Celtiis : l’équipe KÓNÉCT fait l’envoi, un peu plus lentement.' : 'Envoi immédiat par FedaPay.'; };
      note();
      el.querySelectorAll('[data-op]').forEach((b) => (b.onclick = () => { op = b.dataset.op; el.querySelectorAll('[data-op]').forEach((x) => x.classList.toggle('on', x === b)); note(); }));
      el.querySelector('#wa').oninput = (e) => { el.querySelector('#ws').textContent = `Retirer ${fcfa(+e.target.value || 0)}`; };
      el.querySelector('#ws').onclick = (e) => K.busy(e.target, async () => {
        const r = await K.api('/wallet/withdrawals', { method: 'POST', body: { amount: Math.round(+el.querySelector('#wa').value), method: op } });
        close();
        K.toast(r.status === 'sending' ? `${fcfa(r.amount)} partent sur votre Mobile Money.` : 'Retrait enregistré : l’équipe KÓNÉCT fait l’envoi.');
        K.go(location.hash);
      });
    });
  };

  /* ---------- Commandes ---------- */
  const tagFor = (s) => (['delivered', 'collected'].includes(s) ? 'ok' : ['rejected', 'cancelled'].includes(s) ? 'bad' : 'soft');
  K.route('/commandes', async (root) => {
    const list = await K.api('/orders?limit=50');
    root.innerHTML = K.layout({
      title: 'Mes commandes',
      body: list.length ? `<div class="list">${list.map((o) => `<a class="li" href="#/commande/${o.id}"><div class="grow"><div class="t">${esc(o.shop.name)} · ${o.number}</div><div class="s">${K.date(o.createdAt)} · ${fcfa(o.total)} · ${o.fulfillment === 'pickup' ? 'retrait' : 'livraison'}</div></div><span class="tag ${tagFor(o.status)}">${esc(o.statusLabel)}</span></a>`).join('')}</div>` : `<div class="empty"><strong>Pas encore de commande</strong>Vos achats apparaîtront ici avec leur suivi.</div>`,
    });
  }, { space: 'client' });

  const STEPS = {
    delivery: [['placed', 'Envoyée à la boutique'], ['accepted', 'En préparation'], ['ready', 'Prête, livreur en route vers la boutique'], ['in_delivery', 'En livraison'], ['delivered', 'Livrée']],
    pickup: [['placed', 'Envoyée à la boutique'], ['accepted', 'En préparation'], ['ready', 'Prête à retirer'], ['collected', 'Retirée']],
  };

  /** Carte de suivi : boutique, client, livreur et trajet, mise à jour en direct. */
  K.trackingMap = (el, t) => {
    const map = L.map(el, { zoomControl: false }).setView([t.delivery.pickup.latitude, t.delivery.pickup.longitude], 14);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
    const dot = (color) => L.divIcon({ className: '', html: `<div class="pin-place" style="background:${color}"></div>`, iconSize: [18, 18], iconAnchor: [9, 9] });
    L.marker([t.delivery.pickup.latitude, t.delivery.pickup.longitude], { icon: dot('#6b1a2c'), title: 'Boutique' }).addTo(map);
    L.marker([t.delivery.dropoff.latitude, t.delivery.dropoff.longitude], { icon: dot('#1d7048'), title: 'Livraison' }).addTo(map);
    const path = L.polyline([], { color: '#6b1a2c', weight: 4, opacity: 0.7 }).addTo(map);
    let driver = null;
    const update = (s) => {
      path.setLatLngs((s.track || []).map((p) => [p.latitude, p.longitude]));
      if (s.position) {
        const ll = [s.position.latitude, s.position.longitude];
        driver ? driver.setLatLng(ll) : (driver = L.marker(ll, { icon: L.divIcon({ className: '', html: `<div class="pin-driver">${K.icon.bike}</div>`, iconSize: [34, 34], iconAnchor: [17, 17] }), zIndexOffset: 1000 }).addTo(map));
      }
      const pts = [[s.delivery.pickup.latitude, s.delivery.pickup.longitude], [s.delivery.dropoff.latitude, s.delivery.dropoff.longitude], ...(s.position ? [[s.position.latitude, s.position.longitude]] : [])];
      map.fitBounds(pts, { padding: [36, 36], maxZoom: 16 });
    };
    update(t);
    setTimeout(() => map.invalidateSize(), 150);
    return update;
  };

  /** Abonnement au suivi en direct (flux SSE lu avec le jeton) ; à défaut, relecture toutes les 8 secondes. */
  K.follow = (orderId, onData) => {
    const ac = new AbortController();
    let poll = null;
    const startPolling = () => { poll ??= setInterval(() => K.api(`/orders/${orderId}/tracking`).then(onData).catch(() => null), 8000); };
    (async () => {
      try {
        const res = await fetch(`/v1/orders/${orderId}/tracking/stream`, { headers: { Authorization: `Bearer ${K.session.accessToken}` }, signal: ac.signal });
        if (!res.ok || !res.body) return startPolling();
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
            const data = chunk.split('\n').find((l) => l.startsWith('data: '));
            if (chunk.includes('event: tracking') && data) onData(JSON.parse(data.slice(6)));
          }
        }
        startPolling();
      } catch { if (!ac.signal.aborted) startPolling(); }
    })();
    return () => { ac.abort(); clearInterval(poll); };
  };

  /* ---------- Après-vente : avis et réclamation ---------- */
  const claimClass = (st) => (st === 'refunded' ? 'done' : ['rejected', 'withdrawn'].includes(st) ? 'closed' : '');
  const afterSale = async (box, o) => {
    const a = await K.api(`/orders/${o.id}/after-sale`);
    const c = a.claim;
    box.innerHTML = `${a.canReview ? `<div class="card glass" style="margin-top:12px"><h3>Votre avis</h3><p class="muted small" style="margin:0 0 8px">Il aide les autres clients et compte dans le score de confiance.</p>
        <div class="muted small">La boutique ${esc(o.shop.name)}</div>${K.stars('shop')}
        ${a.canRateDriver ? `<div class="muted small" style="margin-top:8px">Le livreur</div>${K.stars('driver')}` : ''}
        <textarea class="i" id="rvc" placeholder="Un mot sur la boutique (facultatif)" style="margin-top:10px;min-height:70px"></textarea>
        <button class="btn block" data-act="review" style="margin-top:12px">Envoyer mon avis</button></div>`
      : a.review.shop ? `<div class="card flat" style="margin-top:12px"><div class="row between"><span class="muted small">Votre avis sur la boutique</span>${K.starsRead(a.review.shop.rating)}</div>${a.review.driver ? `<div class="row between" style="margin-top:6px"><span class="muted small">Sur le livreur</span>${K.starsRead(a.review.driver.rating)}</div>` : ''}${a.review.shop.comment ? `<p class="quote">${esc(a.review.shop.comment)}</p>` : ''}</div>` : ''}
      ${c ? `<div class="card claim ${claimClass(c.status)}" style="margin-top:12px"><div class="row between"><strong>Réclamation ${esc(c.number)}</strong><span class="tag ${c.status === 'refunded' ? 'ok' : c.status === 'rejected' ? 'bad' : 'warn'}">${esc(c.statusLabel)}</span></div>
          <div class="muted small" style="margin-top:4px">${esc(c.reasonLabel)} · ${fcfa(c.requestedAmount)} demandés</div><p class="quote">${esc(c.description)}</p>
          ${c.shopResponse ? `<div class="muted small" style="margin-top:10px">Réponse de la boutique</div><p class="quote">${esc(c.shopResponse)}</p>` : ''}
          ${c.decisionNote ? `<div class="muted small" style="margin-top:10px">Décision de l’équipe KÓNÉCT${c.refundAmount ? ` : ${fcfa(c.refundAmount)} remboursés sur votre portefeuille` : ''}</div><p class="quote">${esc(c.decisionNote)}</p>` : ''}
          ${['open', 'answered'].includes(c.status) ? `<button class="link" data-act="withdraw" style="margin-top:10px">Retirer ma réclamation</button>` : ''}</div>`
      : a.canClaim ? `<button class="btn block ghost" data-act="claim" style="margin-top:14px">${icon.alert} Signaler un problème</button><p class="hint" style="text-align:center">Possible jusqu’au ${K.date(a.claimDeadline)}. L’argent reste retenu chez KÓNÉCT pendant ce délai.</p>` : ''}`;
    box.querySelector('[data-act=review]')?.addEventListener('click', (e) => {
      const shopRating = +box.querySelector('[data-stars=shop]').dataset.value;
      const dr = box.querySelector('[data-stars=driver]');
      if (!shopRating) return K.toast('Choisissez une note pour la boutique.', true);
      K.busy(e.target, async () => {
        await K.api(`/orders/${o.id}/review`, { method: 'POST', body: { shopRating, shopComment: box.querySelector('#rvc').value.trim() || undefined, ...(dr && +dr.dataset.value ? { driverRating: +dr.dataset.value } : {}) } });
        K.toast('Merci pour votre avis !');
        afterSale(box, o);
      });
    });
    box.querySelector('[data-act=withdraw]')?.addEventListener('click', async (e) => {
      if (await K.confirm('Retirer la réclamation ?', 'Elle sera close sans remboursement.', 'Retirer')) K.busy(e.target, async () => { await K.api(`/orders/${o.id}/claim/withdraw`, { method: 'POST' }); afterSale(box, o); });
    });
    box.querySelector('[data-act=claim]')?.addEventListener('click', () => {
      let reason = null;
      K.sheet(`<h2>Signaler un problème</h2><p class="muted">La boutique pourra répondre, puis l’équipe KÓNÉCT décide d’un remboursement sur votre portefeuille.</p>
        <label class="f">Que s’est-il passé ?</label><div class="chips wrap" style="flex-wrap:wrap">${a.reasons.map((r) => `<button type="button" class="chip" data-r="${r.code}">${esc(r.label)}</button>`).join('')}</div>
        <label class="f">Expliquez en quelques phrases</label><textarea class="i" id="cd" placeholder="Le pot est arrivé cassé, le couvercle fendu…"></textarea>
        <label class="f">Remboursement demandé</label><input class="i" id="ca" type="number" inputmode="numeric" min="1" max="${o.total}" value="${o.total}">
        <label class="f">Photo (facultative)</label><div class="filepick"><label class="btn sm quiet">${icon.share} Ajouter une photo<input id="cp" type="file" accept="image/*" hidden></label><span id="cpn">Aucune photo</span></div>
        <button class="btn block" id="cs" style="margin-top:16px">Envoyer la réclamation</button>`, (el, close) => {
        el.querySelector('#cp').addEventListener('change', (e) => { el.querySelector('#cpn').textContent = e.target.files[0]?.name || 'Aucune photo'; });
        el.querySelectorAll('[data-r]').forEach((b) => (b.onclick = () => { reason = b.dataset.r; el.querySelectorAll('[data-r]').forEach((x) => x.classList.toggle('on', x === b)); }));
        el.querySelector('#cs').onclick = (e) => {
          if (!reason) return K.toast('Choisissez ce qui s’est passé.', true);
          K.busy(e.target, async () => {
            await K.api(`/orders/${o.id}/claim`, { method: 'POST', body: { reason, description: el.querySelector('#cd').value.trim(), requestedAmount: Math.round(+el.querySelector('#ca').value) || undefined } });
            const file = el.querySelector('#cp').files[0];
            if (file) { const form = new FormData(); form.append('file', file); await K.api(`/orders/${o.id}/claim/photo`, { method: 'POST', form }).catch((err) => K.fail(err)); }
            close();
            K.toast('Réclamation envoyée à la boutique et à l’équipe KÓNÉCT.');
            afterSale(box, o);
          });
        };
      });
    });
  };

  K.route('/commande/:id', async (root, id) => {
    const o = await K.api(`/orders/${id}`);
    const steps = STEPS[o.fulfillment];
    const idx = steps.findIndex(([s]) => s === o.status);
    const closed = ['rejected', 'cancelled'].includes(o.status);
    const s = o.shop;
    root.innerHTML = K.layout({
      title: `Commande ${o.number}`, back: '#/commandes',
      body: `<div class="row between"><span class="tag ${tagFor(o.status)}">${esc(o.statusLabel)}</span><span class="muted small">${K.date(o.createdAt)}</span></div>
        ${closed ? `<div class="banner warn" style="margin-top:12px">${esc(o.closedReason || '')} · ${fcfa(o.total)} rendus à votre portefeuille.</div>` : ''}
        ${o.missingReportedAt ? `<a class="btn block quiet" href="#/portefeuille" style="margin-top:10px">${K.icon.send} Retirer vers mon Mobile Money</a>` : ''}
        ${o.handoverCode ? `<div class="card qrcard" style="margin-top:12px"><div class="muted small">${o.fulfillment === 'pickup' ? 'À la boutique, montrez ce QR ou donnez le code' : 'À la réception seulement, montrez ce QR au livreur ou donnez le code'}</div>
          <button class="qrbox" data-qr aria-label="Agrandir le code QR"><span class="loader sm"><i></i><i></i><i></i></span></button><div class="code-box">${o.handoverCode}</div>
          <p class="hint" style="margin:0">Ne le montrez pas avant d’avoir le colis en main : il vaut signature de réception.</p></div>` : ''}
        ${o.missing ? (o.missing.open
          ? `<div class="card missing" style="margin-top:12px"><div class="row" style="gap:12px"><span class="lic">${K.icon.alert}</span><div class="grow"><div class="t">${o.fulfillment === 'pickup' ? 'Colis pas remis ?' : 'Colis pas reçu ?'}</div><div class="muted small">${o.fulfillment === 'pickup' ? 'Si la boutique n’a pas pu vous remettre votre colis' : 'Si personne ne vous a remis votre colis'}, signalez-le : vous êtes remboursé tout de suite, et la boutique est prévenue.</div></div></div><button class="btn block danger" data-act="missing" style="margin-top:12px">Signaler l’absence du colis</button></div>`
          : `<p class="hint">${o.fulfillment === 'pickup' ? 'Colis toujours pas disponible à la boutique' : 'Colis pas arrivé'} à ${new Date(o.missing.opensAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })} ? Vous pourrez alors le signaler ici et être remboursé tout de suite.</p>`) : ''}
        <div id="live"></div>
        ${!closed ? `<div class="card" style="margin-top:12px"><div class="steps">${steps.map(([k, label], i) => `<div class="step ${i < idx || (i === idx && ['delivered', 'collected'].includes(k)) ? 'done' : i === idx ? 'now' : ''}"><span class="b"></span><span class="lab">${label}</span></div>`).join('')}</div></div>` : ''}
        ${o.fulfillment === 'pickup' || o.status === 'placed' ? `<div class="card" style="margin-top:12px"><h3>${esc(s.name)}</h3><dl class="kv"><dt>Téléphone</dt><dd><a href="tel:${esc(s.phone.replace(/\s/g, ''))}">${esc(s.phone)}</a></dd>${s.addressDetails ? `<dt>Adresse</dt><dd>${esc(s.addressDetails)}</dd>` : ''}${s.hours ? `<dt>Horaires</dt><dd>${esc(s.hours)}</dd>` : ''}</dl>
          <div class="btns" style="margin-top:12px"><a class="btn sm quiet" href="tel:${esc(s.phone.replace(/\s/g, ''))}">${icon.phone} Appeler</a>${s.mapsUrl ? `<a class="btn sm quiet" href="${esc(s.mapsUrl)}" target="_blank" rel="noopener">${icon.pin} Itinéraire</a>` : ''}${s.socials?.whatsapp ? `<a class="btn sm quiet" href="${esc(s.socials.whatsapp)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}</div></div>` : ''}
        <div class="card" style="margin-top:12px"><h3>Articles</h3>${o.items.map((i) => `<div class="row between small" style="padding:6px 0"><span>${i.quantity} × ${esc(i.name)} <span class="muted">${esc(i.variantLabel)}</span></span><span>${fcfa(i.lineTotal)}</span></div>`).join('')}
          <dl class="kv" style="margin-top:10px"><dt>Livraison</dt><dd>${o.fulfillment === 'pickup' ? 'Retrait' : fcfa(o.deliveryFee)}</dd><dt>Total payé</dt><dd>${fcfa(o.total)}</dd></dl></div>
        <div id="invoices"></div>
        <div id="aftersale"></div>
        ${o.status === 'placed' ? `<button class="btn block danger" data-act="cancel" style="margin-top:16px">Annuler la commande</button>` : ''}`,
    });
    if (['delivered', 'collected'].includes(o.status)) {
      afterSale(root.querySelector('#aftersale'), o).catch(() => null);
      K.api(`/orders/${o.id}/invoices`).then((list) => { if (list.length) root.querySelector('#invoices').innerHTML = `<div class="section"><div class="section-head"><h3>Facture</h3></div>${K.invoiceCards(list)}</div>`; }).catch(() => null);
    }
    const qrBox = root.querySelector('[data-qr]');
    if (qrBox) {
      const link = K.handoverLink(o.number, o.handoverCode);
      K.qr(link, `Code de remise ${o.handoverCode}`).then((svg) => { qrBox.innerHTML = svg; }).catch(() => { qrBox.remove(); });
      qrBox.onclick = async () => K.sheet(`<h2>Code de remise</h2><div class="qrbig">${await K.qr(link)}</div><div class="code-box">${o.handoverCode}</div><button class="btn block" data-close style="margin-top:12px">Fermer</button>`);
    }
    root.querySelector('[data-act=missing]')?.addEventListener('click', () => {
      K.sheet(`<h2>Colis pas reçu</h2><p class="muted">Confirmez que personne ne vous a remis le colis de ${esc(o.number)}. Vous serez remboursé de ${fcfa(o.total)} tout de suite, et la commande sera annulée.</p>
        <label class="f">Précisions pour la boutique (facultatif)</label><textarea class="i" id="md" rows="3" maxlength="500" placeholder="Par exemple : le livreur n’est jamais venu."></textarea>
        <div class="btns" style="margin-top:16px"><button class="btn ghost" data-close>Retour</button><button class="btn danger" id="ms">Je n’ai pas reçu mon colis</button></div>`, (el, close) => {
        el.querySelector('#ms').onclick = (e) => K.busy(e.target, async () => {
          await K.api(`/orders/${o.id}/missing`, { method: 'POST', body: { details: el.querySelector('#md').value.trim() || undefined } });
          close();
          K.toast(`${fcfa(o.total)} remboursés sur votre portefeuille.`);
          K.go(location.hash);
        });
      });
    });
    root.querySelector('[data-act=cancel]')?.addEventListener('click', async (e) => {
      if (await K.confirm('Annuler la commande ?', 'Vous serez remboursé tout de suite sur votre portefeuille.', 'Annuler la commande')) K.busy(e.target, async () => { await K.api(`/orders/${id}/cancel`, { method: 'POST' }); K.go(location.hash); });
    });
    // Tant que la commande avance sans carte (attente, préparation, retrait), l'écran se met à jour seul.
    const live = o.fulfillment === 'delivery' && ['ready', 'in_delivery'].includes(o.status);
    if (!live && ['placed', 'accepted', 'ready'].includes(o.status)) {
      const t = setInterval(() => K.api(`/orders/${id}`).then((x) => { if (x.status !== o.status) K.go(location.hash); }).catch(() => null), 8000);
      K.onLeave(() => clearInterval(t));
    }
    if (live) {
      const live = root.querySelector('#live');
      const t = await K.api(`/orders/${id}/tracking`);
      if (!t.delivery) return;
      live.innerHTML = `<div class="card" style="margin-top:12px"><div class="eta"><span class="big" id="eta"></span><span class="muted" id="etal"></span></div><div class="muted small" id="who"></div></div><div class="map tall" id="tmap" style="margin-top:12px"></div>`;
      const update = K.trackingMap(live.querySelector('#tmap'), t);
      const paint = (x) => {
        if (!x?.delivery) return;
        update(x);
        const d = x.delivery;
        live.querySelector('#eta').textContent = d.phase === 'searching_driver' ? 'Recherche' : `${d.remainingMinutes} min`;
        live.querySelector('#etal').textContent = d.phase === 'searching_driver' ? 'd’un livreur disponible pour votre course' : d.phase === 'to_shop' ? `Le livreur va chercher votre colis · ${K.km(d.remainingKm)} restants` : `${K.km(d.remainingKm)} restants · arrivée vers ${new Date(d.estimatedArrival).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
        live.querySelector('#who').innerHTML = x.driver ? `${esc(x.driver.name)}${x.driver.rating?.average ? ` · ★ ${String(x.driver.rating.average).replace('.', ',')}` : ''} · ${esc(x.driver.vehicleType ?? '')} ${esc(x.driver.plate ?? '')} · <a href="tel:${esc((x.driver.phone || '').replace(/\s/g, ''))}">Appeler</a>${x.position ? ` · position il y a ${x.position.ageSeconds} s` : ''}` : '';
        // Nouvel état (en livraison, livrée…) : l'écran est redessiné pour mettre à jour l'étiquette et les étapes.
        if (x.orderStatus !== o.status) setTimeout(() => K.go(location.hash), 600);
      };
      paint(t);
      K.onLeave(K.follow(id, paint));
    }
  }, { space: 'client' });
})();
