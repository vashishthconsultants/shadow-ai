import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Minus, X, ArrowLeft, Square, Radio, Eye, EyeOff,
  Save, Trash2, Copy, Check, Download, FolderLock, Cpu, Clock,
  Search, Sliders, Zap, Mail, MessageSquare, FileText, BookOpen, Video, Users, Sparkles
} from 'lucide-react';
import { wavBase64ToFloat32 } from './engine/audioDecoder';
import { analyzeUtterance, querySessionMemory } from './engine/shadowMind';
import {
  transcribeTurboWithContext,
  synthesizeLivingDocTurbo,
  synthesizeLivingDocOffline,
  formatLivingDocMarkdown,
  formatLivingDocWhatsApp,
  formatLivingDocEmail,
} from './engine/docSynthesizer';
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

function nowTimeLabel() {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export default function App() {
  const [view, setView] = useState('live'); // 'live' | 'saved' | 'settings'
  const [liveTab, setLiveTab] = useState('doc'); // 'doc' | 'transcript'
  const [mode, setMode] = useState(() => localStorage.getItem('shadow_mode') || 'meeting');
  const [searchQuery, setSearchQuery] = useState('');

  // Engine & Preferences (cleanly tucked inside Settings)
  const [engineMode, setEngineMode] = useState(() => localStorage.getItem('shadow_engine_mode') || 'offline');
  const [turboKey, setTurboKey] = useState(() => localStorage.getItem('shadow_turbo_key') || '');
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
  const [whisperState, setWhisperState] = useState({ ready: false, progress: 0, msg: '' });

  // Strictly TEMPORARY in-memory session state
  const [transcript, setTranscript] = useState([]);
  const [livingDoc, setLivingDoc] = useState(null);
  const [showSaveBar, setShowSaveBar] = useState(false);
  const [saveTitle, setSaveTitle] = useState('');

  const [savedSessions, setSavedSessions] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('shadow_permanent_vault') || '[]');
    } catch {
      return [];
    }
  });
  const [openSavedId, setOpenSavedId] = useState(null);
  const [copiedType, setCopiedType] = useState('');
  const [notice, setNotice] = useState('');

  const workerRef = useRef(null);
  const pendingLinesRef = useRef([]);
  const docRef = useRef(null);
  const transcriptRef = useRef([]);
  const synthBusyRef = useRef(false);
  const cfgRef = useRef({ engineMode, turboKey, customVocab, outputStyle, lang, modelTier, mode });

  useEffect(() => {
    cfgRef.current = { engineMode, turboKey, customVocab, outputStyle, lang, modelTier, mode };
    localStorage.setItem('shadow_mode', mode);
    localStorage.setItem('shadow_engine_mode', engineMode);
    localStorage.setItem('shadow_turbo_key', turboKey);
    localStorage.setItem('shadow_vocab', customVocab);
    localStorage.setItem('shadow_output_style', outputStyle);
    localStorage.setItem('shadow_lang', lang);
    localStorage.setItem('shadow_model_tier', modelTier);
  }, [engineMode, turboKey, customVocab, outputStyle, lang, modelTier, mode]);

  useEffect(() => { docRef.current = livingDoc; }, [livingDoc]);
  useEffect(() => { transcriptRef.current = transcript; }, [transcript]);

  // Keep offline document updated automatically when transcript grows
  useEffect(() => {
    if (engineMode === 'offline' && transcript.length > 0) {
      setLivingDoc(synthesizeLivingDocOffline(transcript, mode));
    }
  }, [transcript, engineMode, mode]);

  const visibleTranscript = useMemo(() => {
    if (!searchQuery.trim()) return transcript;
    return querySessionMemory(searchQuery, transcript);
  }, [transcript, searchQuery]);

  const flashNotice = (msg, ms = 2200) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), ms);
  };

  const persistVault = (nextList) => {
    setSavedSessions(nextList);
    try {
      localStorage.setItem('shadow_permanent_vault', JSON.stringify(nextList));
    } catch {}
  };

  const runTurboSynthesis = async () => {
    const cfg = cfgRef.current;
    if (cfg.engineMode !== 'turbo' || !cfg.turboKey.trim()) return;
    if (synthBusyRef.current || pendingLinesRef.current.length === 0) return;

    synthBusyRef.current = true;
    setSynthesizing(true);
    const batch = [...pendingLinesRef.current];
    pendingLinesRef.current = [];

    try {
      const updated = await synthesizeLivingDocTurbo({
        apiKey: cfg.turboKey,
        mode: cfg.mode,
        currentDoc: docRef.current,
        newTranscriptLines: batch,
        customVocab: cfg.customVocab,
        outputStyle: cfg.outputStyle,
      });
      if (updated) setLivingDoc(updated);
    } catch {
      pendingLinesRef.current = [...batch, ...pendingLinesRef.current];
    } finally {
      synthBusyRef.current = false;
      setSynthesizing(false);
    }
  };

  // Periodic Living Document synthesis every 12 seconds when new speech arrives
  useEffect(() => {
    const timer = setInterval(() => {
      if (pendingLinesRef.current.length > 0) runTurboSynthesis();
    }, 12000);
    return () => clearInterval(timer);
  }, []);

  const ensureWhisperWorker = () => {
    if (workerRef.current) return workerRef.current;
    const w = new Worker(new URL('./workers/whisper.worker.js', import.meta.url), {
      type: 'module',
    });

    w.onmessage = (ev) => {
      const d = ev.data || {};
      if (d.type === 'status') {
        setWhisperState({ ready: false, progress: d.progress || 0, msg: d.message || '' });
      } else if (d.type === 'ready') {
        setWhisperState({ ready: true, progress: 100, msg: '' });
      } else if (d.type === 'result') {
        const raw = (d.text || '').trim();
        if (!raw || IGNORE_PHRASES.has(raw.toLowerCase()) || /^\[.*\]$/.test(raw)) return;
        setTranscript((prev) => {
          const analyzed = analyzeUtterance(raw, prev);
          if (!analyzed) return prev;
          return [...prev, { id: Date.now() + Math.random(), time: nowTimeLabel(), ...analyzed }];
        });
      } else if (d.type === 'error') {
        setNotice(d.message || 'Local voice engine error.');
      }
    };

    workerRef.current = w;
    return w;
  };

  const startListening = async () => {
    setNotice('');
    if (engineMode === 'turbo' && !turboKey.trim()) {
      setView('settings');
      flashNotice('Add your Groq API key in Settings for Turbo Living Docs, or use Offline mode.', 3200);
      return;
    }
    try {
      if (engineMode === 'offline') {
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
    if (pendingLinesRef.current.length > 0) runTurboSynthesis();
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
    const blob = new Blob([formatLivingDocMarkdown(doc)], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(doc.title || 'shadow-doc').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const openSavePermission = () => {
    if (!livingDoc && !transcript.length) return;
    setSaveTitle(livingDoc?.title || `Session ${nowTimeLabel()}`);
    setShowSaveBar(true);
  };

  const confirmPermanentSave = () => {
    const docToSave = livingDoc || synthesizeLivingDocOffline(transcript, mode);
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
      if (cfg.engineMode === 'turbo' && cfg.turboKey.trim()) {
        try {
          const recentCtx = transcriptRef.current.slice(-2).map((t) => t.text).join(' ');
          const rawText = await transcribeTurboWithContext({
            wavBase64: e.payload.wavBase64,
            apiKey: cfg.turboKey,
            language: cfg.lang,
            customVocab: cfg.customVocab,
            recentContext: recentCtx,
          });
          if (!rawText) return;

          setTranscript((prev) => [
            ...prev,
            { id: Date.now() + Math.random(), time: nowTimeLabel(), text: rawText, tag: 'POINT' },
          ]);
          pendingLinesRef.current.push(rawText);

          // Synthesize immediately on first speech or every 2 buffered segments
          if (!docRef.current || pendingLinesRef.current.length >= 2) {
            runTurboSynthesis();
          }
        } catch (err) {
          setNotice(err?.message || 'Turbo AI error. Check key in Settings.');
        }
        return;
      }

      // Offline Local Path
      const audioFloat = wavBase64ToFloat32(e.payload.wavBase64);
      if (audioFloat.length < 4000) return;
      const worker = ensureWhisperWorker();
      worker.postMessage(
        {
          type: 'transcribe',
          audio: audioFloat,
          language: cfg.lang,
          modelId: MODEL_MAP[cfg.modelTier],
          id: Date.now(),
        },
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

  return (
    <div className="ap-window">
      <header className="ap-header" data-tauri-drag-region>
        <div className="ap-brand" data-tauri-drag-region>
          <span
            className={`ap-dot-status ${stealth ? 'stealth' : 'visible'}`}
            title={stealth ? 'Invisible on Screen Share' : 'Visible on Screen Share'}
          />
          <span className="ap-title">Shadow</span>

          <div className="mode-switcher">
            {MODES.map((m) => {
              const Icon = m.icon;
              return (
                <button
                  key={m.id}
                  className={`mode-pill ${mode === m.id ? 'active' : ''}`}
                  onClick={() => setMode(m.id)}
                  title={`${m.label} Mode`}
                >
                  <Icon size={10} /> {m.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="ap-nav-actions">
          <button className="ap-icon-btn" onClick={toggleStealth} title="Toggle Screen-Share Invisibility">
            {stealth ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
          <button
            className={`ap-icon-btn ${view === 'settings' ? 'active-nav' : ''}`}
            onClick={() => setView((v) => (v === 'settings' ? 'live' : 'settings'))}
            title="AI Engine & Vocabulary Settings"
          >
            <Sliders size={14} />
          </button>
          {view !== 'saved' ? (
            <button
              className="ap-icon-btn"
              onClick={() => { setOpenSavedId(null); setView('saved'); }}
              title={`Saved Vault (${savedSessions.length})`}
            >
              <FolderLock size={14} />
            </button>
          ) : (
            <button
              className="ap-icon-btn"
              onClick={() => { setOpenSavedId(null); setView('live'); }}
              title="Back to Live"
            >
              <ArrowLeft size={14} />
            </button>
          )}
          <button className="ap-icon-btn" onClick={() => getCurrentWindow().minimize().catch(() => {})} title="Minimize">
            <Minus size={14} />
          </button>
          <button className="ap-icon-btn close-btn" onClick={() => getCurrentWindow().close().catch(() => {})} title="Close">
            <X size={14} />
          </button>
        </div>
      </header>

      {/* SETTINGS */}
      {view === 'settings' && (
        <main className="ap-list-view">
          <div className="ap-section-head">
            <span>Intelligence &amp; Vocabulary</span>
            <button className="ap-text-btn" onClick={() => setView('live')}>Done</button>
          </div>

          <section className="ai-card">
            <h4><Zap size={11} /> Intelligence Engine</h4>
            <div className="ai-seg">
              <button className={engineMode === 'turbo' ? 'active' : ''} onClick={() => setEngineMode('turbo')}>
                Turbo Living Docs (Recommended)
              </button>
              <button className={engineMode === 'offline' ? 'active' : ''} onClick={() => setEngineMode('offline')}>
                Offline Local (Zero Key)
              </button>
            </div>

            {engineMode === 'turbo' ? (
              <>
                <label className="set-label">Groq API Key (RAM-only processing)</label>
                <input
                  type="password"
                  className="set-input"
                  value={turboKey}
                  onChange={(e) => setTurboKey(e.target.value)}
                  placeholder="gsk_... (free at console.groq.com)"
                />
                <label className="set-label">Document Writing Style</label>
                <div className="ai-seg">
                  <button className={outputStyle === 'pro_en' ? 'active' : ''} onClick={() => setOutputStyle('pro_en')}>
                    Clean Executive English
                  </button>
                  <button className={outputStyle === 'original' ? 'active' : ''} onClick={() => setOutputStyle('original')}>
                    Keep Original Language
                  </button>
                </div>
              </>
            ) : (
              <>
                <label className="set-label">Offline Model Quality</label>
                <div className="ai-seg">
                  <button className={modelTier === 'fast' ? 'active' : ''} onClick={() => setModelTier('fast')}>Fast</button>
                  <button className={modelTier === 'balanced' ? 'active' : ''} onClick={() => setModelTier('balanced')}>Balanced</button>
                  <button className={modelTier === 'pro' ? 'active' : ''} onClick={() => setModelTier('pro')}>High Accuracy</button>
                </div>
              </>
            )}

            <label className="set-label">Spoken Language Priority</label>
            <div className="ai-seg">
              <button className={lang === 'auto' ? 'active' : ''} onClick={() => setLang('auto')}>Auto (Hinglish)</button>
              <button className={lang === 'hi' ? 'active' : ''} onClick={() => setLang('hi')}>Hindi</button>
              <button className={lang === 'en' ? 'active' : ''} onClick={() => setLang('en')}>English</button>
            </div>
          </section>

          <section className="ai-card">
            <h4>Custom Vocabulary</h4>
            <p className="set-hint">Add names, companies, or domain terms so Shadow spells them accurately.</p>
            <textarea
              className="set-textarea"
              rows={3}
              value={customVocab}
              onChange={(e) => setCustomVocab(e.target.value)}
              placeholder="e.g. Vashishth, Shadow, Razorpay, GST, Crore..."
            />
          </section>
        </main>
      )}

      {/* LIVE LIVING DOCUMENT VIEW */}
      {view === 'live' && (
        <>
          {hasContent && (
            <div className="ai-subbar">
              <div className="ai-seg">
                <button className={liveTab === 'doc' ? 'active' : ''} onClick={() => setLiveTab('doc')}>
                  <FileText size={11} /> Document
                </button>
                <button className={liveTab === 'transcript' ? 'active' : ''} onClick={() => setLiveTab('transcript')}>
                  Transcript ({transcript.length})
                </button>
              </div>
              {liveTab === 'transcript' ? (
                <div className="ai-search-wrap">
                  <Search size={12} />
                  <input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search spoken lines..."
                  />
                </div>
              ) : (
                <div className="doc-status-ind">
                  {synthesizing ? (
                    <span className="synth-badge"><Sparkles size={10} /> Organizing...</span>
                  ) : (
                    <span className="ready-badge">{engineMode === 'turbo' ? 'Turbo AI' : 'Offline'}</span>
                  )}
                </div>
              )}
            </div>
          )}

          <main className="ap-stage">
            {notice && <div className="ap-notice">{notice}</div>}

            {listening && engineMode === 'offline' && !whisperState.ready && whisperState.msg && (
              <div className="ap-download-card">
                <div className="ap-dl-row">
                  <span><Cpu size={12} /> {whisperState.msg}</span>
                  <span>{whisperState.progress}%</span>
                </div>
                <div className="ap-dl-track">
                  <div className="ap-dl-fill" style={{ width: `${whisperState.progress}%` }} />
                </div>
              </div>
            )}

            {hasContent ? (
              liveTab === 'doc' ? (
                <div className="doc-canvas">
                  <div className="doc-header-row">
                    <h1 className="doc-title">{livingDoc?.title || 'Organizing notes...'}</h1>
                    <div className="ai-export-row">
                      <button
                        className="ai-export-btn wa"
                        onClick={() => copyWithFeedback(formatLivingDocWhatsApp(livingDoc), 'wa')}
                      >
                        <MessageSquare size={11} /> {copiedType === 'wa' ? 'Copied' : 'WhatsApp'}
                      </button>
                      <button
                        className="ai-export-btn mail"
                        onClick={() => copyWithFeedback(formatLivingDocEmail(livingDoc), 'mail')}
                      >
                        <Mail size={11} /> {copiedType === 'mail' ? 'Copied' : 'Email'}
                      </button>
                    </div>
                  </div>

                  {(livingDoc?.sections || []).map((sec, idx) => (
                    <section key={idx} className="doc-section">
                      <h3>{sec.heading}</h3>
                      <ul>
                        {(sec.points || []).map((pt, i) => (
                          <li key={i}>{pt}</li>
                        ))}
                      </ul>
                    </section>
                  ))}

                  {livingDoc?.decisions?.length > 0 && (
                    <section className="doc-callout decision">
                      <h4>{mode === 'study' ? 'Key Revision Points' : 'Decisions & Takeaways'}</h4>
                      <ul>
                        {livingDoc.decisions.map((d, i) => <li key={i}>{d}</li>)}
                      </ul>
                    </section>
                  )}

                  {livingDoc?.actions?.length > 0 && (
                    <section className="doc-callout action">
                      <h4>{mode === 'video' ? 'Practical Takeaways' : 'Action Items'}</h4>
                      <ul>
                        {livingDoc.actions.map((a, i) => <li key={i}>{a}</li>)}
                      </ul>
                    </section>
                  )}

                  {livingDoc?.keyFacts?.length > 0 && (
                    <div className="doc-facts">
                      {livingDoc.keyFacts.map((f, i) => (
                        <span key={i} className="ai-metric-chip">{f}</span>
                      ))}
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
                <h2>Listening in {mode.charAt(0).toUpperCase() + mode.slice(1)} Mode...</h2>
                <p>Shadow is capturing full thoughts and organizing them into a clean, readable document.</p>
              </div>
            ) : (
              <div className="ap-calm-center">
                <h2>Shadow</h2>
                <p>
                  Invisible AI that turns Zoom calls, lectures, and videos into clean, organized documents in real time.
                </p>
                <button className="ap-primary-pill big" onClick={startListening}>
                  <Radio size={14} /> Start Listening
                </button>
              </div>
            )}
          </main>

          {showSaveBar && (
            <div className="ap-save-drawer">
              <label>Save document permanently to Vault?</label>
              <input value={saveTitle} onChange={(e) => setSaveTitle(e.target.value)} autoFocus />
              <div className="ap-save-actions">
                <button className="ap-ghost-pill" onClick={() => setShowSaveBar(false)}>Cancel</button>
                <button className="ap-primary-pill flex1" onClick={confirmPermanentSave}>
                  <Save size={13} /> Save to Vault
                </button>
              </div>
            </div>
          )}

          <footer className="ap-footer">
            <div className="ap-action-row">
              {listening ? (
                <button className="ap-stop-pill" onClick={stopListening}>
                  <Square size={11} /> Stop
                </button>
              ) : (
                <button className="ap-primary-pill" onClick={startListening}>
                  <Radio size={13} /> Listen
                </button>
              )}

              <button className="ap-save-btn flex1" disabled={!hasContent} onClick={openSavePermission}>
                <Save size={13} /> Save Document
              </button>

              <button
                className="ap-icon-square"
                disabled={!livingDoc}
                onClick={() => copyWithFeedback(formatLivingDocMarkdown(livingDoc), 'md')}
                title="Copy Markdown Document"
              >
                {copiedType === 'md' ? <Check size={14} /> : <Copy size={14} />}
              </button>

              <button
                className="ap-icon-square danger"
                disabled={!hasContent}
                onClick={discardTemporary}
                title="Wipe temporary session"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </footer>
        </>
      )}

      {/* PERMANENT VAULT VIEW */}
      {view === 'saved' && (
        <main className="ap-list-view">
          {activeSaved ? (
            <div className="doc-canvas">
              <div className="ap-section-head">
                <button className="ap-text-btn" onClick={() => setOpenSavedId(null)}>&larr; Vault</button>
                <div className="ap-mini-actions">
                  <button className="ap-text-btn" onClick={() => copyWithFeedback(formatLivingDocWhatsApp(activeSaved.doc), 'wa')}>WhatsApp</button>
                  <button className="ap-text-btn" onClick={() => copyWithFeedback(formatLivingDocEmail(activeSaved.doc), 'mail')}>Email</button>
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
              <div className="ap-section-head">
                <span>Saved Documents ({savedSessions.length})</span>
              </div>
              {savedSessions.length === 0 ? (
                <div className="ap-empty-list">No saved documents yet. Live sessions stay temporary in RAM until saved.</div>
              ) : (
                <div className="ap-history-list">
                  {savedSessions.map((s) => (
                    <div key={s.id} className="ap-saved-card" onClick={() => setOpenSavedId(s.id)}>
                      <div className="ap-saved-card-top">
                        <strong>{s.title}</strong>
                        <button
                          className="ap-del-mini"
                          onClick={(e) => {
                            e.stopPropagation();
                            persistVault(savedSessions.filter((x) => x.id !== s.id));
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                      <div className="ap-saved-meta">
                        <Clock size={11} /> {s.savedAt} - {(s.mode || 'meeting').toUpperCase()}
                      </div>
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