# Receipt verification and Finance review

**Draft, no active rule book.** No live verdict, financial rule, source snapshot, entitlement or exception is introduced here. Finance has been asked for the controlled documents, dates, applicability and delegated roles. Existing OCR completeness and checklist results must never be presented as regulatory approval.

## Evidence still needed

The [document register](../manifest/documents.yaml) marks both `finance-disbursement-policy` and `procurement-policy` as unverified and not provided. The [MIS export](knowledge/mis-iso-document-register.md) is a snapshot. The [payment procedure](knowledge/qp-af-003.md) points to additional instruments in sections 5.1–5.3. The [supporting document procedure](knowledge/qp-af-004.md) records a revision discrepancy. A title, a buyer example, a spreadsheet tab, an OCR prompt or a local checklist cannot independently establish applicability.

Before a profile is activated, Finance must identify the controlling instrument and clause for each area, including any explicit exclusion.

| Area | Evidence to resolve with Finance |
| --- | --- |
| Document | Admissible originals, electronic documents, substitutes and validity criteria |
| Fields | Mandatory data by document type and how omissions can be corrected |
| Buyer | Official recipient identity, branch and permitted variants |
| Payee | Payee and seller details by entity type |
| Period | Governing event date, filing window, working-day calendar and transition rules |
| Expense | Eligible categories, activity, funding conditions and precedence |
| Limit | Rate tables, currency, aggregation unit, period and cumulative spend |
| Tax and total | Bases, adjustments, tax treatment, precision, rounding and reconciliation |
| Attachments | Effective checklist and forms by workflow and claim type |
| Exceptions | Specific conditions, proof, conflict resolution and who may authorize exceptions |

Record the document identifier, revision, approved immutable copy and digest, clause, inclusive validity period, supersession and scope. Reconcile conflicting historical guidance with Finance. Keep restricted materials in the approved private store. New organizational knowledge goes through the normal knowledge registration and verification process.

## Proposed service boundary

1. The authenticated service resolves tenant, user, permissions and receipt access. Load a frozen evidence revision for that owner. AI may suggest extraction, classification or an interpretation. It cannot supply trusted facts, scope, policy, applicable date, exception approval or verdict. An adapter must verify those inputs, preserve source provenance and resolve dependencies before evaluation. An unknown exception or a missing aggregate that affects applicability must block that profile and return REVIEW.
2. In a private service database, [FinanceRegistry](../desktop/electron/finance-registry.ts) records the submitted full rule book, digest and base edition. A different authorized reviewer inspects that exact proposal against approved sources and either rejects or publishes it. Publication atomically retires the previous edition. Withdrawal leaves no active edition. Each action records the actor, time and edition digest. The separation of roles is a proposed software control subject to Finance confirmation. A digest checks consistency, it cannot establish Finance approval of a source.
3. Each edition must retain the profiles needed for past, current and future claims. [The evaluator](../desktop/electron/finance-checks.ts) selects one profile by trusted scope, date basis and calendar date. No match, overlap, invalid edition, missing coverage, unsupported condition or no applicable check gives REVIEW. Every excluded area needs an explicit source and rationale. Do not guess a rate, unit, holiday or eligibility window. Extend and test unsupported operations before configuring them.
4. Omit unknown facts. Only a reviewer-confirmed absence is encoded as `null` and only an explicit required check can fail for that absence. Calculations use integer minor units, exact ratios and explicit rounding. A confirmed mandatory violation produces FAIL with issue, correction and clause. Independent unresolved checks stay visible. Otherwise any uncertainty gives REVIEW. PASS requires all applicable checks to pass and confers no authority to disburse.
5. Both clients should request the recorded decision by receipt revision and render the same [result](../desktop/src/finance-result.tsx) with its [styles](../desktop/src/finance-result.css). Never accept client-supplied rule books or statuses. Service unavailable, obsolete revision or untrusted response means REVIEW. Preserve old results for history, never reuse them for an edited receipt or an updated rule book. Each verification stores a new record with timestamp, input digest, case revision, engine version, edition digest and findings. Raw receipt facts stay outside the registry. Reproduction also needs retained immutable evidence and approved sources.

## Activation gates

The service host supplies two independent lookups via `FinanceEvidence`. `readCase` accepts an authenticated principal, receipt ID and revision. It must deny inaccessible references, and distinguish unresolved evidence on accessible receipts. `confirms` checks the citation against controlled copies at publication and again before returning findings. Loss of source confirmation means REVIEW on a new verification. A host unable to reach the service must display an unverified result. The in-memory stores in the tests are fixtures only.

- Finance confirms the evidence above, sample cases and clause mappings, authorized roles, retention and audit controls. Provision the private source store, authenticated administration and verification endpoints, access checks and protected audit storage. The reference SQLite implementation alone supplies none of the deployment or identity controls.
- Wire trusted adapters for local and cloud OCR, corrections, rechecks, packets, handoff and historical views. Keep organizational rules out of UI components and prompts. Align the Desktop checklist, Webapp normalizer and gateway. Consume the shared implementation through a released Harness pin in the Webapp. Never maintain a second interpretation.
- Exercise the same approved fixtures on actual Desktop and Webapp builds, including time boundaries, uncertainty, exception evidence, conflicting versions, policy updates, withdrawals, offline operation and stale results. Confirm staff can identify status and next action within three seconds. Require Finance sign-off before enabling production.

Run `npx tsx --test test/finance-checks.test.ts` from `desktop/`. The two clients in this test are independent instances against a single synthetic database. This covers the service contract only. End-to-end platform parity and staff usability remain unverified.
