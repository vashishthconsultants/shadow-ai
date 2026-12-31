import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Minus, X, ArrowLeft, Square, Radio, Eye, EyeOff,
  Save, Trash2, Copy, Check, Download, FolderLock, Cpu, Clock,
  Brain, Search, Sparkles
} from 'lucide-react';
import { wavBase64ToFloat32 } from './engine/audioDecoder';
import {
  analyzeUtterance,
  buildExecutiveBrief,
  querySessionMemory
} from './engine/shadowMind';
import './App.css';

const IGNORE_PHRASES = new Set([
  'thank you.', 'thank you', 'thanks for watching.', 'thanks for watching!',
  '[blank_audio]', '(blank audio)', 'you', 'you.', 'bye.', 'bye', '...', '.', ''
]);

const FILTERS = ['ALL', 'ACTION', 'DECISION', 'METRIC', 'RISK', 'QUESTION'];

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
  const [view, setView] = useState('live'); // 'live' | 'saved'
  const [liveTab, setLiveTab] = useState('stream'); // 'stream' | 'brief'
  const [tagFilter, setTagFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [lang, setLang] = useState('auto');
  const [modelTier, setModelTier] = useState('fast'); // fast | balanced | pro
  const MODEL_MAP = { fast: 'onnx-community/whisper-tiny', balanced: 'onnx-community/whisper-base', pro: 'onnx-community/whisper-small' };
  const modelRef = useRef(MODEL_MAP.fast);
  useEffect(() => { modelRef.current = MODEL_MAP[modelTier]; }, [modelTier]); // 'auto' | 'hi' | 'en'
  const langRef = useRef('auto');
  useEffect(() => { langRef.current = lang; }, [lang]);

  const [stealth, setStealth] = useState(true);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [whisperState, setWhisperState] = useState({ ready: false, progress: 0, msg: '' });

  // Strictly TEMPORARY in-memory AI-enriched bullets (never persisted until user clicks Confirm Save)
  const [tempBullets, setTempBullets] = useState([]);
  const [showSaveBar, setShowSaveBar] = useState(false);
  const [saveTitle, setSaveTitle] = useState('');

  // Existing Permanent Vault schema preserved 100%
  const [savedSessions, setSavedSessions] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('shadow_permanent_vault') || '[]');
    } catch {
      return [];
    }
  });
  const [openSavedId, setOpenSavedId] = useState(null);

  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState('');

  const workerRef = useRef(null);
  const listEndRef = useRef(null);

  const liveBrief = useMemo(() => buildExecutiveBrief(tempBullets), [tempBullets]);

  const visibleBullets = useMemo(() => {
    if (searchQuery.trim()) {
      return querySessionMemory(searchQuery, tempBullets);
    }
    if (tagFilter === 'ALL') return tempBullets;
    return tempBullets.filter((b) => b.tag === tagFilter || b.tags?.includes(tagFilter));
  }, [tempBullets, tagFilter, searchQuery]);

  useEffect(() => {
    if (liveTab === 'stream' && !searchQuery && tagFilter === 'ALL') {
      listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [tempBullets, liveTab, searchQuery, tagFilter]);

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
          return [
            ...prev,
            {
              id: Date.now() + Math.random(),
              time: nowTimeLabel(),
              ...analyzed,
            },
          ];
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
    try {
      const worker = ensureWhisperWorker();
      worker.postMessage({ type: 'warmup', modelId: modelRef.current });
      await invoke('start_system_audio');
      setListening(true);
    } catch {
      setNotice('Could not connect to Windows speaker audio.');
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

  const copyBullets = async (bullets, title) => {
    if (!bullets.length) return;
    await navigator.clipboard.writeText(formatSessionMarkdown(bullets, title)).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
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
    setNotice('Saved permanently to Vault with AI Brief.');
    setTimeout(() => setNotice(''), 2200);
  };

  const discardTemporary = () => {
    setTempBullets([]);
    setShowSaveBar(false);
    setSearchQuery('');
    setTagFilter('ALL');
    setNotice('Temporary session wiped from RAM.');
    setTimeout(() => setNotice(''), 1800);
  };

  useEffect(() => {
    const unsubs = [];
    listen('shadow-audio-level', (e) => setSpeaking(Boolean(e.payload.speaking))).then((u) => unsubs.push(u));
    listen('shadow-audio-chunk', (e) => {
      const audioFloat = wavBase64ToFloat32(e.payload.wavBase64);
      if (audioFloat.length < 4000) return;
      const worker = ensureWhisperWorker();
      worker.postMessage({ type: 'transcribe', audio: audioFloat, language: langRef.current, modelId: modelRef.current, id: Date.now() }, [audioFloat.buffer]);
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
          <span className="ap-title">Shadow</span><button className="ap-lang-pill" onClick={() => setLang((l) => (l === "auto" ? "hi" : l === "hi" ? "en" : "auto"))} title="Switch Language (Auto Hinglish / Hindi / English)">{lang === "auto" ? "HI+EN" : lang === "hi" ? "HINDI" : "ENG"}</button><button className="ap-lang-pill" onClick={() => setModelTier((m) => (m === "fast" ? "balanced" : m === "balanced" ? "pro" : "fast"))} title="Switch Speed vs Accuracy (FAST / BAL / PRO)">{modelTier.toUpperCase()}</button>
          <span className={`ap-badge ${listening ? 'live' : 'temp'}`}>
            {listening ? (speaking ? 'Hearing...' : 'AI Live') : 'Local AI'}
          </span>
        </div>

        <div className="ap-nav-actions">
          <button className="ap-icon-btn" onClick={toggleStealth} title="Toggle Screen-Share Invisibility">
            {stealth ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>

          {view === 'live' ? (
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

      {view === 'live' && (
        <>
          {/* Live Mode Switcher: Bullets vs Autonomous AI Brief */}
          {tempBullets.length > 0 && (
            <div className="ai-subbar">
              <div className="ai-seg">
                <button className={liveTab === 'stream' ? 'active' : ''} onClick={() => setLiveTab('stream')}>
                  Bullets ({tempBullets.length})
                </button>
                <button className={liveTab === 'brief' ? 'active' : ''} onClick={() => setLiveTab('brief')}>
                  <Brain size={11} /> AI Brief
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
                  placeholder="Ask call (e.g. actions, price)..."
                />
              </div>
            </div>
          )}

          <main className="ap-stage">
            {notice && <div className="ap-notice">{notice}</div>}

            {listening && !whisperState.ready && whisperState.msg && (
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
                <h2>Shadow AI Listening...</h2>
                <p>Auto-extracting bullets, action items, decisions, and key numbers locally. Temporary until you save.</p>
              </div>
            ) : (
              <div className="ap-calm-center">
                <h2>On-Device AI Transcript</h2>
                <p>Listens to calls &amp; YouTube locally, auto-tags actions/decisions/risks, and builds a live AI Brief - zero API keys.</p>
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
                onClick={() => copyBullets(tempBullets, liveBrief.autoTitle)}
                title="Copy AI Brief + Bullets"
              >
                {copied ? <Check size={14} /> : <Copy size={14} />}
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

      {view === 'saved' && (
        <main className="ap-list-view">
          {activeSaved ? (
            <div className="ap-saved-detail">
              <div className="ap-section-head">
                <button className="ap-text-btn" onClick={() => setOpenSavedId(null)}>
                  &larr; All Saved
                </button>
                <div className="ap-mini-actions">
                  <button className="ap-text-btn" onClick={() => copyBullets(activeSaved.bullets, activeSaved.title)}>
                    {copied ? 'Copied' : 'Copy'}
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