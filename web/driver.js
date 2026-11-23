/* KÓNÉCT — espace livreur : profil, pièces, courses, partage de position, remise, gains. */
'use strict';
(() => {
  const { esc, fcfa, icon } = K;
  let watch = null;
  let lastSent = 0;

  /** Partage de la position pendant une course : envoi au plus toutes les 8 secondes. */
  const startSharing = (onPos) => {
    K.posCallback = onPos || null;
    if (watch !== null || !navigator.geolocation) return;
    watch = navigator.geolocation.watchPosition(
      (p) => {
        const pos = { latitude: +p.coords.latitude.toFixed(6), longitude: +p.coords.longitude.toFixed(6), accuracyM: Math.round(p.coords.accuracy || 0), ...(p.coords.heading != null && !Number.isNaN(p.coords.heading) ? { heading: p.coords.heading } : {}), ...(p.coords.speed != null ? { speedKmh: Math.max(0, p.coords.speed * 3.6) } : {}) };
        try { K.posCallback?.(pos); } catch { /* écran quitté */ }
        if (Date.now() - lastSent < 8000) return;
        lastSent = Date.now();
        K.api('/driver/location', { method: 'POST', body: pos }).catch(() => null);
      },
      () => K.toast('Activez la localisation : le client suit votre trajet.', true),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
  };
  const stopSharing = () => { if (watch !== null) navigator.geolocation.clearWatch(watch); watch = null; };
  const mapsTo = (lat, lng) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;

  K.route('/l', async (root) => {
    const me = await K.loadMe();
    if (!me.driver) return K.go('#/l/profil');
    const current = await K.api('/driver/missions/current');
    if (current) return renderMission(root, current);
    if (!me.driver.verified) {
      root.innerHTML = K.layout({ title: 'Courses', body: `<div class="card"><h3>Vérification en cours</h3><p class="muted">Déposez vos quatre pièces. Dès qu’elles sont acceptées, les courses de vos zones s’affichent ici.</p><a class="btn block" href="#/l/profil">Mes pièces</a></div>` });
      return;
    }
    const [list, returns] = await Promise.all([K.api('/driver/missions/available'), K.api('/driver/returns').catch(() => [])]);
    root.innerHTML = K.layout({
      title: 'Courses disponibles',
      body: `${returns.map((r) => `<div class="card warnline" style="margin-bottom:12px"><div class="t">Colis ${esc(r.orderNumber)} à rapporter</div><p class="muted small" style="margin:4px 0 10px">Le client a été remboursé. Rapportez le colis à ${esc(r.shop.name)}${r.shop.addressDetails ? `, ${esc(r.shop.addressDetails)}` : ''} ; la boutique confirmera le retour.</p><div class="btns"><a class="btn sm" href="${mapsTo(r.shop.latitude, r.shop.longitude)}" target="_blank" rel="noopener">${icon.pin} Itinéraire</a><a class="btn sm quiet" href="tel:${esc((r.shop.phone || '').replace(/\s/g, ''))}">${icon.phone} Appeler</a></div></div>`).join('')}${K.pushInvite('Soyez prévenu des nouvelles courses de vos zones, même application fermée.')}<div class="banner" style="margin-bottom:12px">${icon.pin}<span>Partagez votre position pour voir les courses les plus proches en premier.</span><button class="btn sm" data-act="pos">Activer</button></div>
        ${list.length ? list.map((m) => `<div class="card${m.invitedUntil ? ' invited' : ''}">${m.invitedUntil ? `<div class="invite" data-until="${esc(m.invitedUntil)}"><span>Rien que pour vous</span><span class="bar"><i></i></span><span data-left></span></div>` : ''}<div class="row between"><strong>${esc(m.pickup.name)}</strong><span class="price">${fcfa(m.estimatedEarnings)}</span></div>
          <div class="muted small" style="margin-top:4px">${esc(m.pickup.zoneName)} → ${esc(m.dropoff.zoneCode ?? '')} · ${K.km(m.distanceKm)} de course${m.toShopKm != null ? ` · boutique à ${K.km(m.toShopKm)}` : ''}</div>
          ${m.invitedUntil ? `<div class="btns" style="margin-top:12px"><button class="btn ghost" data-decline="${m.id}">Pas cette fois</button><button class="btn" data-take="${m.id}">Prendre la course</button></div>` : `<button class="btn block" data-take="${m.id}" style="margin-top:12px">Prendre la course</button>`}</div>`).join('') : `<div class="empty"><strong>Pas de course pour le moment</strong>Cette page se met à jour toute seule. Vous serez aussi notifié.</div>`}`,
    });
    root.querySelector('[data-act=pos]').onclick = () => startSharing();
    root.querySelectorAll('[data-take]').forEach((b) => (b.onclick = () => K.busy(b, async () => { await K.api(`/driver/missions/${b.dataset.take}/accept`, { method: 'POST' }); K.toast('Course à vous. En route vers la boutique.'); K.go('#/l'); })));
    root.querySelectorAll('[data-decline]').forEach((b) => (b.onclick = () => K.busy(b, async () => { await K.api(`/driver/missions/${b.dataset.decline}/decline`, { method: 'POST' }); K.toast('Course proposée au livreur suivant.'); K.go('#/l'); })));
    // Compte à rebours des courses réservées : à la fin du délai, elles passent au livreur suivant.
    const invites = [...root.querySelectorAll('[data-until]')].map((el) => ({ el, until: new Date(el.dataset.until).getTime(), span: Math.max(1, new Date(el.dataset.until).getTime() - Date.now()) }));
    const tick = () => {
      for (const v of invites) {
        const left = Math.max(0, v.until - Date.now());
        v.el.querySelector('[data-left]').textContent = `${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')}`;
        v.el.querySelector('.bar i').style.transform = `scaleX(${left / v.span})`;
        if (!left) { K.go('#/l'); return; }
      }
    };
    tick();
    const ct = invites.length ? setInterval(tick, 1000) : null;
    const sig = (x) => x.map((m) => `${m.id}:${m.invitedUntil || ''}`).join(',');
    const t = setInterval(() => K.api('/driver/missions/available').then((x) => { if (sig(x) !== sig(list)) K.go('#/l'); }).catch(() => null), 12000);
    K.onLeave(() => { clearInterval(t); if (ct) clearInterval(ct); });
  }, { space: 'driver' });

  function renderMission(root, m) {
    const toShop = m.status === 'assigned';
    const target = toShop ? m.pickup : m.dropoff;
    root.innerHTML = K.layout({
      title: `Course ${m.orderNumber}`,
      body: `<div class="card hero"><div class="muted">${toShop ? 'Étape 1 sur 2 · retrait à la boutique' : 'Étape 2 sur 2 · livraison au client'}</div>
          <div style="font-size:22px;font-weight:780;margin-top:4px">${esc(toShop ? m.pickup.name : m.dropoff.clientName || 'Client')}</div>
          <div class="muted">${esc(toShop ? m.pickup.addressDetails || m.pickup.zoneName : `${m.dropoff.label ?? ''} · ${m.dropoff.details ?? ''}`)}</div>
          <div class="btns" style="margin-top:14px"><a class="btn sm" style="background:#fff;color:#6b1a2c" href="${mapsTo(target.latitude, target.longitude)}" target="_blank" rel="noopener">${icon.pin} Itinéraire</a><a class="btn sm" style="background:rgba(255,255,255,.16)" href="tel:${esc((toShop ? m.pickup.phone : m.dropoff.clientPhone || '').replace(/\s/g, ''))}">${icon.phone} Appeler</a></div></div>
        <div class="map" id="mmap" style="margin-top:12px"></div>
        <p class="muted small" id="gpsinfo">Position partagée avec le client et la boutique pendant la course.</p>
        <div class="card"><dl class="kv"><dt>Gain estimé</dt><dd>${fcfa(m.estimatedEarnings)}</dd><dt>Distance de la course</dt><dd>${K.km(m.distanceKm)}</dd></dl></div>
        ${toShop ? `<button class="btn block" data-act="pickup" style="margin-top:14px">J’ai récupéré le colis</button><button class="btn block ghost" data-act="release" style="margin-top:10px">Rendre la course</button>`
          : `<button class="btn block" data-act="scan" style="margin-top:14px">${icon.scan} Scanner le QR du client</button>
            <form id="df" class="card" style="margin-top:12px"><label class="f" style="margin-top:0">Ou saisissez son code</label><input class="i code-input" name="code" inputmode="numeric" maxlength="4" required placeholder="····"><p class="hint">Au moment de la remise seulement : le QR ou le code s’affiche dans l’application du client.</p><button class="btn block quiet" style="margin-top:10px">Colis remis</button></form>`}`,
    });
    const map = L.map(root.querySelector('#mmap'), { zoomControl: false }).setView([target.latitude, target.longitude], 15);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
    L.marker([m.pickup.latitude, m.pickup.longitude], { title: 'Boutique' }).addTo(map);
    L.marker([m.dropoff.latitude, m.dropoff.longitude], { title: 'Client' }).addTo(map);
    let me = null;
    startSharing((p) => {
      const ll = [p.latitude, p.longitude];
      me ? me.setLatLng(ll) : (me = L.marker(ll, { icon: L.divIcon({ className: '', html: `<div class="pin-driver">${icon.bike}</div>`, iconSize: [34, 34], iconAnchor: [17, 17] }) }).addTo(map));
    });
    setTimeout(() => map.invalidateSize(), 150);
    K.onLeave(() => (K.posCallback = null));
    root.querySelector('[data-act=pickup]')?.addEventListener('click', (e) => K.busy(e.target, async () => { await K.api(`/driver/missions/${m.id}/pickup`, { method: 'POST' }); K.go('#/l'); }));
    root.querySelector('[data-act=release]')?.addEventListener('click', async (e) => { if (await K.confirm('Rendre la course ?', 'Elle sera proposée aux autres livreurs.', 'Rendre')) K.busy(e.target, async () => { await K.api(`/driver/missions/${m.id}/release`, { method: 'POST' }); stopSharing(); K.go('#/l'); }); });
    const deliver = (btn, body) => K.busy(btn, async () => { await K.api(`/driver/missions/${m.id}/deliver`, { method: 'POST', body }); stopSharing(); K.toast(`Livré. ${fcfa(m.estimatedEarnings)} ajoutés à vos gains.`); K.go('#/l/gains'); });
    root.querySelector('#df')?.addEventListener('submit', (e) => {
      e.preventDefault();
      deliver(e.submitter, { code: e.target.code.value, via: 'code' });
    });
    root.querySelector('[data-act=scan]')?.addEventListener('click', async (e) => { const h = await K.handover(m.orderNumber); if (h) deliver(e.target, h); });
  }

  K.route('/l/gains', async (root) => {
    const me = await K.loadMe();
    if (!me.driver) return K.go('#/l/profil');
    const [g, funds, list, trust, profile] = await Promise.all([
      K.api('/driver/earnings').catch(() => ({ balance: 0, deliveries: [] })),
      K.api('/driver/funds'),
      K.api('/driver/payouts'),
      K.api('/driver/trust').catch(() => null),
      K.api('/driver/profile').catch(() => null),
    ]);
    root.innerHTML = K.layout({
      title: 'Mes gains',
      body: `<div class="card hero"><div class="muted">Disponible pour un versement</div><div class="stat" style="font-size:38px">${fcfa(funds.available)}</div><div class="muted small">${g.deliveries.length} course(s) livrée(s)</div>
          ${funds.openPayout ? `<p class="muted small" style="margin:12px 0 0">Versement ${esc(funds.openPayout.number)} de ${fcfa(funds.openPayout.amount)} en cours de traitement.</p>` : `<button class="btn block" data-act="payout" style="margin-top:14px" ${funds.available >= funds.minPayout ? '' : 'disabled'}>Recevoir sur mon Mobile Money</button>${funds.available < funds.minPayout ? `<p class="muted small" style="margin:8px 0 0">Minimum ${fcfa(funds.minPayout)}.</p>` : ''}`}</div>
        ${trust ? `<div class="card" style="margin-top:12px"><div class="row between"><div><div class="muted small">Ma confiance</div><div class="stat" style="font-size:24px">${trust.level === 'new' ? 'Nouveau' : trust.score}</div></div>${K.trustBadge(trust)}</div><p class="hint" style="margin-bottom:0">Les notes des clients et les colis bien remis font monter votre score.</p></div>` : ''}
        <div class="section"><div class="section-head"><h3>Versements</h3></div>${K.payoutList(list, true)}</div>
        <div class="section"><div class="section-head"><h3>Courses livrées</h3></div>${g.deliveries.length ? `<div class="list">${g.deliveries.map((d) => `<div class="li"><div class="grow"><div class="t">${d.number}</div><div class="s">${K.date(d.deliveredAt)} · ${K.km(d.distanceKm)}</div></div><span class="price">${fcfa(d.fee)}</span></div>`).join('')}</div>` : `<div class="empty"><strong>Pas encore de course livrée</strong></div>`}</div>`,
    });
    K.bindPayoutCancel(root, '/driver/payouts');
    root.querySelector('[data-act=payout]')?.addEventListener('click', () => K.payoutSheet({ available: funds.available, minPayout: funds.minPayout, method: profile?.payoutMethod, phone: profile?.payoutNumber || '', name: me.fullName, submit: (body) => K.api('/driver/payouts', { method: 'POST', body }) }));
  }, { space: 'driver' });

  K.route('/l/profil', async (root) => {
    const [zones, profile] = await Promise.all([K.api('/zones'), K.api('/driver/profile').catch(() => null)]);
    const st = { missing: ['À déposer', 'warn'], pending: ['En contrôle', 'soft'], approved: ['Acceptée', 'ok'], rejected: ['Refusée', 'bad'] };
    const mine = new Set(profile?.zones.map((z) => z.code) || []);
    root.innerHTML = K.layout({
      title: 'Profil livreur',
      body: `${profile ? `<div class="card"><div class="row between"><strong>${esc(profile.plate)}</strong>${profile.verified ? '<span class="tag ok">Vérifié</span>' : '<span class="tag warn">À vérifier</span>'}</div><div class="muted small">${esc(profile.vehicleType)} · versements ${esc(profile.payoutMethod.toUpperCase())} ${esc(profile.payoutNumber)}</div></div>
          <div class="section"><div class="section-head"><h3>Pièces</h3></div><div class="list">${profile.verification.documents.map((d) => `<div class="li"><div class="grow"><div class="t">${esc(d.label)}</div><div class="s"><span class="tag ${st[d.status][1]}">${st[d.status][0]}</span>${d.status === 'rejected' && d.reason ? ` ${esc(d.reason)}` : ''}</div></div>${d.status !== 'approved' ? `<label class="btn sm quiet" style="cursor:pointer">Déposer<input type="file" accept="image/*,application/pdf" data-doc="${d.type}" hidden></label>` : ''}</div>`).join('')}</div></div>` : '<p class="muted">Livrez dans vos quartiers, à votre rythme. Vos gains sont suivis dans l’application.</p>'}
        <form id="f" class="${profile ? 'section' : ''}"><h3>${profile ? 'Modifier' : 'Mon véhicule'}</h3>
          <label class="f">Véhicule</label><select class="i" name="vehicleType" ${profile?.verified ? 'disabled' : ''}>${['moto', 'tricycle', 'voiture'].map((v) => `<option ${profile?.vehicleType === v ? 'selected' : ''}>${v}</option>`).join('')}</select>
          <label class="f">Immatriculation</label><input class="i" name="plate" required value="${esc(profile?.plate)}" ${profile?.verified ? 'disabled' : ''}>
          <label class="f">Quartier de base</label><select class="i" name="homeZoneCode">${zones.map((z) => `<option value="${z.code}" ${profile?.homeZoneCode === z.code ? 'selected' : ''}>${esc(z.name)}</option>`).join('')}</select>
          <label class="f">Zones où je livre</label><div class="chips wrap" style="flex-wrap:wrap">${zones.map((z) => `<label class="chip"><input type="checkbox" name="zones" value="${z.code}" ${mine.has(z.code) ? 'checked' : ''} style="accent-color:var(--wine)"> ${esc(z.name)}</label>`).join('')}</div>
          <label class="f">Mobile Money pour mes gains</label><div class="row" style="gap:10px"><select class="i" name="payoutMethod" style="width:130px">${['mtn', 'moov', 'celtiis'].map((v) => `<option value="${v}" ${profile?.payoutMethod === v ? 'selected' : ''}>${v.toUpperCase()}</option>`).join('')}</select><input class="i grow" name="payoutNumber" inputmode="tel" required value="${esc((profile?.payoutNumber || '').replace('+229 ', ''))}" placeholder="01 97 12 34 56"></div>
          <button class="btn block" style="margin-top:16px">${profile ? 'Enregistrer' : 'Créer mon profil'}</button></form>`,
    });
    root.querySelector('#f').onsubmit = (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const body = { homeZoneCode: f.get('homeZoneCode'), zones: f.getAll('zones'), payoutMethod: f.get('payoutMethod'), payoutNumber: f.get('payoutNumber') };
      if (!profile?.verified) Object.assign(body, { vehicleType: f.get('vehicleType'), plate: f.get('plate') });
      if (!body.zones.length) return K.toast('Choisissez au moins une zone.', true);
      K.busy(e.submitter, async () => { await K.api('/driver/profile', { method: profile ? 'PATCH' : 'POST', body }); await K.loadMe(); K.toast('Profil enregistré.'); K.go('#/l/profil'); });
    };
    root.querySelectorAll('[data-doc]').forEach((i) => i.addEventListener('change', () => {
      const form = new FormData(); form.append('docType', i.dataset.doc); form.append('file', i.files[0]);
      K.busy(null, async () => { await K.api('/driver/documents', { method: 'POST', form }); K.toast('Pièce envoyée.'); K.go(location.hash); });
    }));
  }, { space: 'driver' });
})();
