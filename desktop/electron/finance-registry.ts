import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { assess, validateBook, type Decision, type RuleBook, type VerifiedCase, type Source } from './finance-checks';

type Permission = 'submit' | 'approve' | 'audit' | 'verify';
// Must come from the authenticated host per request. No permission or identity is read from a receipt or rule book.
export type FinancePrincipal = { tenant: string; user: string; permissions: ReadonlySet<Permission> };
// Server-owned lookups, independent of the submitted proposal, OCR output and UI.
export interface FinanceEvidence {
  // undefined denies access. null means an accessible revision whose facts cannot be reliably resolved.
  readCase(who: FinancePrincipal, receipt: string, revision: string): VerifiedCase | null | undefined;
  // The controlled archive confirms the approved snapshot, metadata, digest and exact clause.
  confirms(tenant: string, source: Readonly<Source>, clause: string): boolean;
}
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const timestamp = () => new Date().toISOString();
type Edition = { id: string; version: string; hash: string; payload: string; author: string; base: string | null; status: string };
export type Verification = Decision & {
  id: string;
  verifiedAt: string;
  engine: 1;
  caseRevision: string;
  inputHash: string;
  edition: { version: string; hash: string } | null;
};

// Private database only. Neither a public knowledge pack nor the user's desktop database grants rule authority.
export class FinanceRegistry {
  constructor(
    private readonly db: DatabaseSync,
    private readonly principal: () => FinancePrincipal,
    private readonly evidence: FinanceEvidence,
  ) {
    db.exec(`
    CREATE TABLE IF NOT EXISTS finance_editions (
      tenant TEXT NOT NULL, id TEXT NOT NULL, version TEXT NOT NULL, hash TEXT NOT NULL, payload TEXT NOT NULL,
      author TEXT NOT NULL, base TEXT, status TEXT NOT NULL,
      PRIMARY KEY(tenant,id), UNIQUE(tenant,version)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS finance_active ON finance_editions(tenant) WHERE status='active';
    CREATE TABLE IF NOT EXISTS finance_changes(
      seq INTEGER PRIMARY KEY, tenant TEXT NOT NULL, actor TEXT NOT NULL, at TEXT NOT NULL, action TEXT NOT NULL,
      edition TEXT NOT NULL, hash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS finance_verifications (
      tenant TEXT NOT NULL, owner TEXT NOT NULL, receipt TEXT NOT NULL, id TEXT NOT NULL, result TEXT NOT NULL,
      PRIMARY KEY(tenant,owner,receipt,id)
    );`);
  }
  private actor(permission: Permission) {
    const who = this.principal();
    if (!who?.user?.trim() || !who.tenant?.trim() || !who.permissions.has(permission)) throw Error('FINANCE_ACCESS_DENIED');
    return who;
  }
  private write<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  private active(tenant: string) {
    return this.db.prepare("SELECT * FROM finance_editions WHERE tenant=? AND status='active'").get(tenant) as Edition | undefined;
  }
  private confirmed(tenant: string, book: RuleBook) {
    return book.profiles.every(p => p.rules.every(r => this.evidence.confirms(tenant, book.sources[r.source], r.clause) === true));
  }
  private record(who: FinancePrincipal, id: string, hash: string, action: string) {
    this.db
      .prepare('INSERT INTO finance_changes(tenant,actor,at,action,edition,hash) VALUES(?,?,?,?,?,?)')
      .run(who.tenant, who.user, timestamp(), action, id, hash);
  }
  propose(book: RuleBook) {
    const who = this.actor('submit');
    const payload = JSON.stringify(book);
    const copy: RuleBook = JSON.parse(payload);
    validateBook(copy);
    const hash = digest(payload),
      id = randomUUID();
    return this.write(() => {
      const base = this.active(who.tenant)?.id ?? null;
      this.db
        .prepare("INSERT INTO finance_editions(tenant,id,version,hash,payload,author,base,status) VALUES(?,?,?,?,?,?,?,'pending')")
        .run(who.tenant, id, copy.version, hash, payload, who.user, base);
      this.record(who, id, hash, 'submitted');
      return { id, hash };
    });
  }
  private pending(tenant: string, id: string) {
    const row = this.db.prepare("SELECT * FROM finance_editions WHERE tenant=? AND id=? AND status='pending'").get(tenant, id) as
      Edition | undefined;
    if (!row || digest(row.payload) !== row.hash) throw Error('INVALID_PROPOSAL');
    return row;
  }
  inspect(id: string) {
    const row = this.pending(this.actor('approve').tenant, id);
    return { book: JSON.parse(row.payload) as RuleBook, author: row.author, base: row.base, hash: row.hash };
  }
  decide(id: string, reviewedHash: string, action: 'approve' | 'reject') {
    const who = this.actor('approve');
    this.write(() => {
      const row = this.pending(who.tenant, id);
      if (row.hash !== reviewedHash || row.author === who.user || !['approve', 'reject'].includes(action)) throw Error('INVALID_APPROVAL');
      if (action === 'approve') {
        if ((this.active(who.tenant)?.id ?? null) !== row.base) throw Error('STALE_PROPOSAL');
        const book: RuleBook = JSON.parse(row.payload);
        validateBook(book);
        if (!this.confirmed(who.tenant, book)) throw Error('UNCONFIRMED_SOURCE');
        this.db.prepare("UPDATE finance_editions SET status='retired' WHERE tenant=? AND status='active'").run(who.tenant);
      }
      this.db
        .prepare('UPDATE finance_editions SET status=? WHERE tenant=? AND id=?')
        .run(action === 'approve' ? 'active' : 'rejected', who.tenant, id);
      this.record(who, id, row.hash, action === 'approve' ? 'approved' : 'rejected');
    });
  }
  withdraw(hash: string) {
    const who = this.actor('approve');
    this.write(() => {
      const current = this.active(who.tenant);
      if (!current || current.hash !== hash) throw Error('STALE_EDITION');
      this.db.prepare("UPDATE finance_editions SET status='withdrawn' WHERE tenant=? AND id=?").run(who.tenant, current.id);
      this.record(who, current.id, hash, 'withdrawn');
    });
  }
  // The owner and tenant come from the session. The service loads the evidence revision itself.
  verify(receipt: string, caseRevision: string): Verification {
    const who = this.actor('verify');
    if (!receipt.trim() || !caseRevision.trim()) throw Error('MISSING_CASE_REVISION');
    return this.write(() => {
      const input = this.evidence.readCase(who, receipt, caseRevision);
      if (input === undefined) throw Error('FINANCE_ACCESS_DENIED');
      const row = this.active(who.tenant);
      // Do not let JSON turn non-finite numbers into a confirmed absence.
      let malformed = false;
      const snapshot =
        JSON.stringify(input, (_key, value) => {
          if (typeof value === 'number' && !Number.isFinite(value)) malformed = true;
          return value;
        }) ?? 'null';
      let decision: Decision;
      if (!row) decision = { status: 'REVIEW', reason: 'no-release', findings: [] };
      else if (malformed || input === null) decision = { status: 'REVIEW', reason: 'invalid-evidence', findings: [] };
      else if (digest(row.payload) !== row.hash) decision = { status: 'REVIEW', reason: 'invalid-release', findings: [] };
      else {
        const book: RuleBook = JSON.parse(row.payload);
        decision = assess(book, JSON.parse(snapshot));
        // Missing or withdrawn source attestation invalidates even previously published findings.
        if (decision.findings.length && !this.confirmed(who.tenant, book)) {
          decision = { status: 'REVIEW', reason: 'invalid-release', findings: [] };
        }
      }
      const result: Verification = {
        ...decision,
        id: randomUUID(),
        verifiedAt: timestamp(),
        engine: 1,
        caseRevision,
        inputHash: digest(snapshot),
        edition: row ? { version: row.version, hash: row.hash } : null,
      };
      this.db
        .prepare('INSERT INTO finance_verifications(tenant,owner,receipt,id,result) VALUES(?,?,?,?,?)')
        .run(who.tenant, who.user, receipt, result.id, JSON.stringify(result));
      return result;
    });
  }
  history(receipt: string): Verification[] {
    const who = this.actor('verify');
    return this.db
      .prepare('SELECT result FROM finance_verifications WHERE tenant=? AND owner=? AND receipt=? ORDER BY rowid DESC')
      .all(who.tenant, who.user, receipt)
      .map(row => JSON.parse(String(row.result)));
  }
  audit() {
    return this.db
      .prepare('SELECT actor,at,action,edition,hash FROM finance_changes WHERE tenant=? ORDER BY seq')
      .all(this.actor('audit').tenant);
  }
}
