/* KÓNÉCT — console d'administration : vérifications, réglages, argent. */
'use strict';
(() => {
  const { esc, fcfa } = K;
  const reason = () => K.prompt('Motif', 'Motif inscrit au journal d’audit', { placeholder: 'Mise en place, correction…' });

  K.route('/a', async (root) => {
    const [ov, queue] = await Promise.all([K.api('/admin/overview'), K.api('/admin/verifications').catch(() => [])]);
    root.innerHTML = K.layout({
      title: 'Administration', wide: true,
      body: `<a class="card glass invite" href="console.html" style="margin-bottom:12px"><span class="lic">${K.icon.grid}</span><div class="grow"><div class="t">Console d’administration</div><div class="muted small">Sur ordinateur : livreurs, commissions perçues, commandes, factures, équipe et sécurité.</div></div><span class="chev">${K.icon.chev}</span></a>
        <div class="bento" style="grid-template-columns:repeat(auto-fit,minmax(160px,1fr))">
          <div class="card hero"><div class="muted">Pièces à contrôler</div><div class="stat" style="font-size:36px">${ov.pendingDocuments}</div></div>
          <div class="card"><div class="muted small">Boutiques vérifiées</div><div class="stat">${ov.verifiedShops} / ${ov.totalShops}</div></div>
          <div class="card"><div class="muted small">Comptes suspendus</div><div class="stat">${ov.suspendedUsers}</div></div>
          <div class="card"><div class="muted small">Boutiques suspendues</div><div class="stat">${ov.suspendedShops}</div></div></div>
        <div class="section"><div class="section-head"><h3>File de vérification</h3></div>
        ${queue.length ? `<div class="list">${queue.map((d) => `<div class="li wrap"><div class="grow"><div class="t">${esc(d.subjectName ?? '')} · ${esc(d.docLabel)}</div><div class="s">${d.subjectType === 'shop' ? 'Boutique' : 'Livreur'} · déposé ${K.date(d.submittedAt)}</div></div>
          <button class="btn sm ghost" data-file="${esc(d.fileUrl)}">Voir</button><button class="btn sm" data-ok="${d.id}">Accepter</button><button class="btn sm danger" data-no="${d.id}">Refuser</button></div>`).join('')}</div>` : `<div class="empty"><strong>Tout est à jour</strong>Les nouvelles pièces apparaîtront ici.</div>`}</div>`,
    });
    root.querySelectorAll('[data-file]').forEach((b) => (b.onclick = () => K.openFile(b.dataset.file)));
    root.querySelectorAll('[data-ok]').forEach((b) => (b.onclick = () => K.busy(b, async () => { await K.api(`/admin/documents/${b.dataset.ok}/decision`, { method: 'POST', body: { decision: 'approve' } }); K.go(location.hash); })));
    root.querySelectorAll('[data-no]').forEach((b) => (b.onclick = async () => { const r = await K.prompt('Refuser la pièce', 'Motif, montré à la personne', { placeholder: 'Photo floue, document expiré…' }); if (r) K.busy(b, async () => { await K.api(`/admin/documents/${b.dataset.no}/decision`, { method: 'POST', body: { decision: 'reject', reason: r } }); K.go(location.hash); }); }));
  }, { space: 'admin' });

  K.route('/a/reglages', async (root) => {
    const [mail, fp, wl, tf, dl, cr, po] = await Promise.all(['/admin/settings/email', '/admin/settings/fedapay', '/admin/settings/wallet', '/admin/delivery/tariffs', '/admin/settings/delays', '/admin/commission-rates', '/admin/settings/payouts'].map((p) => K.api(p).catch(() => null)));
    const t = tf?.current ?? tf?.suggested;
    root.innerHTML = K.layout({
      title: 'Réglages', wide: true,
      body: `<div class="bento" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr));align-items:start">
        <form class="card" id="mail"><h3>E-mails (Brevo)</h3><p class="muted small">${mail?.sendsRealEmail ? `En service${mail.smtp ? ` (SMTP ${esc(mail.smtp.host)})` : ''} depuis ${esc(mail.from ?? '?')}` : 'Aucun e-mail réel : seul le premier administrateur peut se connecter'}.</p>
          <label class="f">Clé d’API Brevo</label><input class="i" name="brevoApiKey" type="password" placeholder="${esc(mail?.brevo?.apiKey ?? 'xkeysib-…')}" autocomplete="off">
          <label class="f">Adresse d’expédition</label><input class="i" name="from" type="email" value="${esc(mail?.from)}" placeholder="connexion@votre-domaine">
          <label class="f">Nom d’expéditeur</label><input class="i" name="fromName" value="${esc(mail?.fromName ?? 'KÓNÉCT')}">
          <div class="btns" style="margin-top:14px"><button class="btn">Enregistrer</button><button type="button" class="btn ghost" data-act="mailtest">Envoyer un test</button></div></form>
        <form class="card" id="fp"><h3>Paiements (FedaPay)</h3><p class="muted small">${fp?.configured ? `Configuré en ${esc(fp.environment)} · clé ${esc(fp.secretKey)}` : 'Non configuré'} · notifications à déclarer : <code>${esc(fp?.webhookUrl ?? '')}</code></p>
          <label class="f">Environnement</label><select class="i" name="environment"><option value="sandbox" ${fp?.environment === 'sandbox' ? 'selected' : ''}>Essai (sandbox)</option><option value="live" ${fp?.environment === 'live' ? 'selected' : ''}>Réel (live)</option></select>
          <label class="f">Clé secrète</label><input class="i" name="secretKey" type="password" placeholder="${esc(fp?.secretKey ?? 'sk_…')}" autocomplete="off">
          <label class="f">Secret des notifications</label><input class="i" name="webhookSecret" type="password" placeholder="${esc(fp?.webhookSecret ?? 'wh_…')}" autocomplete="off">
          <label class="f">Retour après paiement</label><input class="i" name="callbackUrl" value="${esc(fp?.callbackUrl ?? `${location.origin}/app/#/portefeuille`)}">
          <div class="btns" style="margin-top:14px"><button class="btn">Enregistrer</button><button type="button" class="btn ghost" data-act="fptest">Tester la clé</button></div></form>
        <form class="card" id="tf"><h3>Tarif de livraison</h3><p class="muted small">${tf?.current ? 'Tarif en vigueur' : 'Aucun tarif en vigueur : voici la proposition modérée'}.</p>
          ${[['baseFee', 'Prix de départ (FCFA)'], ['includedKm', 'Km inclus'], ['perKmFee', 'Prix par km en plus'], ['minFee', 'Plancher'], ['maxFee', 'Plafond'], ['roundingStep', 'Arrondi'], ['roadFactor', 'Coefficient de détour'], ['maxDistanceKm', 'Distance max (km)']].map(([k, l]) => `<label class="f">${l}</label><input class="i" name="${k}" type="number" step="any" value="${t?.[k] ?? ''}">`).join('')}
          <button class="btn block" style="margin-top:14px">${tf?.current ? 'Appliquer un nouveau tarif' : 'Activer ce tarif'}</button></form>
        <form class="card" id="dl"><h3>Délais</h3>
          ${[['driverInvitationSeconds', 'Réponse du livreur (s)'], ['preparationMinutes', 'Préparation (min)'], ['pickupBufferMinutes', 'Retrait du colis (min)'], ['averageSpeedKmh', 'Vitesse moyenne (km/h)'], ['claimWindowHours', 'Réclamation (h)'], ['missingReportMinutes', 'Colis absent signalable après (min)']].map(([k, l]) => `<label class="f">${l}</label><input class="i" name="${k}" type="number" step="any" value="${dl?.[k] ?? ''}">`).join('')}
          <button class="btn block" style="margin-top:14px">Enregistrer</button></form>
        <form class="card" id="wl"><h3>Portefeuille</h3>
          <label class="check"><input type="checkbox" name="depositsEnabled" ${wl?.depositsEnabled ? 'checked' : ''}> Dépôts ouverts</label>
          ${[['minDeposit', 'Dépôt minimum'], ['maxDeposit', 'Dépôt maximum'], ['maxBalance', 'Solde maximum']].map(([k, l]) => `<label class="f">${l} (FCFA)</label><input class="i" name="${k}" type="number" value="${wl?.[k] ?? ''}">`).join('')}
          <button class="btn block" style="margin-top:14px">Enregistrer</button></form>
        <form class="card" id="cr"><h3>Commissions</h3><p class="muted small">Boutique : ${cr?.current?.shop ? `${cr.current.shop.rateBps / 100} %` : 'non fixée'} · Livreur : ${cr?.current?.driver ? `${cr.current.driver.rateBps / 100} %` : 'non fixée'}</p>
          <label class="f">Type</label><select class="i" name="kind"><option value="shop">Sur les ventes des boutiques</option><option value="driver">Sur les courses des livreurs</option></select>
          <label class="f">Taux (%)</label><input class="i" name="pct" type="number" step="0.01" min="0" max="100">
          <button class="btn block" style="margin-top:14px">Fixer le taux</button></form>
        <form class="card" id="po"><h3>Versements</h3><p class="muted small">Les versements automatiques passent par FedaPay : demandez leur activation au support FedaPay (support@fedapay.com). En attendant, ou pour Celtiis, marquez les versements payés à la main.</p>
          <label class="f">Versement minimum (FCFA)</label><input class="i" name="minAmount" type="number" min="100" value="${po?.minAmount ?? 1000}">
          <label class="f">Retrait client minimum (FCFA)</label><input class="i" name="clientMinAmount" type="number" min="100" value="${po?.clientMinAmount ?? 200}">
          <label class="f">Retraits client par 24 h (FCFA)</label><input class="i" name="clientDailyMax" type="number" min="1000" value="${po?.clientDailyMax ?? 200000}">
          <label class="check"><input type="checkbox" name="autoSendClient" ${po?.autoSendClient !== false ? 'checked' : ''}> Envoyer tout de suite les retraits des clients (MTN, Moov)</label>
          <button class="btn block" style="margin-top:14px">Enregistrer</button></form>
        </div>`,
    });
    const on = (id, fn) => root.querySelector(`#${id}`)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = await reason();
      if (!r) return;
      const f = new FormData(e.target);
      K.busy(e.submitter, async () => { await fn(f, r); K.toast('Enregistré.'); K.go(location.hash); });
    });
    const num = (f, keys) => Object.fromEntries(keys.map((k) => [k, Number(f.get(k))]));
    on('mail', (f, r) => K.api('/admin/settings/email', { method: 'PUT', body: { provider: 'brevo', brevoApiKey: f.get('brevoApiKey') || undefined, from: String(f.get('from') || '').trim(), fromName: String(f.get('fromName') || '').trim(), reason: r } }));
    on('fp', (f, r) => K.api('/admin/settings/fedapay', { method: 'PUT', body: { environment: f.get('environment'), secretKey: f.get('secretKey') || undefined, webhookSecret: f.get('webhookSecret') || undefined, callbackUrl: f.get('callbackUrl') || null, reason: r } }));
    on('tf', (f, r) => K.api('/admin/delivery/tariffs', { method: 'POST', body: { ...num(f, ['baseFee', 'includedKm', 'perKmFee', 'minFee', 'maxFee', 'roundingStep', 'roadFactor', 'maxDistanceKm']), reason: r } }));
    on('dl', (f, r) => K.api('/admin/settings/delays', { method: 'PUT', body: { ...num(f, ['driverInvitationSeconds', 'preparationMinutes', 'pickupBufferMinutes', 'averageSpeedKmh', 'claimWindowHours', 'missingReportMinutes']), reason: r } }));
    on('wl', (f, r) => K.api('/admin/settings/wallet', { method: 'PUT', body: { depositsEnabled: Boolean(f.get('depositsEnabled')), ...num(f, ['minDeposit', 'maxDeposit', 'maxBalance']), reason: r } }));
    on('po', (f, r) => K.api('/admin/settings/payouts', { method: 'PUT', body: { ...num(f, ['minAmount', 'clientMinAmount', 'clientDailyMax']), autoSendClient: Boolean(f.get('autoSendClient')), reason: r } }));
    on('cr', (f, r) => K.api('/admin/commission-rates', { method: 'POST', body: { kind: f.get('kind'), rateBps: Math.round(Number(f.get('pct')) * 100), reason: r } }));
    root.querySelector('[data-act=mailtest]').onclick = async (e) => { const p = await K.prompt('E-mail de test', 'Adresse', { type: 'email', placeholder: 'vous@exemple.com' }); if (p) K.busy(e.target, async () => { await K.api('/admin/settings/email/test', { method: 'POST', body: { email: p } }); K.toast('E-mail envoyé.'); }); };
    root.querySelector('[data-act=fptest]').onclick = (e) => K.busy(e.target, async () => { const r = await K.api('/admin/settings/fedapay/test', { method: 'POST' }); K.toast(r.ok ? `FedaPay accepte la clé (${r.environment}).` : r.message, !r.ok); });
  }, { space: 'admin' });

  K.route('/a/argent', async (root) => {
    const [check, deps, payouts] = await Promise.all([K.api('/admin/ledger/check').catch(() => null), K.api('/admin/deposits?limit=50').catch(() => []), K.api('/admin/payouts?limit=50').catch(() => [])]);
    const todo = payouts.filter((p) => p.status === 'requested');
    const tag = (st) => (['sent', 'paid_manually'].includes(st) ? 'ok' : ['failed', 'rejected'].includes(st) ? 'bad' : st === 'cancelled' ? 'soft' : 'warn');
    const payoutRows = payouts.length
      ? `<div class="list">${payouts.map((p) => `<div class="li wrap"><div class="grow"><div class="row between"><span class="t">${fcfa(p.amount)} · ${esc(p.beneficiaryName ?? '')}</span><span class="tag ${tag(p.status)}">${esc(p.statusLabel)}</span></div>
          <div class="s">${esc(p.number)} · ${p.beneficiaryType === 'shop' ? 'Boutique' : p.beneficiaryType === 'client' ? 'Retrait client' : 'Livreur'} · ${esc(p.method.toUpperCase())} ${esc(p.phone)} · ${esc(p.recipientName)} · ${K.date(p.createdAt)}</div>${p.reason ? `<div class="s">${esc(p.reason)}</div>` : ''}${p.manualReference ? `<div class="s">Payé à la main : ${esc(p.manualReference)}</div>` : ''}</div>
          ${p.status === 'requested' ? `<div class="btns" style="width:100%"><button class="btn sm" data-send="${p.id}"${p.method === 'celtiis' ? ' disabled title="Celtiis : à payer à la main"' : ''}>Envoyer par FedaPay</button><button class="btn sm ghost" data-manual="${p.id}">Payé à la main</button><button class="btn sm danger" data-refuse="${p.id}">Refuser</button></div>` : ''}
          ${p.status === 'sending' ? `<button class="btn sm ghost" data-psync="${p.id}">Relire chez FedaPay</button>` : ''}</div>`).join('')}</div>`
      : `<div class="empty"><strong>Aucun versement demandé</strong>Les demandes des boutiques et des livreurs arrivent ici.</div>`;
    root.innerHTML = K.layout({
      title: 'Argent', wide: true,
      body: check ? `<div class="bento" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr))"><div class="card ${check.balanced ? '' : 'hero'}"><div class="muted small">Grand livre</div><div class="stat" style="font-size:20px">${check.balanced ? 'Équilibré' : 'Déséquilibré'}</div></div>
          <div class="card"><div class="muted small">Reçu chez FedaPay</div><div class="stat">${fcfa(check.fedapayFunds)}</div></div><div class="card"><div class="muted small">Soldes des clients</div><div class="stat">${fcfa(check.walletsTotal)}</div></div>
          <div class="card"><div class="muted small">Dû aux boutiques</div><div class="stat">${fcfa(check.shopsOwed ?? 0)}</div></div><div class="card"><div class="muted small">Dû aux livreurs</div><div class="stat">${fcfa(check.driversOwed ?? 0)}</div></div></div>
        <div class="section"><div class="section-head"><h3>Versements${todo.length ? ` · ${todo.length} à traiter` : ''}</h3></div>${payoutRows}</div>
        <div class="section"><div class="section-head"><h3>Dépôts</h3></div>${deps.length ? `<div class="card flat" style="overflow:auto"><table class="t"><thead><tr><th>Date</th><th>Client</th><th>Montant</th><th>État</th><th></th></tr></thead><tbody>${deps.map((d) => `<tr><td>${K.date(d.createdAt)}</td><td>${esc(d.user.fullName ?? d.user.phone)}</td><td>${fcfa(d.amount)}</td><td>${d.status === 'succeeded' ? 'Reçu' : d.status === 'failed' ? `Échoué (${esc(d.failureReason ?? '')})` : 'En attente'}</td><td>${d.status === 'pending' ? `<button class="btn sm ghost" data-sync="${d.id}">Relire chez FedaPay</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : `<div class="empty"><strong>Aucun dépôt</strong></div>`}</div>` : `<div class="empty"><strong>Réservé à la finance et à l’administration</strong></div>`,
    });
    root.querySelectorAll('[data-sync]').forEach((b) => (b.onclick = () => K.busy(b, async () => { await K.api(`/admin/deposits/${b.dataset.sync}/sync`, { method: 'POST' }); K.go(location.hash); })));
    const go = (b, path, body, msg) => K.busy(b, async () => { await K.api(path, { method: 'POST', body }); K.toast(msg); K.go(location.hash); });
    root.querySelectorAll('[data-send]').forEach((b) => (b.onclick = async () => { if (await K.confirm('Envoyer ce versement ?', 'FedaPay envoie l’argent sur le Mobile Money indiqué. Cette action ne s’annule pas.', 'Envoyer')) go(b, `/admin/payouts/${b.dataset.send}/approve`, undefined, 'Versement envoyé à FedaPay.'); }));
    root.querySelectorAll('[data-manual]').forEach((b) => (b.onclick = async () => { const r = await K.prompt('Payé à la main', 'Référence du paiement Mobile Money', { placeholder: 'Numéro de transaction' }); if (r) go(b, `/admin/payouts/${b.dataset.manual}/paid-manually`, { reference: r }, 'Versement marqué comme payé.'); }));
    root.querySelectorAll('[data-refuse]').forEach((b) => (b.onclick = async () => { const r = await K.prompt('Refuser le versement', 'Motif, montré au demandeur', { placeholder: 'Numéro au nom d’un tiers…' }); if (r) go(b, `/admin/payouts/${b.dataset.refuse}/reject`, { reason: r }, 'Versement refusé : l’argent est revenu au solde.'); }));
    root.querySelectorAll('[data-psync]').forEach((b) => (b.onclick = () => go(b, `/admin/payouts/${b.dataset.psync}/sync`, undefined, 'État relu chez FedaPay.')));
  }, { space: 'admin' });

  /* ---------- Litiges, confiance, avis ---------- */
  K.route('/a/litiges', async (root) => {
    const tab = new URLSearchParams(location.hash.split('?')[1] || '').get('t') || 'claims';
    const seg = `<div class="seg" style="margin-bottom:14px">${[['claims', 'Réclamations'], ['trust', 'Confiance'], ['reviews', 'Avis']].map(([k, l]) => `<button data-t="${k}" class="${tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    let body = '';
    if (tab === 'claims') {
      const list = await K.api('/admin/claims?limit=100').catch(() => []);
      body = list.length
        ? list.map((c) => `<div class="card claim ${c.status === 'refunded' ? 'done' : ['open', 'answered'].includes(c.status) ? '' : 'closed'}"><div class="row between"><strong>${esc(c.number)} · ${esc(c.orderNumber)}</strong><span class="tag ${['open', 'answered'].includes(c.status) ? 'warn' : c.status === 'refunded' ? 'ok' : 'soft'}">${esc(c.statusLabel)}</span></div>
            <div class="muted small" style="margin-top:4px">${esc(c.reasonLabel)} · ${esc(c.shopName)} · client ${esc(c.client.name ?? '')} ${esc(c.client.phone)} · commande ${fcfa(c.orderTotal)} · demandé ${fcfa(c.requestedAmount)}</div>
            <p class="quote">${esc(c.description)}</p>${c.shopResponse ? `<div class="muted small" style="margin-top:8px">Réponse de la boutique</div><p class="quote">${esc(c.shopResponse)}</p>` : '<p class="muted small" style="margin:8px 0 0">La boutique n’a pas encore répondu.</p>'}
            ${c.decisionNote ? `<div class="muted small" style="margin-top:8px">Décision${c.refundAmount ? ` : ${fcfa(c.refundAmount)} remboursés, payés par ${c.chargedTo === 'shop' ? 'la boutique' : 'KÓNÉCT'}` : ''}</div><p class="quote">${esc(c.decisionNote)}</p>` : ''}
            <div class="btns" style="margin-top:10px">${c.photoUrl ? `<button class="btn sm ghost" data-photo="${esc(c.photoUrl)}">Voir la photo</button>` : ''}${['open', 'answered'].includes(c.status) ? `<button class="btn sm" data-decide="${c.id}" data-max="${c.orderTotal}" data-ask="${c.requestedAmount}">Trancher</button>` : ''}</div></div>`).join('')
        : `<div class="empty"><strong>Aucune réclamation</strong>Les problèmes signalés par les clients arrivent ici.</div>`;
    } else if (tab === 'trust') {
      const [shops, drivers] = await Promise.all([K.api('/admin/trust?type=shop&limit=50').catch(() => []), K.api('/admin/trust?type=driver&limit=50').catch(() => [])]);
      const rows = (list, kind) => (list.length ? `<div class="list">${list.map((x) => `<div class="li"><div class="grow"><div class="t">${esc(x.name ?? '')}</div><div class="s">${x.trust.completedOrders} commande(s) · ${x.trust.upheldClaims} réclamation(s) donnée(s) au client${kind === 'shop' ? ` · ${x.trust.rejectedOrders} refusée(s)` : ''}</div></div>${K.trustBadge(x.trust)}</div>`).join('')}</div>` : '<div class="empty"><strong>Rien à afficher</strong></div>');
      body = `<p class="muted small">Du score le plus bas au plus haut : ceux à surveiller d’abord. Score sur 100 : notes des clients, commandes menées à bien, réclamations perdues.</p>
        <div class="section"><div class="section-head"><h3>Boutiques</h3></div>${rows(shops, 'shop')}</div><div class="section"><div class="section-head"><h3>Livreurs</h3></div>${rows(drivers, 'driver')}</div>`;
    } else {
      const list = await K.api('/admin/reviews').catch(() => []);
      body = list.length
        ? `<div class="list">${list.map((r) => `<div class="li"><div class="grow"><div class="row between"><span class="t">${esc(r.author ?? '')} → ${r.targetType === 'shop' ? esc(r.shopName ?? '') : 'livreur'}</span>${K.starsRead(r.rating)}</div>${r.comment ? `<div class="s">${esc(r.comment)}</div>` : ''}<div class="s">${esc(r.orderNumber)} · ${K.date(r.createdAt)}${r.hidden ? ' · masqué' : ''}</div></div>${r.hidden ? '' : `<button class="btn sm ghost" data-hide="${r.id}">Masquer</button>`}</div>`).join('')}</div>`
        : `<div class="empty"><strong>Aucun avis</strong></div>`;
    }
    root.innerHTML = K.layout({ title: 'Litiges et confiance', wide: true, body: seg + body });
    root.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => K.go(`#/a/litiges?t=${b.dataset.t}`)));
    root.querySelectorAll('[data-photo]').forEach((b) => (b.onclick = () => K.openFile(b.dataset.photo)));
    root.querySelectorAll('[data-hide]').forEach((b) => (b.onclick = async () => { const r = await K.prompt('Masquer l’avis', 'Motif, inscrit au journal', { placeholder: 'Propos injurieux, hors sujet…' }); if (r) K.busy(b, async () => { await K.api(`/admin/reviews/${b.dataset.hide}/hide`, { method: 'POST', body: { reason: r } }); K.go(location.hash); }); }));
    root.querySelectorAll('[data-decide]').forEach((b) => (b.onclick = () => {
      let outcome = 'refund', payer = 'shop';
      K.sheet(`<h2>Trancher la réclamation</h2>
        <div class="seg" id="oc"><button type="button" data-o="refund" class="on">Rembourser</button><button type="button" data-o="reject">Refuser</button></div>
        <div id="rf"><label class="f">Montant remboursé sur le portefeuille du client</label><input class="i" id="am" type="number" min="1" max="${b.dataset.max}" value="${b.dataset.ask}">
        <label class="f">Payé par</label><div class="seg" id="ch"><button type="button" data-c="shop" class="on">La boutique</button><button type="button" data-c="platform">KÓNÉCT</button></div></div>
        <label class="f">Explication, envoyée au client et à la boutique</label><textarea class="i" id="nt" placeholder="Photo à l’appui, article abîmé…"></textarea>
        <button class="btn block" id="go" style="margin-top:16px">Valider la décision</button>`, (el, close) => {
        el.querySelectorAll('[data-o]').forEach((x) => (x.onclick = () => { outcome = x.dataset.o; el.querySelectorAll('[data-o]').forEach((y) => y.classList.toggle('on', y === x)); el.querySelector('#rf').hidden = outcome !== 'refund'; }));
        el.querySelectorAll('[data-c]').forEach((x) => (x.onclick = () => { payer = x.dataset.c; el.querySelectorAll('[data-c]').forEach((y) => y.classList.toggle('on', y === x)); }));
        el.querySelector('#go').onclick = (e) => K.busy(e.target, async () => {
          const note = el.querySelector('#nt').value.trim();
          await K.api(`/admin/claims/${b.dataset.decide}/decision`, { method: 'POST', body: outcome === 'refund' ? { outcome, amount: Math.round(+el.querySelector('#am').value), chargedTo: payer, note } : { outcome, note } });
          close(); K.toast('Décision enregistrée et envoyée.'); K.go(location.hash);
        });
      });
    }));
  }, { space: 'admin' });
})();
