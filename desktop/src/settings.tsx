import { useEffect, useState, useCallback, useRef } from 'react';
import {
  Building2,
  Check,
  Download,
  FileSearch,
  FolderOpen,
  KeyRound,
  Minus,
  Monitor,
  Moon,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  UserRound,
} from './icons';
import { AIConnections } from './ai-connections';
import { CredentialSettings } from './credential-settings';
import { DeveloperDiagnostics } from './developer-diagnostics';
import { StartupSettings } from './startup-settings';
import { WebMove } from './web-move';
import { explainError, initial, shownDate } from './messages';
import { Avatar, pickableAvatars } from './avatars';
import type { LocalWhisperModelId, LocalWhisperProgress, LocalWhisperStatus, Snapshot } from './types';
import { language, localized, t, teamName } from './i18n';
import { INTERACTION_STYLES, LANGUAGE_STYLES, interactionStyleId, languageStyleId } from './speaking-styles';
import { downloadSizeLabel } from './download-size';

/** Plain names for the policy switches; the technical keys are listed under the administrators' fold. */
const featureNames: Record<string, string> = localized({
  vault: 'บันทึกและใช้ข้อมูลบัญชี',
  googleWorkspace: 'เชื่อมบัญชี Google Workspace ของพนักงาน',
  morningBrief: 'การ์ดสรุปเช้านี้ (นัดและงานวันนี้)',
  toolLoop: 'ให้ AI ใช้เครื่องมือหลายขั้นตอน',
  autoMode: 'โหมดอัตโนมัติเต็มรูปแบบ',
  shellByAi: 'ให้ AI รันคำสั่งในเครื่อง',
  autoMerge: 'รวมงานโค้ดอัตโนมัติ',
  autopilot: 'ให้ AI ทำงานต่อเองหลายขั้น',
  sandbox: 'รันคำสั่งในกล่องแยก (Docker)',
  mcp: 'เครื่องมือเสริม MCP',
  lineGateway: 'เชื่อมต่อ LINE',
  vision: 'ให้ AI อ่านรูปภาพ',
  voice: 'สั่งงานด้วยเสียง',
  dictation: 'พิมพ์ด้วยเสียงในเครื่อง',
  copilot: 'เชื่อมต่อ GitHub Copilot',
  compatibleProviders: 'บริการ AI ที่ผู้ดูแลกำหนดเอง',
  providerPresets: 'บริการ AI อื่นที่รู้จัก (OpenRouter, Groq ฯลฯ)',
  headless: 'สั่งงานแบบไม่เปิดหน้าต่าง',
  skillPacks: 'เปิด Skill Pack ที่ผู้ดูแลรับรอง พร้อม Hooks และ Agent',
  staffSkills: 'ใช้ Skill ที่ทำเองได้เมื่อตรวจผ่าน',
  feedback: 'ให้พนักงานแจ้งปัญหาและข้อเสนอแนะถึงผู้ดูแล',
  cron: 'งานตั้งเวลา',
  coordinator: 'ให้ AI แบ่งงานย่อยให้ผู้ช่วยหลายตัว',
  memoryTeam: 'ความจำที่ใช้ร่วมกันในทีม',
  autoRouting: 'เลือก Skill และถามข้อมูลที่ขาดให้อัตโนมัติ',
  hybridSkillSelection: 'เลือก Skill ที่เหมาะกับงานก่อนตอบ',
  chatClarification: 'ถามก่อนเมื่อคำขอเข้าได้หลายงาน',
  skillSuggestions: 'แนะนำ Skill เหนือช่องพิมพ์',
  receiptVision: 'ให้ AI อ่านภาพใบเสร็จ',
  autoUpdate: 'อัปเดตแอปอัตโนมัติ',
  knowledgePackRefresh: 'อัปเดตคลังความรู้ STeP ออนไลน์',
  localWhisper: 'ตัวถอดเสียงในเครื่อง (ออฟไลน์)',
  claudeSubscription: 'ใช้แพ็กเกจ Claude Pro/Max',
  developmentMode: 'ให้พนักงานเปิดโหมดนักพัฒนา',
  learningReview: 'ทบทวนหาบทเรียนอัตโนมัติ',
  ocrTrial: 'บันทึกผลทดลอง OCR สำหรับทีมนำร่อง',
  answerCheck: 'ตรวจคำตอบเรื่อง STeP กับเอกสาร',
  skillReview: 'ตรวจงานกับขั้นตอนของ Skill ก่อนส่ง',
  autoEffort: 'ปรับระดับการคิดตามขนาดงาน',
  maintenance: 'ตรวจข้อมูลที่จำ บทเรียน และ Skill ทุกวัน',
  antigravityNativeBridge: 'ตัวเชื่อม Antigravity ในเครื่อง (ทดลอง)',
  nativeToolCalls: 'ให้ AI แบบ OpenRouter เรียกเครื่องมือแบบ native (ทดลอง)',
});

/** The policy switches in a few plain groups, so staff can scan them; switches not listed fall into the last group. */
const POLICY_GROUPS: [string, string[]][] = [
  [
    'การทำงานของ AI',
    [
      'toolLoop',
      'autoMode',
      'autopilot',
      'coordinator',
      'autoRouting',
      'hybridSkillSelection',
      'chatClarification',
      'skillSuggestions',
      'autoEffort',
      'answerCheck',
      'skillReview',
      'vision',
      'receiptVision',
      'voice',
      'dictation',
      'localWhisper',
      'cron',
    ],
  ],
  ['ข้อมูลและความเป็นส่วนตัว', ['vault', 'memoryTeam', 'learningReview', 'maintenance']],
  [
    'ส่วนเสริมและการเชื่อมต่อ',
    [
      'googleWorkspace',
      'morningBrief',
      'mcp',
      'lineGateway',
      'copilot',
      'compatibleProviders',
      'providerPresets',
      'skillPacks',
      'staffSkills',
      'feedback',
      'ocrTrial',
    ],
  ],
  [
    'การอัปเดตและนักพัฒนา',
    ['autoUpdate', 'knowledgePackRefresh', 'developmentMode', 'claudeSubscription', 'shellByAi', 'autoMerge', 'sandbox', 'headless'],
  ],
];
function policyGroups(features: Record<string, boolean>) {
  const names = Object.keys(features),
    listed = new Set(POLICY_GROUPS.flatMap(([, keys]) => keys));
  return POLICY_GROUPS.map(([title, keys], i) => ({
    title,
    names: [...keys.filter(key => names.includes(key)), ...(i === POLICY_GROUPS.length - 1 ? names.filter(key => !listed.has(key)) : [])],
  })).filter(group => group.names.length);
}

export function SettingsPanel({
  initialPage,
  vaultOrigin,
  snapshot,
  localWhisper: externalWhisper,
  whisperProgress,
  call,
  refresh,
  close,
  onError,
  openWizard,
  openTour,
  onBusy,
  onDirtyChange,
  selectedConnectionId,
  selectionScope,
  onSelectConnection,
  selectionDisabled,
}: {
  initialPage: 'general' | 'ai' | 'credentials';
  onDirtyChange?: (dirty: boolean) => void;
  selectedConnectionId?: string;
  selectionScope?: 'task' | 'new';
  onSelectConnection?: (id: string) => Promise<void>;
  selectionDisabled?: boolean;
  vaultOrigin?: string;
  /** Whether an operation (connecting an account, testing a key) is running, so the app keeps the panel while it does. */
  onBusy?: (busy: boolean) => void;
  openWizard: () => void;
  openTour: () => void;
  snapshot: Snapshot;
  localWhisper?: LocalWhisperStatus | null;
  whisperProgress?: LocalWhisperProgress | null;
  call: (method: string, input?: any) => Promise<any>;
  refresh: () => Promise<Snapshot | undefined>;
  close: () => void;
  onError: (error: unknown) => void;
}) {
  const [assistant, setAssistant] = useState(snapshot.settings.assistant),
    [team, setTeam] = useState(snapshot.settings.team),
    [theme, setTheme] = useState(snapshot.settings.theme);
  const [userName, setUserName] = useState(snapshot.settings.userName || ''),
    [personality, setPersonality] = useState(snapshot.settings.personality || 'coworker'),
    [assistantTone, setAssistantTone] = useState(snapshot.settings.assistantTone || ''),
    [avatar, setAvatar] = useState(snapshot.settings.avatar || '');
  const [interactionStyle, setInteractionStyle] = useState(interactionStyleId(snapshot.settings.interactionStyle)),
    [languageStyle, setLanguageStyle] = useState(languageStyleId(snapshot.settings.languageStyle));
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [avatarError, setAvatarError] = useState<unknown>();
  const [settingsSearch, setSettingsSearch] = useState('');
  const [chatLanguage, setChatLanguage] = useState(snapshot.settings.chatLanguage || 'auto');
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<unknown>();
  const [outputStyle, setOutputStyle] = useState(snapshot.settings.outputStyle || '');
  const [outputStyles, setOutputStyles] = useState<string[] | null>(null);
  const [knowledgePack, setKnowledgePack] = useState<{
    enabled: boolean;
    source: 'bundled' | 'pack';
    packVersion?: string;
    publishedAt?: string;
    lastCheckedAt?: string;
    documentCount?: number;
    updated?: boolean;
  } | null>(null);
  const [knowledgePackNote, setKnowledgePackNote] = useState('');
  const [knowledgePackError, setKnowledgePackError] = useState<unknown>();
  const [whisperState, setWhisperState] = useState<LocalWhisperStatus | null>(externalWhisper ?? null);
  const [whisperModel, setWhisperModel] = useState<LocalWhisperModelId>(externalWhisper?.modelId || 'typhoon-asr-realtime');
  const [whisperNote, setWhisperNote] = useState('');
  const [whisperError, setWhisperError] = useState<unknown>();
  const [busy, setBusy] = useState('');
  useEffect(() => {
    if (externalWhisper) {
      setWhisperState(externalWhisper);
      if (externalWhisper.installed) {
        setWhisperModel(externalWhisper.modelId);
      } else {
        const preferred =
          externalWhisper.availableModels?.find(m => m.recommended && m.supported)?.id ||
          externalWhisper.availableModels?.find(m => m.supported)?.id;
        if (preferred)
          setWhisperModel(prev => (externalWhisper.availableModels?.some(m => m.id === prev && m.supported) ? prev : preferred));
      }
    }
  }, [externalWhisper]);
  const panelRef = useRef<HTMLDivElement>(null),
    footerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const panel = panelRef.current,
      footer = footerRef.current;
    if (!panel || !footer) return;
    const resize = () => panel.style.setProperty('--settings-footer-height', `${Math.max(80, footer.offsetHeight) + 16}px`);
    const observer = new ResizeObserver(resize);
    observer.observe(footer);
    resize();
    return () => observer.disconnect();
  }, []);
  const credentialBusy = useCallback((active: boolean) => setBusy(active ? 'credentials' : ''), []);
  const developerAccess = Boolean(snapshot.features?.developmentMode && snapshot.settings.developmentMode);
  // New users land on AI connections when none exist; otherwise on general settings.
  const [page, setPage] = useState<'general' | 'ai' | 'credentials' | 'appearance' | 'privacy' | 'policy' | 'developer'>(
    initialPage === 'credentials'
      ? 'credentials'
      : initialPage === 'ai' || (snapshot.settings.onboarding && !snapshot.connections.length)
        ? 'ai'
        : 'general',
  );
  const initialPageRef = useRef(initialPage);
  useEffect(() => {
    if (initialPageRef.current !== initialPage || initialPage === 'credentials') setPage(initialPage);
    initialPageRef.current = initialPage;
  }, [initialPage, vaultOrigin]);
  useEffect(() => {
    if (!developerAccess && page === 'developer') setPage('ai');
  }, [developerAccess, page]);
  useEffect(() => {
    if (page !== 'general') return;
    let active = true;
    setOutputStyles(null);
    void call('contextStyles')
      .then(styles => {
        if (active) setOutputStyles(styles);
      })
      .catch(error => {
        if (active) onError(error);
      });
    setKnowledgePackError(undefined);
    void call('knowledgePackStatus')
      .then(status => {
        if (active) setKnowledgePack(status);
      })
      .catch(error => {
        if (active) setKnowledgePackError(error);
      });
    setWhisperError(undefined);
    void call('localWhisperStatus')
      .then((status: LocalWhisperStatus) => {
        if (active) {
          setWhisperState(status);
          if (status.installed) {
            setWhisperModel(status.modelId);
          } else {
            const preferred =
              status.availableModels?.find(m => m.recommended && m.supported)?.id || status.availableModels?.find(m => m.supported)?.id;
            if (preferred) setWhisperModel(prev => (status.availableModels?.some(m => m.id === prev && m.supported) ? prev : preferred));
          }
        }
      })
      .catch(error => {
        if (active) setWhisperError(error);
      });
    return () => {
      active = false;
    };
  }, [page, snapshot.settings.workspace]);
  useEffect(() => onBusy?.(Boolean(busy)), [busy, onBusy]);
  useEffect(() => () => onBusy?.(false), [onBusy]);
  const run = async (id: string, fn: () => Promise<unknown>) => {
    setBusy(id);
    try {
      await fn();
      await refresh();
    } catch (e) {
      onError(e);
    } finally {
      setBusy('');
    }
  };
  const selectAvatar = (value: string) => {
    setAvatar(value);
    setAvatarError(undefined);
  };
  const pickProfilePhoto = async () => {
    setAvatarError(undefined);
    setBusy('avatar');
    try {
      const photo = await call('profileAvatarPick');
      if (typeof photo === 'string') selectAvatar(photo);
    } catch (error) {
      setAvatarError(error);
    } finally {
      setBusy('');
    }
  };
  const values = {
    assistant,
    team,
    theme,
    userName,
    personality,
    assistantTone,
    avatar,
    interactionStyle,
    languageStyle,
    outputStyle,
    chatLanguage,
  };
  const [savedValues, setSavedValues] = useState(() => JSON.stringify(values));
  const dirty = JSON.stringify(values) !== savedValues;
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  const saveSettings = async () => {
    setSaved(false);
    setSaveError(undefined);
    setBusy('settings');
    let persisted = false;
    try {
      await call('settings', values);
      setSavedValues(JSON.stringify(values));
      setSaved(true);
      persisted = true;
    } catch (error) {
      setSaveError(error);
    } finally {
      // A failed refresh cannot turn an acknowledged settings write into a failed save.
      if (persisted) await refresh().catch(onError);
      setBusy('');
    }
  };
  const pages = [
    ['general', t('ทั่วไป'), Settings2],
    ['ai', t('เชื่อมต่อ AI'), Sparkles],
    ['credentials', t('บัญชีและบริการ'), KeyRound],
    ['appearance', t('การแสดงผลและภาษา'), Sun],
    ['privacy', t('ความเป็นส่วนตัว'), ShieldCheck],
    ['policy', t('นโยบายองค์กร'), Building2],
    ...(developerAccess ? ([['developer', t('นักพัฒนา / แอดมิน'), FileSearch]] as const) : []),
  ] as const;
  const keywords = {
    general:
      'ชื่อ ทีม ผู้ช่วย รูป โปรไฟล์ สไตล์ โฟลเดอร์ ตรวจงาน Skill review เริ่มโปรแกรม เปิดเครื่อง startup Windows คลังความรู้ เอกสาร อัปเดต knowledge pack เสียง ถอดเสียง ประชุม ออฟไลน์ typhoon asr whisper audio chat language profile team style folder',
    ai: 'AI บัญชี โมเดล ทดสอบ account model test',
    credentials: 'Google ปฏิทิน Gmail รหัสผ่าน ที่อยู่ พัก บัญชี password address pause calendar',
    appearance: 'ภาษา ธีม ฟอนต์ แบบอักษร มีหัว ไม่มีหัว language theme font looped loopless display',
    privacy: 'ข้อมูล privacy data',
    policy: 'สิทธิ์ policy permissions',
    developer: 'นักพัฒนา แอดมิน diagnostics error log ระบบ debug admin',
  };
  const matchingPages = pages.filter(([id, label]) =>
    (label + ' ' + keywords[id]).toLowerCase().includes(settingsSearch.trim().toLowerCase()),
  );
  return (
    <div className="settings-content" ref={panelRef}>
      {/* Tabs first: the page title above already says Settings, so the section name lives in the tab and a hidden
          heading for screen readers. Only the AI page keeps its small picture. */}
      <div className="settings-tabs" role="tablist" aria-label={t('หมวดการตั้งค่า')}>
        {pages.map(([id, label, Icon]) => (
          <button
            key={id}
            role="tab"
            disabled={Boolean(busy) && page !== id}
            aria-selected={page === id}
            className={page === id ? 'active' : ''}
            onClick={() => setPage(id)}
          >
            <Icon size={15} />
            {label}
            {id === 'ai' && !snapshot.connections.some(c => c.ready) && <span className="tab-dot" aria-label={t('ยังไม่พร้อม')} />}
          </button>
        ))}
      </div>
      <div className="settings-hero">
        <h1 className="sr-only">{page === 'ai' ? t('เชื่อมต่อ AI') : pages.find(entry => entry[0] === page)?.[1]}</h1>
        {page === 'developer' && <p className="muted">{t('เครื่องมือดูแลระบบสำหรับนักพัฒนาและผู้ดูแล')}</p>}
        <label className="settings-search">
          <span className="sr-only">{t('ค้นหาการตั้งค่า')}</span>
          <input
            type="search"
            value={settingsSearch}
            placeholder={t('ค้นหาการตั้งค่า เช่น ภาษา บัญชี Google')}
            onChange={e => setSettingsSearch(e.target.value)}
          />
        </label>
        {settingsSearch.trim() && (
          <div className="settings-search-results" role="region" aria-label={t('ผลค้นหาการตั้งค่า')}>
            {matchingPages.length ? (
              matchingPages.map(([id, label]) => (
                <button
                  className="quiet"
                  key={id}
                  onClick={() => {
                    setPage(id);
                    setSettingsSearch('');
                  }}
                >
                  {label}
                </button>
              ))
            ) : (
              <p className="small">{t('ไม่พบหมวดที่ตรงกับคำค้น')}</p>
            )}
          </div>
        )}
      </div>
      {page === 'credentials' && <CredentialSettings call={call} onError={onError} onBusy={credentialBusy} requestedOrigin={vaultOrigin} />}
      {page === 'developer' && developerAccess && <DeveloperDiagnostics call={call} onError={onError} />}
      {page === 'general' && (
        <section className="settings-profile">
          <h2>{t('โปรไฟล์และทีม')}</h2>
          <div className="settings-profile-summary">
            <Avatar id={avatar} fallback={initial(userName) || <UserRound size={20} />} />
            <button className="quiet" aria-expanded={avatarOpen} onClick={() => setAvatarOpen(!avatarOpen)}>
              {t('เปลี่ยนรูป')}
            </button>
          </div>
          {avatarOpen && (
            <div className="avatar-section">
              <button type="button" className="quiet profile-photo-picker" disabled={Boolean(busy)} onClick={() => void pickProfilePhoto()}>
                {t('เลือกรูปโปรไฟล์จากเครื่อง')}
              </button>
              <p className="muted small">{t('เลือกรูป PNG หรือ JPEG รูปโปรไฟล์เก็บไว้ในเครื่องนี้')}</p>
              {avatarError != null && (
                <p className="small profile-photo-error" role="alert">
                  {explainError(avatarError)}
                </p>
              )}
              <div className="avatar-picker" role="radiogroup" aria-label={t('รูปโปรไฟล์')}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={!avatar}
                  aria-label={t('ใช้ตัวอักษรแรกของชื่อ')}
                  title={t('ใช้ตัวอักษรแรกของชื่อ')}
                  className="avatar-option"
                  disabled={busy === 'avatar'}
                  onClick={() => selectAvatar('')}
                >
                  <Avatar fallback={initial(userName) || <UserRound size={20} />} />
                </button>
                {pickableAvatars(avatar).map((a, i) => (
                  <button
                    key={a.id}
                    type="button"
                    role="radio"
                    aria-checked={avatar === a.id}
                    aria-label={t('ภาพที่ {0}', i + 1)}
                    title={t('ภาพที่ {0}', i + 1)}
                    className="avatar-option"
                    disabled={busy === 'avatar'}
                    onClick={() => selectAvatar(a.id)}
                  >
                    <Avatar id={a.id} fallback="" />
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="form-grid">
            <label>
              {t('ชื่อเรียกของคุณ')}
              <input value={userName} maxLength={60} placeholder={t('เช่น ต้น')} onChange={e => setUserName(e.target.value)} />
            </label>
            <label>
              {t('ทีมหลัก')}
              <select value={team} onChange={e => setTeam(e.target.value)}>
                <option value="">{t('ยังไม่แน่ใจ · เลือกภายหลัง')}</option>
                {snapshot.teams.map(option => (
                  <option key={option.id} value={option.id}>
                    {option.id.toUpperCase()} · {teamName(option)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </section>
      )}
      {page === 'general' && (
        <section>
          <h2>{t('ผู้ช่วยของคุณ')}</h2>
          <div className="form-grid">
            <label>
              {t('ชื่อผู้ช่วย')}
              <input maxLength={60} value={assistant} onChange={e => setAssistant(e.target.value)} />
            </label>
            <label>
              {t('ภาษาในแชต')}
              <select
                aria-label={t('ภาษาในแชต')}
                value={chatLanguage}
                onChange={e => setChatLanguage(e.target.value as typeof chatLanguage)}
              >
                <option value="auto">{t('ตามภาษาที่พิมพ์')}</option>
                <option value="th">ไทย</option>
                <option value="en">English</option>
              </select>
            </label>
          </div>
          <h3>{t('สไตล์การพูดของผู้ช่วย')}</h3>
          <p className="muted small">{t('เปลี่ยนเฉพาะวิธีพูด · ข้อเท็จจริงและมาตรฐานเอกสารคงเดิม')}</p>
          {/* One picker for every way of talking: the four First Run presets and the documented styles. A preset sets
              the conversation style in Personal preferences; a documented style is layered over it. */}
          <div className="style-grid speaking-styles" role="radiogroup" aria-label={t('สไตล์การพูดของผู้ช่วย')}>
            {(
              [
                ['coworker', t('เพื่อนร่วมงาน'), t('เป็นกันเอง สุภาพ พูดธรรมชาติ')],
                ['professional', t('มืออาชีพ'), t('สุภาพ มีโครงสร้าง ชัดเจน')],
                ['concise', t('กระชับ'), t('ตอบสั้น ตรงประเด็น')],
                ['custom', t('กำหนดเอง'), t('เขียนสไตล์ที่ต้องการ')],
                ...Object.values(INTERACTION_STYLES).map(style => [
                  style.id,
                  // A Thai name first, the persona name in brackets; English shows the persona name alone.
                  style.thaiName && language() !== 'en' ? `${style.thaiName} (${style.displayName})` : style.displayName,
                  t(style.summary),
                ]),
              ] as [string, string, string][]
            ).map(([id, label, summary]) => {
              const documented = id in INTERACTION_STYLES;
              const active = documented ? interactionStyle === id : interactionStyle === 'standard' && personality === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={active ? 'style-card active' : 'style-card'}
                  onClick={() => {
                    if (documented) setInteractionStyle(interactionStyleId(id));
                    else {
                      setPersonality(id as typeof personality);
                      setInteractionStyle('standard');
                    }
                  }}
                >
                  <strong>{label}</strong>
                  <small>{summary}</small>
                </button>
              );
            })}
          </div>
          <div className="settings-style-example" aria-live="polite">
            <strong>{t('ตัวอย่าง: เตือนให้ตรวจเอกสารก่อนส่ง')}</strong>
            <p>
              {t(
                interactionStyle === 'witty'
                  ? 'ก่อนส่ง ตรวจให้ครบสามจุด: เนื้อหา ผู้รับ และไฟล์แนบ แล้วค่อยกดส่ง'
                  : interactionStyle === 'ob-oon'
                    ? 'ถ้าผู้รับเปิดอ่านตอนนี้ เขาจะมีข้อมูลครบไหม? ลองตรวจเนื้อหา ผู้รับ และไฟล์แนบอีกครั้งก่อนส่ง'
                    : personality === 'professional'
                      ? 'กรุณาตรวจสอบความถูกต้องของเนื้อหา รายชื่อผู้รับ และไฟล์แนบให้ครบถ้วนก่อนส่งเอกสาร'
                      : personality === 'concise'
                        ? 'ตรวจเนื้อหา ผู้รับ และไฟล์แนบก่อนส่ง'
                        : personality === 'custom'
                          ? 'ตัวอย่างสไตล์กำหนดเองขึ้นอยู่กับคำอธิบายที่คุณใส่'
                          : 'ก่อนส่ง ลองเช็กเนื้อหา ผู้รับ และไฟล์แนบอีกครั้งให้ครบครับ',
              )}
            </p>
          </div>
          {interactionStyle === 'standard' && personality === 'custom' && (
            <label className="speaking-style-custom">
              {t('สไตล์ที่ต้องการ')}
              <input
                value={assistantTone}
                maxLength={300}
                placeholder={t('เช่น ตอบเป็นข้อ ๆ และสรุปสิ่งที่ต้องทำท้ายคำตอบ')}
                onChange={e => setAssistantTone(e.target.value)}
              />
            </label>
          )}
          <h3>{t('สำเนียงภาษา')}</h3>
          {chatLanguage === 'en' && <p className="muted small">{t('สำเนียงจะใช้เมื่อผู้ช่วยตอบเป็นภาษาไทย')}</p>}
          <div className="style-grid speaking-styles" role="radiogroup" aria-label={t('สำเนียงภาษา')}>
            {(
              [
                ['standard', t('ภาษาไทยมาตรฐาน'), t('ไม่เพิ่มสำเนียงท้องถิ่น')],
                ...Object.values(LANGUAGE_STYLES).map(style => [style.id, t(style.displayName), t(style.summary)]),
              ] as [typeof languageStyle, string, string][]
            ).map(([id, label, summary]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={languageStyle === id}
                className={languageStyle === id ? 'style-card active' : 'style-card'}
                onClick={() => setLanguageStyle(id)}
              >
                <strong>{label}</strong>
                <small>{summary}</small>
              </button>
            ))}
          </div>
          <label>
            {t('รูปแบบคำตอบ')}
            <select
              aria-label={t('รูปแบบคำตอบ')}
              value={outputStyle}
              disabled={outputStyles === null || Boolean(busy)}
              onChange={e => setOutputStyle(e.target.value)}
            >
              <option value="">{t('ใช้รูปแบบมาตรฐาน')}</option>
              {outputStyle && outputStyles && !outputStyles.includes(outputStyle) && <option value={outputStyle}>{outputStyle}</option>}
              {(outputStyles || []).map(style => (
                <option key={style} value={style}>
                  {style}
                </option>
              ))}
            </select>
          </label>
          {/* Shown only where the organization allows it; the employee's choice never overrides an IT off. */}
          {snapshot.policy?.features.skillReview && (
            <>
              <label className="check-row">
                <input
                  type="checkbox"
                  role="switch"
                  checked={snapshot.settings.skillReview !== false}
                  disabled={busy === 'skillReview'}
                  onChange={e => {
                    const enabled = e.target.checked;
                    void run('skillReview', () => call('skillReviewSetting', { enabled }));
                  }}
                />
                {t('ตรวจงานกับขั้นตอนของ Skill ก่อนส่ง')}
              </label>
              <p className="small muted">{t('งานครบตาม Skill ขึ้น แต่ตอบช้าลงเล็กน้อย · ใช้กับ Claude และ Antigravity')}</p>
            </>
          )}
        </section>
      )}
      {page === 'general' && (
        <section>
          <h2>{t('ไฟล์และโฟลเดอร์')}</h2>
          <label>{t('โฟลเดอร์เก็บผลงาน')}</label>
          <div className="folder-row">
            <span>{snapshot.settings.workspace || t('ยังไม่เลือกโฟลเดอร์')}</span>
            <button className="quiet" disabled={Boolean(busy)} onClick={() => void run('workspace', () => call('workspace'))}>
              <FolderOpen size={16} />
              {t('เลือกโฟลเดอร์')}
            </button>
          </div>
          <details className="settings-admin">
            <summary>{t('ตัวเลือกเพิ่มเติม')}</summary>
            <p className="small muted">{t('การตั้งค่าเก็บเป็นไฟล์ USER.md เพื่อใช้ร่วมกับ STeP AI บน CLI')}</p>
            <div className="folder-row">
              <span>{snapshot.userFile || t('USER.md จะถูกสร้างเมื่อบันทึกการตั้งค่า')}</span>
              {snapshot.userFile && (
                <button className="quiet" onClick={() => void run('user', () => call('reveal', { path: snapshot.userFile }))}>
                  {t('เปิดตำแหน่งไฟล์')}
                </button>
              )}
            </div>
            <div className="choice-row">
              <button className="quiet" onClick={openWizard}>
                {t('เปิดตัวช่วยตั้งค่าเริ่มต้น')}
              </button>
              <button className="quiet" onClick={openTour}>
                {t('ดูทัวร์แนะนำอีกครั้ง')}
              </button>
            </div>
          </details>
        </section>
      )}
      {/* Startup is a Windows switch set once: it follows the everyday settings and leaves other systems alone. */}
      {page === 'general' && <StartupSettings call={call} onError={onError} />}
      {page === 'general' && snapshot.policy?.features.knowledgePackRefresh !== false && (
        <section>
          <h2>{t('คลังความรู้องค์กร STeP')}</h2>
          <p className="small muted">
            {t('อัปเดตเอกสารระเบียบและคู่มือ STeP ล่าสุดได้ทันทีโดยไม่ต้องรออัปเดตแอปทั้งชุด ทุกไฟล์ตรวจรหัส SHA-256 ก่อนใช้งาน')}
          </p>
          <div className="folder-row">
            <span>
              {knowledgePack === null && !knowledgePackError
                ? t('กำลังตรวจสถานะคลังความรู้…')
                : knowledgePack?.source === 'pack'
                  ? /^org-\d+$/.test(knowledgePack.packVersion || '')
                    ? // Published by the organization's administrators from the web (organization AI gateway).
                      t(
                        'ชุดขององค์กร รุ่น {0} ({1} ฉบับ · เผยแพร่ {2})',
                        (knowledgePack.packVersion || '').slice(4),
                        knowledgePack.documentCount || 0,
                        knowledgePack.publishedAt ? shownDate(knowledgePack.publishedAt) : '',
                      )
                    : t(
                        'ชุดอัปเดตล่าสุดรุ่น {0} ({1} ฉบับ · เผยแพร่ {2})',
                        knowledgePack.packVersion || '',
                        knowledgePack.documentCount || 0,
                        knowledgePack.publishedAt ? shownDate(knowledgePack.publishedAt) : '',
                      )
                  : t('ชุดติดมากับแอป')}
              {knowledgePack?.lastCheckedAt ? ` · ${t('ตรวจล่าสุด {0}', shownDate(knowledgePack.lastCheckedAt, true))}` : ''}
            </span>
            <div className="choice-row">
              <button
                className="quiet"
                disabled={Boolean(busy)}
                onClick={() =>
                  void run('knowledgePackRefresh', async () => {
                    setKnowledgePackError(undefined);
                    setKnowledgePackNote('');
                    try {
                      const next = await call('knowledgePackRefresh');
                      setKnowledgePack(next);
                      setKnowledgePackNote(
                        next?.updated ? t('อัปเดตคลังความรู้เป็นรุ่นล่าสุดแล้ว') : t('คลังความรู้เป็นรุ่นล่าสุดอยู่แล้ว'),
                      );
                    } catch (error) {
                      setKnowledgePackError(error);
                      throw error;
                    }
                  })
                }
              >
                <RefreshCw size={15} className={busy === 'knowledgePackRefresh' ? 'spin' : ''} />
                {busy === 'knowledgePackRefresh' ? t('กำลังอัปเดตคลังความรู้…') : t('ตรวจอัปเดตคลังความรู้')}
              </button>
              {knowledgePack?.source === 'pack' && (
                <button
                  className="quiet"
                  disabled={Boolean(busy)}
                  onClick={() =>
                    void run('knowledgePackReset', async () => {
                      setKnowledgePackError(undefined);
                      setKnowledgePackNote('');
                      try {
                        const next = await call('knowledgePackReset');
                        setKnowledgePack(next);
                        setKnowledgePackNote(t('กลับไปใช้คลังความรู้ชุดติดมากับแอปแล้ว'));
                      } catch (error) {
                        setKnowledgePackError(error);
                        throw error;
                      }
                    })
                  }
                >
                  <RotateCcw size={15} />
                  {busy === 'knowledgePackReset' ? t('กำลังย้อนกลับ…') : t('กลับไปใช้ชุดติดมากับแอป')}
                </button>
              )}
            </div>
          </div>
          {knowledgePackNote && (
            <p className="small muted" role="status">
              {knowledgePackNote}
            </p>
          )}
          {Boolean(knowledgePackError) && (
            <p className="small error-text" role="alert">
              {explainError(knowledgePackError)}
            </p>
          )}
        </section>
      )}
      {page === 'general' && snapshot.policy?.features.localWhisper !== false && (
        <section>
          <h2>{t('ตัวถอดเสียงประชุมในเครื่อง (ออฟไลน์)')}</h2>
          <p className="small muted">
            {t(
              'ถอดเสียงประชุมและพิมพ์ด้วยเสียงบนเครื่องของคุณ VISAI OpenSpeech แม่นที่สุดสำหรับภาษาไทย เหมาะกับเครื่องที่มี RAM 12 GB ขึ้นไป ทุกไฟล์ตรวจ SHA-256 ก่อนติดตั้ง',
            )}
          </p>
          <div className="folder-row">
            <span>
              {whisperState === null && !whisperError
                ? t('กำลังตรวจสถานะตัวถอดเสียงในเครื่อง…')
                : whisperState?.installed
                  ? t('ติดตั้งแล้ว · {0}', whisperState.modelLabel)
                  : whisperState?.supported === false
                    ? t('เครื่องรุ่นนี้ยังไม่รองรับตัวติดตั้งอัตโนมัติ')
                    : t('ยังไม่ได้ติดตั้งตัวถอดเสียงในเครื่อง')}
            </span>
          </div>
          {whisperState?.supported === false && whisperState.platformNote && (
            <p className="small muted" role="note">
              {whisperState.platformNote}
            </p>
          )}
          {whisperState?.supported !== false && (
            <>
              <label>
                {t('รุ่นโมเดลถอดเสียง')}
                <select
                  aria-label={t('รุ่นโมเดลถอดเสียง')}
                  value={whisperModel}
                  disabled={Boolean(busy) || Boolean(whisperState?.installing)}
                  onChange={e => setWhisperModel(e.target.value as LocalWhisperModelId)}
                >
                  <option
                    value="visai-openspeech-beam4"
                    disabled={whisperState?.availableModels?.some(m => m.id === 'visai-openspeech-beam4' && !m.supported)}
                  >
                    {t('VISAI OpenSpeech (ภาษาไทย · แม่นที่สุด · 1.75 GB · RAM 12 GB ขึ้นไป)')}
                  </option>
                  <option
                    value="typhoon-asr-realtime"
                    disabled={whisperState?.availableModels?.some(m => m.id === 'typhoon-asr-realtime' && !m.supported)}
                  >
                    {t('Typhoon ASR Real-Time (ภาษาไทย · ~162 MB)')}
                  </option>
                  <option
                    value="large-v3-turbo-q5_0"
                    disabled={whisperState?.availableModels?.some(m => m.id === 'large-v3-turbo-q5_0' && !m.supported)}
                  >
                    {t('Whisper Large-v3 Turbo (หลายภาษา/อังกฤษล้วน · 547 MB · ช้าบน CPU)')}
                  </option>
                </select>
              </label>
              {whisperState?.platformNote && (
                <p className="small muted" role="note">
                  {whisperState.platformNote}
                </p>
              )}
              <div className="choice-row">
                {whisperState?.installing || busy === 'localWhisperInstall' ? (
                  <button className="quiet" onClick={() => void call('localWhisperCancel').catch(onError)}>
                    {t('ยกเลิกการติดตั้ง')}
                  </button>
                ) : (
                  <button
                    className="quiet"
                    disabled={Boolean(busy) || Boolean(whisperState?.availableModels?.some(m => m.id === whisperModel && !m.supported))}
                    onClick={() =>
                      void run('localWhisperInstall', async () => {
                        setWhisperError(undefined);
                        setWhisperNote('');
                        try {
                          const next: LocalWhisperStatus = await call('localWhisperInstall', { modelId: whisperModel });
                          setWhisperState(next);
                          setWhisperNote(t('ติดตั้งตัวถอดเสียงในเครื่องเรียบร้อยแล้ว'));
                        } catch (error) {
                          if (error instanceof Error && error.message === 'CANCELLED') {
                            setWhisperNote(t('ยกเลิกการติดตั้งตัวถอดเสียงในเครื่องแล้ว'));
                            return;
                          }
                          setWhisperError(error);
                          throw error;
                        }
                      })
                    }
                  >
                    <Download size={15} />
                    {whisperState?.installed && whisperState.modelId === whisperModel
                      ? t('ติดตั้งใหม่ / ตรวจความสมบูรณ์')
                      : whisperState?.installed
                        ? t('เปลี่ยนเป็นโมเดลที่เลือก')
                        : (() => {
                            const size = downloadSizeLabel(whisperState?.availableModels?.find(m => m.id === whisperModel)?.sizeMb || 0);
                            return size ? t('ติดตั้งตัวถอดเสียงในเครื่อง ({0})', size) : t('ติดตั้งตัวถอดเสียงในเครื่อง');
                          })()}
                  </button>
                )}
                {whisperState?.installed && !whisperState.installing && (
                  <button
                    className="quiet"
                    disabled={Boolean(busy)}
                    onClick={() =>
                      void run('localWhisperUninstall', async () => {
                        setWhisperError(undefined);
                        setWhisperNote('');
                        try {
                          const next: LocalWhisperStatus = await call('localWhisperUninstall');
                          setWhisperState(next);
                          setWhisperNote(t('ลบตัวถอดเสียงในเครื่องแล้ว (คืนพื้นที่เรียบร้อย)'));
                        } catch (error) {
                          setWhisperError(error);
                          throw error;
                        }
                      })
                    }
                  >
                    <Trash2 size={15} />
                    {t('ลบเพื่อคืนพื้นที่')}
                  </button>
                )}
              </div>
              {(whisperState?.installing || busy === 'localWhisperInstall') && (
                <div className="audio-whisper-actions" role="status">
                  <span className="small muted">
                    {whisperProgress?.phase === 'runtime'
                      ? t('กำลังดาวน์โหลดโปรแกรมถอดเสียง ({0}%)…', whisperProgress.percent)
                      : whisperProgress?.phase === 'extracting'
                        ? t('กำลังแตกไฟล์และตรวจรหัส SHA-256…')
                        : whisperProgress?.phase === 'model'
                          ? t('กำลังดาวน์โหลดโมเดลภาษาไทย ({0}%)…', whisperProgress.percent)
                          : t('กำลังเตรียมติดตั้งตัวถอดเสียงในเครื่อง…')}
                  </span>
                  <div className="whisper-progress-track" aria-hidden="true">
                    <div className="whisper-progress-fill" style={{ width: `${Math.max(4, whisperProgress?.percent || 0)}%` }} />
                  </div>
                </div>
              )}
              {whisperState?.installed && (
                <label>
                  {t('ช่องทางถอดเสียงประชุมเริ่มต้น')}
                  <select
                    aria-label={t('ช่องทางถอดเสียงประชุมเริ่มต้น')}
                    value={snapshot.settings.meetingAudioEngine || 'auto'}
                    disabled={Boolean(busy)}
                    onChange={e => {
                      const nextEngine = e.target.value as 'auto' | 'local' | 'ai';
                      void run('meetingAudioEngine', () => {
                        const s = snapshot.settings;
                        return call('settings', {
                          assistant: s.assistant,
                          team: s.team,
                          theme: s.theme,
                          meetingAudioEngine: nextEngine,
                        });
                      });
                    }}
                  >
                    <option value="auto">{t('อัตโนมัติ (ใช้ตัวถอดเสียงในเครื่องก่อน · ออฟไลน์)')}</option>
                    <option value="local">{t('ใช้ตัวถอดเสียงในเครื่องเสมอ (ออฟไลน์)')}</option>
                    <option value="ai">{t('ใช้ AI ที่เลือกเมื่อรองรับ (Antigravity / Gemini / OpenAI)')}</option>
                  </select>
                </label>
              )}
            </>
          )}
          {whisperNote && (
            <p className="small muted" role="status">
              {whisperNote}
            </p>
          )}
          {Boolean(whisperError) && (
            <p className="small error-text" role="alert">
              {explainError(whisperError)}
            </p>
          )}
        </section>
      )}
      {page === 'appearance' && (
        <section>
          <h2>{t('ภาษาของแอป')}</h2>
          <p className="muted small">{t('เฉพาะเมนูและปุ่ม · ภาษาในแชตตั้งในแท็บทั่วไป')}</p>
          <div className="theme-options" role="radiogroup" aria-label="Language">
            {(
              [
                ['th', 'ไทย'],
                ['en', 'English'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                role="radio"
                aria-checked={(snapshot.settings.language || 'th') === id}
                className={(snapshot.settings.language || 'th') === id ? 'active' : 'quiet'}
                disabled={busy === 'language'}
                onClick={() =>
                  void run('language', () => {
                    const s = snapshot.settings;
                    return call('settings', { assistant: s.assistant, team: s.team, theme: s.theme, language: id });
                  })
                }
              >
                {label}
              </button>
            ))}
          </div>
          <h2>{t('ธีม')}</h2>
          <div className="theme-options">
            {(
              [
                ['system', t('ตามระบบ'), Monitor],
                ['light', t('สว่าง'), Sun],
                ['dark', t('มืด'), Moon],
              ] as const
            ).map(([id, label, Icon]) => (
              <button key={id} className={theme === id ? 'active' : 'quiet'} onClick={() => setTheme(id)}>
                <Icon size={16} />
                {label}
              </button>
            ))}
          </div>
          <h2>{t('แบบอักษรภาษาไทย')}</h2>
          <p className="muted small">{t('เปลี่ยนฟอนต์หน้าจอแอปทันที · เอกสารราชการยังใช้ TH Sarabun ตามเดิม')}</p>
          <div className="theme-options" role="radiogroup" aria-label={t('แบบอักษรภาษาไทย')}>
            {(
              [
                ['looped', t('มีหัว'), 'Noto Sans Thai Looped'],
                ['loopless', t('ไม่มีหัว'), 'Noto Sans Thai'],
              ] as const
            ).map(([id, label, fontName]) => (
              <button
                key={id}
                role="radio"
                aria-checked={(snapshot.settings.fontStyle || 'looped') === id}
                className={(snapshot.settings.fontStyle || 'looped') === id ? 'active' : 'quiet'}
                disabled={busy === 'fontStyle'}
                style={{ fontFamily: `'${fontName}', sans-serif` }}
                onClick={() =>
                  void run('fontStyle', () => {
                    const s = snapshot.settings;
                    return call('settings', { assistant: s.assistant, team: s.team, theme: s.theme, fontStyle: id });
                  })
                }
              >
                {label} ({fontName})
              </button>
            ))}
          </div>
        </section>
      )}
      {page === 'policy' && snapshot.policy && (
        <section>
          <h2>{t('นโยบายที่ผู้ดูแลกำหนด')}</h2>
          <p>{snapshot.policy.source === 'managed' ? t('ใช้นโยบายองค์กร') : t('ใช้ค่าเริ่มต้นที่ปิดความสามารถเสี่ยงไว้')}</p>
          <p className="pilot-note">
            {snapshot.policy.pilot === false
              ? t('โหมดเข้มงวด: ผู้ดูแลตั้งให้ถามยืนยันก่อนส่งไฟล์แนบ ส่งครั้งแรก และส่งผลเครื่องมือแต่ละแหล่ง')
              : t(
                  'ถามยืนยันเฉพาะเมื่อจำเป็น: ยังบล็อกรหัสผ่านและข้อมูลอ่อนไหวที่ระบุตัวบุคคล ปิดบังเลขบัตรประชาชน และถามทุกครั้งก่อนเครื่องมือที่มีผลจริง',
                )}
          </p>
          {snapshot.policy.problems.length > 0 && (
            <div role="alert">
              <p>{t('อ่านนโยบายไม่สำเร็จครบถ้วน จึงใช้ค่าเริ่มต้น กรุณาแจ้งผู้ดูแล')}</p>
              {/* The exact reasons, so an administrator can fix the file without guessing. */}
              <ul className="small policy-problems">
                {snapshot.policy.problems.map(problem => (
                  <li key={problem}>
                    <code>{problem}</code>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {policyGroups(snapshot.policy.features).map(group => (
            <div className="policy-group" key={group.title}>
              <h3>{t(group.title)}</h3>
              <ul className="policy-features">
                {group.names.map(name => {
                  const enabled = snapshot.policy!.features[name];
                  return (
                    <li key={name}>
                      <span>{featureNames[name] || name}</span>
                      <span className={enabled ? 'policy-badge on' : 'policy-badge off'}>
                        {enabled ? <Check size={13} aria-hidden="true" /> : <Minus size={13} aria-hidden="true" />}
                        {enabled ? t('เปิดในนโยบาย') : t('ปิดโดยผู้ดูแล')}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          <p className="small muted">{t('สถานะนี้แสดงสิทธิ์ตามนโยบาย ความสามารถที่อยู่ระหว่างพัฒนาจะพร้อมใช้เมื่อส่งมอบแล้ว')}</p>
          {/* Keys, the file path and hook counts are for whoever edits the policy file, not for staff. */}
          <details className="settings-admin">
            <summary>{t('สำหรับผู้ดูแล')}</summary>
            <p className="small">
              {t('ไฟล์นโยบาย')}: <code>{snapshot.policy.path}</code>
            </p>
            <p className="small">
              {t('ที่มา')}: <code>{snapshot.policy.source}</code> · Hooks: {snapshot.policy.hooks}
            </p>
            <ul className="policy-keys small">
              {Object.entries(snapshot.policy.features).map(([name, enabled]) => (
                <li key={name}>
                  <code>{name}</code>
                  <span>{enabled ? 'true' : 'false'}</span>
                </li>
              ))}
            </ul>
          </details>
          {snapshot.consentMetrics && (
            <>
              <h3>{t('สถิติการถามยืนยันในเครื่องนี้')}</h3>
              <p className="small">
                {t(
                  'ถาม {0} ครั้ง · ยืนยัน {1} · ยกเลิก {2} · เฉลี่ย {3} ครั้งต่องาน ({4} งาน)',
                  snapshot.consentMetrics.prompts,
                  snapshot.consentMetrics.confirmed,
                  snapshot.consentMetrics.cancelled,
                  snapshot.consentMetrics.perTask,
                  snapshot.consentMetrics.tasks,
                )}
              </p>
              <p className="small muted">{t('นับเฉพาะจำนวนครั้งและชื่อเครื่องมือ ไม่เก็บเนื้อหาที่ถาม และไม่ส่งออกจากเครื่อง')}</p>
            </>
          )}
          <h3>{t('สิทธิ์ที่คุณอนุญาตไว้')}</h3>
          {!snapshot.approvals?.length && <p className="muted">{t('ยังไม่มีสิทธิ์ที่บันทึกไว้')}</p>}
          {snapshot.approvals?.map(rule => (
            <div className="folder-row" key={rule.id}>
              <span>
                {rule.tool} · {rule.targetHash.slice(0, 12)}
              </span>
              <button className="quiet" onClick={() => void run(rule.id, () => call('approvalRemove', { id: rule.id }))}>
                {t('ถอนสิทธิ์')}
              </button>
            </div>
          ))}
          <p className="small muted">{t('สิทธิ์ผูกกับเครื่องมือ เป้าหมาย และโฟลเดอร์ที่ยืนยันเท่านั้น นโยบายองค์กรยังตรวจทุกครั้ง')}</p>
        </section>
      )}
      {page === 'privacy' && <WebMove call={call} onError={onError} />}
      {page === 'privacy' && (
        <section className="privacy-info">
          <h2>{t('ข้อมูลของคุณ')}</h2>
          <h3>{t('อะไรถูกส่งให้ AI')}</h3>
          <p>
            {t(
              'คำขอ บทสนทนา ร่าง และข้อมูลจากไฟล์หรือเครื่องมือที่ใช้ตอบ อาจถูกส่งไปยังบริการ AI ที่เลือก การอ่านภาพขึ้นอยู่กับบัญชี นโยบาย และการยินยอม',
            )}
          </p>
          <h3 className="privacy-heading">
            {t('ก่อนส่ง ระบบตรวจอะไร')}
            <span className={snapshot.policy?.checks?.privacy ? 'policy-badge on' : 'policy-badge off'}>
              {snapshot.policy?.checks?.privacy ? t('ตรวจข้อมูลเพิ่มเติม: เปิด') : t('ตรวจข้อมูลเพิ่มเติม: ปิด')}
            </span>
          </h3>
          <p>
            {snapshot.policy?.checks?.privacy
              ? t(
                  'เปิดการตรวจข้อมูลเพิ่มเติม: ระบบตรวจและปิดบังข้อมูลที่พบ และบล็อกข้อมูลที่ส่งไม่ได้ ผลตรวจเป็นตัวช่วย คุณยังต้องตรวจสิทธิ์และข้อมูลก่อนส่ง',
                )
              : t(
                  'ปิดการตรวจข้อมูลส่วนบุคคลเพิ่มเติม: ข้อมูลส่วนบุคคลอาจถูกส่งตามต้นฉบับ แต่ยังกรองรหัสผ่านและข้อมูลรับรองที่ตรวจพบ ตรวจข้อมูลก่อนส่งทุกครั้ง',
                )}
          </p>
          <h3 className="privacy-heading">
            {t('เมื่อไรจะถามยืนยัน')}
            {snapshot.policy && (
              <span className="policy-badge on">{snapshot.policy.pilot === false ? t('ถามทุกครั้ง') : t('ถามเมื่อจำเป็น')}</span>
            )}
          </h3>
          <p>
            {t(
              'งานอ่าน Google ขออนุมัติครั้งเดียวต่อคำขอ งานส่ง แก้ไข หรือลบยืนยันแต่ละรายการ งานประจำวันใช้สิทธิ์ที่ตั้งไว้ ส่วนเครื่องมืออื่นทำตามนโยบายและโหมดที่เลือก ผู้ดูแลอาจกำหนดให้ถามทุกครั้ง',
            )}
          </p>
          <h3>{t('เก็บข้อมูลที่ไหน')}</h3>
          <p>
            {t('บทสนทนาและร่างเก็บในเครื่องนี้ แต่ข้อมูลที่ใช้กับ AI ถูกส่งไปบริการที่เลือก ข้อมูลรับรองเก็บแยกตามระบบป้องกันของเครื่อง')}
          </p>
          <h3>{t('ขอบเขตการทำงาน')}</h3>
          <p>
            {t(
              'ผู้ช่วยใช้เครื่องมือ อ่านไฟล์ และทำงานกับบริการที่เชื่อมได้ตามสิทธิ์และโหมดปัจจุบัน การลงนาม อนุมัติเงิน และรับรองข้อมูลยังเป็นหน้าที่ของผู้มีอำนาจ',
            )}
          </p>
        </section>
      )}
      {page === 'ai' && (
        <section>
          <AIConnections
            headingLevel={2}
            snapshot={snapshot}
            call={call}
            refresh={refresh}
            onError={onError}
            onBusy={setBusy}
            selectedConnectionId={selectedConnectionId}
            selectionScope={selectionScope}
            onSelectConnection={onSelectConnection}
            selectionDisabled={selectionDisabled}
          />
        </section>
      )}
      <div className={dirty ? 'settings-save sticky dirty' : 'settings-save sticky'} ref={footerRef}>
        {/* Quiet until there is something to save: accounts, AI and policy apply at once and have nothing waiting here. */}
        <p className="small" role="status">
          {(dirty || saved) && (
            <>
              <span className="muted">{t('ทั่วไปและการแสดงผล')} · </span>
              <span>{dirty ? t('มีการเปลี่ยนแปลงที่ยังไม่บันทึก') : t('บันทึกการเปลี่ยนแปลงแล้ว')}</span>
            </>
          )}
        </p>
        {saveError !== undefined && (
          <p className="settings-save-error" role="alert">
            {explainError(saveError)}
          </p>
        )}
        <div className="choice-row">
          <button disabled={!dirty || Boolean(busy)} onClick={() => void saveSettings()}>
            <Check size={17} />
            {t('บันทึกการเปลี่ยนแปลง')}
          </button>
          <button className="quiet" disabled={Boolean(busy)} onClick={close}>
            {t('กลับไปทำงาน')}
          </button>
        </div>
      </div>
    </div>
  );
}
