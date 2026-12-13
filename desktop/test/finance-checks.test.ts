import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FinanceResult } from '../src/finance-result';
import { areas, assess, validateBook, type Rule, type RuleBook, type VerifiedCase } from '../electron/finance-checks';
import { FinanceRegistry, type FinancePrincipal, type FinanceEvidence } from '../electron/finance-registry';

// Deliberately fictional units, document types, identifiers, dates and rates. No STeP policy is defined here.
const rules: Record<Rule['area'], Rule['check']> = {
  document: { op: 'allowed', field: 'type', values: ['toy'] },
  fields: { op: 'required', field: 'serial' },
  buyer: { op: 'allowed', field: 'recipient', values: ['synthetic'] },
  payee: { op: 'required', field: 'issuer' },
  period: { op: 'date', field: 'event', earliest: 'start', latest: 'end' },
  expense: { op: 'allowed', field: 'bucket', values: ['blue'] },
  limit: { op: 'limit', field: 'subtotal', minor: 103, units: 'qty' },
  'tax-total': { op: 'sum', field: 'total', add: ['subtotal', 'tax'], subtract: ['discount'] },
  attachments: { op: 'required', field: 'attachment' },
  exceptions: { op: 'not-applicable', reason: 'No exception in this synthetic profile' },
};
function book(version = 'demo-1'): RuleBook {
  const source = { document: 'DEMO', revision: version, sha256: 'a'.repeat(64), from: '2031-01-01', through: '2031-12-31' };
  const make = (id: string, area: Rule['area'], check: Rule['check']): Rule => ({
    id,
    area,
    check,
    source: 'fixture',
    clause: 'TEST-' + id,
    issue: 'issue ' + id,
    correction: 'fix ' + id,
  });
  const checks = areas.map(area => make(area, area, structuredClone(rules[area])));
  checks.push(make('rate', 'tax-total', { op: 'rate', field: 'tax', base: 'subtotal', numerator: 1, denominator: 4, rounding: 'half-up' }));
  return {
    version,
    sources: { fixture: source },
    profiles: [{ scope: 'sample', dateBasis: 'sampleDate', from: source.from, through: source.through, rules: checks }],
  };
}
function facts(): VerifiedCase {
  return {
    scope: 'sample',
    dateBasis: 'sampleDate',
    date: '2031-01-01',
    facts: {
      type: 'toy',
      serial: 'SYNTHETIC-PRIVATE-ID',
      recipient: 'synthetic',
      issuer: 'seller',
      event: '2031-06-03',
      start: '2031-06-03',
      end: '2031-06-04',
      bucket: 'blue',
      subtotal: 206,
      qty: 2,
      tax: 52,
      discount: 3,
      total: 255,
      attachment: 'verified',
    },
  };
}
test('approved input dates are inclusive, exact integer limits and rounding pass, and every applicable check carries evidence', () => {
  const input = facts();
  const result = assess(book(), input);
  assert.equal(result.status, 'PASS');
  assert.ok(result.findings.every(f => f.reference.clause === 'TEST-' + f.id && f.reference.revision === 'demo-1'));
  assert.equal(result.findings.find(f => f.area === 'exceptions')?.status, 'NA');
  assert.equal(assess(book(), { ...input, date: '2031-12-31' }).status, 'PASS');
  for (const day of ['2031-02-29', '2030-12-31', '2032-01-01', '']) assert.equal(assess(book(), { ...input, date: day }).status, 'REVIEW');
  assert.equal(assess(book(), { ...input, dateBasis: 'another' }).status, 'REVIEW');
  assert.equal(assess(book(), { ...input, scope: 'unmapped' }).status, 'REVIEW');
});
test('a confirmed violation needs a correction and clause even when another field is unknown. Assertions supplied by AI cannot override it', () => {
  const input = facts();
  delete input.facts.issuer;
  Object.assign(input.facts, {
    status: 'PASS',
    approved: 'yes',
    attachment: null,
    total: 257,
    subtotal: 207,
    tax: 51,
    event: '2031-06-05',
  });
  const decision = assess(book(), input);
  assert.equal(decision.status, 'FAIL');
  assert.equal(decision.findings.find(f => f.id === 'payee')?.status, 'REVIEW');
  const failed = decision.findings.filter(f => f.status === 'FAIL');
  assert.deepEqual(
    failed.map(f => f.id),
    ['period', 'limit', 'tax-total', 'attachments', 'rate'],
  );
  for (const f of failed) {
    assert.equal(f.issue, 'issue ' + f.id);
    assert.equal(f.correction, 'fix ' + f.id);
    assert.equal(f.reference.document, 'DEMO');
    assert.equal(f.reference.clause, 'TEST-' + f.id);
  }
});
test('uncertain evidence, unsupported releases, uncovered checks and conflicts do not become a pass', () => {
  const input = facts();
  assert.equal(assess(null, input).reason, 'no-release');
  const conditional = book();
  Object.assign(conditional.profiles[0].rules[0].check, { unless: 'future-condition' });
  assert.equal(assess(conditional, input).reason, 'invalid-release');
  const duplicate = book();
  duplicate.profiles[0].rules.push({
    ...duplicate.profiles[0].rules[0],
    id: 'conflict',
    check: { op: 'allowed', field: 'type', values: ['other'] },
  });
  assert.equal(assess(duplicate, input).status, 'REVIEW');
  for (const value of [null, 0.2, NaN, '206', Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(assess(book(), { ...input, facts: { ...input.facts, subtotal: value } }).status, 'REVIEW');
  }
  const unknown = facts();
  delete unknown.facts.attachment;
  assert.equal(assess(book(), unknown).status, 'REVIEW');
  const conflict = book();
  conflict.profiles.push(structuredClone(conflict.profiles[0]));
  assert.equal(assess(conflict, input).reason, 'conflict');
  const missing = book();
  missing.profiles[0].rules.shift();
  assert.throws(() => validateBook(missing), /INCOMPLETE_PROFILE/);
  for (const change of [
    (v: RuleBook) => {
      v.sources.fixture.through = '2031-03-31';
    },
    (v: RuleBook) => {
      v.profiles[0].rules[1].clause = '';
    },
    (v: RuleBook) => {
      v.profiles[0].rules[2].correction = '';
    },
    (v: RuleBook) => {
      v.profiles[0].rules[1].check = { op: 'unknown' } as never;
    },
  ]) {
    const b = book();
    change(b);
    assert.equal(assess(b, input).reason, 'invalid-release');
  }
  const excluded = book();
  excluded.profiles[0].rules = excluded.profiles[0].rules.slice(0, areas.length);
  for (const r of excluded.profiles[0].rules) r.check = { op: 'not-applicable', reason: 'synthetic' };
  assert.equal(assess(excluded, input).reason, 'no-applicable-check');
});
const fixtureStore: FinanceEvidence = {
  readCase: (_, receipt) => {
    const input = facts();
    if (receipt === 'unreliable') input.facts.serial = NaN;
    return input;
  },
  confirms: (tenant, source, clause) =>
    tenant === 'alpha' && source.sha256 === 'a'.repeat(64) && source.document === 'DEMO' && clause.startsWith('TEST-'),
};
test('the service resolves access and facts by revision and rechecks independent source approval on every verification', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const actor: FinancePrincipal = { tenant: 'alpha', user: 'author', permissions: new Set(['submit', 'approve', 'verify']) };
  let approved = false;
  const service = new FinanceRegistry(db, () => actor, {
    readCase: (who, receipt, revision) => {
      if (who.user !== 'reviewer' || receipt !== 'owned') return undefined;
      return revision === 'verified' ? facts() : null;
    },
    confirms: (...args) => approved && fixtureStore.confirms(...args),
  });
  const p = service.propose(book());
  actor.user = 'reviewer';
  assert.throws(() => service.decide(p.id, p.hash, 'approve'), /UNCONFIRMED_SOURCE/);
  approved = true;
  service.decide(p.id, p.hash, 'approve');
  assert.throws(() => service.verify('other', 'verified'), /ACCESS_DENIED/);
  assert.equal(service.verify('owned', 'ocr-only').reason, 'invalid-evidence');
  assert.equal(service.verify('owned', 'verified').status, 'PASS');
  approved = false;
  assert.equal(service.verify('owned', 'verified').reason, 'invalid-release');
  assert.deepEqual(
    service.history('owned').map(r => r.status),
    ['REVIEW', 'PASS', 'REVIEW'],
  );
});
test('a release is reviewed by a different authorized principal, bound to the reviewed digest and base, and audited', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const actor: FinancePrincipal = { tenant: 'alpha', user: 'author', permissions: new Set(['submit', 'approve', 'audit', 'verify']) };
  const service = new FinanceRegistry(db, () => actor, fixtureStore);
  const a = service.propose(book()),
    b = service.propose(book('demo-2'));
  assert.equal(service.verify('sample', 'rev1').reason, 'no-release');
  assert.throws(() => service.decide(a.id, a.hash, 'approve'), /INVALID_APPROVAL/);
  actor.user = 'reviewer';
  assert.equal(service.inspect(a.id).book.version, 'demo-1');
  assert.throws(() => service.decide(a.id, b.hash, 'approve'), /INVALID_APPROVAL/);
  service.decide(a.id, a.hash, 'approve');
  assert.throws(() => service.decide(b.id, b.hash, 'approve'), /STALE_PROPOSAL/);
  service.decide(b.id, b.hash, 'reject');
  assert.throws(() => service.decide(b.id, b.hash, 'approve'), /INVALID_PROPOSAL/);
  assert.deepEqual(
    service.audit().map(r => r.action),
    ['submitted', 'submitted', 'approved', 'rejected'],
  );
  actor.permissions = new Set(['verify']);
  assert.throws(() => service.propose(book('denied')), /ACCESS_DENIED/);
  assert.throws(() => service.inspect(a.id), /ACCESS_DENIED/);
  assert.throws(() => service.decide(b.id, b.hash, 'approve'), /ACCESS_DENIED/);
  assert.throws(() => service.audit(), /ACCESS_DENIED/);
  assert.throws(() => service.withdraw(a.hash), /ACCESS_DENIED/);
});
test('two clients resolve the same release, preserve history on updates and withdrawal, and isolate owners and tenants', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const finance: FinancePrincipal = { tenant: 'alpha', user: 'author', permissions: new Set(['submit', 'approve', 'audit']) };
  const staff: FinancePrincipal = { tenant: 'alpha', user: 'employee', permissions: new Set(['verify']) };
  const manager = new FinanceRegistry(db, () => finance, fixtureStore);
  const web = new FinanceRegistry(db, () => staff, fixtureStore),
    desktop = new FinanceRegistry(db, () => staff, fixtureStore);
  const publish = (b: RuleBook) => {
    finance.user = 'author';
    const proposal = manager.propose(b);
    finance.user = 'reviewer';
    manager.decide(proposal.id, proposal.hash, 'approve');
    return proposal.hash;
  };
  const prior = publish(book());
  const first = desktop.verify('ticket', 'one');
  const render = (result: typeof first | null) => renderToStaticMarkup(createElement(FinanceResult, { result }));
  assert.match(render(null), /REVIEW.*ต้องให้เจ้าหน้าที่การเงินตรวจสอบ/);
  assert.match(render(first), /PASS.*ผู้มีอำนาจยังต้องอนุมัติ/);
  assert.match(render({ ...first, edition: null }), /REVIEW/);
  assert.match(render({ ...first, findings: [] }), /REVIEW/);
  assert.match(render({ ...first, status: 'FAIL' }), /REVIEW/);
  assert.match(render({ ...first, engine: 2 as never }), /REVIEW/);
  assert.equal(desktop.verify('unreliable', 'one').status, 'REVIEW');
  assert.equal(first.status, 'PASS');
  assert.deepEqual(web.verify('ticket', 'one').findings, first.findings);
  const next = book('demo-2');
  next.profiles[0].rules[0].check = { op: 'allowed', field: 'type', values: ['example'] };
  const latest = publish(next);
  for (const platform of [desktop, web]) {
    const out = platform.verify('ticket', 'two');
    assert.equal(out.status, 'FAIL');
    assert.match(render(out), /FAIL.*issue document.*fix document.*<details>.*TEST-document/);
    const incomplete = structuredClone(out);
    delete incomplete.findings[0].correction;
    assert.match(render(incomplete), /REVIEW/);
    assert.equal(out.edition?.hash, latest);
    assert.equal(out.findings[0].reference.revision, 'demo-2');
  }
  assert.throws(() => manager.withdraw(prior), /STALE_EDITION/);
  manager.withdraw(latest);
  assert.equal(web.verify('ticket', 'three').status, 'REVIEW');
  const results = web.history('ticket');
  assert.deepEqual(
    results.map(r => r.status),
    ['REVIEW', 'FAIL', 'FAIL', 'PASS', 'PASS'],
  );
  assert.deepEqual(results.at(-1), first);
  assert.equal(JSON.stringify([results, manager.audit()]).includes('SYNTHETIC-PRIVATE-ID'), false);
  staff.user = 'other';
  assert.equal(desktop.history('ticket').length, 0);
  staff.user = 'employee';
  staff.tenant = 'beta';
  assert.equal(desktop.history('ticket').length, 0);
  assert.equal(desktop.verify('ticket', 'one').reason, 'no-release');
});
