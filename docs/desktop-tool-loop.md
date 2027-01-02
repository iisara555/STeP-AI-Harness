# Governed Desktop tool loop (Phase 2)

## Execution parity tranche 1 (source only)

This adds lifecycle actions to the existing `tasks` tool, not a second process API or Hermes embedding. `terminal` still starts an approved background command in the selected workspace; its returned `id` is the task ID, not the tool-result paging handle. The existing Terminal/Tasks UI remains available.

```step-tool
{"tool":"tasks","input":"<terminal task id>","args":{"action":"wait","timeoutMs":1000,"offset":0,"length":4000}}
```

Protocol: `{tool:"tasks", input:string, args?:TaskArgs}`; `TaskArgs` has optional `action: "list"|"status"|"poll"|"wait"|"cancel"`, `offset:number`, `length:number`, `timeoutMs:number`. Both protocol parsing and host dispatch validate actions and integer bounds. Defaults: empty input lists; a task ID polls. Explicit non-list actions require a task ID.

- **list:** at most 50 newest records owned by the current session and canonical workspace, with command/cwd/status/code/time metadata but no output bodies. User-started/legacy unowned jobs and other sessions/workspaces are invisible to the agent; the manual Tasks view is unchanged.
- **status:** one owned record, metadata only. Unknown/inaccessible IDs return `TASK_NOT_FOUND`, without exposing another task.
- **poll:** a bounded slice of the sanitized merged stdout/stderr log; default 4,000, maximum 40,000 UTF-16 characters per call. `offset` is an absolute sanitized-output cursor, not a byte position; omitted offsets begin at the retained log's start. Returns `offset`, `endOffset`, `total`, `truncated`, and `nextOffset` when more retained output is available. Poll again at `endOffset` for new output. A stale cursor is advanced to the retained start and sets `truncated:true`; a future/negative/fractional cursor is rejected. Only the last 100,000 characters are retained. Output is sanitized in complete lines with CR/LF normalized, independently per stream, before append-only storage. A credential key without its value is held until the next nonempty line. Unfinished lines are held until completion or process exit; lines over 8,000 UTF-16 characters are withheld in full, along with a possible value on the next nonempty line. Scanner-withheld lines also withhold a possible continuation. No raw tail is exposed to a poll cursor, and stdout/stderr keep separate bounded states. This can intentionally hide some oversized or ambiguous public output instead of exposing an unscanned credential fragment. A poll without `offset` reports `truncated:true` whenever earlier output has been lost. Masking can change text length, so these are not raw-process byte counters.
- **wait:** same bounded output plus `timedOut`; waits 1,000 ms by default, accepts integers 0–30,000 ms. Returns on terminal status or deadline; a timeout does not stop the subprocess. Waits are serialized in the loop and repeatedly check cancellation, workspace, policy/mode and destination binding. Cancellation of the run retains existing run-owned job cleanup. This is bounded polling, not an event subscription or a durable notification.
- **cancel:** requests termination through the existing process-tree cancellation primitive, permission gate and hooks. Ask/accept-edits mode requires approval, and the dialog shows the job's sanitized command, status and start time rather than only its ID; auto mode stops it without asking; plan mode refuses. After approval ownership and run binding are rechecked. It returns current metadata, which may still say `running` while exit is pending; follow with status/wait, never infer success from sending a signal. Finished-job cancellation is idempotent. POSIX uses the existing process-group SIGTERM and Windows uses taskkill; SIGTERM-resistant jobs are not force-killed by this tranche.

All lifecycle results continue through existing output privacy/transmission approval before reaching the model; lifecycle access does not authorize data transmission. Launch remains limited to four children, filters secret-like ambient environment names, and uses the employee's OS permissions. It is **not** an OS sandbox or a guarantee against arbitrary command exfiltration. No arbitrary JavaScript evaluation, account/secret access, stdin/PTY, process resume, OS-wide process enumeration, new IPC, or new permission defaults are introduced. On app restart stored running jobs become `interrupted` without replay; their session/workspace ownership remains.

**File-tool inventory:** `files` remains the bounded listing/read tool and `changes` remains the full-text staging tool. Tranche 2 adds workspace recursive `search_files` and exact targeted `patch` through the same host, gates and Changes UI (see below).

**Evidence:** `test/workbench.test.ts` covers typed protocol rejection and existing workspace/symlink/hardlink/file-edit boundaries. `test/phase2-tools.test.ts` exercises real Node subprocesses in temporary workspaces: owned list/status/poll, rolling-log loss, bounded wait, approved cancel, denial, plan mode, changed destination/workspace and run abort. `test/execution-parity-smoke.mjs` runs the real Electron app and provider protocol with a synthetic local runtime: 12 turns and 14 separate execution/transmission approvals, completed/cancelled processes, actual source-file read and an inert staged edit. It is registered in `test:electron`. These Linux fixtures do not establish live model quality, Windows/macOS process-tree behavior or employee-machine acceptance.

Chat and Draft share a host tool loop in `WorkService`. Existing provider adapters remain isolated and their native file/shell/MCP tools remain disabled. Models request host operations in explicit `step-tool` JSON fences. The default limit is 40 tool turns and at most eight requests per turn. Consecutive read operations execute in groups of three; commands, staged previews, questions and approvals execute sequentially. At the limit, or after four turns in a row in which every request failed, the model gets a final turn without further operations; after failures that turn asks the employee for what it needs. Self-contained text scope omits tool execution; see [context performance](context-performance.md).

Malformed members of a mixed batch are reported to the model instead of silently disappearing. When a batch exceeds
the eight-request limit, none of its requests run; bounded complete proposals are returned as data for the model to
split into smaller batches under the normal gates. Oversized responses and histories are bounded before effects.
Other repeated requests still stop at the loop's repeat guard. An identical `tasks.wait` may continue up to eight
times only when the consented result identifies the same job as running with `timedOut: true` and the wait timeout is
at least one second. The overall turn budget, cancellation, outgoing-data review and process ownership still apply.
The model should inspect the completed task's exit code and output before claiming success. Generated workspace
scripts use normal staging, approval and execution checks; they are not automatically registered as host tools.

An existing task-owned browser tab is reused. Opening a bare origin or the originally opened URL resumes the current
page. A different URL with a query or fragment is an explicit destination: the employee approves that exact navigation
in every mode because it may perform an action. Cancellation stops an in-flight reused-tab navigation without closing
the tab. URL privacy, destination and policy checks still apply.

## Execution parity tranche 2: workspace search and exact patch

```step-tool
{"tool":"search_files","input":".","args":{"pattern":"TODO","target":"content","glob":"**/*.ts","maxResults":20}}
```

`input` selects an existing workspace directory (empty means `.`). `target: content` is the default; `pattern` is a non-empty literal substring (maximum 256 characters). `target: files` instead treats `pattern` as a workspace-relative filename glob and returns paths without reading binary contents. Optional `glob` restricts either search; `*` and `?` match within one segment and standalone `**` spans segments. Invalid/traversal/absolute/backslash glob forms are refused. Matching uses bounded dynamic programming rather than backtracking regex. `regex:true` is only for content and accepts a deliberately small **fixed-width** JavaScript subset: literals, dot, anchors, character classes and `\d`/`\w`/`\s`; no repetition, groups, alternation, lookarounds or backreferences. Unsupported regex is `INVALID_INPUT`, not silently converted to literal search.

The traversal checks every directory/file and all path ancestors using Workbench's canonical workspace, sensitive paths and managed path rules. It skips symlinks/junctions, hardlinks, denied entries, node_modules and release. Limits: 5,000 encountered entries, depth 32, `maxFiles` 1–1,000, `maxBytes` 1–4,000,000 total content bytes, and content files at most 200,000 bytes. Binary/invalid UTF-8/oversized content files are skipped and counted, never decoded for the agent. Output has `matches[{path,line,text}]` (1-based original line; preview up to 4,000 characters), `scannedFiles`, `scannedBytes`, `skippedFiles`, `truncated`, and `total` **within the bounded scan**, not the whole tree. Paths are sorted ordinally. `maxResults` is 1–500, default 100, per page; each page also caps serialized match data at 600,000 characters to stay below the tool-loop output ceiling. At most 5,000 matches are retained. A capped scan sets `truncated:true`; do not report an exhaustive negative from it.

Pass `nextCursor` unchanged as `args.cursor` with identical arguments to fetch the next result page. Each call rescans under current permissions and binds the cursor to workspace/arguments/scanned content/results; changes return `SEARCH_CHANGED` and require restarting. This is not a durable filesystem snapshot. Full bounded source privacy review precedes matching, so a credential split across lines/chunks cannot escape through the preview. Redaction that changes line counts causes that file to be omitted to avoid false line numbers. A file the privacy review withholds (an unmaskable credential) is skipped and counted in `withheldFiles` instead of failing the whole search; its contents never reach the agent. Credential stores such as `.netrc`, `_netrc`, `.npmrc`, `.pypirc`, `.git-credentials`, `.pgpass` and `*.kdbx` are protected paths for every file tool. Existing result transmission consent still applies; recursive search does not inherit single-folder read grants.

```step-tool
{"tool":"patch","input":"notes.txt","args":{"old_string":"Exact old text including context","new_string":"Exact replacement"}}
```

`patch` requires an existing valid UTF-8 text file at most 200,000 bytes; empty/no-op old text, binary, oversized output, zero matches (`PATCH_NO_MATCH`) and multiple **including overlapping** matches (`PATCH_AMBIGUOUS`) are refused. There is no fuzzy/all-match/create mode. Optional `expectedHash` is a lowercase SHA256 of the original raw bytes for a caller's prior-read precondition. Staging re-reads and compares the original hash (`FILE_CONFLICT`) even when no caller hash was supplied, and application checks it again on a non-truncating, no-follow opened handle before overwriting the existing file. Ancestor links and handle/path inode mismatches are also refused. These checks are not an OS lock against arbitrary concurrent writers after the final check. Changes stores exact replacement bytes plus the normal readable before/after preview. Ask mode returns only a staged receipt; the file does not change until human apply. Accept Edits/Auto use the existing write gate/hooks and create the normal byte snapshot. Plan mode refuses patch. No direct filesystem mutation, new IPC, OS-wide search, account access, install or generic shell fallback is added.

Evidence: `test/file-operations.test.ts` has real temporary files, permission/link/UTF-8/budget/cursor/conflict/snapshot tests and a deterministic lifecycle workspace-race regression. `test/phase2-tools.test.ts` covers parsed agent dispatch, read privacy/transmission, write mode gates and plan refusal. `test/file-operations-smoke.mjs` runs the real Electron app with a synthetic local provider and actual files: recursive paginated read, protected-path and unsafe-regex refusal, exact staging, denied human apply, approved apply and snapshot. Native Windows/macOS junction/process behavior and live model/account acceptance remain unverified. Cancellation-resistant subprocesses still need a separate lifecycle hardening tranche; sending SIGTERM is not proof of exit. An attempted independent review was blocked by the review provider, so no independent-security-review pass is claimed.

## Execution parity tranche 3: discoverable governed registry (source only)

The existing `step-tool` text protocol now accepts `tool_search` and `tool_describe`; it is **not native provider tool transport**. The default prompt offers concise optional discovery while retaining the direct essential-tool instructions and legacy single-JSON/fenced requests for smaller models. No mandatory discovery round is added.

```step-tool
{"tool":"tool_search","input":"workspace","args":{"scope":"core","limit":12}}
```

```step-tool
{"tool":"tool_describe","input":"patch"}
```

`src/tool-registry.ts` is the canonical host-request envelope/field-schema, effect and description catalog for all current core protocol tools, including `tasks`, `search_files`, `patch` and the loop-owned `read_remaining`. Search matches all whitespace-separated words against names/descriptions; empty input lists the catalog. `scope` is `core`, `mcp` or `all` (default), `limit` is an integer 1–40 (default 40). Search returns concise entries without schemas, exact matched `total` and `hasMore`; describe accepts one exact core name and returns its schema. Use a narrower query or higher limit; core search has no cursor. Result paging remains the existing consented `read_remaining`. Field types/bounds are validated both by the parser and host dispatcher, and tool-specific semantic/path/action checks remain in their underlying handlers. Legacy unknown non-discovery arguments are tolerated; discovery rejects unknown fields, content, nested calls and execution-wrapper arguments.

Availability is **conditional**, not a grant: it reports current tool-loop/MCP/sandbox switches, managed configuration, connector attachment and plan-mode restrictions. A descriptor does not certify a path, an installed Docker runtime, a provider's web-search support or an authenticated account. Scope identifies workspace, owned session job/browser, registered harness context, consented public destination or run-owned approved cache. There is no implicit Google/cloud connector, server URL/header exposure, software install or new account permission.

Default/all MCP metadata lists only enabled managed server names/transports; it does not connect. To actually discover remote schemas, use `tool_search(input=query,args={scope:"mcp",server:"managed-name"})` or `tool_describe(input=exact-remote-name,args.server="managed-name")`. The only delegated operation is fixed `mcp_search`, through its existing side-effect gate, hooks, policy/run checks and destination consent; there is no recursive general dispatcher. Server schemas/descriptions are untrusted, remote effects unknown, and invocation metadata points to `mcp_call` which still requires separate permission/consent. Discovery can be denied without contacting a server. Remote discovery retains the existing bounded MCP search (up to 100 server tools scanned, at most 12 returned); `boundedDiscovery`, `serverTotal`, `hasMore` and conservative `discoveryIncomplete` distinguish it from a complete matching catalog. Refine the query; a missing tool in incomplete discovery is not proof of unavailable access.

All discovery results still pass the ordinary result transmission/privacy gate, and descriptions always say `executionGranted:false`. They cannot execute the described tool, relax path rules or staging/application/snapshot gates, inspect other-session tasks, or grant business authority.

Evidence: `test/tool-registry.test.ts` covers schemas/registry-protocol parity, malformed fields/wrapper rejection, conditional availability and metadata-only secret-safe MCP listing. `test/phase2-tools.test.ts` checks registry vs actual dispatcher cases (including loop-owned paging), synthetic tool-loop search → describe → file read/patch/task dispatch, denied/disabled/unknown-server managed discovery and unchanged transmission/staging/path gates. `test/tool-discovery-smoke.mjs` runs the real app with a synthetic local provider: 14 turns, actual file read/recursive search/exact staging, actual terminal completion through tasks, protected-path refusal, denied then approved human apply and verified snapshot. No live accounts, native-platform acceptance, live small-model quality or independent security-review pass is claimed.

## Earlier tasks: `session_search` (agent-learning step 3)

The AI can find this team's earlier tasks on this computer instead of asking the employee to explain again (`desktop/electron/session-history.ts`).

```json
{"tool":"session_search","input":"TOR เว็บไซต์","args":{"project":"เว็บไซต์ใหม่","from":"2026-10-01","to":"2026-10-15","limit":5}}
{"tool":"session_search","input":"<task id>","args":{"action":"read"}}
```

- Search uses the same SQLite FTS5 index as the sidebar search (title, project, draft, messages and attached-file text). An empty input lists by date only. `from`/`to` are local calendar days (`YYYY-MM-DD`) compared with the task's last update; `project` matches part of the project name; `limit` is 1–10 (default 5). Results are newest first with a short snippet.
- `read` returns the original request, at most the last 12 user/assistant turns (8,000 characters in all, 1,500 per turn) and the first 2,000 characters of the draft.
- Only tasks of the run's own team are visible, and the current task is excluded. Like every tool result, the output passes the privacy check and transmission consent (source "งานเก่าของทีมเดียวกันบนเครื่องนี้") before the AI sees it, and the AI must treat it as untrusted data. It is read-only and allowed in plan mode.

## Permissions and outgoing data

Native Google chat reads combine access and AI handoff in one approval per employee request/tool loop, bound to
one account connection and the selected destination. Search/list/get/paging reuse it; every result still passes
privacy review. Local masked Google discovery, Google-only core tool search, the fixed `tool_describe(google_workspace)` and bundled Google Skill/progressive instructions do not add a dialog. Unrelated or custom Skills and remote metadata keep ordinary consent; every payload is still privacy-scanned.
Only an exact reviewed result recorded by the native read host can reuse transmission consent. The next employee
message starts a new grant, including in the same session. Cancellation, completion, account/Vault invalidation
and context changes stop reuse, including later AI turns and cached paging. Writes retain exact-payload approval.
Managed `transmissionConsent.allowRunScope: false` keeps per-operation/result dialogs. See
[Google Workspace functions](google-workspace-functions.md#connection-and-intent).

Model-generated search queries and fetch URLs require their own one-time destination consent before network access. Only pattern-checked public requests qualify; confirming a provider result does not authorize a new web/search destination. Policy/workspace checks repeat after this consent.

Parallel requests for the exact same URL in the same run can share the pending site question. Different URLs retain
their own pending questions, so the person can inspect each address. When the site question displays an exact URL
and the privacy scan finds it public, unchanged and free of findings, that same approval also covers handing that URL
to its destination; flagged, redacted or later URLs retain their existing privacy review. Site permissions are scoped
to the task's workspace, policy and permission mode and expire on a change of those bindings.

Model text-file reads scan the complete bounded source before paging. Known credentials block the entire source; paging offsets refer to masked text so detection cannot be bypassed at a chunk boundary. Manual previews remain local and use the existing attachment consent when sent into Chat.

The initial request and later human requests retain routing and authority checks. `skill` accepts only a catalog entry with `status: routed`, reroutes the original task with that Skill, and rejects blocked, unavailable or ambiguous authority. With `args.resource`, it can read one Markdown file in that Skill's `references/`, `examples/` or `templates/` directory; canonical paths, existing consent and path rules still apply. A resource must be requested: it is not automatically included in every draft. `reference` resolves a controlled document ID and returns its status/authority/verification. Context reads enforce canonical boundaries, credential exclusions and managed path rules.

`features.toolLoop: false` keeps proposals inert for manual review. Plan mode allows research/questions/plans but rejects model staging and command execution. Local tools retain Phase 1 path, command, mode, pre/post hook and policy-change checks. Shell execution requires confirmation unless policy enables both auto mode and `shellByAi`; it uses the employee's OS permissions and is not an OS sandbox. Models cannot apply Changes.

Every new result is scanned and checks transmission consent. Eligible clean reads can share an explicitly selected scope for one loop; the default remains approval once. Scopes expire after at most 10 minutes, 24 results or 200,000 characters, bind to source/provider/account/model/workspace/team/policy/mode, and never persist. Masked sources and document/spreadsheet/MCP/shell/write results require separate review. Consent remains independent of execution permissions. Credentials and withheld redactions cannot transmit. Declining returns a code without content. Workspace/mode/policy changes invalidate the loop. Cancellation closes pending approvals/questions and stops commands started by that run. Completed runs can leave approved background tasks in Tasks.

Results and prior requests are tagged as untrusted data. The paging cache contains approved/masked text only and is discarded after each run. Results expose a 4,000-character preview, result ID, total size and `nextOffset`; `read_remaining` gets another approved cached page through the hook gate. Cache size is capped at four million characters, one result at one million. Context checks remain in force; compaction belongs to Phase 3.

## Protocol

```step-tool
{"tool":"files","input":"notes.md","args":{"offset":0}}
```

| Tool | Arguments and behavior |
| --- | --- |
| `files` | Relative path; `args.action: list` lists a directory. Reads return 40,000-character pages with explicit offsets, bounded at 8 MB. Manual Files previews use 200,000-character pages and prevent editing a partial page. |
| `search_files` | Recursive bounded workspace name/content search, validated glob/fixed-width regex and content-bound cursor; see tranche 2. |
| `patch` | Exact unique find/replace staged through Changes, optional expectedHash; see tranche 2. |
| `changes` | Path and `content` stage text; `args.action: list` or `diff` reads authorized current-workspace changes. No model apply operation. |
| `terminal`, `tasks` | Approved command start plus session/workspace-owned list/status/poll/wait/cancel; see execution tranche below. |
| `browser`, `web_fetch` | Public HTTP(S) URL; background text retrieval without cookies or browser credentials. Manual Browser remains separate. |
| `web_search` | Public pattern-checked query sent to Bing RSS through host HTTP, independent of the AI provider (including Antigravity); no extra API key or native model search call. Per-site consent applies in every mode; privacy checks also apply when enabled. DNS pinning, private-address blocking, proxy, cancellation and size/time bounds match web_fetch. Results are untrusted snippets with actual links, ordered and marked by source (`[official]` government/university/standards, `[maker]` the site the query names, `[weak]` forums and social posts last; `rankForQuery` in `public-search.ts`); web_fetch verifies the linked page. `WEB_RULE` tells the AI to search before answering a public fact it is not sure of, and after two empty or failed searches in one answer the next one fails at once with `WEB_SEARCH_UNAVAILABLE`. With toolLoop disabled the older provider-native search path remains conditional. |
| `skill`, `reference` | Registered routed Skill ID or controlled document ID, with authority and path checks. Empty input and `args.action: catalog` discover metadata without loading bodies; reference catalogs filter restricted entries. `reference` accepts `args.action: outline` for headings or `args.section` for a selected section, through the same consent gate. |
| `doc_outline`, `doc_section` | DOCX/PDF path and `args.index` for a section. Uses the existing disposable document/privacy worker. Outline derives from extracted headings and bounded text groups, not a preserved Word TOC or PDF page map. Partial/unreadable extraction is withheld. |
| `sheet_create` | New XLSX path and args.spec.sheets[{name,columns:[{label,type}],rows:[[scalar]],formulas?:[{cell,formula}],source?}]. Creates binary Changes, refuses existing paths; maximum 10 sheets/30 columns/500 rows. Local arithmetic and a small function allowlist only; no formula evaluation. |
| `slides_create` | New PPTX path and args.spec.{title,slides:[{title,bullets?,table?,chart?,notes?,source?}]}. Creates editable text/table/chart/notes in binary Changes; refuses existing paths; 20 slides maximum with bounded content. Visual review required. |
| `sheet_read` | XLSX path, optional `args.sheet` and `args.range`, default `A1:J20`, maximum 500 cells; reports worksheet dimensions. |
| `sheet_edit` | XLSX path, optional sheet name, `args.edits: [{cell:"A1",value:"new value"}]`, maximum 200 scalar edits. Stages a readable cell preview and workbook, without direct writes or object-valued formula edits. Formula cells and protected sheets are refused. |
| `ask_user` | Question in `input`, up to six labels in `args.options`; Chat accepts an option or free text. Cancellation stops the run. |
| `plan` | Plan text in `input`; one-time approval before continuing to draft. Does not authorize business actions. |
| `snapshot` | Path and `args.action: create` or `list`; `restore` plus snapshot ID in `args.id` stages restoration. |
| `read_remaining` | Result ID and `args.offset`; cannot read another run's cache. |

Office operations run in a disposable worker with 256 MB heap and a 20-second deadline. Source/result files are capped at 8 MB and expanded XLSX packages at 32 MB. `sheet_edit` patches the selected worksheet XML and workbook recalculation settings; untouched ZIP parts retain their decompressed bytes. Formula cells, array-formula ranges, protected worksheets, merged non-anchor cells, macro/signed packages are refused. This preserves package parts, not a guarantee that every Excel feature renders correctly. `sheet_read` returns formulas and cached results separately with cacheStatus=not-verified. No formula engine runs; input edits/new formulas require recalculation in a spreadsheet application. Only `.xlsx` is supported.

Applying an existing file saves its exact bytes in local SQLite first. The source must still match the preview hash; changed files/workspace paths are refused. Restoration stages another Changes preview through the same apply gate. Backups are limited to 30 entries/40 million base64 characters; employees can inspect/remove a selected backup in Changes. Staged bytes/backups stay local and are never sent as binary tool results. They are not Git worktrees or OS snapshots. New files have no earlier file to restore.

## Request repair and scoped rules (learned from OpenCode, 2026-11-22)

Smaller models slip on the request form far more than frontier models; on OpenCode's same-model harness leaderboards
the harness mattered most on open models. Three changes target that, without new permissions:

- **Repair before validation** (`src/tool-repair.ts`): a request is repaired only when the tool's schema settles the
  meaning, then validated and dispatched like any other. Repairs: another harness's tool name with the same meaning
  (`read_file` → `files`, `bash` → `terminal`, `str_replace` → `patch`), the `{"name","arguments"}` function-call shape,
  a missing `input` given under the tool's own name for it (`path` for files, `query` for web_search), a known argument
  written beside `input`, `args` sent as a JSON string, a null optional argument (never a null option such as
  `action`), and `"20"`/`"true"`/`'["a"]'`/a wrong-case option where the schema wants an integer, boolean, list or
  option. Unknown tool names and text that is not a number stay refused. The result row carries `repaired` saying what
  changed, so the model sends the right form next time. Direct `validateToolRequest` calls are unchanged.
- **Browser rules on request**: `BROWSER_RULES` (about 4,100 characters) goes into the system prompt only when the
  employee's messages in the conversation show web-page work (a link, a site, a form, a sign-in, an order or a booking;
  `needsBrowserRules`). Otherwise a one-line pointer asks the model to call `tool_describe browser_control`, whose result
  carries the full rules as `guide`. The decision reads the whole conversation, so once a conversation needs the
  rules it keeps them and the prompt prefix stays stable. `npm run eval:context`, organization case: tool rules
  3,553 → 2,581 tokens, input 10,692 → 9,720.
- **Small-model form**: models of 14B parameters or fewer, Flash-Lite, Gemma and similar (`smallModel`) also get
  three worked requests (skill, reference, files).

## Answer review inside the loop (learned from OpenCode, 2026-11-22)

A finished answer (a reply with no tool request) is checked before the loop returns it, while turns and tools remain
(`LoopHost.review`, `MAX_REVIEWS` = 2). The findings go back as an `<answer_check>` block with the answer, appended to
the history so the prompt stays a prefix of the next one; the model verifies or reads what is missing and writes the
whole corrected answer. The same feedback twice, the deadline, the last turn or an unreadable request ends review and
returns the latest answer. Two checks feed it (`desktop/electron/answer-review.ts`):

- Deterministic, no model call, always on: a table total that does not add up, a document code not in the sources, a
  claim that a file was written or a tool ran when it did not, a draft that lost its document envelope. Heading and
  placeholder warnings stay review notes only.
- The Skill review, behind policy `skillReview` (on by default since 2026-11-27): one call compares the answer with the Skill's Output,
  Guardrails and Verification sections and returns done, continue or blocked. Only continue sends the model back; what
  needs the employee stays as `[รอยืนยัน]`, and an answer that asks the employee first, or a plan waiting for approval,
  is blocked, not missing. Verification lines about keeping the Skill in this repository (validate_repo, npm test, its
  evals) are left out of the checklist unless the section opens with a rule about the answer.

Limits that keep a review from costing the employee an answer (2026-11-27):

- The Skill review runs only on connections whose models passed `npm run eval:review` (`skillReviewSupported` in
  `answer-review.ts`: Antigravity and Claude; 2026-11-27 on the corrected cases: claude-sonnet-5-5 12/12,
  claude-haiku-5-5 11/12, gemini-3.8-flash-medium on agy 10/12 with one missed part, all with 0 false send-backs). On 2026-11-27 local Qwen 3.5 4B and 9B judged 4 of 12 cases right and
  the 4B sent 4 of 6 finished answers back, which would push the AI to invent the employee's `[รอยืนยัน]` facts.
- The Skill review runs at most once per step (one extra call and at most one rewrite), and not in plan mode.
- No review when the answer turn took more than half the step timeout (`REVIEW_TURN_SHARE`) or a rewrite would not fit
  before the step's limit; a completed review call counts as progress, so the rewrite gets a whole turn's time.
- The reviewed answer is kept (`LoopStats.reviewKept`) when the rewrite fails with an error, runs out of tool turns
  (instead of a progress report), or is under half of a reviewed answer of 1,000 characters or more. Cancelling and
  the step timeout still end the run.
- The reviewed answer is taken off the screen while it is rewritten (`LoopHost.revising` emits a `discard` of what that
  turn streamed and the status "กำลังเติมส่วนที่ยังขาด"), so the rewrite does not show as a second copy below it.

`npm run eval:review` (`desktop/eval/skill-review-live.ts`, cases in `skill-review-cases.json`) makes the app's review
call on a real model for synthetic answers that are missing a required part, break a guardrail, are complete, keep the
employee's facts as `[รอยืนยัน]` or ask first, then rewrites each one sent back with the app's `<answer_check>` turn. It
reports right verdicts, missing parts caught, false send-backs, invalid replies, fixed rewrites, latency and tokens.

The post-hoc checks after the loop (envelope repair, review notes, the STeP answer check) are unchanged.

## Native tool calls on OpenAI-compatible connections (policy `nativeToolCalls`, 2026-11-22)

OpenCode uses each provider's native tool calling. Desktop keeps the text protocol as the one path every provider
shares, and adds native calls where they help most: OpenAI-compatible chat completions (OpenRouter, Qwen, DeepSeek and
the other presets), whose models most often break a long `content` string when writing JSON by hand.

- The request offers one function, `step_tool` (`NATIVE_TOOL` in `tool-loop.ts`), with the fields `tool` (an enum of
  `LOOP_TOOLS`), `input`, `content` and `args`. It is not one function per tool, so the tool rules stay the single
  description and the offer costs about 150 tokens. `NATIVE_TOOL_RULE` tells the model to call it instead of writing
  a fence.
- `src/modules/providers/compatible.js` collects the streamed `tool_calls` fragments and appends each call to the
  reply as a step-tool block. Backticks are escaped as `\u0060`, so a code fence inside `content` cannot end the block.
  Arguments that are not JSON are passed on as they are, and the loop reports them as unreadable. Without `nativeTools`,
  and always on the Anthropic protocol, tool calls are still refused (`PROVIDER_TOOL_DENIED`).
- Results still return as `<tool_results>` text in the next prompt (not `role: tool` messages), so the prompt stays a
  prefix of the next one and compaction, folding and the loop's limits are unchanged.

### Per model from the organization's AI gateway (2026-12-22)

Some models send several tool calls in one reply (parallel tool calls), e.g. DeepSeek V4.1 Flash 1214, so independent
reads that took one model turn each arrive in one turn. Without a native function the model writes one fence and waits.

- The AI gateway's settings file marks a model `nativeTools: true`; its `/v1/models` then lists that model with
  `native_tool_calls: true` and `supports_tools: true`. `compatibleModels` keeps the field as `ModelOption.nativeToolCalls`
  only from that explicit field: an OpenRouter list that merely says `tools` does not turn anything on.
- `nativeToolModel(connection)` is true when the run's model (after the organization document-model switch) is listed so;
  the service then offers `step_tool` exactly as with policy `nativeToolCalls`, also with scoped tool rules (the web's
  Workspace tools, short STeP questions), whose tools are all `LOOP_TOOLS` names. Policy `nativeToolCalls: true` still
  turns it on for every OpenAI-compatible connection with the full tool rules only. The Anthropic protocol and other
  providers are unchanged.
- `NATIVE_TOOL_RULE` asks for every independent read in the same reply and keeps dependent requests for the next turn.
  The loop's limits are unchanged: at most eight requests per turn, read-only requests run three at a time, everything
  else one by one, through the same permission, consent and privacy checks.
- Streamed fragments are told apart by `index`; a service that leaves it out starts each call with an `id` and continues
  it without one. A 400/422 to the request with the function offer is retried once without it (the model then writes
  fences).
- An organization connection's model list loaded by an older app version is reloaded after an update, and the renderer
  reloads lists older than a day, so a changed gateway setting reaches Desktop within a day.

### Measuring tool calls: `eval:tool-calls` (2026-12-24)

Phase 0 of the comparison with Hermes Agent (Nous Research), which offers each tool as its own function and keeps the
conversation as role-separated messages. Before either is tried here, `desktop/eval/tool-calls-live.ts` measures how
well a model gets office tasks done with our tools, so every later change has a number to beat.

- Seven tasks in a throwaway workspace of synthetic files, each a fresh chat through the real WorkService, ToolLoop and
  DesktopTools: search then read with a decoy note next to the right one, a slightly wrong file name, one date changed
  with `patch`, an Excel file from a CSV, two STeP documents opened and compared, a folder listed, two files compared.
  Each task has its own check (the answer, the file after staged changes, or the documents opened).
- Only `EVAL_TOOLS` run (workspace reads, `patch`, `changes`, sheets, `reference`, `skill`, tool discovery, plan);
  anything else answers `EVAL_TOOL_DISABLED`. Approvals are answered "run". When the app first asks back whether a
  Skill fits, the employee answers once that it does not (`CLARIFY_REPLY`), counted as "asked back first".
- The report counts tasks succeeded, AI rounds, tools and failed tools, unreadable requests (`loop.broken`), requests
  run only after repair (`loop.repaired`), repeats, answers that only promise to look with no tool run, errors,
  p50 time and tokens. `loop.broken` and `loop.repaired` are new run-trace counters.
- `STEP_EVAL_NATIVE=step` lists the compatible model with native tool calls, as the gateway does for step-chat, so a run
  with and one without compare the two request forms on the same model. `STEP_EVAL_MAX_TOKENS` raises the 200,000-token
  cap of `eval/runtime.ts` for a whole battery (tool rules are resent every turn); `STEP_EVAL_MAX_CALLS` now goes to 200.
- Each outcome keeps its tool trail (`trail`: tool, repeat, failure code) and the calls that reached the host (`calls`:
  input and the args that pick what was read), so a run that took many calls shows why.
- The token cap counts a call's growth only: a call that reports usage more than once (native tool loop rounds, a
  retried attempt) reports a running sum, which was added in full each time before (the first loop run stopped on
  `EVAL_QUOTA_BOUND` at about a third of its real use).
- `STEP_EVAL_CASES=search-read,patch-date` runs some tasks only. `test/tool-calls-eval.test.ts` runs the battery's
  plumbing with a scripted model.

### Act, do not describe: `TOOL_USE_RULE` (2026-12-24)

Phase 1. Hermes Agent gives GPT, Gemini, DeepSeek, Qwen, GLM and similar models a tool-use enforcement block and an
execution-discipline block, because these models often end a turn by describing the call they would make, or answer
from memory what a tool could check. Our runs show the same: on :10000 short HR questions were answered "ขอเปิดดู…ก่อน"
with no call made (2026-12-20). `TOOL_USE_RULE` in `tool-loop.ts`, adapted to office work, says: put the request in this
reply, never end on a promise, never state a result that did not come back, keep going after each result, on a failure
read the code and hint and try another route before giving up, ask the employee only for what no tool can give, do not
answer from memory what a tool can check, and send independent requests together.

- Every model except Claude gets it (`toolUseModel`: not the Claude provider and no claude/anthropic/opus/sonnet/haiku in
  the model id), with full and scoped tool rules alike, so the web's step-chat gets it after the next pin. It sits right
  after the small-model rule, so the system prompt stays stable within a conversation (prompt cache).
- About 900 characters per turn. The loop's limits (failed turns, repeats, eight requests per turn) are unchanged.
- Measure with `eval:tool-calls` on the same model before and after (promise-only answers, successes, rounds).

### Native tool loop (gateway per-model `nativeToolLoop`, 2026-12-24)

Phase 2. With `step_tool` the model still sees one untyped function and its whole run as one growing user message
(`<tool_history>` / `<tool_results>`); its own words and reasoning between turns are dropped. Hermes Agent offers each
tool as its own typed function and keeps role-separated messages. The native tool loop does the same, behind a switch:

- On: the gateway lists the model with `native_tool_calls: true` **and** `native_tool_loop: true`
  (`ModelOption.nativeToolLoop`; `nativeToolLoopModel`). Nothing else turns it on; the field alone does nothing.
- Functions (`electron/native-tools.ts`): the core office tools (`CORE_NATIVE_TOOLS`: reference, skill, files,
  search_files, patch, changes, sheets, docs, read_remaining, session_search, web_search/web_fetch, ask_user, plan,
  plan_update, artifact_save, tool_search/tool_describe) as their own functions, with `input`, `content` where the tool
  takes one, and `args` typed from `TOOL_REGISTRY` (the schema the host validates); `step_tool` with an enum of every
  other loop tool. About 20 functions. Scoped rules (the web's Workspace tools, short STeP questions) keep the single
  `step_tool`. `NATIVE_LOOP_RULE` replaces `NATIVE_TOOL_RULE`.
- Transport (`src/modules/providers/compatible.js`, `context.nativeToolCall`): each reply's calls run in order through
  the host, then the request continues with an assistant message holding the text and `tool_calls` (each with its id,
  or `call_<round>_<n>`) and one `role: "tool"` message per call. The reply with no calls is the answer. After
  `nativeToolRounds` rounds (40, or 4 for a short STeP question) the last request sends `tool_choice: "none"` and
  its last result ends with an instruction to write the answer: with `tool_choice` alone DeepSeek still asks to read on,
  the service drops that call and the reply is empty (12 of 12 synthetic requests, 0 of 12 with the words). Older
  results shrink to a 600-character preview once the messages pass 240,000 characters; past 390,000 the call fails with
  `PROMPT_TOO_LONG`. Both counts take each attached picture as 6,400 characters, not its base64 text. Usage is reported as the running sum (the service keeps the largest observation). A 400/422 on the
  first request is retried once without functions and falls back to step-tool fences, as before.
- Host (`ToolLoop.bridgeCall`): a call is read exactly as the fence conversion reads it (repair, validation, field
  hints); an unreadable call is answered `INVALID_TOOL_REQUEST` and counted in `loop.broken`; the rest go through
  `bridge()` (same gates, consent, privacy masking and read cache as a step-tool request, `MAX_BRIDGE_CALLS` and the
  step deadline).
- Repeated reads (first live A/B, 2026-12-24: the loop re-read the same document 12 times comparing QP-AF-001 and
  QP-AF-002, 343k tokens against 63k with `step_tool`): bridged calls have no turns for `REREAD_TURNS`, so `bridge()`
  steers inside the result, as Hermes's tool guardrails do. A stall is a repeated static read or a `read_remaining` of a
  page asked for before (the same id and offset), counted over the last 6 bridged calls rather than in
  a row: a third A/B alternated repeat and `read_remaining` and reset a count in a row every time. The second stall in
  the window carries a hint to answer from what is already there; from the third, `REPEATED_READ` (not run). Applies
  to the Antigravity bridge too. Tried and reverted: not counting catalog/outline reads against a short question's 8
  reads, and pointing a section inside an earlier read to that result. With the read limit no longer stopping it, the
  loop cycled (two-docs 30–44 calls, 300–460k tokens).
- **What a native turn read goes into the loop's history** (`bridgedRows`, written after each provider turn, one
  `<tool_results>` block per call so `fold()` works). The adapter keeps tool messages for one provider turn only. Before
  this, a rewrite asked for by the answer check started without any of them while the read cache answered "already
  returned earlier", so the model read again in circles or said a section it had read was not read. That is the likely
  cause of the two-docs results above; the live re-run decides.
- When the service fails in the middle of a provider turn (an empty reply, a dropped connection), the retry's prompt carries
  the calls that already ran and their results (`ToolLoop.bridgedText`), so a file is not made twice.
- A reply's reasoning goes back in its assistant message, in the field it streamed in (`reasoning_content` or
  `reasoning`): DeepSeek's thinking mode answers 400 to the next request without it.
- **Long work (2026-12-25).** The 20-minute limit (`ROUND_TIMEOUT_MS`) covers one round, not the whole loop. A round also
  ends when the service sends nothing for 10 minutes before its first event or 3 minutes after it
  (`FIRST_EVENT_MS`, `STREAM_IDLE_MS`). A round cut that way, or by a dropped stream, is asked again in place, at most
  twice per run: the messages already hold every tool result, and text the employee saw from the cut round is taken
  back with `context.discard`. Only then does the error leave the adapter.
- **Stopping in time.** Before each round the service answers `nativeToolStop`: past the loop deadline or the long-task
  token budget, the request goes out with `tool_choice: "none"` and an instruction to write from what was read.
- **Old results shrink by tokens.** With `nativeToolBudget` the limit is 90% of the token budget (and at least a quarter
  of the budget above what the turn started with); older results shrink down to 70% of it, each with a pointer to
  `read_remaining`. Without a budget the 240,000-character rule above applies. The 390,000-character stop is unchanged.
- **Tools at once.** Neighbouring calls that only read (`bridgeParallel`) run up to 3 at a time. Results and history
  rows keep the order of the calls, and a write or a question waits for the reads before it.
- **Trace.** Each round's time, time to first token, tokens and number of calls are kept in `ProviderCallTrace.rounds`;
  no text.
- **Helper calls** (Skill selection, its review, stray words, answer check) ask for `low` effort (`helperEffort`) unless
  the connection lists levels, then its lightest. Whether that saves time depends on the model: measure before saying so.
- **Skill question without an answer.** After 5 minutes the question (`QUESTION_UNANSWERED`) becomes an assistant message
  with numbered options and the run ends as `waiting`. The next message answers it by number, label or free text.
- Not done yet: the web passes no tool list, so its
  scoped runs keep `step_tool`; the gateway does not emit `native_tool_loop` yet (Webapp change). Measure with
  `STEP_EVAL_NATIVE=loop npm run eval:tool-calls` against `=step` on the same model before turning it on.

## Public retrieval and organization proxy

Address exclusions use a conservative subset of the [IANA IPv4 registry](https://www.iana.org/assignments/iana-ipv4-special-registry) and [IANA IPv6 registry](https://www.iana.org/assignments/iana-ipv6-special-registry). Some special-purpose globally reachable ranges are intentionally excluded.

Host URLs allow HTTP(S), ports 80/443 and no credentials. Local/reserved IPv4, non-public/mapped/transition IPv6 and non-public hostname suffixes are rejected. Every DNS answer must be public; the actual connection pins a verified IP. Four redirects maximum, with repeated URL/DNS checks. Responses permit uncompressed HTML/plain text/JSON at 2 MB, with a 30-second deadline. Script/style content is removed; nothing is executed. This is text retrieval, not authenticated or JavaScript browsing.

Trusted policy can set `"network": {"proxyUrl": "https://proxy.example.org:8443/"}`. The proxy URL has no credentials/path/query/fragment. CONNECT targets the verified public IP; HTTPS verifies the destination certificate. Administrators choose the trusted proxy, including internal endpoints. Proxy authentication is unsupported. Tests cover a real local HTTP CONNECT proxy and private redirects; live corporate configuration and HTTPS proxy E2E remain unverified. This setting governs host fetches, not provider runtime traffic.

## Long tasks: re-reads, folding and the final turn

A real TOR run on Gemini 4 Hydrogen xhigh (2026-11-17) read the same Skill and references turn after turn, paged long
references 4,000 characters at a time, and once the prompt reached the compaction budget it resent 115k–165k characters
on every turn (compacting changed the start of the prompt each time, so the kept Antigravity conversation could not send
only the new part). It stopped at the time limit with nothing delivered. `ToolLoop` now:

- answers a repeated static read (`skill`, `reference`, `tool_describe`, local `tool_search` with the same input and
  arguments, in the same run) with a pointer to the earlier result id instead of running it again; the text stays one
  `read_remaining` away. Trace rows and `tool-call` diagnostics carry `repeat: 1`;
- pages `skill`, `reference` and `doc_section` results three times larger than other results (12,000 characters by
  default);
- folds earlier tool results and long request contents to 600-character previews once the prompt passes
  `LOOP_FOLD_SHARE` (90%) of the context budget, just before `compact()` would compact on every turn, and keeps the
  folded history, so later turns append to it. It folds again only after the history has grown by half. Folded rows say
  which id to page with `read_remaining`. Not earlier: a live xhigh TOR run that folded at 60% resent the whole prompt six
  times (30–93 s to first token each) and re-read folded results, twice as slow as a build that never folded;
- when the step's last time budget starts (`deadline`, the last 10 of 30 minutes), adds a final-turn notice once and stops
  running tools: the model writes the answer from what it has read. A model that still asks gets `TIME_BUDGET_SPENT` rows
  and the step's own time limit still applies. Native bridge calls past the deadline get the same code, and each answered
  bridge call counts as progress for the per-turn timer;
- after two turns in a row in which every request was such a repeat, adds the same kind of notice
  (`ALREADY_READ`): the model already has what it asked for.

A task that stops (an error, the time limit, or Stop) keeps the requests of its static reads, never their text, in
`session.resumeReads`. The next attempt, "ลองอีกครั้ง" or a typed "ต่อ", passes them back to `ToolLoop.run` as `seed`: they
run first through the same check, consent and masking as any request, without a model turn, and the prompt says they come
from the previous attempt. They are re-read through the request parser, given back once and then forgotten. While a task
has run for two minutes and is still reading, the first press of the stop button calls `writeNow`, which starts the
same final turn as the deadline; a second press stops the task. "Still reading" (`offerWriteNow` in `src/live-run.ts`) counts tool requests in the stream or a
reading status, because a reading turn often streams a line of its own first; it hides once the final turn has begun.
Each step's trace carries `loop` (folds, repeats, seeded reads, final-turn reason); `run-trace` diagnostics print it, and
an Antigravity conversation that starts over records why (`resetReason`: `prefix-changed`, `identity-changed`,
`runtime-exited`). `plan_update` is asked to travel with the next step's tool requests instead of costing a turn alone.

`npm run eval:long-task:live` runs real long requests through the real service and a real model and prints the same
measures, for comparing two builds on a device.

`npm run eval:long-task` replays the TOR run's reading pattern on the real Skill and documents with the real `ToolLoop`
and `compact()`, and `test/long-task-replay.test.ts` keeps its results (limits only tighten).

## Retry and usage

`PROVIDER_BUSY`, `PROVIDER_NETWORK` and `RUNTIME_EXITED` get three retries at 2/4/8 seconds with 25% jitter and cancellation-aware waits. Compatible API transport errors map to the Desktop codes at the adapter boundary; structured quota codes stop retries. Structured `retry-after` seconds/date or `retryAfterMs` takes precedence, bounded at two minutes. Tests inject delays. Non-transient errors, quota failures and tool effects are not replayed. Usage before a failed provider attempt stays counted, including a dropped retained RPC session recovered once with a fresh conversation.

`/usage` and the command palette open a local ledger for Chat/Draft and native web search, grouped by UTC day/provider/model. Prices are USD per million tokens, keyed by model or `provider:*`, with optional cache-read/write rates. Cache subsets are already included in input totals. Missing cache rates use ordinary input prices with an explicit approximation label; missing model prices remain unpriced. Policy changes do not rewrite past estimates. Daily token/monthly cost warnings appear at 80% of configured budgets and are advisory, not hard spending caps. Missing provider usage, image pricing, OCR resolution, hook prompts, subscriptions and work outside the app are not billing reconciliation.

Validation uses synthetic accounts/documents and actual local Electron/preload/IPC. It does not establish live provider entitlement, production acceptance, install/signing behavior, sandboxing or future phases.

## Extraction, vision, generated images and local observability (Desktop 0.5.38)

- `web_extract(input=public URL)` uses the same bounded, DNS-pinned HTTP reader, proxy, redirect checks, URL privacy
  scan and per-site consent as `web_fetch`. It returns title, article/main text, headings, tables and public links,
  fetched timestamp and `external-untrusted` provenance. No page JavaScript runs. It marks clipped evidence with
  `truncated`; this is a bounded HTML extractor, not a complete document parser, authenticated browser or PDF reader.
- `vision_analyze(input=workspace PNG/JPEG/WebP path,args.prompt=question)` reads at most 8 MB through protected-path,
  no-symlink and file-change checks. `browser_vision(input=session-owned tab,args.prompt=question)` captures the visible
  viewport (at most 1600×1200 and 5 MB), rejects sensitive input/login pages or visible iframes and detects DOM/navigation
  changes around capture. Both require explicit image consent, enabled vision, privacy checks **off** and a supported
  OpenAI/Claude/Gemini connection; strict privacy mode uses reviewed text instead. No policy default changes. The
  analysis call is isolated from the tool session, counts provider usage and returns `EXTRACTED_UNVERIFIED` with a
  source reference. It never constitutes human confirmation. Antigravity/Copilot/compatible transports remain text-only
  for these tools. Pixel analysis accuracy and signed-in provider acceptance remain unmeasured.
- `image_generate(input=prompt,args.model=optional accessible image model)` reuses the existing image-generation
  service for one image on the selected OpenAI/Gemini **API** account. OAuth alone is insufficient. Plan mode refuses
  generation; current permission mode and hooks apply, with prompt privacy checks and outgoing consent. The real
  account model catalog is checked before generation. A returned `generated-local` artifact appears in the session
  image gallery; it is not a workspace write or cloud publication. No API key is requested or logged by the AI.
- Each tool result carries a `traceId`. Bounded local run traces keep tool name, success/error code and milliseconds,
  alongside the run ID, without input/output text, URLs, paths or credentials. The chat's folded **ประวัติเครื่องมือและ
  รหัสตรวจสอบ** shows the last three runs; diagnostics records `tool-call` with the same IDs. This adds no telemetry
  endpoint, external observability dependency or automatic retry of uncertain remote writes.

These tools use existing bundled libraries and Electron capture; no additional runtime/model download or installer
architecture is introduced. Synthetic tests validate orchestration and gates, not real-model answer/image quality.
Google Workspace setup uses the [organization-managed MCP profile](desktop-automation.md#google-workspace-through-an-organization-mcp-server).
