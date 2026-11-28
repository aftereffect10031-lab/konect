/* KÓNÉCT — espace boutique : tableau, commandes, produits, catégories, promotions, fiche et vérification. */
'use strict';
(() => {
  const { esc, fcfa, icon } = K;
  const current = () => {
    const shops = K.me?.shops || [];
    const id = K.store.get('konect.shop');
    return shops.find((s) => s.shopId === id) || shops[0] || null;
  };
  const sid = () => current()?.shopId;
  const needShop = (root) => {
    if (current()) return false;
    K.go('#/b/creer');
    return true;
  };
  const shopSwitch = () => {
    const shops = K.me?.shops || [];
    return shops.length > 1 ? `<select class="i" id="shopsw" style="margin-bottom:12px">${shops.map((s) => `<option value="${s.shopId}" ${s.shopId === sid() ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>` : '';
  };
  const bindSwitch = (root) => root.querySelector('#shopsw')?.addEventListener('change', (e) => { K.store.set('konect.shop', e.target.value); K.go(location.hash); });

  /* ---------- Création ---------- */
  K.route('/b/creer', async (root) => {
    const zones = await K.api('/zones');
    let loc = null;
    root.innerHTML = K.layout({
      title: 'Ouvrir ma boutique', back: K.me?.shops?.length ? '#/b' : undefined,
      body: `<p class="muted">Vendez sur la marketplace KÓNÉCT et partagez vos produits sur vos réseaux. Vous pourrez tout modifier ensuite.</p>
        <form id="f"><label class="f">Nom de la boutique</label><input class="i" name="name" required minlength="2">
        <label class="f">Activité</label><input class="i" name="activity" required placeholder="Cosmétiques naturels, mode femme…">
        <label class="f">Quartier</label><select class="i" name="zoneCode">${zones.map((z) => `<option value="${z.code}">${esc(z.name)} · ${esc(z.city)}</option>`).join('')}</select>
        <label class="f">Téléphone de la boutique</label><input class="i" name="phone" inputmode="tel" required placeholder="01 97 12 34 56">
        <label class="f">Repères pour venir</label><input class="i" name="addressDetails" placeholder="Face à la pharmacie, 1er étage">
        <label class="f">Point de retrait sur la carte</label><div class="map" id="pick" style="height:220px"></div>
        <div class="btns" style="margin-top:10px"><button type="button" class="btn sm quiet" id="gps">${icon.pin} Ma position</button></div><p class="hint">Sert à calculer le prix des livraisons et à guider les clients.</p>
        <label class="check"><input type="checkbox" name="pickupEnabled" checked> Les clients peuvent venir chercher leur commande</label>
        <label class="f">Horaires</label><input class="i" name="hours" placeholder="Lun–Sam 8h–19h">
        <div class="section-head" style="margin-top:18px"><h3>Réseaux sociaux</h3><span class="muted small">facultatif</span></div>
        <label class="f">WhatsApp</label><input class="i" name="s_whatsapp" inputmode="tel" placeholder="01 97 12 34 56">
        <label class="f">Facebook</label><input class="i" name="s_facebook" inputmode="url" placeholder="https://facebook.com/maboutique">
        <label class="f">Instagram</label><input class="i" name="s_instagram" inputmode="url" placeholder="https://instagram.com/maboutique">
        <label class="f">TikTok</label><input class="i" name="s_tiktok" inputmode="url" placeholder="https://tiktok.com/@maboutique">
        <button class="btn block" style="margin-top:18px">Créer la boutique</button></form>`,
    });
    const picker = K.pinPicker(root.querySelector('#pick'), null, (p) => (loc = p));
    root.querySelector('#gps').onclick = (e) => K.busy(e.target, async () => picker.set(await K.position()));
    root.querySelector('#f').onsubmit = (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      K.busy(e.submitter, async () => {
        const socials = {};
        for (const k of ['whatsapp', 'facebook', 'instagram', 'tiktok']) { const v = (f[`s_${k}`] || '').trim(); delete f[`s_${k}`]; if (v) socials[k] = v; }
        if (!f.hours) delete f.hours;
        const s = await K.api('/shops', { method: 'POST', body: { ...f, pickupEnabled: Boolean(f.pickupEnabled), ...(loc ? { location: loc } : {}), ...(Object.keys(socials).length ? { socials } : {}) } });
        K.store.set('konect.shop', s.id); K.setSpace('shop'); await K.loadMe();
        K.toast('Boutique créée. Ajoutez vos premiers produits.');
        K.go('#/b');
      });
    };
  }, { space: 'shop' });

  /* ---------- Tableau ---------- */
  K.route('/b', async (root) => {
    if (needShop(root)) return;
    const [shop, active, funds, trust, claims] = await Promise.all([
      K.api(`/shops/${sid()}`),
      K.api(`/shops/${sid()}/orders?state=active`),
      K.api(`/shops/${sid()}/funds`).catch(() => null),
      K.api(`/shops/${sid()}/trust`).catch(() => null),
      K.api(`/shops/${sid()}/claims`).catch(() => []),
    ]);
    const openClaims = claims.filter((c) => ['open', 'answered'].includes(c.status));
    const todo = active.filter((o) => o.status === 'placed').length;
    const v = shop.verification;
    root.innerHTML = K.layout({
      title: shop.name,
      body: `${shopSwitch()}
        ${shop.status === 'suspended' ? `<div class="banner warn">Boutique suspendue : ${esc(shop.suspendedReason)}</div>` : ''}
        ${K.pushInvite('Soyez prévenu de chaque nouvelle commande, même application fermée.')}
        ${openClaims.length ? `<a class="banner warn" href="#/b/commande/${openClaims[0].orderId}" style="text-decoration:none;margin-bottom:12px">${icon.alert}<span>${openClaims.length} réclamation${openClaims.length > 1 ? 's' : ''} en cours : répondez avant la décision de l’équipe KÓNÉCT.</span></a>` : ''}
        ${!shop.verified ? `<a class="banner" href="#/b/verification" style="text-decoration:none;margin-bottom:12px">${icon.shield}<span>Vérification : ${v.documents.filter((d) => d.status === 'approved').length}/3 pièces acceptées. Une boutique vérifiée apparaît sur la marketplace.</span></a>` : ''}
        <div class="bento">
          <a class="card hero wide" href="#/b/commandes" style="text-decoration:none"><div class="muted">À traiter maintenant</div><div class="stat" style="font-size:40px">${todo}</div><div class="muted small">${active.length} commande(s) en cours</div></a>
          <a class="card" href="#/b/versements" style="text-decoration:none"><div class="muted small">Disponible</div><div class="stat">${fcfa(funds?.available ?? 0)}</div><div class="muted small">${funds?.held ? `${fcfa(funds.held)} retenus` : 'Demander un versement'}</div></a>
          <div class="card"><div class="muted small">Confiance</div>${trust ? `<div class="stat" style="font-size:24px">${trust.level === 'new' ? 'Nouveau' : trust.score}</div><div class="muted small">${trust.rating.average ? `★ ${String(trust.rating.average).replace('.', ',')} · ${trust.rating.count} avis` : shop.verified ? 'Boutique vérifiée' : 'À vérifier'}</div>` : `<div class="stat" style="font-size:20px">${shop.verified ? 'Vérifiée' : 'À vérifier'}</div>`}</div>
          <a class="card" href="#/b/promos" style="text-decoration:none">${icon.tag}<div style="font-weight:700;margin-top:6px">Promotions</div><div class="muted small">Offres limitées dans le temps</div></a>
          <a class="card" href="#/b/categories" style="text-decoration:none">${icon.grid}<div style="font-weight:700;margin-top:6px">Catégories</div><div class="muted small">Organisez votre vitrine</div></a>
          <a class="card wide row" href="#/b/boutique" style="text-decoration:none">${icon.store}<div class="grow"><div style="font-weight:700">Ma fiche boutique</div><div class="muted small">Téléphone, adresse, horaires, réseaux sociaux, retrait sur place</div></div>${icon.chev}</a>
        </div>
        <div class="btns" style="margin-top:16px"><a class="btn quiet" href="#/b/produit/nouveau">Ajouter un produit</a><button class="btn ghost" data-act="share">${icon.share} Partager ma boutique</button></div>`,
    });
    bindSwitch(root);
    root.querySelector('[data-act=share]').onclick = async () => K.share(await K.api(`/catalog/shops/${shop.slug}/share`).catch(() => ({ url: `${location.origin}/s/${shop.slug}`, text: `${shop.name} sur KÓNÉCT : ${location.origin}/s/${shop.slug}` })));
  }, { space: 'shop' });

  /* ---------- Commandes ---------- */
  K.route('/b/commandes', async (root) => {
    if (needShop(root)) return;
    const params = new URLSearchParams((location.hash.split('?')[1]) || '');
    const state = params.get('s') || 'active';
    const list = await K.api(`/shops/${sid()}/orders?state=${state}`);
    root.innerHTML = K.layout({
      title: 'Commandes',
      body: `${shopSwitch()}<div class="seg" style="margin-bottom:14px"><button data-s="active" class="${state === 'active' ? 'on' : ''}">En cours</button><button data-s="done" class="${state === 'done' ? 'on' : ''}">Terminées</button></div>
        ${list.length ? list.map((o) => `<a class="card" href="#/b/commande/${o.id}" style="display:block;text-decoration:none"><div class="row between"><strong>${o.number}</strong><span class="tag ${o.status === 'placed' ? '' : 'soft'}">${esc(o.statusLabel)}</span></div>
          <div class="muted small" style="margin-top:4px">${esc(o.client.name)} · ${K.date(o.createdAt)} · ${o.fulfillment === 'pickup' ? 'retrait en boutique' : `livraison ${o.address?.label ? `(${esc(o.address.label)})` : ''}`}</div>
          <div class="row between" style="margin-top:8px"><span>${o.items.map((i) => `${i.quantity} × ${esc(i.name)}`).join(', ')}</span><span class="price">${fcfa(o.itemsTotal)}</span></div></a>`).join('') : `<div class="empty"><strong>${state === 'active' ? 'Aucune commande en cours' : 'Rien pour l’instant'}</strong>${state === 'active' ? 'Les nouvelles commandes arrivent ici et dans vos notifications.' : ''}</div>`}`,
    });
    bindSwitch(root);
    root.querySelectorAll('[data-s]').forEach((b) => (b.onclick = () => K.go(`#/b/commandes?s=${b.dataset.s}`)));
    const t = setInterval(() => { if (state === 'active') K.api(`/shops/${sid()}/orders?state=active`).then((x) => { if (x.length !== list.length) K.go(location.hash); }).catch(() => null); }, 15000);
    K.onLeave(() => clearInterval(t));
  }, { space: 'shop' });

  K.route('/b/commande/:id', async (root, id) => {
    const [o, claim, invs] = await Promise.all([
      K.api(`/shops/${sid()}/orders/${id}`),
      K.api(`/shops/${sid()}/orders/${id}/claim`).catch(() => null),
      K.api(`/shops/${sid()}/invoices?orderId=${id}`).catch(() => []),
    ]);
    const active = claim && ['open', 'answered'].includes(claim.status);
    const act = (path, body) => async (e) => K.busy(e.target, async () => { await K.api(`/shops/${sid()}/orders/${id}/${path}`, { method: 'POST', body }); K.go(location.hash); });
    root.innerHTML = K.layout({
      title: `Commande ${o.number}`, back: '#/b/commandes',
      body: `<div class="row between"><span class="tag">${esc(o.statusLabel)}</span><span class="muted small">${K.date(o.createdAt)}</span></div>
        ${o.missingReportedAt ? `<div class="banner warn" style="margin-top:12px">Le client a signalé ne pas avoir reçu son colis : il a été remboursé. ${o.missingStage === 'driver' ? 'Le colis était chez le livreur.' : 'Le colis n’était pas encore parti.'}</div>` : ''}
        ${o.delivery?.returnStatus === 'pending' ? `<div class="card" style="margin-top:12px"><div class="t">Colis à récupérer</div><p class="muted small" style="margin:4px 0 10px">${esc(o.delivery.driver?.name || 'Le livreur')} doit vous rapporter le colis. Confirmez quand vous l’avez.</p><button class="btn block" data-a="returned">J’ai récupéré le colis</button></div>` : o.delivery?.returnStatus === 'returned' ? `<p class="hint">Colis rapporté par le livreur le ${K.date(o.delivery.returnedAt)}.</p>` : ''}
        ${claim ? `<div class="card claim ${claim.status === 'refunded' ? 'done' : active ? '' : 'closed'}" style="margin-top:12px"><div class="row between"><strong>Réclamation ${esc(claim.number)}</strong><span class="tag ${active ? 'warn' : claim.status === 'refunded' ? 'ok' : 'soft'}">${esc(claim.statusLabel)}</span></div>
          <div class="muted small" style="margin-top:4px">${esc(claim.reasonLabel)} · ${fcfa(claim.requestedAmount)} demandés par le client</div><p class="quote">${esc(claim.description)}</p>
          ${claim.photoUrl ? `<button class="btn sm quiet" data-act="photo" style="margin-top:8px">Voir la photo</button>` : ''}
          ${claim.shopResponse ? `<div class="muted small" style="margin-top:10px">Votre réponse</div><p class="quote">${esc(claim.shopResponse)}</p>` : ''}
          ${claim.decisionNote ? `<div class="muted small" style="margin-top:10px">Décision de l’équipe KÓNÉCT${claim.refundAmount ? ` : ${fcfa(claim.refundAmount)} remboursés${claim.chargedTo === 'shop' ? ', retirés de votre solde' : ' par KÓNÉCT'}` : ''}</div><p class="quote">${esc(claim.decisionNote)}</p>` : ''}
          ${active ? `<button class="btn block" data-act="reply" style="margin-top:12px">${claim.shopResponse ? 'Modifier ma réponse' : 'Répondre au client'}</button><p class="hint">L’argent de cette commande reste retenu jusqu’à la décision.</p>` : ''}</div>` : ''}
        <div class="card" style="margin-top:12px"><h3>${o.items.length} article(s)</h3>${o.items.map((i) => `<div class="row between" style="padding:6px 0"><span>${i.quantity} × ${esc(i.name)} <span class="muted small">${esc(i.variantLabel)}</span></span><span>${fcfa(i.lineTotal)}</span></div>`).join('')}
          <dl class="kv" style="margin-top:10px"><dt>Articles</dt><dd>${fcfa(o.payout.itemsTotal)}</dd><dt>Commission KÓNÉCT</dt><dd>− ${fcfa(o.payout.commission)}</dd><dt>Pour la boutique</dt><dd>${fcfa(o.payout.net)}</dd></dl></div>
        ${invs.length ? `<div class="section"><div class="section-head"><h3>Facture</h3><a class="link small" href="#/b/factures">Toutes</a></div>${K.invoiceCards(invs)}</div>` : ''}
        <div class="card"><h3>Client</h3><div class="row between"><span>${esc(o.client.name)}</span><a class="btn sm quiet" href="tel:${esc((o.client.phone || '').replace(/\s/g, ''))}">${icon.phone} Appeler</a></div>
          ${o.fulfillment === 'delivery' ? `<p class="muted small" style="margin:8px 0 0">Livraison : ${esc(o.address?.label ?? '')} · ${esc(o.address?.details ?? '')}</p>` : `<p class="muted small" style="margin:8px 0 0">Retrait en boutique : scannez le QR du client (ou demandez son code) à la remise.</p>`}
          ${o.note ? `<p style="margin:8px 0 0">« ${esc(o.note)} »</p>` : ''}</div>
        ${o.delivery ? `<div class="card"><h3>Livraison</h3><p class="muted small" style="margin:0">${o.delivery.driver ? `${esc(o.delivery.driver.name)} · ${esc(o.delivery.driver.plate ?? '')} · <a href="tel:${esc((o.delivery.driver.phone || '').replace(/\s/g, ''))}">appeler</a>` : 'Recherche d’un livreur…'}</p><div class="map" id="tmap" style="margin-top:10px;height:240px"></div></div>` : ''}
        <div class="btns" style="margin-top:16px">
          ${o.status === 'placed' ? `<button class="btn" data-a="accept">Accepter</button><button class="btn danger" data-a="reject">Refuser</button>` : ''}
          ${o.status === 'accepted' ? `<button class="btn" data-a="ready">${o.fulfillment === 'pickup' ? 'Prête à retirer' : 'Prête : appeler un livreur'}</button><button class="btn danger" data-a="reject">Refuser</button>` : ''}
          ${o.status === 'ready' && o.fulfillment === 'pickup' ? `<button class="btn" data-a="collect">${icon.scan} Remettre au client</button>` : ''}
        </div>`,
    });
    root.querySelector('[data-act=photo]')?.addEventListener('click', () => K.openFile(claim.photoUrl));
    root.querySelector('[data-act=reply]')?.addEventListener('click', async (e) => {
      const r = await K.prompt('Répondre à la réclamation', 'Votre réponse, lue par le client et par l’équipe KÓNÉCT', { placeholder: 'Nous remplaçons l’article…' });
      if (r) K.busy(e.target, async () => { await K.api(`/shops/${sid()}/claims/${claim.id}/reply`, { method: 'POST', body: { response: r } }); K.toast('Réponse envoyée.'); K.go(location.hash); });
    });
    root.querySelector('[data-a=accept]')?.addEventListener('click', act('accept'));
    root.querySelector('[data-a=ready]')?.addEventListener('click', act('ready'));
    root.querySelector('[data-a=reject]')?.addEventListener('click', async (e) => { const r = await K.prompt('Refuser la commande', 'Motif, montré au client', { placeholder: 'Article épuisé' }); if (r) act('reject', { reason: r })(e); });
    root.querySelector('[data-a=collect]')?.addEventListener('click', async (e) => { const h = await K.handover(o.number); if (h) act('collect', h)(e); });
    root.querySelector('[data-a=returned]')?.addEventListener('click', act('returned'));
    if (o.delivery && ['ready', 'in_delivery'].includes(o.status)) {
      const t = await K.api(`/orders/${id}/tracking`);
      if (t.delivery) { const up = K.trackingMap(root.querySelector('#tmap'), t); K.onLeave(K.follow(id, (x) => x?.delivery && up(x))); }
    } else root.querySelector('#tmap')?.remove();
  }, { space: 'shop' });

  /* ---------- Solde et versements ---------- */
  const OPS = [['mtn', 'MTN'], ['moov', 'Moov'], ['celtiis', 'Celtiis']];
  const payoutTag = (st) => (['sent', 'paid_manually'].includes(st) ? 'ok' : ['failed', 'rejected'].includes(st) ? 'bad' : ['cancelled'].includes(st) ? 'soft' : 'warn');
  /** Feuille de demande de versement, partagée avec l'espace livreur. */
  K.payoutSheet = ({ available, minPayout, method = 'mtn', phone = '', name = '', submit }) => {
    let op = method;
    K.sheet(`<h2>Demander un versement</h2><p class="muted">Disponible : <b>${fcfa(available)}</b>. L’équipe KÓNÉCT valide puis l’argent part sur votre Mobile Money.</p>
      <label class="f">Montant</label><input class="i" id="pa" type="number" inputmode="numeric" min="${minPayout}" max="${available}" value="${available}">
      <label class="f">Opérateur</label><div class="seg" id="op">${OPS.map(([k, l]) => `<button type="button" data-op="${k}" class="${k === op ? 'on' : ''}">${l}</button>`).join('')}</div>
      <p class="hint" id="opn"></p>
      <label class="f">Numéro Mobile Money</label><div class="phone"><span>+229</span><input class="i" id="pp" inputmode="tel" value="${esc(phone.replace('+229 ', ''))}" placeholder="01 97 12 34 56"></div>
      <label class="f">Nom du titulaire du compte</label><input class="i" id="pn" value="${esc(name)}">
      <button class="btn block" id="ps" style="margin-top:16px">Demander ${fcfa(available)}</button>`, (el, close) => {
      const note = () => { el.querySelector('#opn').textContent = op === 'celtiis' ? 'Celtiis : le versement est fait par l’équipe KÓNÉCT, un peu plus lentement.' : 'Envoi automatique par FedaPay après validation.'; };
      note();
      el.querySelectorAll('[data-op]').forEach((b) => (b.onclick = () => { op = b.dataset.op; el.querySelectorAll('[data-op]').forEach((x) => x.classList.toggle('on', x === b)); note(); }));
      el.querySelector('#pa').oninput = (e) => { el.querySelector('#ps').textContent = `Demander ${fcfa(+e.target.value || 0)}`; };
      el.querySelector('#ps').onclick = (e) => {
        const amount = Math.round(+el.querySelector('#pa').value);
        if (amount < minPayout) return K.toast(`Le minimum est de ${fcfa(minPayout)}.`, true);
        K.busy(e.target, async () => { await submit({ amount, method: op, phone: el.querySelector('#pp').value, recipientName: el.querySelector('#pn').value.trim() || undefined }); close(); K.toast('Demande envoyée à l’équipe KÓNÉCT.'); K.go(location.hash); });
      };
    });
  };
  K.payoutList = (list, cancelPath) => (list.length
    ? `<div class="list">${list.map((p) => `<div class="li"><div class="grow"><div class="row between"><span class="t">${fcfa(p.amount)}</span><span class="tag ${payoutTag(p.status)}">${esc(p.statusLabel)}</span></div><div class="s">${esc(p.number)} · ${esc(p.method.toUpperCase())} ${esc(p.phone)} · ${K.date(p.createdAt)}</div>${p.reason ? `<div class="s">${esc(p.reason)}</div>` : ''}${p.manualReference ? `<div class="s">Référence : ${esc(p.manualReference)}</div>` : ''}</div>${p.status === 'requested' && cancelPath ? `<button class="btn sm ghost" data-cancel="${p.id}">Annuler</button>` : ''}</div>`).join('')}</div>`
    : `<div class="empty"><strong>Aucun versement pour l’instant</strong>Vos demandes s’afficheront ici avec leur suivi.</div>`);
  K.bindPayoutCancel = (root, path) => root.querySelectorAll('[data-cancel]').forEach((b) => (b.onclick = () => K.busy(b, async () => { await K.api(`${path}/${b.dataset.cancel}/cancel`, { method: 'POST' }); K.toast('Demande annulée : l’argent est revenu sur votre solde.'); K.go(location.hash); })));

  /* ---------- Facturation ---------- */
  K.route('/b/facturation', async (root) => {
    if (needShop(root)) return;
    const st = await K.api(`/shops/${sid()}/invoicing`);
    const canEdit = ['owner', 'accounting'].includes(current()?.role);
    const e = st.emecef;
    root.innerHTML = K.layout({
      title: 'Facturation', back: '#/compte',
      body: `${shopSwitch()}<div class="card hero"><div class="muted">Vos factures</div><div class="stat" style="font-size:24px">${e.enabled ? 'Facture normalisée e-MECeF' : 'Facture KÓNÉCT'}</div>
          <p class="muted small" style="margin:6px 0 0">${e.enabled ? `Certifiée par la DGI à chaque remise${e.environment === 'test' ? ' · plateforme de test, sans valeur' : ''}${e.nim ? ` · NIM ${esc(e.nim)}` : ''}${e.tokenValidUntil ? ` · jeton valable jusqu’au ${new Date(e.tokenValidUntil).toLocaleDateString('fr-FR')}` : ''}` : 'Sans e-MECeF, KÓNÉCT établit une facture à chaque remise, marquée « non normalisée ».'}</p></div>
        <form id="inv" class="card" style="margin-top:12px">
          <label class="f" style="margin-top:0">IFU de la boutique</label><input class="i" name="ifu" inputmode="numeric" maxlength="13" placeholder="13 chiffres" value="${esc(st.ifu || '')}" ${canEdit ? '' : 'disabled'}>
          <label class="f">RCCM (facultatif)</label><input class="i" name="rccm" value="${esc(st.rccm || '')}" ${canEdit ? '' : 'disabled'}>
          <label class="check"><input type="checkbox" name="emecef" ${e.enabled ? 'checked' : ''} ${canEdit ? '' : 'disabled'}> Émettre des factures normalisées (e-MECeF)</label>
          <div id="emf" ${e.enabled ? '' : 'hidden'}>
            <label class="f">Jeton API e-MECeF</label><input class="i" name="token" type="password" autocomplete="off" placeholder="${e.hasToken ? 'Enregistré · laisser vide pour le garder' : 'Fourni par la DGI (espace e-MECeF)'}" ${canEdit ? '' : 'disabled'}>
            <label class="f">Plateforme</label><div class="seg" id="env">${[['test', 'Test DGI'], ['production', 'Production']].map(([k, l]) => `<button type="button" data-env="${k}" class="${e.environment === k ? 'on' : ''}">${l}</button>`).join('')}</div>
            <label class="f">Groupe de taxe par défaut</label><select class="i" name="defaultTaxGroup" ${canEdit ? '' : 'disabled'}>${st.taxGroups.map((g) => `<option value="${g.code}" ${st.defaultTaxGroup === g.code ? 'selected' : ''}>${esc(g.label)}</option>`).join('')}</select>
            <p class="hint" id="rates">${e.hasToken ? 'Taux lus à la DGI…' : 'Chaque produit peut avoir son propre groupe dans sa fiche.'}</p>
            <label class="f">Paiement déclaré</label><select class="i" name="paymentType" ${canEdit ? '' : 'disabled'}>${st.paymentTypes.map((t) => `<option value="${t.code}" ${st.paymentType === t.code ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select>
          </div>
          ${canEdit ? `<button class="btn block" style="margin-top:16px">Vérifier et enregistrer</button>` : '<p class="hint">Seuls le propriétaire et le comptable modifient la facturation.</p>'}
        </form>
        ${canEdit && e.enabled ? `<button class="btn block ghost" data-act="off" style="margin-top:10px">Arrêter la facture normalisée</button>` : ''}
        <a class="btn block quiet" href="#/b/factures" style="margin-top:10px">${icon.doc} Voir les factures</a>
        <p class="hint">Le jeton est vérifié auprès de la DGI avant activation puis gardé chiffré ; il n’apparaît plus jamais en clair.</p>`,
    });
    const form = root.querySelector('#inv');
    let env = e.environment;
    form.querySelector('[name=emecef]').onchange = (x) => { root.querySelector('#emf').hidden = !x.target.checked; };
    form.querySelectorAll('[data-env]').forEach((b) => (b.onclick = () => { env = b.dataset.env; form.querySelectorAll('[data-env]').forEach((y) => y.classList.toggle('on', y === b)); }));
    if (e.hasToken) K.api(`/shops/${sid()}/invoicing/tax-rates`).then((r) => { if (r) root.querySelector('#rates').textContent = `Taux DGI : ${['a', 'b', 'c', 'd', 'e', 'f'].map((k) => `${k.toUpperCase()} ${r[k] ?? '–'} %`).join(' · ')}`; }).catch(() => { root.querySelector('#rates').textContent = 'Taux DGI indisponibles pour le moment.'; });
    form.onsubmit = (x) => {
      x.preventDefault();
      const f = new FormData(form);
      const on = form.querySelector('[name=emecef]').checked;
      K.busy(x.submitter, async () => {
        await K.api(`/shops/${sid()}/invoicing`, { method: 'PUT', body: { ifu: f.get('ifu') || undefined, rccm: f.get('rccm') || '', emecef: on, token: f.get('token') || undefined, environment: env, defaultTaxGroup: f.get('defaultTaxGroup') || 'B', paymentType: f.get('paymentType') || 'MOBILEMONEY' } });
        K.toast(on ? 'Jeton vérifié par la DGI : factures normalisées actives.' : 'Réglages enregistrés.');
        K.go(location.hash);
      });
    };
    root.querySelector('[data-act=off]')?.addEventListener('click', async (x) => {
      if (await K.confirm('Arrêter la facture normalisée ?', 'Le jeton sera effacé ; KÓNÉCT établira de nouveau les factures.', 'Arrêter')) K.busy(x.target, async () => { await K.api(`/shops/${sid()}/invoicing/disable-emecef`, { method: 'POST' }); K.go(location.hash); });
    });
  }, { space: 'shop' });

  K.route('/b/factures', async (root) => {
    if (needShop(root)) return;
    const list = await K.api(`/shops/${sid()}/invoices?limit=100`);
    const canEdit = ['owner', 'accounting'].includes(current()?.role);
    const bad = list.filter((i) => ['failed', 'needs_review'].includes(i.status));
    root.innerHTML = K.layout({
      title: 'Factures', back: '#/b/facturation',
      body: `${shopSwitch()}${bad.length ? `<div class="section"><div class="section-head"><h3>À traiter</h3></div><div class="list">${bad.map((i) => `<div class="li"><div class="grow"><div class="t">${esc(i.orderNumber)} · ${fcfa(i.total)}</div><div class="s">${esc(i.statusLabel)} · ${esc(i.error || '')}</div></div>${i.status === 'failed' && canEdit ? `<button class="btn sm" data-retry="${i.id}">Relancer</button>` : ''}</div>`).join('')}</div></div>` : ''}
        <div class="section"><div class="section-head"><h3>Émises</h3></div>${K.invoiceCards(list.filter((i) => i.status === 'issued')) || `<div class="empty"><strong>Pas encore de facture</strong>Chaque commande remise au client reçoit sa facture.</div>`}</div>`,
    });
    root.querySelectorAll('[data-retry]').forEach((b) => (b.onclick = () => K.busy(b, async () => { await K.api(`/shops/${sid()}/invoices/${b.dataset.retry}/retry`, { method: 'POST' }); K.toast('Facture relancée.'); setTimeout(() => K.go(location.hash), 1200); })));
  }, { space: 'shop' });

  K.route('/b/versements', async (root) => {
    if (needShop(root)) return;
    const [funds, list, shop] = await Promise.all([K.api(`/shops/${sid()}/funds`), K.api(`/shops/${sid()}/payouts`), K.api(`/shops/${sid()}`)]);
    const role = current()?.role;
    const canRequest = ['owner', 'accounting'].includes(role);
    const last = list.find((p) => ['sent', 'paid_manually'].includes(p.status)) || list[0];
    root.innerHTML = K.layout({
      title: 'Solde et versements', back: '#/b',
      body: `${shopSwitch()}<div class="card hero"><div class="muted">Disponible pour un versement</div><div class="stat" style="font-size:38px">${fcfa(funds.available)}</div>
          <div class="funds"><div><span class="muted small">Solde total</span><b>${fcfa(funds.balance)}</b></div><div><span class="muted small">Retenu</span><b>${fcfa(funds.held)}</b></div></div>
          ${funds.openPayout ? `<p class="muted small" style="margin:12px 0 0">Versement ${esc(funds.openPayout.number)} de ${fcfa(funds.openPayout.amount)} en cours de traitement.</p>` : canRequest ? `<button class="btn block" data-act="payout" style="margin-top:14px" ${funds.available >= funds.minPayout ? '' : 'disabled'}>Demander un versement</button>${funds.available < funds.minPayout ? `<p class="muted small" style="margin:8px 0 0">Minimum ${fcfa(funds.minPayout)}.</p>` : ''}` : '<p class="muted small" style="margin:12px 0 0">Seuls le propriétaire et le comptable demandent les versements.</p>'}</div>
        <p class="hint">L’argent d’une commande reste retenu pendant le délai de réclamation du client, puis devient disponible.</p>
        <div class="section"><div class="section-head"><h3>Historique</h3></div>${K.payoutList(list, canRequest)}</div>`,
    });
    bindSwitch(root);
    K.bindPayoutCancel(root, `/shops/${sid()}/payouts`);
    root.querySelector('[data-act=payout]')?.addEventListener('click', () => K.payoutSheet({ available: funds.available, minPayout: funds.minPayout, method: last?.method, phone: last?.phone || shop.phone, name: last?.recipientName || K.me.fullName, submit: (body) => K.api(`/shops/${sid()}/payouts`, { method: 'POST', body }) }));
  }, { space: 'shop' });

  /* ---------- Produits ---------- */
  K.route('/b/produits', async (root) => {
    if (needShop(root)) return;
    const list = await K.api(`/shops/${sid()}/products?limit=100`);
    root.innerHTML = K.layout({
      title: 'Produits',
      body: `${shopSwitch()}<a class="btn block" href="#/b/produit/nouveau" style="margin-bottom:14px">Ajouter un produit</a>
        ${list.items.length ? `<div class="list">${list.items.map((p) => `<a class="li" href="#/b/produit/${p.id}"><div class="thumb" style="${p.imageUrl ? `background-image:url('${esc(p.imageUrl)}')` : ''}"></div><div class="grow"><div class="t">${esc(p.name)}</div><div class="s">${p.sale ? `<span class="price sale">${fcfa(p.sale.price)}</span> <span class="was">${fcfa(p.price)}</span>` : fcfa(p.price)} · ${p.stock > 0 ? `stock ${p.stock}` : '<span class="stock out">épuisé</span>'}${p.status !== 'active' ? ` · ${p.status === 'hidden' ? 'brouillon' : p.status}` : ''}</div>${p.sale?.promotion ? `<div class="promo-end" style="margin-top:3px">${esc(p.sale.promotion.label)} · fin dans ${K.left(p.sale.promotion.endsAt)}</div>` : ''}</div>${p.sale?.discountPercent ? `<span class="promo-sticker inline small"><b>−${p.sale.discountPercent} %</b>${p.sale.promotion ? '<span>Promo</span>' : ''}</span>` : ''}</a>`).join('')}</div>` : `<div class="empty"><strong>Aucun produit</strong>Ajoutez une photo, un prix et un stock : c’est en ligne.</div>`}`,
    });
    bindSwitch(root);
  }, { space: 'shop' });

  K.route('/b/produit/:id', async (root, id) => {
    const isNew = id === 'nouveau';
    const [cats, shopCats, p, inv] = await Promise.all([K.api('/categories'), K.api(`/shops/${sid()}/categories`), isNew ? null : K.api(`/shops/${sid()}/products/${id}`), K.api(`/shops/${sid()}/invoicing`).catch(() => null)]);
    const emecef = inv?.emecef.enabled;
    const variants = p?.variants?.length ? p.variants : [{ label: 'Standard', stock: 1 }];
    const vRow = (v, i) => `<div class="row" data-vrow style="margin-top:8px">${v.id ? `<input type="hidden" name="vid" value="${v.id}">` : '<input type="hidden" name="vid" value="">'}<input class="i grow" name="vlabel" value="${esc(v.label)}" placeholder="Taille, contenance…" aria-label="Déclinaison ${i + 1}"><input class="i" name="vstock" type="number" min="0" value="${v.stock}" style="width:96px" aria-label="Stock"><button type="button" class="iconbtn" data-vdel aria-label="Retirer">×</button></div>`;
    root.innerHTML = K.layout({
      title: isNew ? 'Nouveau produit' : p.name, back: '#/b/produits',
      actions: !isNew && p.status === 'active' ? `<button class="iconbtn" data-act="share" aria-label="Partager">${icon.share}</button>` : '',
      body: `<form id="f"><label class="f">Nom</label><input class="i" name="name" required minlength="2" value="${esc(p?.name)}">
        <div class="row" style="gap:12px"><div class="grow"><label class="f">Prix (FCFA)</label><input class="i" name="price" type="number" min="1" required value="${p?.price ?? ''}"></div><div class="grow"><label class="f">Prix barré</label><input class="i" name="compareAtPrice" type="number" min="2" value="${p?.compareAtPrice ?? ''}"></div></div>
        <label class="f">Catégorie de la marketplace</label><select class="i" name="categoryCode">${cats.map((c) => `<option value="${c.code}" ${p?.categoryCode === c.code ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
        <label class="f">Catégorie de ma boutique</label><div class="row"><select class="i grow" name="shopCategoryId"><option value="">Aucune</option>${shopCats.map((c) => `<option value="${c.id}" ${p?.shopCategoryId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select><button type="button" class="btn sm quiet" data-act="newcat">Créer</button></div>
        <label class="f">Description</label><textarea class="i" name="description">${esc(p?.description)}</textarea>
        ${emecef ? `<label class="f">Groupe de taxe (facture normalisée)</label><select class="i" name="taxGroup"><option value="">Celui de la boutique (${esc(inv.defaultTaxGroup)})</option>${inv.taxGroups.map((g) => `<option value="${g.code}" ${p?.taxGroup === g.code ? 'selected' : ''}>${esc(g.label)}</option>`).join('')}</select>` : ''}
        <label class="f">Déclinaisons et stock</label><div id="vars">${variants.map(vRow).join('')}</div><button type="button" class="link" data-act="addv" style="margin-top:8px">Ajouter une déclinaison</button>
        <label class="check"><input type="checkbox" name="visible" ${!p || p.status === 'active' ? 'checked' : ''}> Visible par les clients</label>
        ${!isNew ? `<label class="f">Photos</label><div class="row wrap" style="gap:8px">${p.images.map((im) => `<div class="thumb" style="width:72px;height:72px;border-radius:12px;background:var(--wine-soft) url('${esc(im.url)}') center/cover"></div>`).join('')}<label class="btn sm quiet" style="cursor:pointer">Ajouter<input type="file" accept="image/jpeg,image/png,image/webp" id="img" hidden></label></div>` : '<p class="hint">Vous pourrez ajouter les photos juste après.</p>'}
        <button class="btn block" style="margin-top:18px">${isNew ? 'Créer le produit' : 'Enregistrer'}</button></form>
        ${!isNew ? `<button class="btn block ghost" data-act="promo" style="margin-top:10px">${icon.tag} Lancer une promotion sur ce produit</button><button class="btn block danger" data-act="archive" style="margin-top:10px">Retirer de la vente</button>` : ''}`,
    });
    const vars = root.querySelector('#vars');
    root.querySelector('[data-act=addv]').onclick = () => vars.insertAdjacentHTML('beforeend', vRow({ label: '', stock: 0 }, vars.children.length));
    vars.addEventListener('click', (e) => { if (e.target.closest('[data-vdel]') && vars.children.length > 1) e.target.closest('[data-vrow]').remove(); });
    root.querySelector('[data-act=newcat]').onclick = async () => {
      const name = await K.prompt('Nouvelle catégorie', 'Nom', { placeholder: 'Soins du visage' });
      if (!name) return;
      K.busy(null, async () => { const c = await K.api(`/shops/${sid()}/categories`, { method: 'POST', body: { name } }); const sel = root.querySelector('[name=shopCategoryId]'); sel.insertAdjacentHTML('beforeend', `<option value="${c.id}" selected>${esc(c.name)}</option>`); });
    };
    root.querySelector('#f').onsubmit = (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const rows = [...vars.querySelectorAll('[data-vrow]')].map((r) => ({ id: r.querySelector('[name=vid]').value || undefined, label: r.querySelector('[name=vlabel]').value.trim(), stock: Number(r.querySelector('[name=vstock]').value || 0) })).filter((v) => v.label);
      const body = {
        name: f.get('name'), price: Number(f.get('price')), categoryCode: f.get('categoryCode'), description: f.get('description'),
        compareAtPrice: f.get('compareAtPrice') ? Number(f.get('compareAtPrice')) : isNew ? undefined : null,
        shopCategoryId: f.get('shopCategoryId') || (isNew ? undefined : null),
        status: f.get('visible') ? 'active' : 'hidden',
        ...(emecef ? { taxGroup: f.get('taxGroup') || (isNew ? undefined : null) } : {}),
        variants: rows.map((v) => (isNew ? { label: v.label, stock: v.stock } : v)),
      };
      K.busy(e.submitter, async () => {
        const saved = await K.api(isNew ? `/shops/${sid()}/products` : `/shops/${sid()}/products/${id}`, { method: isNew ? 'POST' : 'PATCH', body });
        K.toast(isNew ? 'Produit créé. Ajoutez une photo.' : 'Enregistré.');
        K.go(`#/b/produit/${saved.id}`);
      });
    };
    root.querySelector('#img')?.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const form = new FormData(); form.append('file', file);
      K.busy(null, async () => { await K.api(`/shops/${sid()}/products/${id}/images`, { method: 'POST', form }); K.go(location.hash); });
    });
    root.querySelector('[data-act=share]')?.addEventListener('click', async () => K.share(await K.api(`/catalog/products/${id}/share`).catch(() => ({ url: `${location.origin}/p/${id}`, text: `${p.name} sur KÓNÉCT : ${location.origin}/p/${id}` }))));
    root.querySelector('[data-act=promo]')?.addEventListener('click', () => K.promoSheet(p));
    root.querySelector('[data-act=archive]')?.addEventListener('click', async (e) => {
      if (await K.confirm('Retirer ce produit ?', 'Il disparaît de la vente ; l’historique des commandes est conservé.', 'Retirer')) K.busy(e.target, async () => { await K.api(`/shops/${sid()}/products/${id}`, { method: 'DELETE' }); K.go('#/b/produits'); });
    });
  }, { space: 'shop' });

  /* ---------- Promotions ---------- */
  K.promoSheet = (product) => {
    const local = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    K.sheet(`<h2>${product ? `Promotion : ${esc(product.name)}` : 'Promotion sur toute la boutique'}</h2>
      <form id="pf"><label class="f">Nom affiché</label><input class="i" name="label" required placeholder="Black Friday, Fête des mères…">
      ${product ? `<div class="seg" style="margin-top:12px"><button type="button" data-k="percent" class="on">Remise en %</button><button type="button" data-k="price">Prix promotionnel</button></div>` : ''}
      <div id="kp"><label class="f">Remise (%)</label><input class="i" name="percentOff" type="number" min="1" max="90" value="10"></div>
      <div id="kx" hidden><label class="f">Prix pendant l’offre (FCFA)</label><input class="i" name="promoPrice" type="number" min="1" placeholder="${product ? product.price - 1 : ''}"></div>
      <div class="row" style="gap:12px"><div class="grow"><label class="f">Début</label><input class="i" name="startsAt" type="datetime-local" value="${local(new Date())}"></div><div class="grow"><label class="f">Fin</label><input class="i" name="endsAt" type="datetime-local" required value="${local(new Date(Date.now() + 3 * 86400000))}"></div></div>
      <p class="hint">Le prix revient tout seul à la normale à la fin. 90 jours au plus.</p>
      <button class="btn block" style="margin-top:14px">Lancer l’offre</button></form>`, (el, close) => {
      let kind = 'percent';
      el.querySelectorAll('[data-k]').forEach((b) => (b.onclick = () => { kind = b.dataset.k; el.querySelectorAll('[data-k]').forEach((x) => x.classList.toggle('on', x === b)); el.querySelector('#kp').hidden = kind !== 'percent'; el.querySelector('#kx').hidden = kind !== 'price'; }));
      el.querySelector('#pf').onsubmit = (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.target));
        K.busy(e.submitter, async () => {
          await K.api(`/shops/${sid()}/promotions`, { method: 'POST', body: { label: f.label, kind, productId: product?.id, percentOff: kind === 'percent' ? Number(f.percentOff) : undefined, promoPrice: kind === 'price' ? Number(f.promoPrice) : undefined, startsAt: new Date(f.startsAt).toISOString(), endsAt: new Date(f.endsAt).toISOString() } });
          close(); K.toast('Offre programmée.'); if (location.hash.startsWith('#/b/promos')) K.go(location.hash);
        });
      };
    });
  };
  K.route('/b/promos', async (root) => {
    if (needShop(root)) return;
    const list = await K.api(`/shops/${sid()}/promotions`);
    const label = { running: ['En cours', ''], scheduled: ['Programmée', 'warn'], ended: ['Terminée', 'soft'], cancelled: ['Annulée', 'bad'] };
    root.innerHTML = K.layout({
      title: 'Promotions', back: '#/b',
      body: `<button class="btn block" data-act="shop">Promotion sur toute la boutique</button><p class="hint">Pour un seul produit, ouvrez-le dans Produits puis « Lancer une promotion ».</p>
        <div class="section">${list.length ? `<div class="list">${list.reverse().map((p) => `<div class="li"><div class="grow"><div class="t">${esc(p.label)} <span class="tag ${label[p.state][1]}">${label[p.state][0]}</span></div><div class="s">${p.product ? esc(p.product.name) : 'Toute la boutique'} · ${p.kind === 'percent' ? `−${p.percentOff} %` : fcfa(p.promoPrice)} · du ${K.date(p.startsAt)} au ${K.date(p.endsAt)}</div></div>${['running', 'scheduled'].includes(p.state) ? `<button class="btn sm danger" data-stop="${p.id}">Arrêter</button>` : ''}</div>`).join('')}</div>` : `<div class="empty"><strong>Aucune offre</strong>Une remise limitée dans le temps attire les clients et se partage bien.</div>`}</div>`,
    });
    root.querySelector('[data-act=shop]').onclick = () => K.promoSheet(null);
    root.querySelectorAll('[data-stop]').forEach((b) => (b.onclick = () => K.busy(b, async () => { await K.api(`/shops/${sid()}/promotions/${b.dataset.stop}/cancel`, { method: 'POST' }); K.go(location.hash); })));
  }, { space: 'shop' });

  /* ---------- Catégories ---------- */
  K.route('/b/categories', async (root) => {
    if (needShop(root)) return;
    const list = await K.api(`/shops/${sid()}/categories`);
    root.innerHTML = K.layout({
      title: 'Mes catégories', back: '#/b',
      body: `<form id="f" class="row"><input class="i grow" name="name" required minlength="2" placeholder="Nouvelle catégorie"><button class="btn">Créer</button></form>
        <div class="section">${list.length ? `<div class="list">${list.map((c) => `<div class="li"><div class="grow"><div class="t">${esc(c.name)}</div><div class="s">${c.products} produit(s) en vente</div></div><button class="btn sm quiet" data-ren="${c.id}">Renommer</button><button class="btn sm danger" data-del="${c.id}">Supprimer</button></div>`).join('')}</div>` : `<div class="empty"><strong>Aucune catégorie</strong>Créez vos propres rayons : ils s’affichent dans votre vitrine.</div>`}</div>`,
    });
    root.querySelector('#f').onsubmit = (e) => { e.preventDefault(); K.busy(e.submitter, async () => { await K.api(`/shops/${sid()}/categories`, { method: 'POST', body: { name: e.target.name.value } }); K.go(location.hash); }); };
    root.querySelectorAll('[data-ren]').forEach((b) => (b.onclick = async () => { const n = await K.prompt('Renommer', 'Nouveau nom'); if (n) K.busy(b, async () => { await K.api(`/shops/${sid()}/categories/${b.dataset.ren}`, { method: 'PATCH', body: { name: n } }); K.go(location.hash); }); }));
    root.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => { if (await K.confirm('Supprimer la catégorie ?', 'Ses produits restent en vente, sans catégorie.', 'Supprimer')) K.busy(b, async () => { await K.api(`/shops/${sid()}/categories/${b.dataset.del}`, { method: 'DELETE' }); K.go(location.hash); }); }));
  }, { space: 'shop' });

  /* ---------- Fiche de la boutique ---------- */
  K.route('/b/boutique', async (root) => {
    if (needShop(root)) return;
    const s = await K.api(`/shops/${sid()}`);
    const so = s.socials || {};
    let loc = s.location;
    root.innerHTML = K.layout({
      title: 'Ma boutique',
      body: `${shopSwitch()}<div class="btns" style="margin-bottom:12px"><a class="btn sm quiet" href="#/boutique/${s.slug}">Voir ma vitrine</a><a class="btn sm quiet" href="#/b/verification">Vérification</a><a class="btn sm quiet" href="#/b/equipe">Équipe</a></div>
        <form id="f"><label class="f">Nom</label><input class="i" name="name" value="${esc(s.name)}" required>
        <label class="f">Activité</label><input class="i" name="activity" value="${esc(s.activity)}" required>
        <label class="f">Présentation</label><textarea class="i" name="description">${esc(s.description)}</textarea>
        <label class="f">Téléphone</label><input class="i" name="phone" value="${esc(s.phone)}" inputmode="tel">
        <label class="f">Horaires</label><input class="i" name="hours" value="${esc(s.hours)}" placeholder="Lun–Sam 8h–19h">
        <label class="f">Repères pour venir</label><input class="i" name="addressDetails" value="${esc(s.addressDetails)}">
        <label class="f">Point de retrait</label><div class="map" id="pick" style="height:220px"></div><div class="btns" style="margin-top:8px"><button type="button" class="btn sm quiet" id="gps">${icon.pin} Ma position</button></div>
        <h3 style="margin-top:22px">Réseaux sociaux</h3>
        <label class="f">WhatsApp</label><input class="i" name="whatsapp" value="${esc((so.whatsapp || '').replace('+229', ''))}" inputmode="tel" placeholder="01 97 12 34 56">
        <label class="f">Facebook</label><input class="i" name="facebook" value="${esc(so.facebook)}" placeholder="https://facebook.com/…">
        <label class="f">Instagram</label><input class="i" name="instagram" value="${esc(so.instagram)}" placeholder="https://instagram.com/…">
        <label class="f">TikTok</label><input class="i" name="tiktok" value="${esc(so.tiktok)}" placeholder="https://tiktok.com/@…">
        <label class="f">Site web</label><input class="i" name="website" value="${esc(so.website)}" placeholder="https://…">
        <label class="check"><input type="checkbox" name="pickupEnabled" ${s.pickupEnabled ? 'checked' : ''}> Retrait sur place possible</label>
        <label class="check"><input type="checkbox" name="marketplaceEnabled" ${s.marketplaceEnabled ? 'checked' : ''}> Visible sur la marketplace</label>
        <button class="btn block" style="margin-top:12px">Enregistrer</button></form>`,
    });
    bindSwitch(root);
    const picker = K.pinPicker(root.querySelector('#pick'), loc, (p) => (loc = p));
    root.querySelector('#gps').onclick = (e) => K.busy(e.target, async () => picker.set(await K.position()));
    root.querySelector('#f').onsubmit = (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.target));
      K.busy(e.submitter, async () => {
        await K.api(`/shops/${sid()}`, { method: 'PATCH', body: { name: f.name, activity: f.activity, description: f.description, phone: f.phone, hours: f.hours, addressDetails: f.addressDetails, pickupEnabled: Boolean(f.pickupEnabled), marketplaceEnabled: Boolean(f.marketplaceEnabled), socials: { whatsapp: f.whatsapp, facebook: f.facebook, instagram: f.instagram, tiktok: f.tiktok, website: f.website }, ...(loc ? { location: loc } : {}) } });
        await K.loadMe(); K.toast('Fiche enregistrée.');
      });
    };
  }, { space: 'shop' });

  K.route('/b/verification', async (root) => {
    const v = await K.api(`/shops/${sid()}/documents`);
    const st = { missing: ['À déposer', 'warn'], pending: ['En contrôle', 'soft'], approved: ['Acceptée', 'ok'], rejected: ['Refusée', 'bad'] };
    root.innerHTML = K.layout({
      title: 'Vérification', back: '#/b/boutique',
      body: `<p class="muted">Trois pièces, en photo ou en PDF. Une boutique vérifiée porte le badge et apparaît sur la marketplace.</p>
        <div class="list">${v.documents.map((d) => `<div class="li"><div class="grow"><div class="t">${esc(d.label)}</div><div class="s"><span class="tag ${st[d.status][1]}">${st[d.status][0]}</span>${d.reason && d.status === 'rejected' ? ` ${esc(d.reason)}` : ''}</div></div>${d.status !== 'approved' ? `<label class="btn sm quiet" style="cursor:pointer">Déposer<input type="file" accept="image/*,application/pdf" data-doc="${d.type}" hidden></label>` : ''}</div>`).join('')}</div>`,
    });
    root.querySelectorAll('[data-doc]').forEach((i) => i.addEventListener('change', () => {
      const form = new FormData(); form.append('docType', i.dataset.doc); form.append('file', i.files[0]);
      K.busy(null, async () => { await K.api(`/shops/${sid()}/documents`, { method: 'POST', form }); K.toast('Pièce envoyée.'); K.go(location.hash); });
    }));
  }, { space: 'shop' });

  K.route('/b/equipe', async (root) => {
    const list = await K.api(`/shops/${sid()}/members`).catch(() => null);
    const roles = { owner: 'Propriétaire', manager: 'Gérant', preparation: 'Préparation', sales: 'Vente', accounting: 'Comptabilité' };
    const iOwn = (K.me?.shops || []).some((x) => x.shopId === sid() && x.role === 'owner');
    root.innerHTML = K.layout({
      title: 'Équipe', back: '#/b/boutique',
      body: list ? `<div class="list">${list.map((m) => `<div class="li"><div class="grow"><div class="t">${esc(m.fullName || m.phone)}</div><div class="s">${roles[m.role]}${m.status === 'invited' ? ' · invitation en attente (compte à créer avec ce numéro)' : ''}</div></div>${m.role !== 'owner' ? `${iOwn && m.status === 'active' && m.userId ? `<button class="btn sm quiet" data-own="${m.id}" data-name="${esc(m.fullName || m.phone)}">Transmettre</button>` : ''}<button class="btn sm danger" data-del="${m.id}">Retirer</button>` : ''}</div>`).join('')}</div>
        <form id="f" style="margin-top:16px"><label class="f">Ajouter par numéro</label><input class="i" name="phone" inputmode="tel" required placeholder="01 97 12 34 56"><label class="f">Son e-mail (facultatif, pour lui envoyer l’invitation)</label><input class="i" name="email" type="email" inputmode="email" placeholder="nom@exemple.com"><select class="i" name="role" style="margin-top:8px">${Object.entries(roles).filter(([k]) => k !== 'owner').map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select><button class="btn block" style="margin-top:12px">Ajouter</button></form>` : `<div class="empty"><strong>Réservé au propriétaire et au gérant</strong></div>`,
    });
    root.querySelector('#f')?.addEventListener('submit', (e) => { e.preventDefault(); K.busy(e.submitter, async () => { const body = Object.fromEntries(new FormData(e.target)); if (!body.email) delete body.email; const r = await K.api(`/shops/${sid()}/members`, { method: 'POST', body }); if (r.status === 'invited') K.toast(r.emailSent ? 'Invitation envoyée par e-mail.' : 'Invitation enregistrée : elle s’activera quand cette personne indiquera ce numéro dans son compte KÓNÉCT.'); K.go(location.hash); }); });
    root.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => K.busy(b, async () => { await K.api(`/shops/${sid()}/members/${b.dataset.del}`, { method: 'DELETE' }); K.go(location.hash); })));
    root.querySelectorAll('[data-own]').forEach((b) => (b.onclick = async () => {
      if (!(await K.confirm('Transmettre la boutique ?', `${b.dataset.name} en deviendra propriétaire : versements, équipe et réglages. Vous resterez gérant.`, 'Transmettre'))) return;
      K.busy(b, async () => { await K.api(`/shops/${sid()}/members/${b.dataset.own}/make-owner`, { method: 'POST' }); await K.loadMe(); K.toast('Boutique transmise.'); K.go(location.hash); });
    }));
  }, { space: 'shop' });
})();
