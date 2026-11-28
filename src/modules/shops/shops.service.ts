import { Inject, Injectable, Logger } from '@nestjs/common';
import { ENV, Env } from '../../config/env';
import { MailService, normalizeEmail } from '../auth/mail';
import { and, asc, count, eq, like, or } from 'drizzle-orm';
import { DB, Db } from '../../db/db.module';
import { shopMembers, shops, users, zones } from '../../db/schema';
import { AuditService, NotificationsService } from '../../common/audit.service';
import { Errors } from '../../common/errors';
import { checkedLocation } from '../../common/location.dto';
import { formatBeninPhone, normalizeBeninPhone } from '../../common/phone';
import { slugify } from '../../common/util';
import { VerificationService } from '../../common/verification.service';
import { CreateShopDto, InviteMemberDto, UpdateMemberDto, UpdateShopDto } from './shops.dto';
import { ShopAccessService, ShopRow } from './shop-access.service';

const MAX_OWNED_SHOPS = 5;

@Injectable()
export class ShopsService {
  private readonly logger = new Logger('Shops');
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly access: ShopAccessService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly verification: VerificationService,
    @Inject(ENV) private readonly env: Env,
    private readonly mail: MailService,
  ) {}

  private phoneOrFail(raw: string) {
    const phone = normalizeBeninPhone(raw);
    if (!phone) throw Errors.badRequest('PHONE_INVALID', 'Numéro invalide : 10 chiffres commençant par 01.');
    return phone;
  }

  private async activeZoneOrFail(code: string) {
    const [zone] = await this.db.select({ active: zones.active }).from(zones).where(eq(zones.code, code));
    if (!zone?.active) throw Errors.badRequest('ZONE_NOT_SERVED', 'Cette zone n’est pas desservie pour le moment.');
  }

  private async uniqueSlug(name: string): Promise<string> {
    const base = slugify(name);
    const taken = new Set(
      (await this.db.select({ slug: shops.slug }).from(shops).where(or(eq(shops.slug, base), like(shops.slug, `${base}-%`)))).map((r) => r.slug),
    );
    if (!taken.has(base)) return base;
    for (let i = 2; i < 1000; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
    return `${base}-${Date.now().toString(36)}`;
  }

  async create(userId: string, userPhone: string, dto: CreateShopDto, ip: string | null) {
    await this.activeZoneOrFail(dto.zoneCode);
    const phone = this.phoneOrFail(dto.phone);
    const location = checkedLocation(dto.location);
    const [{ n }] = await this.db
      .select({ n: count() })
      .from(shopMembers)
      .where(and(eq(shopMembers.userId, userId), eq(shopMembers.role, 'owner'), eq(shopMembers.status, 'active')));
    if (n >= MAX_OWNED_SHOPS) throw Errors.conflict('SHOP_LIMIT', `Un compte peut posséder ${MAX_OWNED_SHOPS} boutiques au plus.`);

    const slug = await this.uniqueSlug(dto.name);
    const shop = await this.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(shops)
        .values({
          slug,
          name: dto.name.trim(),
          activity: dto.activity.trim(),
          zoneCode: dto.zoneCode,
          phone,
          description: dto.description?.trim() ?? '',
          hours: dto.hours?.trim() ?? '',
          createdBy: userId,
          addressDetails: dto.addressDetails?.trim() ?? '',
          socials: this.cleanSocials(dto.socials),
          pickupEnabled: dto.pickupEnabled ?? true,
          ...location,
        })
        .returning();
      await tx.insert(shopMembers).values({ shopId: created.id, userId, phone: userPhone, role: 'owner', status: 'active', invitedBy: userId });
      await this.audit.log({ actorId: userId, action: 'shop.created', targetType: 'shop', targetId: created.id, ip, metadata: { slug } }, tx);
      return created;
    });
    return this.detail(shop, 'owner');
  }

  async mine(userId: string) {
    const rows = await this.db
      .select({ shop: shops, role: shopMembers.role })
      .from(shopMembers)
      .innerJoin(shops, eq(shops.id, shopMembers.shopId))
      .where(and(eq(shopMembers.userId, userId), eq(shopMembers.status, 'active')))
      .orderBy(asc(shops.name));
    return rows.map((r) => ({ ...this.publicFields(r.shop), myRole: r.role }));
  }

  async get(shopId: string, userId: string) {
    const { shop, role } = await this.access.require(shopId, userId, 'shop.read');
    return this.detail(shop, role);
  }

  async update(shopId: string, userId: string, dto: UpdateShopDto, ip: string | null) {
    const { role } = await this.access.require(shopId, userId, 'shop.update');
    if (dto.zoneCode) await this.activeZoneOrFail(dto.zoneCode);
    const phone = dto.phone ? this.phoneOrFail(dto.phone) : undefined;
    const location = checkedLocation(dto.location);
    const changes = {
      ...location,
      ...(dto.name !== undefined && { name: dto.name.trim() }),
      ...(dto.activity !== undefined && { activity: dto.activity.trim() }),
      ...(dto.zoneCode !== undefined && { zoneCode: dto.zoneCode }),
      ...(phone !== undefined && { phone }),
      ...(dto.description !== undefined && { description: dto.description.trim() }),
      ...(dto.hours !== undefined && { hours: dto.hours.trim() }),
      ...(dto.marketplaceEnabled !== undefined && { marketplaceEnabled: dto.marketplaceEnabled }),
      ...(dto.addressDetails !== undefined && { addressDetails: dto.addressDetails.trim() }),
      ...(dto.socials !== undefined && { socials: this.cleanSocials(dto.socials) }),
      ...(dto.pickupEnabled !== undefined && { pickupEnabled: dto.pickupEnabled }),
    };
    const [shop] = await this.db.transaction(async (tx) => {
      const out = await tx
        .update(shops)
        .set({ ...changes, updatedAt: new Date() })
        .where(eq(shops.id, shopId))
        .returning();
      await this.audit.log({ actorId: userId, action: 'shop.updated', targetType: 'shop', targetId: shopId, ip, metadata: { fields: Object.keys(changes) } }, tx);
      return out;
    });
    return this.detail(shop, role);
  }

  /** Garde les liens http(s) et un numéro WhatsApp béninois valide ; ignore le reste. */
  private cleanSocials(input?: Partial<Record<'facebook' | 'instagram' | 'tiktok' | 'whatsapp' | 'website', string>>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const key of ['facebook', 'instagram', 'tiktok', 'website'] as const) {
      const v = input?.[key]?.trim();
      if (!v) continue;
      if (!/^https?:\/\/[^\s]+$/i.test(v)) throw Errors.badRequest('SOCIAL_LINK_INVALID', `Lien ${key} invalide : il doit commencer par https://`);
      out[key] = v;
    }
    if (input?.whatsapp?.trim()) {
      const wa = normalizeBeninPhone(input.whatsapp);
      if (!wa) throw Errors.badRequest('PHONE_INVALID', 'Numéro WhatsApp invalide : 10 chiffres commençant par 01.');
      out.whatsapp = wa;
    }
    return out;
  }

  private publicFields(shop: ShopRow) {
    return {
      id: shop.id,
      slug: shop.slug,
      name: shop.name,
      activity: shop.activity,
      zoneCode: shop.zoneCode,
      phone: formatBeninPhone(shop.phone),
      description: shop.description,
      hours: shop.hours,
      marketplaceEnabled: shop.marketplaceEnabled,
      location: shop.latitude != null && shop.longitude != null ? { latitude: shop.latitude, longitude: shop.longitude } : null,
      addressDetails: shop.addressDetails,
      socials: shop.socials,
      pickupEnabled: shop.pickupEnabled,
      verified: Boolean(shop.verifiedAt),
      verifiedAt: shop.verifiedAt,
      status: shop.status,
      suspendedReason: shop.status === 'suspended' ? shop.suspendedReason : null,
      createdAt: shop.createdAt,
    };
  }

  private async detail(shop: ShopRow, myRole: string) {
    const verification = await this.verification.status('shop', shop.id);
    return { ...this.publicFields(shop), myRole, verification };
  }

  /* ---------- Équipe ---------- */

  async members(shopId: string, userId: string) {
    await this.access.require(shopId, userId, 'members.read');
    const rows = await this.db
      .select({
        id: shopMembers.id,
        phone: shopMembers.phone,
        role: shopMembers.role,
        status: shopMembers.status,
        userId: shopMembers.userId,
        fullName: users.fullName,
        createdAt: shopMembers.createdAt,
      })
      .from(shopMembers)
      .leftJoin(users, eq(users.id, shopMembers.userId))
      .where(and(eq(shopMembers.shopId, shopId), or(eq(shopMembers.status, 'active'), eq(shopMembers.status, 'invited'))))
      .orderBy(asc(shopMembers.createdAt));
    return rows.map((r) => ({ ...r, phone: formatBeninPhone(r.phone) }));
  }

  /**
   * Ajoute un employé. S'il a déjà un compte, il devient actif et reçoit une notification ;
   * sinon l'invitation devient active à sa première connexion avec ce numéro.
   */
  async invite(shopId: string, userId: string, dto: InviteMemberDto, ip: string | null) {
    const { shop } = await this.access.require(shopId, userId, 'members.manage');
    const phone = this.phoneOrFail(dto.phone);
    const [existingUser] = await this.db.select({ id: users.id }).from(users).where(eq(users.phone, phone));
    const member = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(shopMembers)
        .values({
          shopId,
          phone,
          role: dto.role,
          userId: existingUser?.id ?? null,
          status: existingUser ? 'active' : 'invited',
          invitedBy: userId,
        })
        .onConflictDoNothing()
        .returning();
      if (!row) throw Errors.conflict('MEMBER_EXISTS', 'Ce numéro fait déjà partie de l’équipe.');
      await this.audit.log({ actorId: userId, action: 'shop.member_added', targetType: 'shop', targetId: shopId, ip, metadata: { memberId: row.id, role: dto.role } }, tx);
      if (existingUser) {
        await this.notifications.notify(
          { userId: existingUser.id, kind: 'shop.member_added', title: `Vous rejoignez ${shop.name}`, body: `Vous avez été ajouté à l’équipe avec le rôle ${dto.role}.`, link: { shopId } },
          tx,
        );
      }
      return row;
    });
    // Numéro encore sans compte : un e-mail l'invite à s'inscrire (si l'adresse est donnée) ;
    // l'invitation s'active quand un compte indique ce numéro dans son profil.
    let emailSent = false;
    const to = normalizeEmail(dto.email);
    if (!existingUser && to) {
      const link = this.env.PUBLIC_API_URL ? `${this.env.PUBLIC_API_URL.replace(/\/$/, '')}/app/` : null;
      try {
        await this.mail.send({
          to,
          subject: `${shop.name} vous invite dans son équipe sur KÓNÉCT`,
          text: [
            'Bonjour,',
            '',
            `${shop.name} vous invite à rejoindre son équipe sur KÓNÉCT.`,
            `Créez votre compte avec cette adresse e-mail${link ? ` : ${link}` : ' dans l’application KÓNÉCT'}, puis indiquez le numéro ${formatBeninPhone(phone)} dans votre profil.`,
            'La boutique apparaîtra alors dans votre compte.',
          ].join('\n'),
        });
        emailSent = true;
      } catch (e) {
        this.logger.warn(`E-mail d’invitation non envoyé : ${(e as Error).message}`);
      }
    }
    return { ...member, phone: formatBeninPhone(member.phone), emailSent };
  }

  /**
   * Transfert de propriété à un membre actif de l'équipe : il devient propriétaire, l'ancien propriétaire devient gérant.
   * Seul le propriétaire peut le faire ; l'équipe KÓNÉCT en garde la trace.
   */
  async transferOwnership(shopId: string, userId: string, memberId: string, ip: string | null) {
    const { shop } = await this.access.require(shopId, userId, 'members.manage');
    await this.db.transaction(async (tx) => {
      const [target] = await tx
        .select({ id: shopMembers.id, userId: shopMembers.userId, role: shopMembers.role, deletedAt: users.deletedAt, userStatus: users.status })
        .from(shopMembers)
        .innerJoin(users, eq(users.id, shopMembers.userId))
        .where(and(eq(shopMembers.id, memberId), eq(shopMembers.shopId, shopId), eq(shopMembers.status, 'active')));
      if (!target) throw Errors.notFound('Membre actif de l’équipe');
      if (target.userId === userId) throw Errors.badRequest('ALREADY_OWNER', 'Vous êtes déjà propriétaire de cette boutique.');
      if (target.deletedAt || target.userStatus !== 'active') throw Errors.conflict('MEMBER_NOT_ACTIVE', 'Ce compte n’est pas actif : choisissez un autre membre.');
      await tx.update(shopMembers).set({ role: 'manager', updatedAt: new Date() }).where(and(eq(shopMembers.shopId, shopId), eq(shopMembers.userId, userId), eq(shopMembers.status, 'active')));
      await tx.update(shopMembers).set({ role: 'owner', updatedAt: new Date() }).where(eq(shopMembers.id, memberId));
      await this.audit.log({ actorId: userId, action: 'shop.ownership_transferred', targetType: 'shop', targetId: shopId, ip, metadata: { toUserId: target.userId, memberId, fromRole: target.role } }, tx);
      await this.notifications.notify(
        { userId: target.userId!, kind: 'shop.ownership', title: `Vous êtes propriétaire de ${shop.name}`, body: 'La boutique vous a été transmise. Vérifiez son compte de versement et ses réglages.', link: { shopId } },
        tx,
      );
    });
    return this.members(shopId, userId);
  }

  private async memberOrFail(shopId: string, memberId: string) {
    const [m] = await this.db
      .select()
      .from(shopMembers)
      .where(and(eq(shopMembers.id, memberId), eq(shopMembers.shopId, shopId), or(eq(shopMembers.status, 'active'), eq(shopMembers.status, 'invited'))));
    if (!m) throw Errors.notFound('Employé');
    if (m.role === 'owner') throw Errors.forbidden('Le rôle du propriétaire ne peut pas être modifié ici : utilisez « Transmettre la boutique ».');
    return m;
  }

  async updateMember(shopId: string, userId: string, memberId: string, dto: UpdateMemberDto, ip: string | null) {
    await this.access.require(shopId, userId, 'members.manage');
    const m = await this.memberOrFail(shopId, memberId);
    const [row] = await this.db.transaction(async (tx) => {
      const out = await tx.update(shopMembers).set({ role: dto.role, updatedAt: new Date() }).where(eq(shopMembers.id, memberId)).returning();
      await this.audit.log(
        { actorId: userId, action: 'shop.member_role_changed', targetType: 'shop', targetId: shopId, ip, metadata: { memberId, from: m.role, to: dto.role } },
        tx,
      );
      return out;
    });
    return { ...row, phone: formatBeninPhone(row.phone) };
  }

  async removeMember(shopId: string, userId: string, memberId: string, ip: string | null) {
    await this.access.require(shopId, userId, 'members.manage');
    const m = await this.memberOrFail(shopId, memberId);
    await this.db.transaction(async (tx) => {
      await tx.update(shopMembers).set({ status: 'revoked', updatedAt: new Date() }).where(eq(shopMembers.id, memberId));
      await this.audit.log({ actorId: userId, action: 'shop.member_removed', targetType: 'shop', targetId: shopId, ip, metadata: { memberId, role: m.role } }, tx);
    });
  }
}
