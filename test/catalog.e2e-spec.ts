import { createShop, EXE, markVerified, PNG, Session, startApp, TestContext } from './helpers';

describe('Produits et marketplace', () => {
  let ctx: TestContext;
  let owner: Session;
  let prep: Session;
  let shopId: string;
  let shea: string;

  beforeAll(async () => {
    ctx = await startApp();
    owner = await ctx.login('0197300001');
    prep = await ctx.login('0197300002');
    shopId = await createShop(ctx, owner, 'Karité & Co');
    await ctx.http().post(`/v1/shops/${shopId}/members`).set(owner.auth).send({ phone: '0197300002', role: 'preparation' }).expect(201);
  });
  afterAll(() => ctx.close());

  const product = (body: Record<string, unknown>) => ctx.http().post(`/v1/shops/${shopId}/products`).set(owner.auth).send(body);

  describe('gestion des produits', () => {
    it('crée un produit avec déclinaisons et calcule la remise', async () => {
      const res = await product({
        name: 'Beurre de karité brut',
        categoryCode: 'beaute',
        price: 3500,
        compareAtPrice: 5000,
        variants: [
          { label: '250 g', stock: 10 },
          { label: '500 g', stock: 4, sku: 'KAR-500' },
        ],
      }).expect(201);
      shea = res.body.id;
      expect(res.body).toMatchObject({ price: 3500, compareAtPrice: 5000, discountPercent: 30, status: 'active', stock: 14, images: [] });
      expect(res.body.variants.map((v: { label: string }) => v.label)).toEqual(['250 g', '500 g']);
      const list = await ctx.http().get(`/v1/shops/${shopId}/products`).set(owner.auth).expect(200);
      expect(list.body.items).toEqual([expect.objectContaining({ id: shea, stock: 14, imageUrl: null })]);
    });

    it('crée une déclinaison « Standard » quand aucune n’est donnée', async () => {
      const res = await product({ name: 'Savon noir', categoryCode: 'beaute', price: 1500, stock: 7 }).expect(201);
      expect(res.body.variants).toEqual([expect.objectContaining({ label: 'Standard', stock: 7 })]);
    });

    it('refuse les montants incohérents', async () => {
      expect((await product({ name: 'Xy', categoryCode: 'beaute', price: 3500, compareAtPrice: 3500 }).expect(400)).body.error.code).toBe('COMPARE_PRICE_INVALID');
      expect((await product({ name: 'Xy', categoryCode: 'beaute', price: 3500, compareAtPrice: 3000 }).expect(400)).body.error.code).toBe('COMPARE_PRICE_INVALID');
      expect((await product({ name: 'Xy', categoryCode: 'beaute', price: 99.5 }).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
      expect((await product({ name: 'Xy', categoryCode: 'beaute', price: 0 }).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
      expect((await product({ name: 'Xy', categoryCode: 'beaute', price: 100_000_001 }).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
      expect((await product({ name: 'Xy', categoryCode: 'armes', price: 1000 }).expect(400)).body.error.code).toBe('CATEGORY_INVALID');
      const dup = await product({ name: 'Xy', categoryCode: 'beaute', price: 1000, variants: [{ label: 'M', stock: 1 }, { label: 'm ', stock: 2 }] }).expect(400);
      expect(dup.body.error.code).toBe('VARIANT_DUPLICATE');
      const neg = await product({ name: 'Xy', categoryCode: 'beaute', price: 1000, variants: [{ label: 'M', stock: -1 }] }).expect(400);
      expect(neg.body.error.code).toBe('VALIDATION_FAILED');
    });

    it('vérifie aussi le prix barré quand seul le prix change', async () => {
      const res = await ctx.http().patch(`/v1/shops/${shopId}/products/${shea}`).set(owner.auth).send({ price: 6000 }).expect(400);
      expect(res.body.error.code).toBe('COMPARE_PRICE_INVALID');
      await ctx.http().patch(`/v1/shops/${shopId}/products/${shea}`).set(owner.auth).send({ price: 6000, compareAtPrice: null }).expect(200);
      await ctx.http().patch(`/v1/shops/${shopId}/products/${shea}`).set(owner.auth).send({ price: 3500, compareAtPrice: 5000 }).expect(200);
      const audit = await ctx.query<{ metadata: { priceFrom?: number; priceTo?: number } }>(
        "select metadata from audit_logs where action = 'product.updated' and target_id = $1 order by created_at",
        [shea],
      );
      expect(audit.map((a) => [a.metadata.priceFrom, a.metadata.priceTo])).toEqual([
        [3500, 6000],
        [6000, 3500],
      ]);
    });

    it('remplace la liste des déclinaisons : modifie, ajoute et supprime', async () => {
      const before = await ctx.http().get(`/v1/shops/${shopId}/products/${shea}`).set(owner.auth).expect(200);
      const [small] = before.body.variants;
      const res = await ctx
        .http()
        .patch(`/v1/shops/${shopId}/products/${shea}`)
        .set(owner.auth)
        .send({ variants: [{ id: small.id, label: '250 g', stock: 12 }, { label: '1 kg', stock: 2 }] })
        .expect(200);
      expect(res.body.variants.map((v: { label: string; stock: number }) => [v.label, v.stock])).toEqual([
        ['250 g', 12],
        ['1 kg', 2],
      ]);
      expect(res.body.variants[0].id).toBe(small.id);
      const foreign = await ctx
        .http()
        .patch(`/v1/shops/${shopId}/products/${shea}`)
        .set(owner.auth)
        .send({ variants: [{ id: '00000000-0000-4000-8000-000000000000', label: 'X', stock: 1 }] })
        .expect(400);
      expect(foreign.body.error.code).toBe('VARIANT_UNKNOWN');
    });

    it('laisse la préparation consulter les produits sans les modifier', async () => {
      await ctx.http().get(`/v1/shops/${shopId}/products`).set(prep.auth).expect(200);
      await ctx.http().post(`/v1/shops/${shopId}/products`).set(prep.auth).send({ name: 'Xy', categoryCode: 'beaute', price: 1000 }).expect(403);
      await ctx.http().patch(`/v1/shops/${shopId}/products/${shea}`).set(prep.auth).send({ price: 1 }).expect(403);
    });

    it('accepte les photos par leur contenu réel, pas par leur nom', async () => {
      const ok = await ctx.http().post(`/v1/shops/${shopId}/products/${shea}/images`).set(owner.auth).attach('file', PNG, 'photo.png').expect(201);
      expect(ok.body.url).toMatch(/^\/v1\/files\/[0-9a-f-]{36}$/);
      const disguised = await ctx.http().post(`/v1/shops/${shopId}/products/${shea}/images`).set(owner.auth).attach('file', EXE, 'photo.png').expect(415);
      expect(disguised.body.error.code).toBe('FILE_TYPE_NOT_ALLOWED');
      const none = await ctx.http().post(`/v1/shops/${shopId}/products/${shea}/images`).set(owner.auth).expect(400);
      expect(none.body.error.code).toBe('FILE_REQUIRED');
      // La photo est publique et servie avec son vrai type.
      const img = await ctx.http().get(ok.body.url).responseType('blob').expect(200);
      expect(img.headers['content-type']).toBe('image/png');
      expect(img.headers['x-content-type-options']).toBe('nosniff');
      expect(Buffer.compare(img.body as Buffer, PNG)).toBe(0);
    });

    it('refuse un fichier trop lourd', async () => {
      const small = await startApp({ UPLOAD_MAX_BYTES: '50' });
      try {
        const o = await small.login('0197300001');
        const s = await createShop(small, o, 'Petite');
        const p = await small.http().post(`/v1/shops/${s}/products`).set(o.auth).send({ name: 'Xy', categoryCode: 'mode', price: 1000 }).expect(201);
        const res = await small.http().post(`/v1/shops/${s}/products/${p.body.id}/images`).set(o.auth).attach('file', PNG, 'p.png').expect(413);
        expect(res.body.error.code).toBe('FILE_TOO_LARGE');
      } finally {
        await small.close();
      }
    });

    it('limite à 8 photos par produit', async () => {
      for (let i = 0; i < 7; i++) await ctx.http().post(`/v1/shops/${shopId}/products/${shea}/images`).set(owner.auth).attach('file', PNG, `p${i}.png`).expect(201);
      const res = await ctx.http().post(`/v1/shops/${shopId}/products/${shea}/images`).set(owner.auth).attach('file', PNG, 'p9.png').expect(409);
      expect(res.body.error.code).toBe('IMAGE_LIMIT');
      const detail = await ctx.http().get(`/v1/shops/${shopId}/products/${shea}`).set(owner.auth).expect(200);
      await ctx.http().delete(`/v1/shops/${shopId}/products/${shea}/images/${detail.body.images[7].id}`).set(owner.auth).expect(204);
    });
  });

  describe('marketplace publique', () => {
    let hidden: string;
    let soldOut: string;

    beforeAll(async () => {
      hidden = (await product({ name: 'Brouillon secret', categoryCode: 'beaute', price: 2000, status: 'hidden', stock: 5 }).expect(201)).body.id;
      soldOut = (await product({ name: 'Huile de coco', categoryCode: 'epicerie', price: 4000, stock: 0 }).expect(201)).body.id;
    });

    it('n’affiche pas les boutiques non vérifiées (réglage par défaut)', async () => {
      const res = await ctx.http().get('/v1/catalog/products').expect(200);
      expect(res.body.items).toEqual([]);
      await ctx.http().get(`/v1/catalog/products/${shea}`).expect(404);
      await ctx.http().get('/v1/catalog/shops/karite-et-co').expect(404);
    });

    it('affiche la boutique vérifiée, sans brouillon ni produit archivé', async () => {
      await markVerified(ctx, shopId);
      const archived = (await product({ name: 'Ancien modèle', categoryCode: 'beaute', price: 900 }).expect(201)).body.id;
      await ctx.http().delete(`/v1/shops/${shopId}/products/${archived}`).set(owner.auth).expect(204);
      const res = await ctx.http().get('/v1/catalog/products').expect(200);
      const ids = res.body.items.map((i: { id: string }) => i.id);
      expect(ids).toContain(shea);
      expect(ids).toContain(soldOut);
      expect(ids).not.toContain(hidden);
      expect(ids).not.toContain(archived);
      const item = res.body.items.find((i: { id: string }) => i.id === shea);
      expect(item).toMatchObject({ discountPercent: 30, available: true, shop: { slug: 'karite-et-co', verified: true } });
      expect(item.imageUrl).toMatch(/^\/v1\/files\//);
    });

    it('filtre par recherche, catégorie, zone et disponibilité', async () => {
      const ids = async (qs: string) => (await ctx.http().get(`/v1/catalog/products?${qs}`).expect(200)).body.items.map((i: { id: string }) => i.id);
      expect(await ids('q=karit')).toEqual(expect.arrayContaining([shea]));
      expect(await ids('q=COCO')).toEqual([soldOut]);
      expect(await ids('q=100%25')).toEqual([]);
      expect(await ids('category=epicerie')).toEqual([soldOut]);
      expect(await ids('zone=akpakpa')).toEqual([]);
      expect(await ids('available=true')).not.toContain(soldOut);
    });

    it('pagine sans doublon ni oubli', async () => {
      const all = (await ctx.http().get('/v1/catalog/products?limit=100').expect(200)).body.items.map((i: { id: string }) => i.id);
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const res: { body: { items: { id: string }[]; nextCursor: string | null } } = await ctx
          .http()
          .get(`/v1/catalog/products?limit=1${cursor ? `&cursor=${cursor}` : ''}`)
          .expect(200);
        seen.push(...res.body.items.map((i) => i.id));
        cursor = res.body.nextCursor;
      } while (cursor);
      expect(seen).toEqual(all);
      expect(all.length).toBeGreaterThanOrEqual(3);
    });

    it('publie la quantité disponible de chaque déclinaison', async () => {
      const res = await ctx.http().get(`/v1/catalog/products/${shea}`).expect(200);
      expect(res.body.variants).toEqual([
        { id: expect.any(String), label: '250 g', stock: 12, available: true, lowStock: false },
        { id: expect.any(String), label: '1 kg', stock: 2, available: true, lowStock: true },
      ]);
      expect(res.body.stock).toBe(14);
      expect(res.body.shop).toMatchObject({ zoneName: 'Cadjèhoun', verified: true });
    });

    it('affiche la vitrine publique de la boutique', async () => {
      const res = await ctx.http().get('/v1/catalog/shops/karite-et-co').expect(200);
      expect(res.body.shop).toMatchObject({ name: 'Karité & Co', verified: true });
      // Fiche complète pour venir sur place : téléphone, repères, réseaux sociaux.
      expect(res.body.shop).toMatchObject({ phone: '+229 01 97 11 11 11', pickupEnabled: true, socials: {} });
      expect(res.body.products.items.length).toBeGreaterThanOrEqual(2);
    });

    it('retire la boutique de la marketplace quand elle le choisit', async () => {
      await ctx.http().patch(`/v1/shops/${shopId}`).set(owner.auth).send({ marketplaceEnabled: false }).expect(200);
      expect((await ctx.http().get('/v1/catalog/products').expect(200)).body.items).toEqual([]);
      await ctx.http().patch(`/v1/shops/${shopId}`).set(owner.auth).send({ marketplaceEnabled: true }).expect(200);
    });

    it('peut montrer les boutiques non vérifiées si l’exploitant le décide', async () => {
      const open = await startApp({ MARKETPLACE_REQUIRES_VERIFICATION: 'false' });
      try {
        const o = await open.login('0197300005');
        const s = await createShop(open, o, 'Nouvelle boutique');
        await open.http().post(`/v1/shops/${s}/products`).set(o.auth).send({ name: 'Pagne wax', categoryCode: 'mode', price: 8000, stock: 3 }).expect(201);
        const res = await open.http().get('/v1/catalog/products').expect(200);
        expect(res.body.items).toEqual([expect.objectContaining({ name: 'Pagne wax', shop: expect.objectContaining({ verified: false }) })]);
      } finally {
        await open.close();
      }
    });
  });
});
