// Transport-independent decision logic for the trusted Finance service. No production rules ship with it.
export const areas = [
  'document',
  'fields',
  'buyer',
  'payee',
  'period',
  'expense',
  'limit',
  'tax-total',
  'attachments',
  'exceptions',
] as const;
export type Area = (typeof areas)[number];
export type Period = { from: string; through?: string };
export type Source = Period & { document: string; revision: string; sha256: string };
type Check =
  | { op: 'not-applicable'; reason: string }
  | { op: 'required'; field: string }
  | { op: 'allowed'; field: string; values: string[] }
  | { op: 'date'; field: string; earliest: string; latest: string }
  | { op: 'limit'; field: string; minor: number; units?: string }
  | { op: 'sum'; field: string; add: string[]; subtract: string[] }
  | { op: 'rate'; field: string; base: string; numerator: number; denominator: number; rounding: 'down' | 'up' | 'half-up' };

export type Rule = { id: string; area: Area; source: string; clause: string; issue: string; correction: string; check: Check };
export type Profile = Period & { scope: string; dateBasis: string; rules: Rule[] };
export type RuleBook = { version: string; sources: Record<string, Source>; profiles: Profile[] };

// Populated only by a trusted adapter after evidence review. Unknown or OCR-only fields are omitted.
// An explicit null means the reviewer established absence. Money and rates never use floating point.
export type VerifiedCase = {
  scope: string;
  dateBasis: string;
  date: string;
  facts: Record<string, string | number | null>;
};
export type Verdict = 'PASS' | 'FAIL' | 'REVIEW';
type Finding = {
  id: string;
  area: Area;
  reference: Source & { clause: string };
  status: Verdict | 'NA';
  issue?: string;
  correction?: string;
};
export type Decision = {
  status: Verdict;
  reason?: 'no-release' | 'invalid-evidence' | 'no-profile' | 'conflict' | 'unverified' | 'no-applicable-check' | 'invalid-release';
  findings: Finding[];
};
const nonempty = (s: unknown): s is string => typeof s === 'string' && s.trim().length > 0;
const whole = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0;
const date = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const validPeriod = (p: Period) => date(p.from) && (p.through === undefined || (date(p.through) && p.through >= p.from));
const covers = (p: Period, d: string) => p.from <= d && (!p.through || d <= p.through);
const fields = (xs: unknown): xs is string[] => Array.isArray(xs) && xs.every(nonempty) && new Set(xs).size === xs.length;
// Never silently ignore a condition from a newer schema.
const only = (value: object, allowed: string[]) => Object.keys(value).every(key => allowed.includes(key));
const options: Record<Check['op'], string[]> = {
  'not-applicable': ['reason'],
  required: ['field'],
  allowed: ['field', 'values'],
  date: ['field', 'earliest', 'latest'],
  limit: ['field', 'minor', 'units'],
  sum: ['field', 'add', 'subtract'],
  rate: ['field', 'base', 'numerator', 'denominator', 'rounding'],
};
function validCheck(c: Check) {
  if (!Object.hasOwn(options, c.op) || !only(c, ['op', ...options[c.op]])) return false;
  if (c.op === 'not-applicable') return nonempty(c.reason);
  if (!nonempty(c.field)) return false;
  switch (c.op) {
    case 'required':
      return true;
    case 'allowed':
      return fields(c.values) && c.values.length > 0;
    case 'date':
      return nonempty(c.earliest) && nonempty(c.latest) && c.earliest !== c.field && c.latest !== c.field;
    case 'limit':
      return whole(c.minor) && (c.units === undefined || (nonempty(c.units) && c.units !== c.field));
    case 'sum':
      return fields(c.add) && c.add.length > 0 && fields(c.subtract) && fields([c.field, ...c.add, ...c.subtract]);
    case 'rate':
      return (
        nonempty(c.base) &&
        c.base !== c.field &&
        whole(c.numerator) &&
        whole(c.denominator) &&
        c.denominator > 0 &&
        ['down', 'up', 'half-up'].includes(c.rounding)
      );
    default:
      return false;
  }
}

// A missing area is not an exemption. A source and a reason must cover even explicit non-applicability.
export function validateBook(book: RuleBook) {
  if (!only(book, ['version', 'profiles', 'sources']) || !book.sources || Array.isArray(book.sources)) throw Error('INVALID_BOOK');
  if (!nonempty(book.version) || !Array.isArray(book.profiles) || !book.profiles.length) throw Error('INVALID_BOOK');
  for (const p of book.profiles) {
    if (!only(p, ['scope', 'dateBasis', 'from', 'through', 'rules'])) throw Error('INVALID_PROFILE');
    const tested = new Set<string>();
    if (
      !validPeriod(p) ||
      !nonempty(p.scope) ||
      !nonempty(p.dateBasis) ||
      !Array.isArray(p.rules) ||
      !fields(p.rules.map(r => r.id)) ||
      !areas.every(area => p.rules.some(r => r.area === area))
    )
      throw Error('INCOMPLETE_PROFILE');
    for (const r of p.rules) {
      if (!only(r, ['id', 'area', 'source', 'clause', 'issue', 'correction', 'check'])) throw Error('INVALID_RULE');
      if (r.check.op !== 'not-applicable') {
        const key = JSON.stringify([r.check.op, r.check.field]);
        if (tested.has(key)) throw Error('CONFLICTING_RULES');
        tested.add(key);
      }
      const source = Object.hasOwn(book.sources, r.source) ? book.sources[r.source] : undefined;
      if (
        !source ||
        !only(source, ['document', 'revision', 'sha256', 'from', 'through']) ||
        ![r.source, source.document, source.revision, r.clause].every(nonempty) ||
        !nonempty(source.sha256) ||
        !/^[0-9a-f]{64}$/.test(source.sha256) ||
        !validPeriod(source) ||
        source.from > p.from ||
        (source.through && (!p.through || p.through > source.through))
      )
        throw Error('INVALID_REFERENCE');
      if (!areas.includes(r.area) || !validCheck(r.check) || (r.check.op !== 'not-applicable' && ![r.issue, r.correction].every(nonempty)))
        throw Error('INVALID_RULE');
      if (r.check.op === 'not-applicable' && p.rules.some(other => other !== r && other.area === r.area))
        throw Error('CONFLICTING_EXEMPTION');
    }
  }
}
function evaluate(c: Check, facts: VerifiedCase['facts']): Finding['status'] {
  const read = (k: string) => (Object.hasOwn(facts, k) ? facts[k] : undefined);
  const verdict = (ok: boolean) => (ok ? 'PASS' : 'FAIL');
  if (c.op === 'not-applicable') return 'NA';
  const v = read(c.field);
  if (v === undefined) return 'REVIEW';
  if (c.op === 'required') return v === null ? 'FAIL' : nonempty(v) || whole(v) ? 'PASS' : 'REVIEW';
  // An absent optional value is not by itself a regulatory violation.
  if (c.op === 'allowed') return nonempty(v) ? verdict(c.values.includes(v)) : 'REVIEW';
  if (c.op === 'date') {
    const first = read(c.earliest),
      last = read(c.latest);
    return date(v) && date(first) && date(last) && first <= last ? verdict(first <= v && v <= last) : 'REVIEW';
  }
  if (!whole(v)) return 'REVIEW';
  if (c.op === 'limit') {
    const units = c.units ? read(c.units) : 1;
    return whole(units) && units > 0 ? verdict(BigInt(v) <= BigInt(c.minor) * BigInt(units)) : 'REVIEW';
  }
  if (c.op === 'sum') {
    let total = 0n;
    for (const k of [...c.add, ...c.subtract]) {
      const part = read(k);
      if (!whole(part)) return 'REVIEW';
      total += c.add.includes(k) ? BigInt(part) : -BigInt(part);
    }
    return verdict(BigInt(v) === total);
  }
  const base = read(c.base);
  if (!whole(base)) return 'REVIEW';
  const product = BigInt(base) * BigInt(c.numerator),
    divisor = BigInt(c.denominator);
  const offset = c.rounding === 'half-up' ? divisor / 2n : c.rounding === 'up' ? divisor - 1n : 0n;
  return verdict((product + offset) / divisor === BigInt(v));
}

/** Internal evaluator. Only the registry resolves the approved edition. Never expose book or facts as client overrides. */
export function assess(book: RuleBook | null, input: VerifiedCase): Decision {
  const review = (reason: Decision['reason']): Decision => ({ status: 'REVIEW', reason, findings: [] });
  if (!book) return review('no-release');
  try {
    validateBook(book);
  } catch {
    return review('invalid-release');
  }
  if (
    !input ||
    !nonempty(input.scope) ||
    !date(input.date) ||
    !nonempty(input.dateBasis) ||
    !input.facts ||
    typeof input.facts !== 'object' ||
    Array.isArray(input.facts)
  )
    return review('invalid-evidence');
  const profiles = book.profiles.filter(p => p.scope === input.scope && covers(p, input.date));
  if (profiles.length > 1) return review('conflict');
  if (!profiles.length || profiles[0].dateBasis !== input.dateBasis) return review('no-profile');
  const findings = profiles[0].rules.map((r): Finding => {
    const status = evaluate(r.check, input.facts);
    return {
      id: r.id,
      area: r.area,
      status,
      reference: { ...book.sources[r.source], clause: r.clause },
      ...(status === 'FAIL' ? { issue: r.issue, correction: r.correction } : {}),
      ...(r.check.op === 'not-applicable' ? { issue: r.check.reason } : {}),
    };
  });
  if (findings.some(f => f.status === 'FAIL')) return { status: 'FAIL', findings };
  if (findings.some(f => f.status === 'REVIEW')) return { status: 'REVIEW', reason: 'unverified', findings };
  if (!findings.some(f => f.status === 'PASS')) return { status: 'REVIEW', reason: 'no-applicable-check', findings };
  return { status: 'PASS', findings };
}
