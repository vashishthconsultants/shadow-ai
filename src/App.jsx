import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Minus, X, ArrowLeft, Square, Radio, Eye, EyeOff,
  Save, Trash2, Copy, Check, Download, FolderLock, Cpu, Clock,
  Search, Sliders, Zap, Mail, MessageSquare, FileText, BookOpen, Video, Users, Sparkles, CreditCard, Key
} from 'lucide-react';
import { wavBase64ToFloat32 } from './engine/audioDecoder';
import { analyzeUtterance, querySessionMemory, isNearDuplicate, stripRepetitionLoops } from './engine/shadowMind';
import {
  BILLING_CHECKOUT_URL,
  transcribeCloud,
  synthesizeLivingDocCloud,
  synthesizeOfflineDoc,
  formatDocMarkdown,
  formatDocWhatsApp,
  formatDocEmail,
} from './engine/aiRouter';
import './App.css';

const IGNORE_PHRASES = new Set([
  'thank you.', 'thank you', 'thanks for watching.', 'thanks for watching!',
  '[blank_audio]', '(blank audio)', 'you', 'you.', 'bye.', 'bye', '...', '.', ''
]);

const MODEL_MAP = {
  fast: 'onnx-community/whisper-tiny',
  balanced: 'onnx-community/whisper-base',
  pro: 'onnx-community/whisper-small',
};

const MODES = [
  { id: 'meeting', label: 'Meeting', icon: Users },
  { id: 'study', label: 'Study', icon: BookOpen },
  { id: 'video', label: 'Video', icon: Video },
];

function nowTime() {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export default function App() {
  const [view, setView] = useState('live'); // 'live' | 'saved' | 'settings'
  const [liveTab, setLiveTab] = useState('doc'); // 'doc' | 'captions'
  const [mode, setMode] = useState(() => localStorage.getItem('shadow_mode') || 'video');
  const [searchQuery, setSearchQuery] = useState('');

  // Commercial Plan & Engine Config
  const [planMode, setPlanMode] = useState(() => localStorage.getItem('shadow_plan_mode') || 'byok'); // 'pro' | 'byok' | 'offline'
  const [licenseKey, setLicenseKey] = useState(() => localStorage.getItem('shadow_license_key') || '');
  const [byokProvider, setByokProvider] = useState(() => localStorage.getItem('shadow_byok_provider') || 'groq');
  const [byokKey, setByokKey] = useState(() => localStorage.getItem('shadow_turbo_key') || '');
  const [customVocab, setCustomVocab] = useState(() =>
    localStorage.getItem('shadow_vocab') || 'Shadow, Vashishth, Razorpay, WhatsApp, SaaS, Lakh, Crore'
  );
  const [outputStyle, setOutputStyle] = useState(() => localStorage.getItem('shadow_output_style') || 'pro_en');
  const [lang, setLang] = useState(() => localStorage.getItem('shadow_lang') || 'auto');
  const [modelTier, setModelTier] = useState(() => localStorage.getItem('shadow_model_tier') || 'balanced');

  const [stealth, setStealth] = useState(true);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [synthesizing, setSynthesizing] = useState(false);
  const [liveCaption, setLiveCaption] = useState('');
  const [whisperState, setWhisperState] = useState({ ready: false, progress: 0, msg: '' });

  const [transcript, setTranscript] = useState([]);
  const [livingDoc, setLivingDoc] = useState(null);
  const [showSaveBar, setShowSaveBar] = useState(false);
  const [saveTitle, setSaveTitle] = useState('');

  const [savedSessions, setSavedSessions] = useState(() => {
    try { return JSON.parse(localStorage.getItem('shadow_permanent_vault') || '[]'); } catch { return []; }
  });
  const [openSavedId, setOpenSavedId] = useState(null);
  const [copiedType, setCopiedType] = useState('');
  const [notice, setNotice] = useState('');

  const workerRef = useRef(null);
  const pendingLinesRef = useRef([]);
  const docRef = useRef(null);
  const transcriptRef = useRef([]);
  const synthBusyRef = useRef(false);
  const cfgRef = useRef({ planMode, licenseKey, byokProvider, byokKey, customVocab, outputStyle, lang, modelTier, mode });

  useEffect(() => {
    cfgRef.current = { planMode, licenseKey, byokProvider, byokKey, customVocab, outputStyle, lang, modelTier, mode };
    localStorage.setItem('shadow_mode', mode);
    localStorage.setItem('shadow_plan_mode', planMode);
    localStorage.setItem('shadow_license_key', licenseKey);
    localStorage.setItem('shadow_byok_provider', byokProvider);
    localStorage.setItem('shadow_turbo_key', byokKey);
    localStorage.setItem('shadow_vocab', customVocab);
    localStorage.setItem('shadow_output_style', outputStyle);
    localStorage.setItem('shadow_lang', lang);
    localStorage.setItem('shadow_model_tier', modelTier);
  }, [planMode, licenseKey, byokProvider, byokKey, customVocab, outputStyle, lang, modelTier, mode]);

  useEffect(() => { docRef.current = livingDoc; }, [livingDoc]);
  useEffect(() => { transcriptRef.current = transcript; }, [transcript]);

  useEffect(() => {
    if (planMode === 'offline' && transcript.length > 0) {
      setLivingDoc(synthesizeOfflineDoc(transcript, mode));
    }
  }, [transcript, planMode, mode]);

  const visibleTranscript = useMemo(() => {
    if (!searchQuery.trim()) return transcript;
    return querySessionMemory(searchQuery, transcript);
  }, [transcript, searchQuery]);

  const flashNotice = (msg, ms = 2400) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), ms);
  };

  const persistVault = (next) => {
    setSavedSessions(next);
    try { localStorage.setItem('shadow_permanent_vault', JSON.stringify(next)); } catch {}
  };

  const runCloudSynthesis = async () => {
    const cfg = cfgRef.current;
    if (cfg.planMode === 'offline' || synthBusyRef.current || pendingLinesRef.current.length === 0) return;

    synthBusyRef.current = true;
    setSynthesizing(true);
    const batch = [...pendingLinesRef.current];
    pendingLinesRef.current = [];

    try {
      const updated = await synthesizeLivingDocCloud({ cfg, currentDoc: docRef.current, newLines: batch });
      if (updated) setLivingDoc(updated);
    } catch {
      pendingLinesRef.current = [...batch, ...pendingLinesRef.current];
    } finally {
      synthBusyRef.current = false;
      setSynthesizing(false);
    }
  };

  useEffect(() => {
    const timer = setInterval(() => {
      if (pendingLinesRef.current.length > 0) runCloudSynthesis();
    }, 45000);
    return () => clearInterval(timer);
  }, []);

  const ensureWhisperWorker = () => {
    if (workerRef.current) return workerRef.current;
    const w = new Worker(new URL('./workers/whisper.worker.js', import.meta.url), { type: 'module' });
    w.onmessage = (ev) => {
      const d = ev.data || {};
      if (d.type === 'status') setWhisperState({ ready: false, progress: d.progress || 0, msg: d.message || '' });
      else if (d.type === 'ready') setWhisperState({ ready: true, progress: 100, msg: '' });
      else if (d.type === 'result') {
        const raw = (d.text || '').trim();
        if (!raw || IGNORE_PHRASES.has(raw.toLowerCase()) || /^\[.*\]$/.test(raw)) return;
        setLiveCaption(raw);
        setTranscript((prev) => {
          const analyzed = analyzeUtterance(raw, prev);
          if (!analyzed) return prev;
          return [...prev, { id: Date.now() + Math.random(), time: nowTime(), ...analyzed }];
        });
      } else if (d.type === 'error') setNotice(d.message || 'Local voice engine error.');
    };
    workerRef.current = w;
    return w;
  };

  const startListening = async () => {
    setNotice('');
    if (planMode === 'byok' && !byokKey.trim()) {
      setView('settings');
      flashNotice('Add your API key (BYOK), activate Shadow Pro, or switch to Offline.', 3500);
      return;
    }
    if (planMode === 'pro' && !licenseKey.trim()) {
      setView('settings');
      flashNotice('Enter your Shadow Pro License Key or click Upgrade.', 3500);
      return;
    }
    try {
      if (planMode === 'offline') {
        const worker = ensureWhisperWorker();
        worker.postMessage({ type: 'warmup', modelId: MODEL_MAP[modelTier] });
      }
      await invoke('start_system_audio');
      setListening(true);
    } catch {
      setNotice('Could not connect to system audio. Run Shadow native app.');
    }
  };

  const stopListening = async () => {
    await invoke('stop_system_audio').catch(() => {});
    setListening(false);
    setSpeaking(false);
    if (pendingLinesRef.current.length > 0) runCloudSynthesis();
  };

  const toggleStealth = async () => {
    const next = !stealth;
    setStealth(next);
    await invoke('set_stealth_mode', { enabled: next }).catch(() => {});
  };

  const copyWithFeedback = async (text, kind) => {
    if (!text) return;
    await navigator.clipboard.writeText(text).catch(() => {});
    setCopiedType(kind);
    flashNotice(kind === 'wa' ? 'WhatsApp brief copied.' : kind === 'mail' ? 'Email draft copied.' : 'Document copied.', 1600);
    setTimeout(() => setCopiedType(''), 1500);
  };

  const downloadDoc = (doc) => {
    if (!doc) return;
    const blob = new Blob([formatDocMarkdown(doc)], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(doc.title || 'shadow-doc').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const confirmPermanentSave = () => {
    const docToSave = livingDoc || synthesizeOfflineDoc(transcript, mode);
    const entry = {
      id: `sv_${Date.now()}`,
      title: saveTitle.trim() || docToSave.title || 'Saved Document',
      mode,
      savedAt: new Date().toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
      doc: { ...docToSave, title: saveTitle.trim() || docToSave.title },
      transcript,
    };
    persistVault([entry, ...savedSessions]);
    setShowSaveBar(false);
    flashNotice('Document saved to Vault.');
  };

  const discardTemporary = () => {
    setTranscript([]);
    setLivingDoc(null);
    setLiveCaption('');
    pendingLinesRef.current = [];
    setShowSaveBar(false);
    setSearchQuery('');
    flashNotice('Session wiped from RAM.', 1600);
  };

  useEffect(() => {
    const unsubs = [];
    listen('shadow-audio-level', (e) => setSpeaking(Boolean(e.payload.speaking))).then((u) => unsubs.push(u));

    listen('shadow-audio-chunk', async (e) => {
      const cfg = cfgRef.current;
      if (cfg.planMode !== 'offline') {
        try {
          const recentCtx = transcriptRef.current.slice(-3).map((t) => t.text).join(' ');
          const rawText = await transcribeCloud({ wavBase64: e.payload.wavBase64, cfg, recentContext: recentCtx });
          const cleanRaw = stripRepetitionLoops(rawText); if (!cleanRaw) return; if (transcriptRef.current.slice(-3).some((t) => isNearDuplicate(t.text, cleanRaw))) return;

          setLiveCaption(cleanRaw);
          setTranscript((prev) => [
            ...prev,
            { id: Date.now() + Math.random(), time: nowTime(), text: cleanRaw, tag: 'POINT' },
          ]);
          pendingLinesRef.current.push(cleanRaw);

          const words = pendingLinesRef.current.join(' ').split(/\s+/).length;
          if ((!docRef.current && words >= 12) || words >= 95) {
            runCloudSynthesis();
          }
        } catch (err) {
          setNotice(err?.message || 'AI Engine error. Check Settings.');
        }
        return;
      }

      const audioFloat = wavBase64ToFloat32(e.payload.wavBase64);
      if (audioFloat.length < 4000) return;
      const worker = ensureWhisperWorker();
      worker.postMessage(
        { type: 'transcribe', audio: audioFloat, language: cfg.lang, modelId: MODEL_MAP[cfg.modelTier], id: Date.now() },
        [audioFloat.buffer]
      );
    }).then((u) => unsubs.push(u));

    listen('shadow-audio-error', (e) => {
      setListening(false);
      setNotice(String(e.payload));
    }).then((u) => unsubs.push(u));

    return () => {
      unsubs.forEach((u) => u());
      invoke('stop_system_audio').catch(() => {});
      workerRef.current?.terminate();
    };
  }, []);

  const activeSaved = savedSessions.find((s) => s.id === openSavedId) || null;
  const hasContent = Boolean(livingDoc || transcript.length > 0);
  const planBadge = planMode === 'pro' ? 'Shadow Pro' : planMode === 'byok' ? 'BYOK Cloud' : 'Offline';

  return (
    <div className="ap-window">
      <header className="ap-header" data-tauri-drag-region>
        <div className="ap-brand" data-tauri-drag-region>
          <span className={`ap-dot-status ${stealth ? 'stealth' : 'visible'}`} title={stealth ? 'Stealth Active' : 'Visible'} />
          <span className="ap-title">Shadow</span>
          <div className="mode-switcher">
            {MODES.map((m) => {
              const Icon = m.icon;
              return (
                <button key={m.id} className={`mode-pill ${mode === m.id ? 'active' : ''}`} onClick={() => setMode(m.id)}>
                  <Icon size={10} /> {m.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="ap-nav-actions">
          <button className="ap-icon-btn" onClick={toggleStealth} title="Toggle Screen-Share Stealth">
            {stealth ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
          <button
            className={`ap-icon-btn ${view === 'settings' ? 'active-nav' : ''}`}
            onClick={() => setView((v) => (v === 'settings' ? 'live' : 'settings'))}
            title="Billing, API Key & Vocabulary"
          >
            <Sliders size={14} />
          </button>
          {view !== 'saved' ? (
            <button className="ap-icon-btn" onClick={() => { setOpenSavedId(null); setView('saved'); }} title={`Vault (${savedSessions.length})`}>
              <FolderLock size={14} />
            </button>
          ) : (
            <button className="ap-icon-btn" onClick={() => { setOpenSavedId(null); setView('live'); }} title="Back">
              <ArrowLeft size={14} />
            </button>
          )}
          <button className="ap-icon-btn" onClick={() => getCurrentWindow().minimize().catch(() => {})}><Minus size={14} /></button>
          <button className="ap-icon-btn close-btn" onClick={() => getCurrentWindow().close().catch(() => {})}><X size={14} /></button>
        </div>
      </header>

      {/* SETTINGS: BILLING + BYOK + VOCABULARY */}
      {view === 'settings' && (
        <main className="ap-list-view">
          <div className="ap-section-head">
            <span>Billing, API &amp; Intelligence</span>
            <button className="ap-text-btn" onClick={() => setView('live')}>Done</button>
          </div>

          <section className="ai-card">
            <h4><Zap size={11} /> Choose Access Mode</h4>
            <div className="ai-seg">
              <button className={planMode === 'pro' ? 'active' : ''} onClick={() => setPlanMode('pro')}>
                <CreditCard size={10} /> Shadow Pro
              </button>
              <button className={planMode === 'byok' ? 'active' : ''} onClick={() => setPlanMode('byok')}>
                <Key size={10} /> Own API Key
              </button>
              <button className={planMode === 'offline' ? 'active' : ''} onClick={() => setPlanMode('offline')}>
                Offline
              </button>
            </div>

            {planMode === 'pro' && (
              <div className="billing-box">
                <p className="set-hint">
                  Zero API setup. Sub-second Hindi/English/Hinglish accuracy &amp; deep Living Documents powered by Shadow Cloud.
                </p>
                <div className="billing-row">
                  <span className="price-tag">{'\u20B9'}299 / month</span>
                  <a className="upgrade-btn" href={BILLING_CHECKOUT_URL} target="_blank" rel="noreferrer">
                    Upgrade / Buy Key &rarr;
                  </a>
                </div>
                <label className="set-label">Shadow Pro License Key</label>
                <input
                  type="password"
                  className="set-input"
                  value={licenseKey}
                  onChange={(e) => setLicenseKey(e.target.value)}
                  placeholder="SHDW-PRO-XXXX-XXXX"
                />
              </div>
            )}

            {planMode === 'byok' && (
              <>
                <label className="set-label">Provider</label>
                <div className="ai-seg">
                  <button className={byokProvider === 'groq' ? 'active' : ''} onClick={() => setByokProvider('groq')}>Groq (Fastest / Free Tier)</button>
                  <button className={byokProvider === 'openai' ? 'active' : ''} onClick={() => setByokProvider('openai')}>OpenAI</button>
                </div>
                <label className="set-label">{byokProvider === 'openai' ? 'OpenAI API Key (sk-...)' : 'Groq API Key (gsk_...)'}</label>
                <input
                  type="password"
                  className="set-input"
                  value={byokKey}
                  onChange={(e) => setByokKey(e.target.value)}
                  placeholder={byokProvider === 'openai' ? 'sk-...' : 'gsk_... (console.groq.com)'}
                />
              </>
            )}

            {planMode === 'offline' && (
              <>
                <label className="set-label">Local Model Quality</label>
                <div className="ai-seg">
                  <button className={modelTier === 'fast' ? 'active' : ''} onClick={() => setModelTier('fast')}>Fast</button>
                  <button className={modelTier === 'balanced' ? 'active' : ''} onClick={() => setModelTier('balanced')}>Balanced</button>
                  <button className={modelTier === 'pro' ? 'active' : ''} onClick={() => setModelTier('pro')}>High</button>
                </div>
              </>
            )}

            {planMode !== 'offline' && (
              <>
                <label className="set-label">Document Writing Style</label>
                <div className="ai-seg">
                  <button className={outputStyle === 'pro_en' ? 'active' : ''} onClick={() => setOutputStyle('pro_en')}>Clean Executive English</button>
                  <button className={outputStyle === 'original' ? 'active' : ''} onClick={() => setOutputStyle('original')}>Keep Original Language</button>
                </div>
              </>
            )}

            <label className="set-label">Spoken Language</label>
            <div className="ai-seg">
              <button className={lang === 'auto' ? 'active' : ''} onClick={() => setLang('auto')}>Auto (Hinglish)</button>
              <button className={lang === 'hi' ? 'active' : ''} onClick={() => setLang('hi')}>Hindi</button>
              <button className={lang === 'en' ? 'active' : ''} onClick={() => setLang('en')}>English</button>
            </div>
          </section>

          <section className="ai-card">
            <h4>Custom Vocabulary</h4>
            <p className="set-hint">Names, companies, or domain terms so Shadow spells them with 100% accuracy.</p>
            <textarea className="set-textarea" rows={3} value={customVocab} onChange={(e) => setCustomVocab(e.target.value)} />
          </section>
        </main>
      )}

      {/* LIVE VIEW */}
      {view === 'live' && (
        <>
          {hasContent && (
            <div className="ai-subbar">
              <div className="ai-seg">
                <button className={liveTab === 'doc' ? 'active' : ''} onClick={() => setLiveTab('doc')}>
                  <FileText size={11} /> Notes
                </button>
                <button className={liveTab === 'captions' ? 'active' : ''} onClick={() => setLiveTab('captions')}>
                  Captions ({transcript.length})
                </button>
              </div>
              {liveTab === 'captions' ? (
                <div className="ai-search-wrap">
                  <Search size={12} />
                  <input value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Search captions..." />
                </div>
              ) : (
                <div className="doc-status-ind">
                  {synthesizing ? (
                    <span className="synth-badge"><Sparkles size={10} /> Organizing...</span>
                  ) : (
                    <span className="ready-badge">{planBadge}</span>
                  )}
                </div>
              )}
            </div>
          )}

          <main className="ap-stage">
            {notice && <div className="ap-notice">{notice}</div>}

            {listening && planMode === 'offline' && !whisperState.ready && whisperState.msg && (
              <div className="ap-download-card">
                <div className="ap-dl-row">
                  <span><Cpu size={12} /> {whisperState.msg}</span>
                  <span>{whisperState.progress}%</span>
                </div>
                <div className="ap-dl-track"><div className="ap-dl-fill" style={{ width: `${whisperState.progress}%` }} /></div>
              </div>
            )}

            {hasContent ? (
              liveTab === 'doc' ? (
                <div className="doc-canvas">
                  <div className="doc-header-row">
                    <h1 className="doc-title">{livingDoc?.title || 'Synthesizing key insights...'}</h1>
                    <div className="ai-export-row">
                      <button className="ai-export-btn wa" onClick={() => copyWithFeedback(formatDocWhatsApp(livingDoc), 'wa')}>
                        <MessageSquare size={11} /> {copiedType === 'wa' ? 'Copied' : 'WhatsApp'}
                      </button>
                      <button className="ai-export-btn mail" onClick={() => copyWithFeedback(formatDocEmail(livingDoc), 'mail')}>
                        <Mail size={11} /> {copiedType === 'mail' ? 'Copied' : 'Email'}
                      </button>
                    </div>
                  </div>

                  {(livingDoc?.sections || []).map((sec, idx) => (
                    <section key={idx} className="doc-section">
                      <h3>{sec.heading}</h3>
                      <ul>{(sec.points || []).map((pt, i) => <li key={i}>{pt}</li>)}</ul>
                    </section>
                  ))}

                  {livingDoc?.decisions?.length > 0 && (
                    <section className="doc-callout decision">
                      <h4>{mode === 'study' ? 'Key Revision Rules' : 'Core Insights & Decisions'}</h4>
                      <ul>{livingDoc.decisions.map((d, i) => <li key={i}>{d}</li>)}</ul>
                    </section>
                  )}

                  {livingDoc?.actions?.length > 0 && (
                    <section className="doc-callout action">
                      <h4>{mode === 'video' ? 'Actionable Takeaways' : 'Action Items'}</h4>
                      <ul>{livingDoc.actions.map((a, i) => <li key={i}>{a}</li>)}</ul>
                    </section>
                  )}

                  {livingDoc?.keyFacts?.length > 0 && (
                    <div className="doc-facts">
                      {livingDoc.keyFacts.map((f, i) => <span key={i} className="ai-metric-chip">{f}</span>)}
                    </div>
                  )}
                </div>
              ) : (
                <div className="ap-bullets-feed">
                  {visibleTranscript.map((b) => (
                    <div key={b.id} className="ap-bullet-row">
                      <span className="ap-bullet-dot" />
                      <div className="ap-bullet-content">
                        <span className="ap-bullet-time">{b.time}</span>
                        <p>{b.text}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : listening ? (
              <div className="ap-calm-center">
                <div className={`ap-pulse-orb ${speaking ? 'speaking' : ''}`} />
                <h2>Listening ({mode.charAt(0).toUpperCase() + mode.slice(1)})...</h2>
                <p>Live captions stream below; structured, high-signal notes organize automatically above.</p>
              </div>
            ) : (
              <div className="ap-calm-center">
                <h2>Shadow</h2>
                <p>Invisible AI that turns meetings, lectures, and podcasts into organized living documents.</p>
                <button className="ap-primary-pill big" onClick={startListening}>
                  <Radio size={14} /> Start Listening
                </button>
              </div>
            )}
          </main>

          {(listening || liveCaption) && (
            <div className="live-caption-bar">
              <span className={`cap-dot ${speaking ? 'active' : ''}`} />
              <span className="cap-text">{liveCaption || (speaking ? 'Hearing speech...' : 'Waiting for audio...')}</span>
            </div>
          )}

          {showSaveBar && (
            <div className="ap-save-drawer">
              <label>Save document permanently to Vault?</label>
              <input value={saveTitle} onChange={(e) => setSaveTitle(e.target.value)} autoFocus />
              <div className="ap-save-actions">
                <button className="ap-ghost-pill" onClick={() => setShowSaveBar(false)}>Cancel</button>
                <button className="ap-primary-pill flex1" onClick={confirmPermanentSave}><Save size={13} /> Save to Vault</button>
              </div>
            </div>
          )}

          <footer className="ap-footer">
            <div className="ap-action-row">
              {listening ? (
                <button className="ap-stop-pill" onClick={stopListening}><Square size={11} /> Stop</button>
              ) : (
                <button className="ap-primary-pill" onClick={startListening}><Radio size={13} /> Listen</button>
              )}
              <button className="ap-save-btn flex1" disabled={!hasContent} onClick={() => { setSaveTitle(livingDoc?.title || `Session ${nowTime()}`); setShowSaveBar(true); }}>
                <Save size={13} /> Save Document
              </button>
              <button className="ap-icon-square" disabled={!livingDoc} onClick={() => copyWithFeedback(formatDocMarkdown(livingDoc), 'md')} title="Copy Markdown">
                {copiedType === 'md' ? <Check size={14} /> : <Copy size={14} />}
              </button>
              <button className="ap-icon-square danger" disabled={!hasContent} onClick={discardTemporary} title="Wipe RAM">
                <Trash2 size={14} />
              </button>
            </div>
          </footer>
        </>
      )}

      {/* VAULT VIEW */}
      {view === 'saved' && (
        <main className="ap-list-view">
          {activeSaved ? (
            <div className="doc-canvas">
              <div className="ap-section-head">
                <button className="ap-text-btn" onClick={() => setOpenSavedId(null)}>&larr; Vault</button>
                <div className="ap-mini-actions">
                  <button className="ap-text-btn" onClick={() => copyWithFeedback(formatDocWhatsApp(activeSaved.doc), 'wa')}>WhatsApp</button>
                  <button className="ap-text-btn" onClick={() => copyWithFeedback(formatDocEmail(activeSaved.doc), 'mail')}>Email</button>
                  <button className="ap-text-btn" onClick={() => downloadDoc(activeSaved.doc)}><Download size={12} /> .md</button>
                </div>
              </div>
              <h1 className="doc-title">{activeSaved.doc?.title || activeSaved.title}</h1>
              {(activeSaved.doc?.sections || []).map((sec, idx) => (
                <section key={idx} className="doc-section">
                  <h3>{sec.heading}</h3>
                  <ul>{(sec.points || []).map((pt, i) => <li key={i}>{pt}</li>)}</ul>
                </section>
              ))}
              {activeSaved.doc?.actions?.length > 0 && (
                <section className="doc-callout action">
                  <h4>Action Items</h4>
                  <ul>{activeSaved.doc.actions.map((a, i) => <li key={i}>{a}</li>)}</ul>
                </section>
              )}
            </div>
          ) : (
            <>
              <div className="ap-section-head"><span>Saved Documents ({savedSessions.length})</span></div>
              {savedSessions.length === 0 ? (
                <div className="ap-empty-list">No saved documents yet. Live sessions stay temporary in RAM until saved.</div>
              ) : (
                <div className="ap-history-list">
                  {savedSessions.map((s) => (
                    <div key={s.id} className="ap-saved-card" onClick={() => setOpenSavedId(s.id)}>
                      <div className="ap-saved-card-top">
                        <strong>{s.title}</strong>
                        <button className="ap-del-mini" onClick={(e) => { e.stopPropagation(); persistVault(savedSessions.filter((x) => x.id !== s.id)); }}>
                          <Trash2 size={12} />
                        </button>
                      </div>
                      <div className="ap-saved-meta"><Clock size={11} /> {s.savedAt} - {(s.mode || 'video').toUpperCase()}</div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </main>
      )}
    </div>
  );
}