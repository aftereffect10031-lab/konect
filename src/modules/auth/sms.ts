import { Inject, Injectable, Logger } from '@nestjs/common';
import twilio from 'twilio';
import { ENV, Env } from '../../config/env';
import { AppError } from '../../common/errors';
import { isSealed, maskSecret, Sealed, SettingsService } from '../../common/settings.service';

/** Envoi d'un SMS. Chaque fournisseur implémente cette interface. */
export abstract class SmsProvider {
  abstract readonly name: string;
  abstract send(to: string, message: string): Promise<void>;
}

/**
 * Fournisseur de développement : n'envoie rien, garde les messages en mémoire et les écrit dans le journal.
 * Jamais utilisé en production (voir SmsService).
 */
export class ConsoleSmsProvider extends SmsProvider {
  readonly name = 'console';
  static readonly outbox: { to: string; message: string; at: Date }[] = [];
  private readonly logger = new Logger('SMS');

  async send(to: string, message: string): Promise<void> {
    ConsoleSmsProvider.outbox.push({ to, message, at: new Date() });
    if (ConsoleSmsProvider.outbox.length > 500) ConsoleSmsProvider.outbox.splice(0, 100);
    this.logger.warn(`SMS non envoyé (fournisseur de développement) vers ${to} : ${message}`);
  }
}

export interface TwilioConfig {
  accountSid: string;
  authToken: string;
  from?: string | null;
  messagingServiceSid?: string | null;
}

/** Ce que le fournisseur Twilio attend du client du SDK officiel ; remplaçable dans les tests. */
export interface TwilioMessagesClient {
  messages: { create(params: { to: string; body: string; from?: string; messagingServiceSid?: string }): Promise<{ sid: string }> };
}
export type TwilioClientFactory = (accountSid: string, authToken: string) => TwilioMessagesClient;

/**
 * Twilio, API Messages, par le SDK officiel.
 * Au Bénin, le réseau MTN n'accepte pas d'expéditeur numérique international : utilisez un nom d'expéditeur
 * enregistré ou un service de messagerie qui en contient un (voir README).
 */
export class TwilioSmsProvider extends SmsProvider {
  readonly name = 'twilio';
  /** Point d'injection pour les tests : aucun appel réseau n'est fait quand il est remplacé. */
  static clientFactory: TwilioClientFactory = (sid, token) => twilio(sid, token, { timeout: 15_000 }) as unknown as TwilioMessagesClient;
  private readonly logger = new Logger('SMS');

  constructor(private readonly config: TwilioConfig) {
    super();
  }

  async send(to: string, message: string): Promise<void> {
    const client = TwilioSmsProvider.clientFactory(this.config.accountSid, this.config.authToken);
    try {
      const params = this.config.messagingServiceSid
        ? { to, body: message, messagingServiceSid: this.config.messagingServiceSid }
        : { to, body: message, from: this.config.from ?? undefined };
      const res = await client.messages.create(params);
      this.logger.log(`SMS Twilio accepté (${res.sid}) vers ${to.slice(0, 7)}…`);
    } catch (err) {
      const e = err as { status?: number; code?: number; message?: string };
      // Le message de Twilio peut contenir le numéro : on ne garde que les codes.
      this.logger.error(`Échec Twilio : statut ${e.status ?? '?'}, code ${e.code ?? '?'}`);
      throw new AppError(502, 'SMS_SEND_FAILED', 'L’envoi du SMS a échoué. Réessayez dans un instant.', { providerCode: e.code ?? null });
    }
  }
}

/** Réglage SMS enregistré depuis la console. */
export interface SmsSettings {
  provider: 'console' | 'twilio';
  twilio?: { accountSid: string; authToken: Sealed; from: string | null; messagingServiceSid: string | null };
}

export const SMS_SETTINGS_KEY = 'sms';
export const TWILIO_TOKEN_FIELD = 'sms.twilio.authToken';

/**
 * Choisit le fournisseur à chaque envoi : le réglage de la console s'il existe, sinon les variables d'environnement.
 * En production, le fournisseur de développement n'envoie rien et la demande est refusée.
 */
@Injectable()
export class SmsService {
  private readonly consoleProvider = new ConsoleSmsProvider();

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly settings: SettingsService,
  ) {}

  async resolve(): Promise<{ source: 'console_settings' | 'environment'; provider: SmsProvider; twilio?: TwilioConfig }> {
    const saved = await this.settings.get<SmsSettings>(SMS_SETTINGS_KEY);
    if (saved) {
      if (saved.provider === 'twilio' && saved.twilio && isSealed(saved.twilio.authToken)) {
        const cfg: TwilioConfig = {
          accountSid: saved.twilio.accountSid,
          authToken: this.settings.open(saved.twilio.authToken, TWILIO_TOKEN_FIELD),
          from: saved.twilio.from,
          messagingServiceSid: saved.twilio.messagingServiceSid,
        };
        return { source: 'console_settings', provider: new TwilioSmsProvider(cfg), twilio: cfg };
      }
      return { source: 'console_settings', provider: this.consoleProvider };
    }
    if (this.env.SMS_PROVIDER === 'twilio') {
      const cfg: TwilioConfig = {
        accountSid: this.env.TWILIO_ACCOUNT_SID!,
        authToken: this.env.TWILIO_AUTH_TOKEN!,
        from: this.env.TWILIO_FROM || null,
        messagingServiceSid: this.env.TWILIO_MESSAGING_SERVICE_SID || null,
      };
      return { source: 'environment', provider: new TwilioSmsProvider(cfg), twilio: cfg };
    }
    return { source: 'environment', provider: this.consoleProvider };
  }

  async send(to: string, message: string): Promise<void> {
    const { provider } = await this.resolve();
    if (provider.name === 'console' && this.env.NODE_ENV === 'production') {
      throw new AppError(503, 'SMS_NOT_CONFIGURED', 'L’envoi de SMS n’est pas encore configuré. Réessayez plus tard.');
    }
    await provider.send(to, message);
  }

  /** Vue sans secret, pour la console. */
  async describe() {
    const { source, provider, twilio: cfg } = await this.resolve();
    return {
      source,
      provider: provider.name,
      sendsRealSms: provider.name !== 'console',
      twilio: cfg
        ? { accountSid: cfg.accountSid, authToken: maskSecret(cfg.authToken), from: cfg.from ?? null, messagingServiceSid: cfg.messagingServiceSid ?? null }
        : null,
    };
  }
}
