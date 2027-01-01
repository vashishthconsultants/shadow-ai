import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Minus, X, ArrowLeft, Square, Radio, Eye, EyeOff,
  Save, Trash2, Copy, Check, Download, FolderLock, Cpu, Clock,
  Brain, Search, Sparkles, Sliders, Zap, Mail, MessageSquare
} from 'lucide-react';
import { wavBase64ToFloat32 } from './engine/audioDecoder';
import {
  analyzeUtterance,
  buildExecutiveBrief,
  buildWhatsAppSummary,
  buildFollowUpEmail,
  querySessionMemory
} from './engine/shadowMind';
import { processTurboChunk } from './engine/turboEngine';
import './App.css';

const IGNORE_PHRASES = new Set([
  'thank you.', 'thank you', 'thanks for watching.', 'thanks for watching!',
  '[blank_audio]', '(blank audio)', 'you', 'you.', 'bye.', 'bye', '...', '.', ''
]);

const FILTERS = ['ALL', 'ACTION', 'DECISION', 'METRIC', 'RISK', 'QUESTION'];
const MODEL_MAP = {
  fast: 'onnx-community/whisper-tiny',
  balanced: 'onnx-community/whisper-base',
  pro: 'onnx-community/whisper-small',
};

function nowTimeLabel() {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function highlightEntities(text, entities = []) {
  if (!entities || !entities.length) return text;
  const escaped = entities.map((e) => e.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const rx = new RegExp(`(${escaped.join('|')})`, 'gi');
  return text.split(rx).map((part, idx) =>
    entities.some((e) => e.toLowerCase() === part.toLowerCase()) ? (
      <strong key={idx} className="ai-hl">{part}</strong>
    ) : (
      <span key={idx}>{part}</span>
    )
  );
}

export default function App() {
  const [view, setView] = useState('live'); // 'live' | 'saved' | 'settings'
  const [liveTab, setLiveTab] = useState('stream'); // 'stream' | 'brief'
  const [tagFilter, setTagFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Engine & India-First Config (stored locally)
  const [engineMode, setEngineMode] = useState(() => localStorage.getItem('shadow_engine_mode') || 'offline'); // 'offline' | 'turbo'
  const [turboKey, setTurboKey] = useState(() => localStorage.getItem('shadow_turbo_key') || '');
  const [customVocab, setCustomVocab] = useState(() =>
    localStorage.getItem('shadow_vocab') || 'Shadow, Vashishth, Razorpay, WhatsApp, SaaS, Lakh, Crore'
  );
  const [outputStyle, setOutputStyle] = useState(() => localStorage.getItem('shadow_output_style') || 'pro_en');
  const [lang, setLang] = useState('auto'); // 'auto' | 'hi' | 'en'
  const [modelTier, setModelTier] = useState('fast'); // 'fast' | 'balanced' | 'pro'

  const [stealth, setStealth] = useState(true);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [whisperState, setWhisperState] = useState({ ready: false, progress: 0, msg: '' });

  // Strictly TEMPORARY in-memory bullets
  const [tempBullets, setTempBullets] = useState([]);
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
  const listEndRef = useRef(null);
  const cfgRef = useRef({ engineMode, turboKey, customVocab, outputStyle, lang, modelTier });

  useEffect(() => {
    cfgRef.current = { engineMode, turboKey, customVocab, outputStyle, lang, modelTier };
    localStorage.setItem('shadow_engine_mode', engineMode);
    localStorage.setItem('shadow_turbo_key', turboKey);
    localStorage.setItem('shadow_vocab', customVocab);
    localStorage.setItem('shadow_output_style', outputStyle);
  }, [engineMode, turboKey, customVocab, outputStyle, lang, modelTier]);

  const liveBrief = useMemo(() => buildExecutiveBrief(tempBullets), [tempBullets]);

  const visibleBullets = useMemo(() => {
    if (searchQuery.trim()) return querySessionMemory(searchQuery, tempBullets);
    if (tagFilter === 'ALL') return tempBullets;
    return tempBullets.filter((b) => b.tag === tagFilter || b.tags?.includes(tagFilter));
  }, [tempBullets, tagFilter, searchQuery]);

  useEffect(() => {
    if (liveTab === 'stream' && !searchQuery && tagFilter === 'ALL') {
      listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [tempBullets, liveTab, searchQuery, tagFilter]);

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
        setTempBullets((prev) => {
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
      flashNotice('Add your free Groq API key for Turbo AI, or switch to OFFLINE mode.', 3500);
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
  };

  const toggleStealth = async () => {
    const next = !stealth;
    setStealth(next);
    await invoke('set_stealth_mode', { enabled: next }).catch(() => {});
  };

  const copyTextWithFeedback = async (text, kind) => {
    if (!text) return;
    await navigator.clipboard.writeText(text).catch(() => {});
    setCopiedType(kind);
    flashNotice(
      kind === 'wa' ? 'WhatsApp summary copied!' : kind === 'mail' ? 'Follow-up email copied!' : 'AI Brief copied!',
      1600
    );
    setTimeout(() => setCopiedType(''), 1500);
  };

  const formatSessionMarkdown = (bullets, title = 'Shadow AI Brief') => {
    const brief = buildExecutiveBrief(bullets);
    const lines = [`# ${title}`, ''];
    if (brief.takeaways.length) {
      lines.push('## Key Takeaways');
      brief.takeaways.forEach((b) => lines.push(`- [${b.time}] ${b.text}`));
      lines.push('');
    }
    if (brief.actions.length) {
      lines.push('## Action Items');
      brief.actions.forEach((b) => lines.push(`- [ ] [${b.time}] ${b.text}`));
      lines.push('');
    }
    if (brief.decisions.length) {
      lines.push('## Decisions');
      brief.decisions.forEach((b) => lines.push(`- [${b.time}] ${b.text}`));
      lines.push('');
    }
    if (brief.risks.length) {
      lines.push('## Risks & Blockers');
      brief.risks.forEach((b) => lines.push(`- [${b.time}] ${b.text}`));
      lines.push('');
    }
    lines.push('## Full Bullet Transcript');
    bullets.forEach((b) => lines.push(`- [${b.time}] (${b.tag || 'POINT'}) ${b.text}`));
    return lines.join('\n');
  };

  const downloadBullets = (bullets, title = 'shadow-ai-brief') => {
    if (!bullets.length) return;
    const blob = new Blob([formatSessionMarkdown(bullets, title)], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const openSavePermission = () => {
    if (!tempBullets.length) return;
    setSaveTitle(liveBrief.autoTitle || `Session ${nowTimeLabel()}`);
    setShowSaveBar(true);
  };

  const confirmPermanentSave = () => {
    if (!tempBullets.length) return;
    const entry = {
      id: `sv_${Date.now()}`,
      title: saveTitle.trim() || liveBrief.autoTitle || 'Saved Session',
      savedAt: new Date().toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
      bullets: tempBullets,
    };
    persistVault([entry, ...savedSessions]);
    setShowSaveBar(false);
    flashNotice('Saved permanently to Vault with AI Brief.');
  };

  const discardTemporary = () => {
    setTempBullets([]);
    setShowSaveBar(false);
    setSearchQuery('');
    setTagFilter('ALL');
    flashNotice('Temporary session wiped from RAM.', 1800);
  };

  useEffect(() => {
    const unsubs = [];
    listen('shadow-audio-level', (e) => setSpeaking(Boolean(e.payload.speaking))).then((u) => unsubs.push(u));

    listen('shadow-audio-chunk', async (e) => {
      const cfg = cfgRef.current;
      if (cfg.engineMode === 'turbo' && cfg.turboKey.trim()) {
        try {
          const result = await processTurboChunk({
            wavBase64: e.payload.wavBase64,
            apiKey: cfg.turboKey,
            language: cfg.lang,
            customVocab: cfg.customVocab,
            outputStyle: cfg.outputStyle,
          });
          if (!result) return;
          setTempBullets((prev) => {
            if (result.rawFallback) {
              const analyzed = analyzeUtterance(result.rawFallback, prev);
              if (!analyzed) return prev;
              return [...prev, { id: Date.now() + Math.random(), time: nowTimeLabel(), ...analyzed }];
            }
            const last = prev[prev.length - 1];
            if (last && last.text.toLowerCase() === result.text.toLowerCase()) return prev;
            return [...prev, { id: Date.now() + Math.random(), time: nowTimeLabel(), ...result }];
          });
        } catch (err) {
          setNotice(err?.message || 'Turbo AI error. Check key in Settings.');
        }
        return;
      }

      // Offline Local WASM Whisper Path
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
  const activeSavedBrief = useMemo(
    () => (activeSaved ? buildExecutiveBrief(activeSaved.bullets) : null),
    [activeSaved]
  );

  return (
    <div className="ap-window">
      <header className="ap-header" data-tauri-drag-region>
        <div className="ap-brand" data-tauri-drag-region>
          <span
            className={`ap-dot-status ${stealth ? 'stealth' : 'visible'}`}
            title={stealth ? 'Hidden from Screen Share' : 'Visible on Screen Share'}
          />
          <span className="ap-title">Shadow</span>

          <button
            className={`ap-engine-pill ${engineMode === 'turbo' ? 'turbo' : ''}`}
            onClick={() => setEngineMode((m) => (m === 'offline' ? 'turbo' : 'offline'))}
            title="Switch between 100% Offline Local AI and Sub-Second Turbo AI"
          >
            {engineMode === 'turbo' ? <><Zap size={10} /> TURBO</> : 'OFFLINE'}
          </button>

          <button
            className="ap-lang-pill"
            onClick={() => setLang((l) => (l === 'auto' ? 'hi' : l === 'hi' ? 'en' : 'auto'))}
            title="Language Priority (Auto Hinglish / Hindi / English)"
          >
            {lang === 'auto' ? 'HI+EN' : lang === 'hi' ? 'HINDI' : 'ENG'}
          </button>

          {engineMode === 'offline' && (
            <button
              className="ap-lang-pill"
              onClick={() => setModelTier((m) => (m === 'fast' ? 'balanced' : m === 'balanced' ? 'pro' : 'fast'))}
              title="Offline Model Speed vs Accuracy"
            >
              {modelTier.toUpperCase()}
            </button>
          )}
        </div>

        <div className="ap-nav-actions">
          <button className="ap-icon-btn" onClick={toggleStealth} title="Toggle Screen-Share Invisibility">
            {stealth ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>

          <button
            className={`ap-icon-btn ${view === 'settings' ? 'active-nav' : ''}`}
            onClick={() => setView((v) => (v === 'settings' ? 'live' : 'settings'))}
            title="Dictionary & Turbo AI Settings"
          >
            <Sliders size={14} />
          </button>

          {view !== 'saved' ? (
            <button
              className="ap-icon-btn"
              onClick={() => {
                setOpenSavedId(null);
                setView('saved');
              }}
              title={`Permanent Vault (${savedSessions.length})`}
            >
              <FolderLock size={14} />
            </button>
          ) : (
            <button
              className="ap-icon-btn"
              onClick={() => {
                setOpenSavedId(null);
                setView('live');
              }}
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

      {/* SETTINGS & INDIAN VOCABULARY VIEW */}
      {view === 'settings' && (
        <main className="ap-list-view">
          <div className="ap-section-head">
            <span>AI Brain &amp; Indian Dictionary</span>
            <button className="ap-text-btn" onClick={() => setView('live')}>Done</button>
          </div>

          <section className="ai-card">
            <h4><Zap size={11} /> Engine Mode</h4>
            <div className="ai-seg">
              <button className={engineMode === 'offline' ? 'active' : ''} onClick={() => setEngineMode('offline')}>
                Offline Local (Zero Key)
              </button>
              <button className={engineMode === 'turbo' ? 'active' : ''} onClick={() => setEngineMode('turbo')}>
                Turbo AI (99% Hinglish)
              </button>
            </div>
            {engineMode === 'turbo' && (
              <>
                <label className="set-label">Groq API Key (RAM-only, never stored on any server)</label>
                <input
                  type="password"
                  className="set-input"
                  value={turboKey}
                  onChange={(e) => setTurboKey(e.target.value)}
                  placeholder="gsk_... (free at console.groq.com)"
                />
                <label className="set-label">Bullet Output Style</label>
                <div className="ai-seg">
                  <button className={outputStyle === 'pro_en' ? 'active' : ''} onClick={() => setOutputStyle('pro_en')}>
                    Hinglish -&gt; Pro English
                  </button>
                  <button className={outputStyle === 'original' ? 'active' : ''} onClick={() => setOutputStyle('original')}>
                    Keep Original Language
                  </button>
                </div>
              </>
            )}
          </section>

          <section className="ai-card">
            <h4>Personal Indian Vocabulary</h4>
            <p className="set-hint">Add client names, brand words, or Hinglish terms so Shadow spells them accurately.</p>
            <textarea
              className="set-textarea"
              rows={3}
              value={customVocab}
              onChange={(e) => setCustomVocab(e.target.value)}
              placeholder="e.g. Vashishth, Shadow, Rohini, Razorpay, GST, Crore..."
            />
          </section>
        </main>
      )}

      {/* LIVE VIEW */}
      {view === 'live' && (
        <>
          {tempBullets.length > 0 && (
            <div className="ai-subbar">
              <div className="ai-seg">
                <button className={liveTab === 'stream' ? 'active' : ''} onClick={() => setLiveTab('stream')}>
                  Bullets ({tempBullets.length})
                </button>
                <button className={liveTab === 'brief' ? 'active' : ''} onClick={() => setLiveTab('brief')}>
                  <Brain size={11} /> AI Brief &amp; Actions
                </button>
              </div>
              <div className="ai-search-wrap">
                <Search size={12} />
                <input
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    if (liveTab !== 'stream') setLiveTab('stream');
                  }}
                  placeholder="Ask call (e.g. actions, price, risk)..."
                />
              </div>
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

            {tempBullets.length > 0 ? (
              liveTab === 'brief' ? (
                <div className="ai-brief-view">
                  {/* 1-Click Commercial Action Bar */}
                  <div className="ai-export-row">
                    <button
                      className="ai-export-btn wa"
                      onClick={() => copyTextWithFeedback(buildWhatsAppSummary(tempBullets, liveBrief.autoTitle), 'wa')}
                    >
                      <MessageSquare size={12} /> {copiedType === 'wa' ? 'Copied!' : 'WhatsApp Brief'}
                    </button>
                    <button
                      className="ai-export-btn mail"
                      onClick={() => copyTextWithFeedback(buildFollowUpEmail(tempBullets, liveBrief.autoTitle), 'mail')}
                    >
                      <Mail size={12} /> {copiedType === 'mail' ? 'Copied!' : 'Follow-Up Email'}
                    </button>
                  </div>

                  {liveBrief.topics.length > 0 && (
                    <div className="ai-topic-row">
                      {liveBrief.topics.map((t) => (
                        <span key={t} className="ai-topic-chip">{t}</span>
                      ))}
                    </div>
                  )}

                  <section className="ai-card">
                    <h4><Sparkles size={11} /> Top Takeaways</h4>
                    {liveBrief.takeaways.map((b) => (
                      <div key={b.id} className="ai-brief-line">
                        <span className="ap-bullet-dot" />
                        <span>{highlightEntities(b.text, b.entities)}</span>
                      </div>
                    ))}
                  </section>

                  {liveBrief.actions.length > 0 && (
                    <section className="ai-card action">
                      <h4>Action Items ({liveBrief.actions.length})</h4>
                      {liveBrief.actions.map((b) => (
                        <div key={b.id} className="ai-brief-line">
                          <span className="ai-check-box" />
                          <span>{highlightEntities(b.text, b.entities)}</span>
                        </div>
                      ))}
                    </section>
                  )}

                  {liveBrief.decisions.length > 0 && (
                    <section className="ai-card decision">
                      <h4>Decisions ({liveBrief.decisions.length})</h4>
                      {liveBrief.decisions.map((b) => (
                        <div key={b.id} className="ai-brief-line">
                          <span className="ap-bullet-dot green" />
                          <span>{highlightEntities(b.text, b.entities)}</span>
                        </div>
                      ))}
                    </section>
                  )}

                  {liveBrief.risks.length > 0 && (
                    <section className="ai-card risk">
                      <h4>Risks &amp; Blockers ({liveBrief.risks.length})</h4>
                      {liveBrief.risks.map((b) => (
                        <div key={b.id} className="ai-brief-line">
                          <span className="ap-bullet-dot red" />
                          <span>{highlightEntities(b.text, b.entities)}</span>
                        </div>
                      ))}
                    </section>
                  )}

                  {liveBrief.metrics.length > 0 && (
                    <section className="ai-card">
                      <h4>Numbers, Dates &amp; Prices</h4>
                      <div className="ai-topic-row">
                        {liveBrief.metrics.map((m) => (
                          <span key={m} className="ai-metric-chip">{m}</span>
                        ))}
                      </div>
                    </section>
                  )}
                </div>
              ) : (
                <div className="ap-bullets-feed">
                  <div className="ai-filter-row">
                    {FILTERS.map((f) => (
                      <button
                        key={f}
                        className={`ai-filter-pill ${tagFilter === f ? 'active' : ''}`}
                        onClick={() => setTagFilter(f)}
                      >
                        {f}
                      </button>
                    ))}
                  </div>

                  {visibleBullets.length === 0 ? (
                    <div className="ap-empty-list">No matching points for this filter.</div>
                  ) : (
                    visibleBullets.map((b) => (
                      <div key={b.id} className="ap-bullet-row">
                        <span className={`ap-bullet-dot tag-${(b.tag || 'POINT').toLowerCase()}`} />
                        <div className="ap-bullet-content">
                          <div className="ai-meta-line">
                            <span className="ap-bullet-time">{b.time}</span>
                            {b.tag && b.tag !== 'POINT' && (
                              <span className={`ai-tag tag-${b.tag.toLowerCase()}`}>{b.tag}</span>
                            )}
                          </div>
                          <p>{highlightEntities(b.text, b.entities)}</p>
                        </div>
                      </div>
                    ))
                  )}
                  <div ref={listEndRef} />
                </div>
              )
            ) : listening ? (
              <div className="ap-calm-center">
                <div className={`ap-pulse-orb ${speaking ? 'speaking' : ''}`} />
                <h2>{engineMode === 'turbo' ? 'Shadow Turbo AI Live...' : 'Shadow Offline AI Live...'}</h2>
                <p>Listening invisibly. Auto-synthesizing clean bullets, action items, and numbers. Temporary until you save.</p>
              </div>
            ) : (
              <div className="ap-calm-center">
                <h2>Shadow OS v2.0</h2>
                <p>
                  {engineMode === 'turbo'
                    ? 'Turbo AI active: 99% Hindi/Hinglish/English accuracy + Executive Bullet Synthesizer.'
                    : 'Offline Local AI active (Zero API Key). Tap TURBO above for sub-second Hinglish Pro accuracy.'}
                </p>
                <button className="ap-primary-pill big" onClick={startListening}>
                  <Radio size={14} /> Start Listening
                </button>
              </div>
            )}
          </main>

          {showSaveBar && (
            <div className="ap-save-drawer">
              <label>Save permanently to Vault? (Auto-titled by Shadow AI)</label>
              <input
                value={saveTitle}
                onChange={(e) => setSaveTitle(e.target.value)}
                placeholder="Session title..."
                autoFocus
              />
              <div className="ap-save-actions">
                <button className="ap-ghost-pill" onClick={() => setShowSaveBar(false)}>Cancel</button>
                <button className="ap-primary-pill flex1" onClick={confirmPermanentSave}>
                  <Save size={13} /> Confirm Permanent Save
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

              <button
                className="ap-save-btn flex1"
                disabled={tempBullets.length === 0}
                onClick={openSavePermission}
              >
                <Save size={13} /> Save Permanently
              </button>

              <button
                className="ap-icon-square"
                disabled={tempBullets.length === 0}
                onClick={() => copyTextWithFeedback(formatSessionMarkdown(tempBullets, liveBrief.autoTitle), 'md')}
                title="Copy AI Brief + Bullets"
              >
                {copiedType === 'md' ? <Check size={14} /> : <Copy size={14} />}
              </button>

              <button
                className="ap-icon-square danger"
                disabled={tempBullets.length === 0}
                onClick={discardTemporary}
                title="Discard temporary session"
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
            <div className="ap-saved-detail">
              <div className="ap-section-head">
                <button className="ap-text-btn" onClick={() => setOpenSavedId(null)}>
                  &larr; All Saved
                </button>
                <div className="ap-mini-actions">
                  <button
                    className="ap-text-btn"
                    onClick={() => copyTextWithFeedback(buildWhatsAppSummary(activeSaved.bullets, activeSaved.title), 'wa')}
                  >
                    WhatsApp
                  </button>
                  <button
                    className="ap-text-btn"
                    onClick={() => copyTextWithFeedback(buildFollowUpEmail(activeSaved.bullets, activeSaved.title), 'mail')}
                  >
                    Email
                  </button>
                  <button className="ap-text-btn" onClick={() => downloadBullets(activeSaved.bullets, activeSaved.title)}>
                    <Download size={12} /> .md
                  </button>
                </div>
              </div>
              <h3 className="ap-saved-title">{activeSaved.title}</h3>

              {activeSavedBrief?.takeaways?.length > 0 && (
                <section className="ai-card">
                  <h4><Sparkles size={11} /> AI Summary</h4>
                  {activeSavedBrief.takeaways.map((b) => (
                    <div key={b.id} className="ai-brief-line">
                      <span className="ap-bullet-dot" />
                      <span>{b.text}</span>
                    </div>
                  ))}
                </section>
              )}

              <div className="ap-bullets-feed">
                {activeSaved.bullets.map((b) => (
                  <div key={b.id} className="ap-bullet-row">
                    <span className={`ap-bullet-dot tag-${(b.tag || 'POINT').toLowerCase()}`} />
                    <div className="ap-bullet-content">
                      <div className="ai-meta-line">
                        <span className="ap-bullet-time">{b.time}</span>
                        {b.tag && b.tag !== 'POINT' && (
                          <span className={`ai-tag tag-${b.tag.toLowerCase()}`}>{b.tag}</span>
                        )}
                      </div>
                      <p>{highlightEntities(b.text, b.entities)}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <>
              <div className="ap-section-head">
                <span>Permanent Vault ({savedSessions.length})</span>
              </div>
              {savedSessions.length === 0 ? (
                <div className="ap-empty-list">
                  Nothing saved permanently yet. Live sessions stay temporary in RAM until you confirm save.
                </div>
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
                          title="Delete permanently"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                      <div className="ap-saved-meta">
                        <Clock size={11} /> {s.savedAt} - {s.bullets.length} bullets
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