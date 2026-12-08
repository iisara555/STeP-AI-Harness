# Offline calculation helper — proposal

Pure JavaScript, no network, filesystem reads or mutations in the calculator. Optional; only use if Node runtime is available. Not a registered Action, production tool or substitute for decision-making.

Normalize one common capacity period. Integer minutes for time, integer minor currency units for money (THB satang; 100 = 1 baht). Use explicit null for unknown. Record fact/estimate, source, date and assumptions outside the calculation object. Confirm each capacity pool is non-overlapping; the flag is a caller attestation, not a proof. If a person covers two skills, partition their available time once or retain a shared pool. Each job allocation ID must be unique; a multi-role job needs separate allocation IDs. Include review and revision effort in remaining work. Net capacity has already deducted other commitments not represented in jobs; gross reserved time must exclude jobs represented in demand.

Budget categories cover one scope and currency, which can have a different time horizon from capacity; specify it in scope. Confirm actual, outstanding commitments and forecast remaining do not overlap. Input examples are [synthetic](fixture.synthetic.json); unknown assignment is reported separately and marks capacity incomplete. Known gaps are not proof the whole queue is feasible. The helper does not calculate a schedule, SLE, procurement eligibility, tax or approval. It rejects invalid/missing values instead of guessing; does not derive work estimates or role availability.

Run from this proposal folder:
```sh
node --test scripts/capacity-budget.test.mjs
node --input-type=module -e "import {readFileSync} from 'node:fs'; import {calculatePlan} from './scripts/capacity-budget.mjs'; console.log(JSON.stringify(calculatePlan(JSON.parse(readFileSync('./scripts/fixture.synthetic.json','utf8'))),null,2))"
```

Compare alternatives by changing only documented inputs, keeping original evidence and assumptions. Report both known gaps and unknowns. Do not claim tool execution if unavailable; use transparent manual arithmetic instead. Verification in this editing session: 19 assertions executed against the same pure JavaScript functions in a JS sandbox; the Node test file and full Harness CI have not been executed here.
