import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DB, Db, Exec } from '../../db/db.module';
import { ledgerAccounts, ledgerEntries, ledgerPostings } from '../../db/schema';

export type AccountKind = 'asset' | 'liability' | 'revenue' | 'expense';

export const ACCOUNTS = {
  /** Argent reçu sur le compte marchand FedaPay de KÓNÉCT */
  fedapayFunds: 'platform:fedapay:funds',
  /** Ce que KÓNÉCT doit à un client : son solde de portefeuille */
  userWallet: (userId: string) => `user:${userId}:wallet`,
};

export interface PostingLine {
  code: string;
  kind: AccountKind;
  ownerUserId?: string | null;
  /** Positif = débit, négatif = crédit */
  amount: number;
}

/**
 * Grand livre en partie double. Une opération = plusieurs lignes dont la somme est nulle ;
 * la base refuse une opération déséquilibrée et toute modification après coup.
 */
@Injectable()
export class LedgerService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async account(exec: Exec, code: string, kind: AccountKind, ownerUserId: string | null = null): Promise<string> {
    await exec.insert(ledgerAccounts).values({ code, kind, ownerUserId }).onConflictDoNothing();
    const [row] = await exec.select({ id: ledgerAccounts.id }).from(ledgerAccounts).where(eq(ledgerAccounts.code, code));
    return row.id;
  }

  /** Écrit une opération ; à appeler dans une transaction SQL. Une même (nature, référence) ne s'écrit qu'une fois. */
  async post(exec: Exec, input: { kind: string; reference: string; memo: string; createdBy?: string | null; lines: PostingLine[] }): Promise<string> {
    const total = input.lines.reduce((s, l) => s + l.amount, 0);
    if (total !== 0 || input.lines.length < 2) throw new Error(`Opération déséquilibrée (${total})`);
    const [entry] = await exec
      .insert(ledgerEntries)
      .values({ kind: input.kind, reference: input.reference, memo: input.memo, createdBy: input.createdBy ?? null })
      .returning({ id: ledgerEntries.id });
    for (const line of input.lines) {
      const accountId = await this.account(exec, line.code, line.kind, line.ownerUserId ?? null);
      await exec.insert(ledgerPostings).values({ entryId: entry.id, accountId, amount: line.amount });
    }
    return entry.id;
  }

  /** Somme des lignes d'un compte (débits moins crédits). */
  async rawBalance(code: string, exec: Exec = this.db): Promise<number> {
    const [row] = await exec
      .select({ total: sql<string>`coalesce(sum(${ledgerPostings.amount}), 0)` })
      .from(ledgerPostings)
      .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerPostings.accountId))
      .where(eq(ledgerAccounts.code, code));
    return Number(row.total);
  }

  /** Solde du portefeuille d'un client : un passif pour KÓNÉCT, donc l'opposé de la somme des lignes. */
  async walletBalance(userId: string, exec: Exec = this.db): Promise<number> {
    return -(await this.rawBalance(ACCOUNTS.userWallet(userId), exec));
  }

  /** Contrôle d'ensemble pour la comptabilité : le livre est équilibré et l'argent reçu couvre les portefeuilles. */
  async check() {
    const [all] = await this.db.select({ total: sql<string>`coalesce(sum(${ledgerPostings.amount}), 0)`, lines: sql<string>`count(*)` }).from(ledgerPostings);
    const [wallets] = await this.db
      .select({ total: sql<string>`coalesce(-sum(${ledgerPostings.amount}), 0)` })
      .from(ledgerPostings)
      .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerPostings.accountId))
      .where(sql`${ledgerAccounts.code} like 'user:%:wallet'`);
    const funds = await this.rawBalance(ACCOUNTS.fedapayFunds);
    // Ce que KÓNÉCT doit encore : soldes des boutiques et des livreurs, versements en cours, commandes non réglées.
    const owed = async (pattern: string) => {
      const [r] = await this.db
        .select({ total: sql<string>`coalesce(-sum(${ledgerPostings.amount}), 0)` })
        .from(ledgerPostings)
        .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerPostings.accountId))
        .where(sql`${ledgerAccounts.code} like ${pattern}`);
      return Number(r.total);
    };
    const [shopsOwed, driversOwed, payoutsPending, escrow] = await Promise.all([owed('shop:%:balance'), owed('driver:%:balance'), owed('payout:%:pending'), owed('order:%:escrow')]);
    const providerFees = await this.rawBalance('platform:fedapay:fees');
    return {
      balanced: Number(all.total) === 0,
      postings: Number(all.lines),
      fedapayFunds: funds,
      walletsTotal: Number(wallets.total),
      fundsCoverWallets: funds >= Number(wallets.total),
      shopsOwed,
      driversOwed,
      payoutsPending,
      escrow,
      providerFees,
    };
  }
}
