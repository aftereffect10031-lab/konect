/**
 * Schéma PostgreSQL de la phase 3 (socle).
 * Conventions : identifiants UUID, montants en FCFA entiers, statuts en texte contrôlé par CHECK,
 * dates en timestamptz. Les tables des phases 4 à 7 sont décrites dans le dossier de conception.
 */
import { sql } from 'drizzle-orm';
import {
  AnyPgColumn,
  bigint,
  boolean,
  check,
  customType,
  index,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });
const createdAt = () => ts('created_at').notNull().defaultNow();
const updatedAt = () => ts('updated_at').notNull().defaultNow();

export const GLOBAL_ROLES = ['client', 'driver', 'admin', 'finance', 'support', 'moderation'] as const;
/** Profil choisi à l'inscription : il décide de l'espace que voit l'utilisateur. */
export const ACCOUNT_TYPES = ['client', 'seller', 'driver'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];
export type GlobalRole = (typeof GLOBAL_ROLES)[number];
export const SHOP_ROLES = ['owner', 'manager', 'preparation', 'sales', 'accounting'] as const;
export type ShopRole = (typeof SHOP_ROLES)[number];
export const VEHICLE_TYPES = ['moto', 'tricycle', 'voiture'] as const;
export const PAYOUT_METHODS = ['mtn', 'moov', 'celtiis'] as const;
export const SHOP_DOC_TYPES = ['manager_id', 'trade_register', 'address_proof'] as const;
export const DRIVER_DOC_TYPES = ['identity', 'driving_licence', 'vehicle_registration', 'insurance'] as const;

const inList = (col: unknown, values: readonly string[]) =>
  sql`${col} in (${sql.raw(values.map((v) => `'${v}'`).join(', '))})`;

/* ---------- Identité et accès ---------- */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Numéro de téléphone, demandé à l'inscription : Mobile Money, livraisons, équipes */
    phone: text('phone').unique(),
    /** Adresse e-mail : identifiant de connexion, vérifiée par le code reçu */
    email: text('email').unique(),
    fullName: text('full_name'),
    accountType: text('account_type').notNull().default('client'),
    status: text('status').notNull().default('active'),
    suspendedReason: text('suspended_reason'),
    suspendedAt: ts('suspended_at'),
    /** Factures au nom d'une entreprise (facultatif) */
    billingName: text('billing_name'),
    billingIfu: text('billing_ifu'),
    /** Acceptation des conditions d'utilisation et de la politique de confidentialité */
    termsAcceptedAt: ts('terms_accepted_at'),
    termsVersion: text('terms_version'),
    /** Compte supprimé à la demande de la personne : données personnelles effacées */
    deletedAt: ts('deleted_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('users_status_chk', inList(t.status, ['active', 'suspended'])),
    check('users_account_type_chk', inList(t.accountType, ACCOUNT_TYPES)),
    check('users_billing_ifu_chk', sql`${t.billingIfu} is null or ${t.billingIfu} ~ '^[0-9]{13}$'`),
    check('users_email_lower_chk', sql`${t.email} is null or ${t.email} = lower(${t.email})`),
  ],
);

export const userRoles = pgTable(
  'user_roles',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    grantedBy: uuid('granted_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.role] }), check('user_roles_role_chk', inList(t.role, GLOBAL_ROLES))],
);

export const otpChallenges = pgTable(
  'otp_challenges',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    phone: text('phone'),
    /** Adresse à laquelle le code a été envoyé */
    email: text('email'),
    codeHash: text('code_hash').notNull(),
    expiresAt: ts('expires_at').notNull(),
    attempts: integer('attempts').notNull().default(0),
    consumedAt: ts('consumed_at'),
    ip: text('ip'),
    createdAt: createdAt(),
  },
  (t) => [index('otp_phone_created_idx').on(t.phone, t.createdAt), index('otp_email_created_idx').on(t.email, t.createdAt)],
);

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    familyId: uuid('family_id').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
    replacedById: uuid('replaced_by_id'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
  },
  (t) => [index('refresh_family_idx').on(t.familyId)],
);

/* ---------- Référentiel ---------- */
export const zones = pgTable('zones', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
  city: text('city').notNull(),
  active: boolean('active').notNull().default(true),
  position: integer('position').notNull().default(0),
});

export const categories = pgTable('categories', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
  active: boolean('active').notNull().default(true),
  position: integer('position').notNull().default(0),
});

export const addresses = pgTable(
  'addresses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    zoneCode: text('zone_code').notNull().references(() => zones.code),
    details: text('details').notNull(),
    latitude: doublePrecision('latitude'),
    longitude: doublePrecision('longitude'),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index('addresses_user_idx').on(t.userId),
    check('addresses_coords_chk', sql`(${t.latitude} is null) = (${t.longitude} is null)`),
  ],
);

export const commissionRates = pgTable(
  'commission_rates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: text('kind').notNull(),
    rateBps: integer('rate_bps').notNull(),
    effectiveFrom: ts('effective_from').notNull().defaultNow(),
    createdBy: uuid('created_by').notNull().references(() => users.id),
    reason: text('reason').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check('commission_kind_chk', inList(t.kind, ['shop', 'driver'])),
    check('commission_rate_chk', sql`${t.rateBps} between 0 and 10000`),
    index('commission_kind_from_idx').on(t.kind, t.effectiveFrom),
  ],
);

/* ---------- Fichiers ---------- */
export const files = pgTable(
  'files',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storageKey: text('storage_key').notNull().unique(),
    originalName: text('original_name').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    ownerUserId: uuid('owner_user_id').notNull().references(() => users.id),
    visibility: text('visibility').notNull(),
    createdAt: createdAt(),
  },
  (t) => [check('files_visibility_chk', inList(t.visibility, ['public', 'private']))],
);

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/** Contenu des fichiers quand STORAGE_DRIVER=database (hébergeurs sans disque durable, comme Render) : sauvegardé avec la base. */
export const fileBlobs = pgTable('file_blobs', {
  storageKey: text('storage_key').primaryKey(),
  body: bytea('body').notNull(),
  createdAt: createdAt(),
});

/* ---------- Boutiques ---------- */
export const shops = pgTable(
  'shops',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    activity: text('activity').notNull(),
    zoneCode: text('zone_code').notNull().references(() => zones.code),
    phone: text('phone').notNull(),
    description: text('description').notNull().default(''),
    hours: text('hours').notNull().default(''),
    latitude: doublePrecision('latitude'),
    longitude: doublePrecision('longitude'),
    /** Repères pour trouver la boutique sur place */
    addressDetails: text('address_details').notNull().default(''),
    /** Réseaux sociaux : facebook, instagram, tiktok, whatsapp, website */
    socials: jsonb('socials').$type<Record<string, string>>().notNull().default({}),
    /** Le client peut venir chercher sa commande sur place */
    pickupEnabled: boolean('pickup_enabled').notNull().default(true),
    marketplaceEnabled: boolean('marketplace_enabled').notNull().default(true),
    verifiedAt: ts('verified_at'),
    status: text('status').notNull().default('active'),
    suspendedReason: text('suspended_reason'),
    suspendedAt: ts('suspended_at'),
    createdBy: uuid('created_by').notNull().references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('shops_status_chk', inList(t.status, ['active', 'suspended'])),
    check('shops_coords_chk', sql`(${t.latitude} is null) = (${t.longitude} is null)`),
  ],
);

export const shopMembers = pgTable(
  'shop_members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: uuid('shop_id').notNull().references(() => shops.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id),
    phone: text('phone').notNull(),
    role: text('role').notNull(),
    status: text('status').notNull(),
    invitedBy: uuid('invited_by').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('shop_members_role_chk', inList(t.role, SHOP_ROLES)),
    check('shop_members_status_chk', inList(t.status, ['invited', 'active', 'revoked'])),
    uniqueIndex('shop_members_active_phone_uq').on(t.shopId, t.phone).where(sql`${t.status} <> 'revoked'`),
    uniqueIndex('shop_members_one_owner_uq').on(t.shopId).where(sql`${t.role} = 'owner' and ${t.status} = 'active'`),
    index('shop_members_user_idx').on(t.userId),
  ],
);

export const verificationDocuments = pgTable(
  'verification_documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    subjectType: text('subject_type').notNull(),
    subjectId: uuid('subject_id').notNull(),
    docType: text('doc_type').notNull(),
    fileId: uuid('file_id').notNull().references(() => files.id),
    status: text('status').notNull().default('pending'),
    reviewedBy: uuid('reviewed_by').references(() => users.id),
    reviewedAt: ts('reviewed_at'),
    reason: text('reason'),
    createdAt: createdAt(),
  },
  (t) => [
    check('vdoc_subject_chk', inList(t.subjectType, ['shop', 'driver'])),
    check('vdoc_status_chk', inList(t.status, ['pending', 'approved', 'rejected'])),
    check('vdoc_reason_chk', sql`${t.status} <> 'rejected' or ${t.reason} is not null`),
    index('vdoc_subject_idx').on(t.subjectType, t.subjectId),
    index('vdoc_status_idx').on(t.status),
  ],
);

/* ---------- Catalogue ---------- */
export const products = pgTable(
  'products',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: uuid('shop_id').notNull().references(() => shops.id, { onDelete: 'cascade' }),
    categoryCode: text('category_code').notNull().references(() => categories.code),
    shopCategoryId: uuid('shop_category_id').references((): AnyPgColumn => shopCategories.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    price: bigint('price', { mode: 'number' }).notNull(),
    compareAtPrice: bigint('compare_at_price', { mode: 'number' }),
    status: text('status').notNull().default('active'),
    removedReason: text('removed_reason'),
    weightGrams: integer('weight_grams'),
    fragile: boolean('fragile').notNull().default(false),
    /** Groupe de taxe e-MECeF (A à F) ; vide : celui de la boutique */
    taxGroup: text('tax_group'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('products_price_chk', sql`${t.price} > 0`),
    check('products_tax_group_chk', sql`${t.taxGroup} is null or ${t.taxGroup} in ('A', 'B', 'C', 'D', 'E', 'F')`),
    check('products_compare_chk', sql`${t.compareAtPrice} is null or ${t.compareAtPrice} > ${t.price}`),
    check('products_status_chk', inList(t.status, ['active', 'hidden', 'archived', 'removed'])),
    index('products_shop_idx').on(t.shopId),
    index('products_category_idx').on(t.categoryCode),
  ],
);

export const productVariants = pgTable(
  'product_variants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    sku: text('sku'),
    stock: integer('stock').notNull().default(0),
    position: integer('position').notNull().default(0),
  },
  (t) => [check('variants_stock_chk', sql`${t.stock} >= 0`), index('variants_product_idx').on(t.productId)],
);

export const productImages = pgTable(
  'product_images',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id').notNull().references(() => files.id),
    position: integer('position').notNull().default(0),
  },
  (t) => [index('images_product_idx').on(t.productId)],
);

/* ---------- Livreurs ---------- */
export const driverProfiles = pgTable(
  'driver_profiles',
  {
    userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
    vehicleType: text('vehicle_type').notNull(),
    plate: text('plate').notNull(),
    homeZoneCode: text('home_zone_code').notNull().references(() => zones.code),
    payoutMethod: text('payout_method').notNull(),
    payoutNumber: text('payout_number').notNull(),
    verifiedAt: ts('verified_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('driver_vehicle_chk', inList(t.vehicleType, VEHICLE_TYPES)),
    check('driver_payout_chk', inList(t.payoutMethod, PAYOUT_METHODS)),
  ],
);

export const driverZones = pgTable(
  'driver_zones',
  {
    driverId: uuid('driver_id').notNull().references(() => driverProfiles.userId, { onDelete: 'cascade' }),
    zoneCode: text('zone_code').notNull().references(() => zones.code),
  },
  (t) => [primaryKey({ columns: [t.driverId, t.zoneCode] })],
);

/* ---------- Transverse ---------- */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actorId: uuid('actor_id').references(() => users.id),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    reason: text('reason'),
    metadata: jsonb('metadata').notNull().default({}),
    ip: text('ip'),
    createdAt: createdAt(),
  },
  (t) => [index('audit_created_idx').on(t.createdAt), index('audit_target_idx').on(t.targetType, t.targetId)],
);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    link: jsonb('link'),
    readAt: ts('read_at'),
    /** Envoi sur le téléphone (Web Push) : null tant que l'envoi n'a pas été tenté. */
    pushedAt: ts('pushed_at'),
    createdAt: createdAt(),
  },
  (t) => [index('notifications_user_idx').on(t.userId, t.readAt), index('notifications_push_idx').on(t.createdAt).where(sql`${t.pushedAt} is null`)],
);

/* ---------- Réglages de la plateforme (phase 4) ---------- */
/** Réglages modifiables depuis la console. Les secrets y sont chiffrés (AES-256-GCM). */
export const platformSettings = pgTable('platform_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedBy: uuid('updated_by').references(() => users.id),
  updatedAt: updatedAt(),
});

/** Tarifs de livraison successifs, en ajout seul. Le tarif en vigueur est le plus récent déjà entré en vigueur. */
export const deliveryTariffs = pgTable(
  'delivery_tariffs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    baseFee: integer('base_fee').notNull(),
    includedKm: doublePrecision('included_km').notNull(),
    perKmFee: integer('per_km_fee').notNull(),
    minFee: integer('min_fee').notNull(),
    maxFee: integer('max_fee').notNull(),
    roundingStep: integer('rounding_step').notNull(),
    roadFactor: doublePrecision('road_factor').notNull(),
    maxDistanceKm: doublePrecision('max_distance_km').notNull(),
    effectiveFrom: ts('effective_from').notNull().defaultNow(),
    createdBy: uuid('created_by').notNull().references(() => users.id),
    reason: text('reason').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check('tariff_amounts_chk', sql`${t.baseFee} >= 0 and ${t.perKmFee} >= 0 and ${t.minFee} >= 0 and ${t.maxFee} >= ${t.minFee}`),
    check('tariff_rounding_chk', sql`${t.roundingStep} between 1 and 1000`),
    check('tariff_factor_chk', sql`${t.roadFactor} between 1 and 3 and ${t.includedKm} >= 0 and ${t.maxDistanceKm} > 0`),
    index('tariff_from_idx').on(t.effectiveFrom),
  ],
);

/* ---------- Grand livre en partie double (phase 4) ---------- */
/**
 * Un compte par usage : portefeuille de chaque client, fonds reçus chez le prestataire, etc.
 * Convention : une ligne positive est un débit, une ligne négative un crédit ; chaque opération est équilibrée (somme nulle).
 */
export const ledgerAccounts = pgTable(
  'ledger_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    code: text('code').notNull().unique(),
    kind: text('kind').notNull(),
    ownerUserId: uuid('owner_user_id').references(() => users.id),
    currency: text('currency').notNull().default('XOF'),
    createdAt: createdAt(),
  },
  (t) => [check('ledger_kind_chk', inList(t.kind, ['asset', 'liability', 'revenue', 'expense'])), index('ledger_owner_idx').on(t.ownerUserId)],
);

export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: text('kind').notNull(),
    reference: text('reference').notNull(),
    memo: text('memo').notNull(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('ledger_entry_ref_uq').on(t.kind, t.reference)],
);

export const ledgerPostings = pgTable(
  'ledger_postings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    entryId: uuid('entry_id').notNull().references(() => ledgerEntries.id),
    accountId: uuid('account_id').notNull().references(() => ledgerAccounts.id),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [check('posting_nonzero_chk', sql`${t.amount} <> 0`), index('postings_account_idx').on(t.accountId, t.createdAt), index('postings_entry_idx').on(t.entryId)],
);

/* ---------- Dépôts sur le portefeuille (phase 4) ---------- */
export const walletDeposits = pgTable(
  'wallet_deposits',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    status: text('status').notNull().default('pending'),
    provider: text('provider').notNull().default('fedapay'),
    providerEnvironment: text('provider_environment').notNull(),
    providerTransactionId: text('provider_transaction_id'),
    providerReference: text('provider_reference'),
    providerStatus: text('provider_status'),
    paymentUrl: text('payment_url'),
    ledgerEntryId: uuid('ledger_entry_id').references(() => ledgerEntries.id),
    failureReason: text('failure_reason'),
    lastSyncedAt: ts('last_synced_at'),
    completedAt: ts('completed_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('deposit_amount_chk', sql`${t.amount} > 0`),
    check('deposit_status_chk', inList(t.status, ['pending', 'succeeded', 'failed'])),
    check('deposit_credit_chk', sql`(${t.status} = 'succeeded') = (${t.ledgerEntryId} is not null)`),
    uniqueIndex('deposit_provider_tx_uq').on(t.provider, t.providerTransactionId),
    index('deposit_user_idx').on(t.userId, t.createdAt),
    index('deposit_status_idx').on(t.status),
  ],
);

/** Notifications reçues des prestataires de paiement, gardées telles quelles pour l'enquête et le rapprochement. */
export const paymentWebhookEvents = pgTable(
  'payment_webhook_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    provider: text('provider').notNull(),
    eventName: text('event_name'),
    providerObjectId: text('provider_object_id'),
    signatureValid: boolean('signature_valid').notNull(),
    payload: text('payload').notNull(),
    outcome: text('outcome').notNull(),
    receivedAt: createdAt(),
  },
  (t) => [index('webhook_object_idx').on(t.provider, t.providerObjectId)],
);

/* ---------- Catalogue des boutiques (phase 5) ---------- */
/** Catégories créées par chaque boutique pour organiser sa vitrine. */
export const shopCategories = pgTable(
  'shop_categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: uuid('shop_id').notNull().references(() => shops.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    position: integer('position').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('shop_categories_name_uq').on(t.shopId, sql`lower(${t.name})`)],
);

/** Offres limitées dans le temps : remise en % (produit ou boutique entière) ou prix promotionnel (produit). */
export const promotions = pgTable(
  'promotions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    shopId: uuid('shop_id').notNull().references(() => shops.id, { onDelete: 'cascade' }),
    productId: uuid('product_id').references(() => products.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    kind: text('kind').notNull(),
    percentOff: integer('percent_off'),
    promoPrice: bigint('promo_price', { mode: 'number' }),
    startsAt: ts('starts_at').notNull(),
    endsAt: ts('ends_at').notNull(),
    status: text('status').notNull().default('active'),
    createdBy: uuid('created_by').notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('promo_kind_chk', inList(t.kind, ['percent', 'price'])),
    check('promo_status_chk', inList(t.status, ['active', 'cancelled'])),
    check('promo_dates_chk', sql`${t.endsAt} > ${t.startsAt}`),
    check('promo_percent_chk', sql`${t.kind} <> 'percent' or (${t.percentOff} between 1 and 90)`),
    check('promo_price_chk', sql`${t.kind} <> 'price' or (${t.promoPrice} > 0 and ${t.productId} is not null)`),
    index('promo_window_idx').on(t.shopId, t.startsAt, t.endsAt),
  ],
);

/* ---------- Commandes et livraisons (phase 5) ---------- */
export const ORDER_STATUSES = ['placed', 'accepted', 'ready', 'in_delivery', 'delivered', 'collected', 'rejected', 'cancelled'] as const;

/** Une commande par boutique ; les commandes d'un même panier partagent checkout_id. */
export const orders = pgTable(
  'orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    number: text('number').notNull().unique(),
    checkoutId: uuid('checkout_id').notNull(),
    clientId: uuid('client_id').notNull().references(() => users.id),
    shopId: uuid('shop_id').notNull().references(() => shops.id),
    status: text('status').notNull().default('placed'),
    fulfillment: text('fulfillment').notNull(),
    addressSnapshot: jsonb('address_snapshot').$type<Record<string, unknown>>(),
    itemsTotal: bigint('items_total', { mode: 'number' }).notNull(),
    deliveryFee: bigint('delivery_fee', { mode: 'number' }).notNull().default(0),
    total: bigint('total', { mode: 'number' }).notNull(),
    shopCommissionBps: integer('shop_commission_bps').notNull().default(0),
    driverCommissionBps: integer('driver_commission_bps').notNull().default(0),
    handoverCode: text('handover_code').notNull(),
    codeAttempts: integer('code_attempts').notNull().default(0),
    note: text('note').notNull().default(''),
    closedReason: text('closed_reason'),
    /** Le client a signalé ne pas avoir reçu son colis (remboursement immédiat) */
    missingReportedAt: ts('missing_reported_at'),
    /** Où était le colis au signalement : encore à la boutique, ou déjà chez le livreur */
    missingStage: text('missing_stage'),
    acceptedAt: ts('accepted_at'),
    readyAt: ts('ready_at'),
    completedAt: ts('completed_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('orders_status_chk', inList(t.status, [...ORDER_STATUSES])),
    check('orders_fulfillment_chk', inList(t.fulfillment, ['delivery', 'pickup'])),
    check('orders_missing_stage_chk', sql`${t.missingStage} is null or ${t.missingStage} in ('shop', 'driver')`),
    check('orders_total_chk', sql`${t.total} = ${t.itemsTotal} + ${t.deliveryFee} and ${t.itemsTotal} > 0 and ${t.deliveryFee} >= 0`),
    uniqueIndex('orders_checkout_shop_uq').on(t.checkoutId, t.shopId),
    index('orders_client_idx').on(t.clientId, t.createdAt),
    index('orders_shop_idx').on(t.shopId, t.status, t.createdAt),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
    productId: uuid('product_id').notNull().references(() => products.id),
    variantId: uuid('variant_id').references(() => productVariants.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    variantLabel: text('variant_label').notNull(),
    unitPrice: bigint('unit_price', { mode: 'number' }).notNull(),
    regularUnitPrice: bigint('regular_unit_price', { mode: 'number' }).notNull(),
    quantity: integer('quantity').notNull(),
    lineTotal: bigint('line_total', { mode: 'number' }).notNull(),
  },
  (t) => [check('items_qty_chk', sql`${t.quantity} between 1 and 99 and ${t.lineTotal} = ${t.unitPrice} * ${t.quantity}`), index('items_order_idx').on(t.orderId)],
);

export const deliveries = pgTable(
  'deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id').notNull().unique().references(() => orders.id),
    status: text('status').notNull().default('searching'),
    driverId: uuid('driver_id').references(() => users.id),
    fee: bigint('fee', { mode: 'number' }).notNull(),
    distanceKm: doublePrecision('distance_km').notNull(),
    zoneCode: text('zone_code').notNull().references(() => zones.code),
    pickupLat: doublePrecision('pickup_lat').notNull(),
    pickupLng: doublePrecision('pickup_lng').notNull(),
    dropoffLat: doublePrecision('dropoff_lat').notNull(),
    dropoffLng: doublePrecision('dropoff_lng').notNull(),
    assignedAt: ts('assigned_at'),
    pickedUpAt: ts('picked_up_at'),
    deliveredAt: ts('delivered_at'),
    /** Course proposée à un livreur à la fois : livreur invité et fin de son délai de réponse */
    invitedDriverId: uuid('invited_driver_id').references(() => users.id),
    invitedUntil: ts('invited_until'),
    /** Livreurs déjà invités (qui n'ont pas pris la course) */
    triedDriverIds: jsonb('tried_driver_ids').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** Proposée à tous les livreurs de la zone (plus personne à inviter) */
    broadcastAt: ts('broadcast_at'),
    /** Course annulée colis en main : le livreur le rapporte à la boutique */
    returnStatus: text('return_status'),
    returnedAt: ts('returned_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('deliveries_return_chk', sql`${t.returnStatus} is null or ${t.returnStatus} in ('pending', 'returned')`),
    check('deliveries_status_chk', inList(t.status, ['searching', 'assigned', 'picked_up', 'delivered', 'cancelled'])),
    check('deliveries_driver_chk', sql`${t.status} not in ('assigned', 'picked_up', 'delivered') or ${t.driverId} is not null`),
    index('deliveries_search_idx').on(t.status, t.zoneCode),
    // Un livreur ne mène qu'une course à la fois : la base l'impose.
    uniqueIndex('deliveries_one_active_uq').on(t.driverId).where(sql`${t.status} in ('assigned', 'picked_up')`),
  ],
);

/** Dernière position connue de chaque livreur. */
export const driverPositions = pgTable('driver_positions', {
  driverId: uuid('driver_id').primaryKey().references(() => users.id),
  latitude: doublePrecision('latitude').notNull(),
  longitude: doublePrecision('longitude').notNull(),
  heading: doublePrecision('heading'),
  speedKmh: doublePrecision('speed_kmh'),
  accuracyM: doublePrecision('accuracy_m'),
  recordedAt: ts('recorded_at').notNull().defaultNow(),
});

/** Trajet suivi pendant une livraison, pour l'afficher sur la carte. */
export const deliveryTrack = pgTable(
  'delivery_track',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    deliveryId: uuid('delivery_id').notNull().references(() => deliveries.id, { onDelete: 'cascade' }),
    latitude: doublePrecision('latitude').notNull(),
    longitude: doublePrecision('longitude').notNull(),
    recordedAt: ts('recorded_at').notNull().defaultNow(),
  },
  (t) => [index('track_delivery_idx').on(t.deliveryId, t.recordedAt)],
);

/* ---------- Versements, litiges, confiance, notifications push (phase 6) ---------- */
export const PAYOUT_STATUSES = ['requested', 'sending', 'sent', 'failed', 'rejected', 'cancelled', 'paid_manually'] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

/** Demande de versement du solde d'une boutique ou d'un livreur vers son compte Mobile Money. */
export const payouts = pgTable(
  'payouts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    number: text('number').notNull().unique(),
    beneficiaryType: text('beneficiary_type').notNull(),
    shopId: uuid('shop_id').references(() => shops.id),
    driverId: uuid('driver_id').references(() => users.id),
    /** Retrait d'un remboursement par un client, vers son propre numéro */
    clientId: uuid('client_id').references(() => users.id),
    requestedBy: uuid('requested_by').notNull().references(() => users.id),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    method: text('method').notNull(),
    phone: text('phone').notNull(),
    recipientName: text('recipient_name').notNull(),
    status: text('status').notNull().default('requested'),
    provider: text('provider'),
    providerEnvironment: text('provider_environment'),
    providerPayoutId: text('provider_payout_id'),
    providerStatus: text('provider_status'),
    manualReference: text('manual_reference'),
    reason: text('reason'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: ts('decided_at'),
    completedAt: ts('completed_at'),
    lastSyncedAt: ts('last_synced_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('payouts_status_chk', inList(t.status, [...PAYOUT_STATUSES])),
    check(
      'payouts_beneficiary_chk',
      sql`(${t.beneficiaryType} = 'shop' and ${t.shopId} is not null and ${t.driverId} is null and ${t.clientId} is null) or (${t.beneficiaryType} = 'driver' and ${t.driverId} is not null and ${t.shopId} is null and ${t.clientId} is null) or (${t.beneficiaryType} = 'client' and ${t.clientId} is not null and ${t.shopId} is null and ${t.driverId} is null)`,
    ),
    check('payouts_amount_chk', sql`${t.amount} > 0`),
    check('payouts_method_chk', inList(t.method, [...PAYOUT_METHODS])),
    uniqueIndex('payouts_provider_uq').on(t.provider, t.providerPayoutId),
    // Une seule demande ouverte à la fois par bénéficiaire.
    uniqueIndex('payouts_open_shop_uq').on(t.shopId).where(sql`${t.status} in ('requested', 'sending')`),
    uniqueIndex('payouts_open_driver_uq').on(t.driverId).where(sql`${t.status} in ('requested', 'sending')`),
    uniqueIndex('payouts_open_client_uq').on(t.clientId).where(sql`${t.status} in ('requested', 'sending')`),
    index('payouts_status_idx').on(t.status, t.createdAt),
  ],
);

export const CLAIM_REASONS = ['not_received', 'damaged', 'wrong_item', 'missing_item', 'other'] as const;
export const CLAIM_STATUSES = ['open', 'answered', 'refunded', 'rejected', 'withdrawn'] as const;

/** Réclamation d'un client sur une commande terminée ; tranchée par l'équipe KÓNÉCT. */
export const claims = pgTable(
  'claims',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    number: text('number').notNull().unique(),
    orderId: uuid('order_id').notNull().unique().references(() => orders.id),
    clientId: uuid('client_id').notNull().references(() => users.id),
    shopId: uuid('shop_id').notNull().references(() => shops.id),
    driverId: uuid('driver_id').references(() => users.id),
    reason: text('reason').notNull(),
    description: text('description').notNull(),
    requestedAmount: bigint('requested_amount', { mode: 'number' }).notNull(),
    photoFileId: uuid('photo_file_id').references(() => files.id),
    status: text('status').notNull().default('open'),
    shopResponse: text('shop_response'),
    shopRespondedAt: ts('shop_responded_at'),
    refundAmount: bigint('refund_amount', { mode: 'number' }),
    chargedTo: text('charged_to'),
    decisionNote: text('decision_note'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: ts('decided_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('claims_reason_chk', inList(t.reason, [...CLAIM_REASONS])),
    check('claims_status_chk', inList(t.status, [...CLAIM_STATUSES])),
    check('claims_amount_chk', sql`${t.requestedAmount} > 0 and (${t.refundAmount} is null or ${t.refundAmount} > 0)`),
    check('claims_charged_chk', sql`${t.chargedTo} is null or ${t.chargedTo} in ('shop', 'platform')`),
    index('claims_status_idx').on(t.status, t.createdAt),
    index('claims_shop_idx').on(t.shopId, t.status),
  ],
);

/** Avis du client après une commande : une note pour la boutique, une pour le livreur. */
export const reviews = pgTable(
  'reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id').notNull().references(() => orders.id),
    authorId: uuid('author_id').notNull().references(() => users.id),
    targetType: text('target_type').notNull(),
    shopId: uuid('shop_id').references(() => shops.id),
    driverId: uuid('driver_id').references(() => users.id),
    rating: integer('rating').notNull(),
    comment: text('comment').notNull().default(''),
    hidden: boolean('hidden').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    check('reviews_rating_chk', sql`${t.rating} between 1 and 5`),
    check('reviews_target_chk', sql`(${t.targetType} = 'shop' and ${t.shopId} is not null and ${t.driverId} is null) or (${t.targetType} = 'driver' and ${t.driverId} is not null and ${t.shopId} is null)`),
    uniqueIndex('reviews_order_target_uq').on(t.orderId, t.targetType),
    index('reviews_shop_idx').on(t.shopId, t.createdAt),
    index('reviews_driver_idx').on(t.driverId, t.createdAt),
  ],
);

/** Téléphones abonnés aux notifications (Web Push). */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull().unique(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    userAgent: text('user_agent'),
    failures: integer('failures').notNull().default(0),
    createdAt: createdAt(),
    lastUsedAt: ts('last_used_at'),
  },
  (t) => [index('push_user_idx').on(t.userId)],
);

/* ---------- Factures ---------- */
export const TAX_GROUPS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
export const EMCF_PAYMENT_TYPES = ['ESPECES', 'VIREMENT', 'CARTEBANCAIRE', 'MOBILEMONEY', 'CHEQUES', 'CREDIT', 'AUTRE'] as const;

/** Réglages de facturation d'une boutique : IFU et jeton e-MECeF (chiffré) pour la facture normalisée DGI. */
export const shopInvoicing = pgTable(
  'shop_invoicing',
  {
    shopId: uuid('shop_id').primaryKey().references(() => shops.id, { onDelete: 'cascade' }),
    ifu: text('ifu'),
    rccm: text('rccm'),
    /** Jeton API e-MECeF fourni par la DGI, chiffré (AES-GCM) */
    emcfToken: jsonb('emcf_token').$type<{ v: 1; iv: string; tag: string; data: string }>(),
    emcfEnvironment: text('emcf_environment').notNull().default('test'),
    emcfEnabled: boolean('emcf_enabled').notNull().default(false),
    emcfNim: text('emcf_nim'),
    emcfTokenValidUntil: ts('emcf_token_valid_until'),
    defaultTaxGroup: text('default_tax_group').notNull().default('B'),
    paymentType: text('payment_type').notNull().default('MOBILEMONEY'),
    verifiedAt: ts('verified_at'),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('shop_invoicing_env_chk', inList(t.emcfEnvironment, ['test', 'production'])),
    check('shop_invoicing_group_chk', inList(t.defaultTaxGroup, TAX_GROUPS)),
    check('shop_invoicing_payment_chk', inList(t.paymentType, EMCF_PAYMENT_TYPES)),
    check('shop_invoicing_ifu_chk', sql`${t.ifu} is null or ${t.ifu} ~ '^[0-9]{13}$'`),
  ],
);

export const INVOICE_STATUSES = ['pending', 'issuing', 'issued', 'failed', 'needs_review'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

/**
 * Facture d'une commande remise au client (FV) ou facture d'avoir après un remboursement (FA).
 * kind = emecef : facture normalisée certifiée par la DGI ; kind = konect : facture établie par KÓNÉCT, non normalisée.
 */
export const invoices = pgTable(
  'invoices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    number: text('number').unique(),
    kind: text('kind').notNull(),
    type: text('type').notNull().default('FV'),
    orderId: uuid('order_id').notNull().references(() => orders.id),
    shopId: uuid('shop_id').notNull().references(() => shops.id),
    clientId: uuid('client_id').notNull().references(() => users.id),
    claimId: uuid('claim_id').references(() => claims.id),
    originalInvoiceId: uuid('original_invoice_id').references((): AnyPgColumn => invoices.id),
    status: text('status').notNull().default('pending'),
    environment: text('environment'),
    items: jsonb('items').$type<{ name: string; quantity: number; unitPrice: number; total: number; taxGroup: string | null }[]>().notNull(),
    total: bigint('total', { mode: 'number' }).notNull(),
    seller: jsonb('seller').$type<Record<string, unknown>>().notNull(),
    buyer: jsonb('buyer').$type<Record<string, unknown>>().notNull(),
    paymentType: text('payment_type'),
    emcfUid: text('emcf_uid'),
    emcfTotals: jsonb('emcf_totals').$type<Record<string, unknown>>(),
    security: jsonb('security').$type<{ codeMECeFDGI: string; qrCode: string; nim: string; counters: string; dateTime: string }>(),
    error: text('error'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: ts('next_attempt_at').notNull().defaultNow(),
    lockedAt: ts('locked_at'),
    shareToken: text('share_token').notNull().unique(),
    issuedAt: ts('issued_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('invoices_kind_chk', inList(t.kind, ['emecef', 'konect'])),
    check('invoices_type_chk', inList(t.type, ['FV', 'FA'])),
    check('invoices_status_chk', inList(t.status, [...INVOICE_STATUSES])),
    check('invoices_total_chk', sql`${t.total} > 0`),
    // Une seule facture de vente par commande, une seule facture d'avoir par réclamation.
    uniqueIndex('invoices_sale_uq').on(t.orderId).where(sql`${t.type} = 'FV'`),
    uniqueIndex('invoices_credit_uq').on(t.claimId).where(sql`${t.type} = 'FA'`),
    index('invoices_queue_idx').on(t.status, t.nextAttemptAt),
    index('invoices_shop_idx').on(t.shopId, t.createdAt),
  ],
);

/* ---------- Sécurité de l'équipe ---------- */

/** Double vérification (code à 6 chiffres d'une application d'authentification) des membres de l'équipe. */
export const staffMfa = pgTable('staff_mfa', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  secret: jsonb('secret').$type<{ v: 1; iv: string; tag: string; data: string }>().notNull(),
  enabledAt: ts('enabled_at'),
  /** Dernier pas de 30 s accepté : un même code ne sert qu'une fois */
  lastStep: bigint('last_step', { mode: 'number' }).notNull().default(0),
  createdAt: createdAt(),
});

/** Session (famille de jetons) dont la double vérification a été faite. */
export const sessionMfa = pgTable(
  'session_mfa',
  {
    familyId: uuid('family_id').primaryKey(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    verifiedAt: ts('verified_at').notNull().defaultNow(),
    expiresAt: ts('expires_at').notNull(),
  },
  (t) => [index('session_mfa_user_idx').on(t.userId)],
);
