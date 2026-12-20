# STeP Desktop — development reference

For employee setup and everyday use, read the [Desktop guide](../desktop/README.md). This page retains implementation, evaluation, packaging and policy details. Unless a section says repository root, run Desktop commands from `desktop/`.

> Prepared source: Harness **0.7.7** / Desktop **0.6.67**, with the STeP invitation standard, local RSVP/map QR codes and STeP quality documents (QM, QP, Master Lists) in the knowledge search, answer checks on by default, staff feedback, Skill suggestions, the morning summary card and staff-added Skills. Explicit managed policy can still deny capabilities. Native tools remain experimental outside the shipped app. Source/CI artifacts do not establish installer publication; verify [Desktop releases](https://github.com/iisara555/STeP-AI-Harness/releases?q=desktop-v) and the [update feed](https://github.com/iisara555/STeP-AI-Harness/releases/tag/desktop-latest).

Local Electron workspace with Thai chat, Tiptap text editing, SQLite history, conflict-safe proposals, source review, and versioned exports. The shared routing service retains the CLI contract. Graphify is developer tooling only.

Windows startup is an immediate per-user OS setting under General settings, through `startupState` / `startupSet` and `electron/startup.ts`. It uses Electron's [login-item API](https://www.electronjs.org/docs/latest/api/app#appsetloginitemsettingssettings-macos-windows) with the stable NSIS executable path and an explicit registry name. It is never enabled automatically at launch, copied into `USER.md`, or registered by development/isolated test builds. Windows Startup apps can override the effective state. macOS and Linux are not supported by this control.

[App entry](employee-login.md) no longer requires employee Google identity in 0.6.8. Workspace service grants
and AI account sign-in remain separate and optional; retired employee login settings cannot restore the removed gate.

The Phase 2 [governed tool loop](desktop-tool-loop.md) connects Chat/Draft to bounded host tools, document/spreadsheet previews, one-time result consent, questions/plans, backups and `/usage`. It remains a development preview; synthetic validation does not prove live provider access.

The [file and web assistant](desktop-work-assistant.md) gives employees a focused entry into that loop, with a readable action history. It requires `checks.privacy` and governed tools; its initial web and Google access is read-only. It does not establish live model, account or employee-device acceptance.

The same `/usage` dialog also shows [per-account provider quotas, credits and API usage](desktop-provider-usage.md), with explicit refresh, reported units/reset times and separate local estimates. Supported account readers use managed credentials without sending a model prompt; unsupported connections retain local accounting and provider links when available. Claude/Copilot interfaces are experimental, and real-account access remains separately unverified.

Phase 3 adds [context and memory controls](desktop-context-memory.md): `/memory`, workspace instructions/persona/styles, bounded compaction, session fork/search/export/resume, local OCR attachments and administrator-gated image input.

[Long tasks and document workflows](desktop-long-tasks.md) add detached snapshot questions, host-enforced section patches, persistent compaction summaries, bounded continuation of approved plans and a coding workflow with local TypeScript diagnostics. This is unreleased source; live model quality and employee-device acceptance remain separate.

[Learning Inbox](desktop-learning.md) adds `/learn`, pending preference/procedure proposals, version history, disable and rollback. Background review defaults on in the next release; explicit employee opt-out and organization denial still win. Only confirmed lessons enter later tasks. Usage/correction metrics and paired Skill evaluation support review; measured live quality improvement remains unverified.

Phase 5 adds compatible/Copilot profiles, headless drafts, pre-send readiness, command/keybinding controls, on-demand local voice, governed Skill Packs and the LINE draft gateway (`gateway/line/`). Live account/channel/hardware acceptance remains separate.

Vault browser sign-in now follows the [Hermes-style workflow](desktop-vault-hermes.md): automatic saved-login/address fill, trusted save/OTP prompts, host TOTP, external manager adapters and card-fill consent. Enabled release defaults preserve managed denial. Coding tools retain their ordinary permissions unless IT explicitly enables `credentialStorage.blockHostExecution`; this is the same-OS-user host trust boundary, not a code sandbox. Existing stored credentials remain encrypted with the OS-wrapped key.

## Local HTML previews

Workspace HTML and staged artifacts now share the same public-only HTTP(S) request policy (draft): no automatic loopback exception for on-disk files. Local development servers are not reachable from this preview; use a separately authorized development workflow. Inline HTML/CSS/JS and public CDN resources remain supported. DNS checking in a browser request hook does not establish connection-level DNS pinning; full network isolation remains separate.

The right-panel preview converts renderer CSS geometry to native DIP bounds using the application zoom factor. Local HTML defaults to **Fit to panel** (Thai: **พอดีพื้นที่**), with **Actual size** (**ขนาดจริง**) available per tab. Responsive HTML first lays out at the actual panel width; overflowing fixed slides fit width and, when vertical scrolling is locked, height. Below Chromium’s 25% native zoom floor, a temporary isolated-world CSS layout scale is restored on refit, actual-size mode and fullscreen. Source files, sandbox/permission boundaries and ordinary web tabs are unchanged. Long responsive reports retain vertical scrolling. The synthetic `html-preview-smoke.mjs` regression covers zoom, narrow/short windows, resize, reload and fullscreen return; it does not establish employee Windows/macOS acceptance.

## Office tools in Desktop 0.5.27

The host tool loop can create actual XLSX workbooks (`sheet_create`) and editable PPTX decks (`slides_create`) from chat/draft, including a table from earlier conversation turns. Ask mode stages them in **Changes** for review/application; Accept Edits uses the existing write gate and reports `applied` only after writing. Existing files are not overwritten. Leading-zero identifiers remain text and missing facts remain pending confirmation. With tool execution disabled, use the draft's **XLSX** export; CSV is a separate format.

`sheet_read` separates formulas from cached values; `sheet_edit` patches input cells while preserving unrelated ZIP parts and refuses formula/protected cells, macros and signed packages. Recalculate in Excel/LibreOffice and visually review every PPTX page. Creation does not support faithful editing of an existing PPTX. See [Office workflows](office-workflows.md) for bounds, synthetic evidence and the draft `spreadsheet-work` Skill.

The optional CLI Google Workspace connector remains separate. Current Desktop has a native `google_workspace` tool using in-app OAuth/Vault; the [Google Workspace Skill](../skills/common/google-workspace/SKILL.md) supplies service preflight, bounded reads and exact-action write verification. Google Sheets access requires an authorized account and allowed scopes; otherwise import the XLSX. Controlled artifact tests do not establish live model benefit, Google API access or staff-machine PowerPoint compatibility. The local Office additions were included in the 0.5.27 source; installer publication is verified separately in Desktop releases.

## Document exports — Desktop 0.5.29

New invitation letters use the single STeP invitation writing/layout standard from the supplied organization examples, through both the form and explicit conversation requests. Host-validated `documentVariant` is retained with the task; `presentation.invitation` holds optional current-task RSVP/map links and participates in draft revisions/restoration. The model receives only whether each QR is present, never the form's URL. Invitation PDFs use the bundled, hash-verified TH Sarabun PSK faces without relying on system fonts. PNG QR generation and preview are local; only `http`/`https` links are accepted, with no URL fetch, shortening or external QR service. The latest editable blocks supply the letterhead, recipient, signature and contact text in both DOCX/PDF. The Garuda, 16 pt TH Sarabun PSK and QR/signature layout are fixed for invitations; an attached DOCX supplies sample-free context rather than overriding that organization standard. Other document types retain native agency-template handling. Legacy tasks without the subtype keep their saved layout. Synthetic fixtures exercise behavior; live-provider wording and owner acceptance remain separate.

An explicit conversation request for a supported document uses the same host-selected Skill, working template and export layout as its drafting form. Short requests can refer to an unambiguous document type in recent user messages. Discussion, requests for a single section and plan mode stay on their existing paths. The host retains privacy-checked conversation/files and treats previous assistant suggestions as unverified. A different or explicitly new document starts a linked local task, leaving the existing draft untouched; an explicitly referenced draft passes the ordinary privacy and send-consent checks. Consent is bound to the conversation and source as well as the request. A DOCX agency form must still be selected through the form flow. Provider-independent layout is deterministic, but provider content quality and live behavior require separate evaluation.

The six drafting tools use their registered Skills, source checks and working templates. After accepting a proposal, edit the native draft and choose DOCX or PDF. Memos default to **TH Sarabun New** following the supplied form example; the other profiles default to **TH Sarabun PSK**. Both allow a font override and show a local font-availability notice. Fonts are not downloaded or installed automatically. Document body and Skill checks are stored separately: accepting a proposal keeps its review outside the editor/export, tied to the accepted revision. Legacy proposals with recognized review headings are also separated at acceptance.

TOR drafting asks for the depth appropriate to the task and selected example instead of a word or page target. For an OpenAI-compatible TOR request without an administrator-set output limit, the transport omits its usual 8,192-token default; Anthropic-compatible requests retain their required per-call setting. If a compatible transport or Gemini API reports an actual output-token stop and supplies partial text, the host rechecks privacy and continues from a masked, fenced copy within the same authorized task. A configured `modelLimits.maxOutputTokens` is honored without automatic continuation. Privacy blocks, unconfirmed sensitive content, empty, cancelled or obviously repeated continuations fail rather than becoming a completed proposal. Output still depends on model context, runtime and editable-document limits; continuation can require additional provider calls and usage. Synthetic tests do not establish the quality of a live model's TOR.

Export opens the shared native workspace picker when no working folder exists, supports creating the selected folder, and resumes export. Cancel returns without changing the draft or settings. Folder choice is shared across concurrent requests and each document's export has one owner.

Memos use a **1.5 cm-high** Garuda at the left of the first-page letterhead; external letters (including invitation/reply/coordination) use a **3 cm-high** Garuda centered on A4. Choose **No Garuda emblem** for another agency form. TORs, projects, minutes and generic drafts add no emblem automatically. The bundled graphic is offline and preserves its aspect ratio; export sends no additional document or image to AI. See [graphic provenance](third-party-notices/thai-garuda.md).

DOCX uses a first-page header, an editable 29 pt memo title with matching Thai/Latin properties, native paragraphs/tables and live first-page/continuation page-number fields. PDF has a first-page letterhead and the selected face. Install the required font before reviewing or re-exporting. Missing facts remain pending. For a DOCX selected as an agency template, the host stores a session-owned immutable local snapshot, sends only recognized sample-free structure to AI and exports the latest editor using native template styles/graphics/tables/sections. Column counts and recognized meanings must match; native-template PDF is saved from reviewed DOCX in Word. Staff install the template fonts themselves. Controlled source files are never bundled. Synthetic OOXML and Electron checks do not establish current agency-form approval or live AI drafting quality; review the final document in the target Office application before issuing it.

## Connect AI / Setup — Desktop 0.5.27

Both pages share two steps: **choose AI and connect → check the automatic one-message test**. Antigravity is recommended and preselected for users with eligible Google/student access; eligibility and quota still depend on the account. ChatGPT sign-in needs no API key. Gemini API and other key-based services show their own inputs and billing information. Extra services and model/account management are disclosed on demand.

A signed-in account whose test failed is not marked ready. Retry the same connection instead of creating another account. After the test passes, Settings offers Start working; Setup proceeds to the existing usage terms. Connection tests consume one short request each and are not a full model-quality evaluation.

## Desktop 0.5.23 source

The merged source includes a two-part welcome tour, a version/update line beneath the user profile, readable selected document cards, and further Thai receipt mapping. Net-total labels outrank generic sums; VAT rates are not monetary amounts. Subtotal/VAT/total arithmetic reconciles candidates, while references and English dates tolerate common OCR spacing. Sideways-page detection can trigger two additional quarter-turn readings. Detection uses 1280 px (`STEP_OCR_DET_SIDE` overrides); scanned PDFs render at 200 DPI. These settings and extra reads require timing/RAM checks on employee hardware.

The [0.5.21 synthetic report](../experiments/local-thai-ocr/benchmark/QUALITY-RESULTS-2026-10-06.md) measured 50/63 → 59/63 canonical matches on nine images, including two annotated absences, with four wrong/missing fields and two merchant errors escaping review warnings. It is historical evidence for that revision, not a measurement of 0.5.23. Native-text PDFs skip PaddleOCR startup. Real-document acceptance remains **OPEN**; no general image-speed or accuracy guarantee is established.

## Text-to-image generation

Connect an OpenAI or Gemini API-key account, choose **สร้างรูป**, provide a complete brief and select an account-listed image model. Review the result in **ผลงาน** and choose **บันทึกรูป**. API quota is separate from subscription/OAuth access. Reference images, image editing and inpainting are not supported by this Desktop path.

Chat auto-routing keeps Thai text-overview/formatting requests and explicit no-image instructions in chat. Select image mode explicitly for an ambiguous creation request. Known limitation: follow-up image requests and answers to router clarification do not include the original brief in the generation prompt; repeat the complete brief. Synthetic renderer/host/provider fixtures verify selection, consent, display, export, cancellation and error handling; they do not prove live model access, output quality or provider billing.

## Run

Hybrid Skill selection lives in `electron/skill-selection.ts` and is integrated in `WorkService` before answer assembly. Run `node --import tsx --test test/skill-selection.test.ts test/context-efficiency.test.ts` from `desktop/` for selection, actual instruction loading, text scope, continuation, validation and authority regressions. Synthetic provider tests establish host behavior; live selection scores and final-answer quality are separate evidence.

Use Node 24 LTS and Python 3.10+ for repository validation. From the repository root:

```sh
npm --prefix desktop ci
npm run desktop:build
npm run desktop:start
```

Open Settings, select a workspace and team (optional), add a provider connection, then run its explicit connection test. That test sends one short request and may consume provider quota. No credentials are imported from personal CLI installations.

In-app chat on the employee's own Claude plan ("Your plan through Claude Code") runs the official, unmodified Claude Code, and each employee signs in to their own Claude account on Anthropic's page. It is off by default while Anthropic is asked how its Claude Code terms apply (policy `features.claudeSubscription`). Pilot machines turn it on with `scripts/pilot/enable-claude-code.ps1` / `.sh`, and `STEP_CLAUDE_SUBSCRIPTION=0/1` forces it in development. See [docs/claude-subscription.md](claude-subscription.md). With the feature off, existing connections can still sign out and be removed, but cannot connect, list models or chat.

For Claude subscription chat, install Claude Code 2.1.268 or newer yourself, choose Claude → บัญชี Claude, then connect. Claude Code opens the browser and manages authentication; paste a code into STeP only if prompted. Login, status, SDK inference and logout share a per-connection `CLAUDE_CONFIG_DIR` under STeP app data. The installed executable is used for both authentication and SDK requests. STeP does not copy personal Claude credentials, implement OAuth itself, or automatically install Claude Code. API-key chat and the optional external Claude Code handoff remain available. If the runtime is removed, reinstall it before signing out so it can clear its credential store. Live Pro access and macOS credential isolation require separate live validation; automated tests do not prove subscription entitlement.

## Verification

Bounded clean-read transmission consent lets employees approve a source scope for one loop and revoke it from the composer. When `checks.privacy` is on (it is off by default, see [organization checks](desktop-policy.md#organization-checks-checks)), privacy checks run on every result; new scopes, masking, document/MCP/command/write results and business actions retain their own gates. Administrators can disable the scoped choice with `transmissionConsent.allowRunScope=false`.

```sh
npm test
npm run validate
npm run desktop:test
npm --prefix desktop run build
cd desktop
node test/electron-smoke.mjs
npx tsx test/runtime-probe.ts
powershell -NoProfile -File test/office-smoke.ps1
```

Unit tests use fake generation, real routing, SQLite and export libraries. The Desktop test command runs at most two test files concurrently to bound competing runtime processes. Electron smoke tests exercise actual IPC, editing, version restore and themes without authenticating providers. Runtime probes initialize the bundled protocols without sending prompts. These checks do not prove live account access, quota handling, macOS support, or broad document layout coverage. The optional Windows Office smoke requires Word, Excel and PowerPoint and opens only synthetic exports.

### Office Skill comparison with ChatGPT/Codex OAuth

From the repository root, run `npm run desktop:eval:skill-benefit -- --self-test`, then `--list` and `--connection 1 --probe`. These send no model prompts. Explicit `--live` runs three WITH/WITHOUT Skill pairs per account-listed model using the existing Desktop OAuth profile, the same host Office tools, isolated sessions and a persistent call ledger outside the checkout. No API key or model judge is required. For this task's two prior cloud attempts include `--prior-calls gpt-6-astra=2`; use one machine per account and keep the entire results folder when resuming. See [Windows/macOS instructions and limits](cloud-model-eval-setup.md). This source-only runner does not establish model benefit, PowerPoint rendering, all coauthoring cases or real-document acceptance; those remain unrun.

### Golden-set evaluation (live model)

Run whenever a model, Skill, source or prompt changes. It sends the three synthetic tasks from `docs/harness-quality-axes.md` through the real router, Skill loading and `WorkService`, grades each draft against `eval/golden.json`, and writes `eval-results/<time>-<provider>/report.md` plus every draft for a person to read. It consumes provider quota; the key is read from the environment only and never written to the report.

```sh
cd desktop
STEP_EVAL_APPROVE_LIVE=1 STEP_EVAL_PROVIDER=claude STEP_EVAL_API_KEY=... STEP_EVAL_RUNS=1 npm run eval:golden
```

`STEP_EVAL_MODEL` picks a model and `STEP_EVAL_ONLY=TOR-SYN-01` limits scenarios. The rubric catches critical failures (invented budget split, approval claims, invented dates, audit guarantees) and obvious omissions; it is not a quality certificate.

`npm run eval:features` runs the offline feature matrix without credentials or quota. Live mode requires `STEP_EVAL_MODE=live` plus explicit approval and named auth. Claude Code OAuth uses `STEP_EVAL_AUTH=subscription` and an explicitly authorized `STEP_EVAL_CLAUDE_PROFILE`; no credential is copied.

## Distribution

`npm run package` creates an unpacked app. `npm run dist:win` creates an NSIS installer. `npm run dist:mac` must run on a macOS build host for each architecture. Published installer builds and organizational rollout approval are separate. Current macOS builds use ad-hoc signing and are not Apple Developer notarized; clean-machine and organization acceptance remain required. Employees use their approved internal distribution channel.

### Installer preflight

In GitHub Actions, open **Build STeP Desktop installers**, choose the branch to test, and leave **publish** unchecked. The **step-desktop-preflight-*** artifacts contain Windows or Mac check results and the file manifest. The Windows job checks Authenticode and scans the NSIS installer and packaged app when Defender is active. The Mac job checks the app's signature, Gatekeeper assessment, and notarization tickets for the app and DMG. A publish job verifies the exact files against the preflight manifest, including the updater metadata and blockmaps, before uploading them.

Invalid signatures, Defender detections or scan errors, and mismatched release artifacts stop the workflow. The default run reports unsigned builds, an unavailable Defender scanner, and missing Apple tickets. Enable **require_trusted_installers** for a test run, or set the repository variable `STEP_DESKTOP_REQUIRE_TRUSTED_INSTALLERS=true` to enforce it for every run, including tag releases. This requires a valid Windows signature, a clean Defender scan with refreshed definitions, and a notarized Mac app and DMG. SmartScreen reputation, Microsoft Store certification, and first-open behavior on an employee machine still need their respective acceptance checks.

Configure platform-specific signing secrets `WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD` and `MAC_CSC_LINK` / `MAC_CSC_KEY_PASSWORD` in GitHub. The existing `CSC_LINK` / `CSC_KEY_PASSWORD` remain the fallback. With a Mac certificate and `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID`, the workflow notarizes the signed DMG, staples the ticket, and regenerates its updater metadata before preflight. Treat the dry-run artifacts as test files. The publish workflow separately requires the organization Google sign-in configuration.

### Windows MSIX for Microsoft Store

**Build and verify STeP Desktop MSIX** runs on Desktop pull requests and can be run manually in GitHub Actions. It packages the existing x64 app for Windows 10 version 2004 or later, using the Windows SDK. The workflow signs a temporary copy with a disposable certificate on the hosted Windows runner. It tests package installation and activation, opens a synthetic task and settings from the unpackaged app, and checks that in-app upgrades defer to Microsoft Store. The verification artifact includes the installation log and a Windows App Certification Kit report when the runner can produce one. To save about 8 minutes, a pull request runs the certification kit only when it changes packaging: the workflow, `desktop/scripts/package-msix.ps1`, `desktop/test/verify-msix.ps1`, `desktop/build/`, or `desktop/package.json` / `package-lock.json` (so every version bump runs it). Manual runs, Store submissions included, always run it. The preview package uses a test identity for CI.

1. In [Partner Center](https://partner.microsoft.com/dashboard), open the existing MSIX product or reserve the app name under the authorized publisher account. Copy **Package/Identity/Name**, **Package/Identity/Publisher**, and **Package/Properties/PublisherDisplayName** from Product identity into repository Actions variables `STEP_MSIX_IDENTITY_NAME`, `STEP_MSIX_PUBLISHER` and `STEP_MSIX_PUBLISHER_DISPLAY_NAME`, respectively.
2. Run the workflow from `main` with **store_submission** checked. It uses the existing `GOOGLE_DESKTOP_CLIENT_JSON` secret and organization routing variables. Download **step-desktop-msix-Store-unsigned** and verify the SHA-256 listed alongside the package. Store package versions use `(major + 1).minor.patch.0`, so Desktop 0.6.42 maps to 1.6.42.0. The fourth component is reserved for Microsoft.
   Once the matching Desktop release is published, selecting **attach_to_release** also publishes the verified Store package and SHA-256 file as versioned release assets.
3. Run the Windows App Certification Kit on a representative Windows client if the job did not produce a report. In Partner Center, upload the unsigned Store MSIX, fill in the listing and privacy details, and explain the `runFullTrust` capability for the desktop app and its local integrations. Submit for Microsoft certification and signing. Complete the first publication in Partner Center. For subsequent free-app releases, GitHub Actions can send the verified MSIX through the Microsoft Store Developer CLI after the publisher authorizes a Microsoft Entra application for Partner Center. The current workflow exports the package for manual submission. Use the official Store product link in the staff Google Space after the listing goes live.

The Store build uses the existing Windows profile location. Before a staff migration pilot, close the EXE app and back up its profile. Install from the Store, then check a saved task, local files and an existing sign-in on the same Windows account before removing the EXE. Repeat on the organization-managed Windows configuration. Store updates apply to MSIX and Start at login is unavailable in that build. The GitHub update feed continues to serve the NSIS and Mac installers.

See [MSIX package requirements](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/app-package-requirements), [Store readiness checklist](https://learn.microsoft.com/en-us/windows/apps/publish/store-readiness-checklist), [Windows App Certification Kit](https://learn.microsoft.com/en-us/windows/uwp/debug-test-perf/windows-app-certification-kit), and [Store update automation](https://learn.microsoft.com/en-us/windows/apps/publish/msstore-dev-cli/github-actions).

### Updates

The GitHub EXE and DMG builds check for updates in the app. The app checks the `desktop-latest` release of this repository 15 seconds after opening and every 4 hours, downloads a newer version in the background, and shows **รีสตาร์ทเพื่ออัปเดต** above the profile (or in the title bar when the sidebar is hidden). Windows installs a downloaded update on quit; the macOS verified ZIP flow requires the explicit restart action. The version/status line beneath the user's name checks immediately when clicked or installs an already downloaded update; STeP menu → ช่วยเหลือ → ตรวจหาอัปเดต also checks immediately. Policy feature `autoUpdate` turns this off. The MSIX build receives updates from Microsoft Store.

To publish a version, bump `version` in `desktop/package.json` and its lockfile, add the version's in-app notes in `src/whats-new.ts`, and update the README version and CHANGELOG. Then push the tag `desktop-v<version>` or run the workflow by hand with **publish** ticked; a version is published only once. The `Build STeP Desktop installers` workflow builds and tests the Windows x64 and macOS Apple silicon installers, publishes the `desktop-v<version>` release, and replaces the files of `desktop-latest`. From Desktop 0.5.18, macOS uses the verified ZIP update flow for the current ad-hoc signed builds. In 0.5.27, network/download/feed/checksum failures offer Retry update inside the app; they no longer automatically redirect to GitHub. Manual fallback is reserved for a bundle that cannot be replaced (DMG, translocation, permissions), or legacy native signature validation. Move the app to an Applications folder you can write to, reopen and retry. Older installed updaters keep their previous behavior until upgraded, so a one-time manual upgrade may still be needed. Signing/checksum checks are preserved.

### Optional local Thai OCR

The base STeP Desktop installer intentionally does **not** include Python, PaddlePaddle or OCR model weights. Employees who never use receipt OCR therefore do not download or install that runtime. The small STeP OCR application code and requirements are included so the Receipt page can install the component later.

When an employee opens **ตรวจใบเสร็จ AFP** and chooses **ติดตั้ง OCR**, STeP Desktop downloads a pinned Python build, verifies its SHA-256 checksum, installs PaddlePaddle and the Thai OCR requirements into the employee's app-data folder, and prepares the OCR models. The component remains local to that user and can be retried cleanly after a partial failure. Receipt recognition continues to bind only to `127.0.0.1`; original receipt files are not uploaded to an OCR web service.

The automatic component currently supports Windows x64, macOS Apple silicon, and Intel macOS. Intel macOS uses the last PaddlePaddle CPU build supported by that architecture.

### AI reading of the receipt image

The receipt page leads with document usability, detected type, a suggested expense
category and next steps. OCR and optional vision fill the existing form; source-backed
Thai digits, valid dates and money are formatted without filling absent values. Vision
also transcribes expense item descriptions. The local fallback reads the explicitly
labelled item table, skipping column headings and numeric cells, never the merchant
name. Cash-bill mapping preserves book/bill numbers and Thai month dates and excludes
the buyer section from issuer candidates. Category suggestions reference the registered AFP
circular and remain recommendations after human checking (for example, drinking water
can suggest B10; generic drinks cannot). Mixed categories or insufficient purpose stay
unresolved. BV suggestions require a date on/after the registered 1 September 2026 change.
The receipt alone cannot identify an approved project budget. Rules not represented
in the registered source must be confirmed with AFP; no live policy validation or
payment approval is claimed.

Review/correct the populated form, then use the single existing source-comparison
checkbox. Only selected, source-compared values become `SOURCE_FACT`; unchecked manual
entries are `USER_INPUT`, while raw OCR/vision and alternatives remain
`EXTRACTED_UNVERIFIED` even if they agree. There are no per-field confirmation requirements. Editing an expense
description, purpose, type or category withdraws the confirmation too. The employee page
shows the source on the left and three review sections on the right (stacked on narrow
windows): corrections before claiming, next actions, and five basic receipt elements.
Ordinary value editing and optional category/purpose correction are disclosures within
those sections. Engine candidates, raw evidence and pilot controls are not exposed on
the employee page; raw readings remain in the draft/handoff provenance. Saving and
chat handoff are optional. Handoff requires mandatory fields, human confirmation and
an effectively ready AI connection. Failed submission retains the form for retry.

For administrator pilots use the existing [benchmark tooling](../experiments/local-thai-ocr/benchmark/README.md)
and record evidence in TEST-PLAN. The existing local-only reading, scoring module and
private JSON export host APIs remain available to tooling and synthetic smoke tests;
they are no longer employee-page controls. Initial OCR suggestions, review flags and
elapsed recognition time are preserved independently from human corrections. Export
requires source-compared human answers. Real input images and reports must be outside
Git checkouts; path checks resolve symlinks and Git ancestors. A single document or a
synthetic fixture does not close acceptance or establish model accuracy. RAM on
employee hardware remains a separate pilot measurement.

With policy features `vision` and `receiptVision` on (the default) and `checks.privacy` off, an image-capable connection reads the receipt image after a one-time consent. Gemini API/organization CLI uses its advertised ACP image capability; **Gemini via Antigravity, compatible endpoints and Copilot currently use text-only transports**. The page displays the selected reading mode, including after OCR startup and installation. Full-page images fit within 1800 px; a single-page image also supplies three overlapping header, item-table and total crops taken from source pixels, fitting within 2048 px without upsampling. Images are numbered and crops refer to full-page coordinates so repeated rows are not separate evidence. Decoded images are limited to 24 million pixels, encoded images to 4 MB each and 12 MB combined. Receipt PDFs use the selected byte snapshot and reject more than three pages rather than silently truncating them. With an image-capable connection, AI-only reading is available without local OCR. With `checks.privacy` on, no image is sent.

Handwritten fields prefer Vision suggestions while OCR remains an independent comparison. The form reducer protects manual edits, including intentionally cleared values. The bounded JSON contract accepts only typed extraction fields, booleans, finite self-reported confidence in [0,1], at most 100 item rows and normalized in-page regions; malformed roots and oversized tables fail rather than silently truncate. Transport-level JSON-schema enforcement varies by provider runtime; local parsing remains mandatory. Focus moves the preview to a proposed region, including the matching PDF preview page, when available. Uncertain fields and contradictory rules remain visible; confidence is not calibrated accuracy. One final human confirmation covers the selected form, with any edit revoking it.

Local rules compare money in integer satang, Thai amount words, the tax-ID check digit, quantity × unit price when all three numbers are observed, and item sums only against an explicitly transcribed table total before document-level adjustments. Missing values are never calculated. Fractional-satang products require a known rounding rule, and VAT-at-7% is advisory rather than a universal tax-policy test. A numeric contradiction permits one independent image re-reading within the same timeout, cancellation and consent. Previous numeric answers are withheld from that request; both readings are retained as unverified evidence. Failed re-reading retains the flagged first reading; cancellation publishes neither. Raw Vision rows/readings remain `EXTRACTED_UNVERIFIED` even after the selected form is confirmed. Confirmation records transcription comparison, not authenticity or financial approval.

Vendor-master matching awaits an organization-confirmed current data source. Fuzzy name similarity and checksum validity cannot establish merchant identity. No internal MIS records or real receipts are bundled. Automatic deskew/contrast adjustment and measured handwriting accuracy on employee hardware remain pilot work; the synthetic/mocked checks do not close local OCR acceptance.

Receipt completeness now displays five preliminary general elements: payee name and issuer address; payment date; expense items; amount in digits and words; and receiver signature. Unknown item/signature observations are warnings rather than omitted checklist rows. Issuer address and amount words are separately editable source fields, leaving the seven-field OCR benchmark protocol intact; intentional manual blanks cannot be replaced by delayed AI. The summary names present, missing and uncertain elements separately from arithmetic conflicts and AFP category acceptance. Its general-element basis still requires AFP confirmation for the exact document type.

Vision signature metadata records only presence in a labeled receiver, issuer or buyer space, with observation, confidence and proposed region. An affirmative or negative observation needs both a region and evidence; otherwise it stays uncertain. Buyer signing cannot satisfy receiver signing. A typed uncertain receiver overrides a legacy positive feature rather than silently passing. Signature-state corrections revoke the single final confirmation and survive delayed readings. Selected human-confirmed present/absent observations have `visible-presence-only` scope; raw Vision observations stay `EXTRACTED_UNVERIFIED`. Neither these observations nor receipt completeness authenticates a signer or establishes payment authority.

For a text-only connection, local OCR is required. After opening a receipt, the connected AI automatically reconciles existing OCR candidates, including the source-backed expense description, after the existing text-transmission consent. Masking and typed candidate-token restrictions remain enforced. The AI may correct a selected OCR candidate but cannot overwrite manual edits, invent missing values or recover text that OCR never read from the image. Real handwriting/image accuracy remains subject to pilot acceptance; use an image-capable connection such as Gemini API to read the original directly.

The editable document type comes from the AI or printed heading. Source-backed AFP requirements feed the corrections and next-action lists; five basic elements are displayed separately. Category suggestions and unknown rules require AFP confirmation. The page prepares documents; it is not an approval.

## Boundaries

`autoRouting`, `checks.privacy` and `checks.authority` are off by default. Managed policy controls them; attachment, memory, receipt and tool consent retain their own rules. Do not describe optional checks as active for every request.

- Conversation history and drafts are local application data, not diagnostic logs. API secrets use Electron secure storage. Most provider-managed authentication uses an isolated runtime profile. Experimental Antigravity uses a shared native OS keyring: configuration isolation does not isolate Google identities, and STeP disconnect does not log out that native account. See [current compatibility blocker](antigravity-adapter.md).
- Ordinary document attachments send extracted, reviewed text and block unsupported/incomplete extraction. Receipt vision and the separate managed image-input control can transmit original image pixels under their own policy/consent gates; text masking does not redact pixels. One source attachment per request preserves one-source Playbook constraints.
- The host rejects file, shell and action requests from provider runtimes and exposes no external submission or publishing IPC. A separate public retrieval run enables only native web search after privacy and authority checks. Runtime restrictions still require adversarial live verification. Export happens through host code.
- DOCX/PDF/Markdown preserve headings, lists, bold, italic and tables (Markdown tables from the model become real tables in the editor, at most 500 rows by 30 columns, no merged cells). Generic Word/PDF exports retain TH Sarabun New 16 pt; document-tool fonts follow the choices described above. HTML break tokens from model Markdown map to native hard breaks; arbitrary HTML stays text. A4 body margins are left 3 cm, right 2 cm, top 2.5 cm and bottom 2 cm; a first-page Garuda starts at 1.5 cm from the top. Missing local fonts can cause substitution, so inspect the notice, install the required face and re-export before reviewing layout. XLSX puts each table on its own sheet (bold header, borders, filter, frozen header; plain numbers become numbers, codes with a leading zero stay text) and the rest of the draft as clean text. To use it in Google Sheets, upload the XLSX to Google Drive and open it with Google Sheets. PPTX puts tables on their own slides and paginates text; this is not an Office layout editor.
- Graph edges are navigation aids, never authoritative evidence. Use `node scripts/graphify-local.js build` from the root and verify inferred edges against source.
- Native Windows/macOS CI builds validate installer creation for the tagged revision; they do not prove every provider account, clean-machine installation, receipt accuracy or staff workflow. Provider/hardware acceptance and organizational rollout remain separate.
- Drafting rules and the Skill go to each runtime's system instructions (Claude `systemPrompt`, Codex `developerInstructions`, Gemini `GEMINI_SYSTEM_MD`); request, sources, conversation and draft travel in tagged sections that source text cannot open or close.
- A busy service, dropped connection or exited runtime is retried twice; quota and sign-in failures are not. A Playbook that stops keeps its finished steps, and "ลองอีกครั้ง" continues from the step that stopped. Up to three tasks in different Workspaces may run at once.
- A follow-up that revises a draft is routed on its own text for the authority check, so an approval request cannot ride on an earlier allowed route.
- Gemini sign-in: since 18 June 2026 Google serves Gemini CLI only to API keys and Gemini Code Assist Standard/Enterprise licenses. Personal Google accounts and Google AI Pro/Ultra must use a Gemini API key; the sign-in option requires the organization's Google Cloud project.


### Claude Console OAuth

STeP Desktop รองรับ OAuth แบบ official ผ่าน Anthropic `ant` CLI โดยใช้ `ant auth login` และเก็บ profile แยกต่อ connection ใน app data ผ่าน `ANTHROPIC_CONFIG_DIR`. Claude Agent SDK อ่าน profile เดียวกันโดยตรง จึงไม่ต้องคัดลอก OAuth client ID, อ่าน token file หรือบันทึก access/refresh token ในฐานข้อมูลของ STeP

Anthropic ไม่มีตัวติดตั้ง `ant` สำหรับ Windows ถ้าเครื่องยังไม่มี `ant` STeP Desktop จะดาวน์โหลด release ทางการ v1.36.0 จาก `github.com/anthropics/anthropic-cli` (MIT) เมื่อผู้ใช้กดเชื่อมต่อหรือกด “ติดตั้ง ant CLI” ตรวจ SHA-256 ที่ปักไว้ในโค้ด และตรวจใน profile ชั่วคราวว่าเป็น `ant` 1.5 ขึ้นไปที่รองรับ OAuth ก่อนติดตั้งไว้ที่ `components/ant` ใน app data ถ้า `ant` ของผู้ใช้เองอยู่บน PATH จะใช้ตัวนั้นก่อน

โหมดนี้ใช้ Claude API workspace/usage ของ Claude Console ไม่ใช่โควตา Claude Pro/Max. การใช้แพ็กเกจ Pro/Max ภายในแอปเป็นการเชื่อมต่อแยก ("แพ็กเกจของคุณผ่าน Claude Code" เฉพาะเครื่อง Pilot) ดู [docs/claude-subscription.md](claude-subscription.md)
## Managed organization policy

Desktop permissions, hooks and adaptation controls are documented in [desktop-policy.md](desktop-policy.md).

## DOCX presentation controls

DOCX export defaults to saraban for document tools and report for general drafts, with book available explicitly. Presentation controls are revisioned with the draft. Thai word-break opportunities are inserted into a detached export copy only and can be disabled. The bundled genuine Sarabun families retain their own licenses, are checksum-verified and embedded with all four faces; no system font installation is performed. Agency-template layout controls remain locked.

The structure toolbar supports Title, Heading 1–3, quote, caption, explicit page break, native list nesting/start, and owned PNG/JPEG images. Image IDs and presentation metadata persist with saved versions; forks copy their own asset IDs. Files are imported only with the native picker and host path policy, dimension/byte limits, metadata stripping and checksum checks. No remote image fetch or free-form Word XML/field instructions are accepted.

TOC is opt-in and appears after the leading Title. Header/footer text is bounded plain text; page styles are `none`, `thai` (the existing default for document tools) and `arabic-total`, with footer-center/footer-right/header-right placement. New DOCX presentation features are not silently dropped in other formats: the app asks for DOCX or for those options to be turned off. Images work in DOCX/PDF, while Markdown/XLSX/PPTX report unsupported images. Native templates retain their original sections and supported fields. Word is asked to refresh fields when opening; if needed, right-click the TOC/page field and choose **Update Field**, updating the entire TOC after structural edits.

For reproducible synthetic Windows acceptance, run `node --import tsx scripts/thai-docx-qa.mjs` from `desktop/`, then `powershell -NoProfile -ExecutionPolicy Bypass -File test/word-document-qa.ps1 -Directory release/qa/thai-docx`. The optional script opens hidden Word automation, updates fields, exports PDFs and records page/TOC counts. Render each PDF with `pdftoppm -png` and inspect every page. Keep generated and private reference files under the ignored `desktop/release/qa/` directory. CI/XML, native Windows Word, native macOS Word and real agency-form acceptance are distinct checks; do not report one as evidence for another.

## Shared Gemini receipt service (unreleased)

Receipt image reading can use the [central Gemini service](../gateway/receipt/README.md), independently of the chat account. The host rasterizes/bounds the selected snapshot, obtains an encrypted work-account ID token, asks in-app transmission consent and sends images with full-page/crop coordinates. The gateway fixes Gemini's prompt/schema/model and reserves persistent organization/person quotas before a call. No organization Gemini key is included in Desktop. `receipt-cloud.test.ts` and `receipt-cloud-smoke.mjs` cover synthetic service and Electron flows; `gemini-api-smoke.mjs` also verifies the existing separate per-user API path. No live accuracy or billing claim follows from fixtures. The four-type/three-answer UI remains an offline prototype.
