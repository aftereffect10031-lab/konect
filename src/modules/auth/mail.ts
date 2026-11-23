import { Inject, Injectable, Logger } from '@nestjs/common';
import { ENV, Env } from '../../config/env';
import { AppError } from '../../common/errors';
import { isSealed, maskSecret, Sealed, SettingsService } from '../../common/settings.service';

/**
 * Envoi des e-mails de KÓNÉCT (codes de connexion, invitations d'équipe).
 * Le numéro de téléphone reste l'identifiant du compte (Mobile Money, livraisons) ; le code arrive par e-mail.
 */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export abstract class MailProvider {
  abstract readonly name: 'console' | 'brevo';
  abstract send(message: MailMessage): Promise<void>;
}

/**
 * Fournisseur de développement : n'envoie rien, garde les messages en mémoire et les écrit dans le journal.
 * En production, il ne sert qu'au premier administrateur, tant qu'aucun service d'e-mail n'est réglé (voir MailService).
 */
export class ConsoleMailProvider extends MailProvider {
  readonly name = 'console';
  static readonly outbox: (MailMessage & { at: Date })[] = [];
  private readonly logger = new Logger('E-mail');

  async send(message: MailMessage): Promise<void> {
    ConsoleMailProvider.outbox.push({ ...message, at: new Date() });
    if (ConsoleMailProvider.outbox.length > 500) ConsoleMailProvider.outbox.splice(0, 100);
    this.logger.warn(`E-mail non envoyé (fournisseur de développement) à ${message.to} : ${message.subject}`);
  }
}

export interface BrevoConfig {
  apiKey: string;
  from: string;
  fromName: string;
}

export const BREVO_API_BASE = 'https://api.brevo.com/v3';

/** Brevo, API d'e-mails transactionnels (POST /v3/smtp/email, clé dans l'en-tête api-key). Passe par https : fonctionne aussi sur Render. */
export class BrevoMailProvider extends MailProvider {
  readonly name = 'brevo';
  private readonly logger = new Logger('E-mail');

  constructor(
    private readonly config: BrevoConfig,
    private readonly apiBase = BREVO_API_BASE,
  ) {
    super();
  }

  async send(message: MailMessage): Promise<void> {
    let res: Response;
    try {
      res = await fetch(`${this.apiBase.replace(/\/$/, '')}/smtp/email`, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json', 'api-key': this.config.apiKey },
        body: JSON.stringify({
          sender: { name: this.config.fromName, email: this.config.from },
          to: [{ email: message.to }],
          subject: message.subject,
          textContent: message.text,
          ...(message.html && { htmlContent: message.html }),
        }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      this.logger.error('Brevo injoignable');
      throw new AppError(502, 'EMAIL_SEND_FAILED', 'L’envoi de l’e-mail a échoué. Réessayez dans un instant.', { providerStatus: 0 });
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { code?: string };
      // Le message de Brevo peut citer l'adresse : on ne garde que le statut et le code.
      this.logger.error(`Échec Brevo : statut ${res.status}, code ${body.code ?? '?'}`);
      throw new AppError(502, 'EMAIL_SEND_FAILED', 'L’envoi de l’e-mail a échoué. Réessayez dans un instant.', { providerStatus: res.status, providerCode: body.code ?? null });
    }
    const ok = (await res.json().catch(() => ({}))) as { messageId?: string };
    this.logger.log(`E-mail accepté par Brevo (${ok.messageId ?? '?'}) pour ${message.to.replace(/^(.).*@/, '$1•••@')}`);
  }
}

/** Réglage enregistré depuis la console. */
export interface MailSettings {
  provider: 'console' | 'brevo';
  brevo?: { apiKey: Sealed };
  from?: string | null;
  fromName?: string | null;
}

export const MAIL_SETTINGS_KEY = 'mail';
export const BREVO_KEY_FIELD = 'mail.brevo.apiKey';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Adresse en minuscules, ou null si elle n'a pas la forme d'une adresse e-mail. */
export function normalizeEmail(raw: string | null | undefined): string | null {
  const e = String(raw ?? '')
    .trim()
    .toLowerCase();
  return e.length <= 254 && EMAIL.test(e) ? e : null;
}

/** a•••@gmail.com : assez pour se reconnaître, pas assez pour être lu par-dessus l'épaule. */
export function maskEmail(email: string): string {
  const [user, domain] = email.split('@');
  return `${user.slice(0, 1)}•••@${domain}`;
}

/** Choisit le fournisseur à chaque envoi : le réglage de la console s'il existe, sinon les variables d'environnement. */
@Injectable()
export class MailService {
  private readonly consoleProvider = new ConsoleMailProvider();
  private readonly logger = new Logger('E-mail');

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly settings: SettingsService,
  ) {}

  async resolve(): Promise<{ source: 'console_settings' | 'environment'; provider: MailProvider; brevo?: BrevoConfig }> {
    const fromName = this.env.EMAIL_FROM_NAME;
    const saved = await this.settings.get<MailSettings>(MAIL_SETTINGS_KEY);
    if (saved) {
      if (saved.provider === 'brevo' && saved.brevo && isSealed(saved.brevo.apiKey) && saved.from) {
        const cfg: BrevoConfig = { apiKey: this.settings.open(saved.brevo.apiKey, BREVO_KEY_FIELD), from: saved.from, fromName: saved.fromName || fromName };
        return { source: 'console_settings', provider: new BrevoMailProvider(cfg, this.env.BREVO_API_BASE), brevo: cfg };
      }
      return { source: 'console_settings', provider: this.consoleProvider };
    }
    if (this.env.EMAIL_PROVIDER === 'brevo') {
      const cfg: BrevoConfig = { apiKey: this.env.BREVO_API_KEY!, from: this.env.EMAIL_FROM!, fromName };
      return { source: 'environment', provider: new BrevoMailProvider(cfg, this.env.BREVO_API_BASE), brevo: cfg };
    }
    return { source: 'environment', provider: this.consoleProvider };
  }

  async send(message: MailMessage): Promise<void> {
    const { provider } = await this.resolve();
    if (provider.name === 'console' && this.env.NODE_ENV === 'production') {
      // Mise en place : tant qu'aucun service d'e-mail n'est réglé, seul le premier administrateur peut se connecter,
      // avec le code écrit dans le journal du serveur (visible du seul titulaire du compte d'hébergement).
      const admin = normalizeEmail(this.env.FIRST_ADMIN_EMAIL);
      if (admin && admin === normalizeEmail(message.to)) {
        this.logger.warn(
          `E-mail non configuré : message pour le premier administrateur (${message.to}) : ${message.text.split('\n').find((l) => /\d{6}/.test(l)) ?? message.subject} Réglez l'envoi des e-mails dans la console (Réglages > E-mails).`,
        );
        return;
      }
      throw new AppError(503, 'EMAIL_NOT_CONFIGURED', 'L’envoi des e-mails n’est pas encore configuré. Réessayez plus tard.');
    }
    await provider.send(message);
  }

  /** Vue sans secret, pour la console. */
  async describe() {
    const { source, provider, brevo } = await this.resolve();
    return {
      source,
      provider: provider.name,
      sendsRealEmail: provider.name !== 'console',
      from: brevo?.from ?? null,
      fromName: brevo?.fromName ?? this.env.EMAIL_FROM_NAME,
      brevo: brevo ? { apiKey: maskSecret(brevo.apiKey) } : null,
    };
  }
}

/** Le message du code de connexion : le code dans l'objet, pour le lire sans ouvrir l'e-mail. */
export function loginCodeMail(to: string, code: string, minutes: number): MailMessage {
  return {
    to,
    subject: `Votre code KÓNÉCT : ${code}`,
    text: [
      'Bonjour,',
      '',
      `Votre code de connexion KÓNÉCT est ${code}. Il expire dans ${minutes} minutes.`,
      'Ne le communiquez à personne : l’équipe KÓNÉCT ne vous le demandera jamais.',
      '',
      'Si vous n’avez pas demandé ce code, ignorez ce message.',
    ].join('\n'),
    html: `<div style="font-family:Arial,sans-serif;color:#231619;max-width:480px;margin:auto;padding:24px">
<p style="font-size:18px;font-weight:bold;color:#6b1a2c;margin:0 0 16px">KÓNÉCT</p>
<p>Votre code de connexion :</p>
<p style="font-size:34px;font-weight:bold;letter-spacing:8px;margin:12px 0;color:#3d0b17">${code}</p>
<p>Il expire dans ${minutes} minutes. Ne le communiquez à personne : l’équipe KÓNÉCT ne vous le demandera jamais.</p>
<p style="color:#6c5a5e;font-size:13px">Si vous n’avez pas demandé ce code, ignorez ce message.</p></div>`,
  };
}
