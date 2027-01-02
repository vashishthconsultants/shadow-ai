import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Minus, X, Radio, Square, Eye, EyeOff, Copy, Check, Trash2,
  List, Mic, BookMarked, RotateCcw, Headphones, Sliders, Sparkles,
  FolderLock, Save, Download, ArrowLeft, Clock, MessageSquare, Mail,
  Users, BookOpen, Video, CreditCard, Key, Cpu, Minimize2, Maximize2, Send, Ghost
} from 'lucide-react';
import { float32ToWavBase64 } from './engine/audioUtils';
import { extractBulletsPureAlgo, appendWithoutOverlap } from './engine/pureAlgo';
import { DEFAULT_DICTIONARY, DEFAULT_SNIPPETS, applyFlowVoiceInput } from './engine/flowAlgo';
import { SerialAudioQueue } from './engine/serialQueue';
import { playStartChime, playStopChime, playSuccessChime } from './engine/tactileSound';
import { clearModelCache, getActiveModelLabel } from './engine/modelRegistry';
import { APP_VERSION, checkForAppUpdate } from './engine/autoUpdater';
import {
  PROVIDERS,
  BILLING_CHECKOUT_URL,
  transcribeWithFailover,
  generateAIDocument,
  polishFlowTextAI,
  askCallAI,
  formatDocMarkdown,
  formatDocWhatsApp,
  formatDocEmail,
} from './engine/aiRouter';
import './App.css';

const DOC_MODES = [
  { id: 'meeting', label: 'Meeting', icon: Users },
  { id: 'study', label: 'Study', icon: BookOpen },
  { id: 'video', label: 'Video', icon: Video },
];

function nowTime() {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function loadJson(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
}

function LiveWave({ rms, active }) {
  const level = active ? Math.min(1, Math.max(0.15, rms * 14)) : 0.12;
  const heights = [0.45, 0.85, 1.0, 0.72, 0.4];
  return (
    <div className={`live-wave ${active ? 'active' : ''}`} aria-hidden="true">
      {heights.map((m, i) => (
        <span key={i} style={{ height: `${Math.round(4 + level * m * 14)}px` }} />
      ))}
    </div>
  );
}

export default function App() {
  const [view, setView] = useState('main'); // 'main' | 'settings' | 'vault'
  const [compact, setCompact] = useState(false); // Dynamic Island Pill Mode
  const [ghostMode, setGhostMode] = useState(false);

  const [appMode, setAppMode] = useState('shadow'); // 'shadow' | 'flow'
  const [shadowTab, setShadowTab] = useState('captions'); // 'captions' | 'notes'
  const [docMode, setDocMode] = useState(() => localStorage.getItem('sh5_doc_mode') || 'video');
  const [flowSub, setFlowSub] = useState('pad'); // 'pad' | 'dict'

  // Universal Multi-Provider Config
  const [provider, setProvider] = useState(() => localStorage.getItem('sh5_provider') || 'gemini');
  const [keys, setKeys] = useState(() =>
    loadJson('sh5_keys', { gemini: '', groq: '', openai: '', deepseek: '' })
  );
  const [licenseKey, setLicenseKey] = useState(() => localStorage.getItem('sh5_license') || '');
  const [lang, setLang] = useState(() => localStorage.getItem('sh5_lang') || 'auto');
  const [outputStyle, setOutputStyle] = useState(() => localStorage.getItem('sh5_style') || 'pro_en');
  const [autoCopyFlow, setAutoCopyFlow] = useState(() => localStorage.getItem('sh5_autocopy') !== 'false');
  const [customVocab, setCustomVocab] = useState(
    () => localStorage.getItem('sh5_vocab') || 'Shadow, Vashishth, Razorpay, WhatsApp, SaaS, Lakh, Crore'
  );
  const [nativeReady, setNativeReady] = useState(false);
  const [customModel, setCustomModel] = useState(() => localStorage.getItem('sh5_custom_model') || '');
  const [updateInfo, setUpdateInfo] = useState(null);

  // Stealth & Status
  const [stealth, setStealth] = useState(true);
  const [notice, setNotice] = useState('');
  const [copiedType, setCopiedType] = useState('');

  // Shadow (System Audio) â€” Strictly RAM-first
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [audioRms, setAudioRms] = useState(0);
  const [captionText, setCaptionText] = useState('');
  const [algoBullets, setAlgoBullets] = useState([]);
  const [aiDoc, setAiDoc] = useState(null);
  const [busyAI, setBusyAI] = useState(false);

  // Live "Ask This Call" Q&A
  const [askInput, setAskInput] = useState('');
  const [askAnswer, setAskAnswer] = useState('');
  const [asking, setAsking] = useState(false);

  // Permanent Vault
  const [showSaveBar, setShowSaveBar] = useState(false);
  const [saveTitle, setSaveTitle] = useState('');
  const [vault, setVault] = useState(() => loadJson('sh5_vault', []));
  const [openVaultId, setOpenVaultId] = useState(null);

  // Wispr Flow (Mic Dictation)
  const [micRecording, setMicRecording] = useState(false);
  const [flowText, setFlowText] = useState('');
  const [flowHistory, setFlowHistory] = useState([]);
  const [flowBadge, setFlowBadge] = useState('');
  const [dictionary, setDictionary] = useState(() => loadJson('sh5_dict', DEFAULT_DICTIONARY));
  const [snippets, setSnippets] = useState(() => loadJson('sh5_snip', DEFAULT_SNIPPETS));
  const [newSpoken, setNewSpoken] = useState('');
  const [newExact, setNewExact] = useState('');
  const [newTrig, setNewTrig] = useState('');
  const [newExp, setNewExp] = useState('');

  const cfgRef = useRef({ provider, keys, licenseKey, lang, outputStyle, customVocab, autoCopyFlow, customModel });
  const captionRef = useRef('');
  const flowRef = useRef({ flowText, flowHistory, dictionary, snippets });
  const mediaRecRef = useRef(null);
  const micChunksRef = useRef([]);
  const endRef = useRef(null);
  const queueRef = useRef(null);

  useEffect(() => {
    invoke('check_native_whisper').then((ok) => setNativeReady(Boolean(ok))).catch(() => {});
    checkForAppUpdate().then((info) => { if (info) setUpdateInfo(info); });
  }, []);

  useEffect(() => {
    cfgRef.current = { provider, keys, licenseKey, lang, outputStyle, customVocab, autoCopyFlow, customModel };
    localStorage.setItem('sh5_custom_model', customModel);
    localStorage.setItem('sh5_provider', provider);
    localStorage.setItem('sh5_keys', JSON.stringify(keys));
    localStorage.setItem('sh5_license', licenseKey);
    localStorage.setItem('sh5_lang', lang);
    localStorage.setItem('sh5_style', outputStyle);
    localStorage.setItem('sh5_vocab', customVocab);
    localStorage.setItem('sh5_doc_mode', docMode);
    localStorage.setItem('sh5_autocopy', String(autoCopyFlow));
  }, [provider, keys, licenseKey, lang, outputStyle, customVocab, docMode, autoCopyFlow, customModel]);

  useEffect(() => { captionRef.current = captionText; }, [captionText]);

  useEffect(() => {
    flowRef.current = { flowText, flowHistory, dictionary, snippets };
    localStorage.setItem('sh5_dict', JSON.stringify(dictionary));
    localStorage.setItem('sh5_snip', JSON.stringify(snippets));
  }, [flowText, flowHistory, dictionary, snippets]);

  useEffect(() => {
    if (!compact && view === 'main' && appMode === 'shadow' && shadowTab === 'captions') {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [captionText, compact, view, appMode, shadowTab]);

  const flashNotice = (msg, ms = 2600) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), ms);
  };

  const flashBadge = (msg) => {
    if (!msg) return;
    setFlowBadge(msg);
    setTimeout(() => setFlowBadge(''), 1800);
  };

  const saveVaultList = (next) => {
    setVault(next);
    try { localStorage.setItem('sh5_vault', JSON.stringify(next)); } catch {}
  };

  const isConfigured = () => {
    const c = cfgRef.current;
    if (c.provider === 'offline') return true;
    if (c.provider === 'pro') return Boolean(c.licenseKey?.trim());
    return Boolean(c.keys?.[c.provider]?.trim());
  };

  const toggleCompact = async (nextVal) => {
    const target = typeof nextVal === 'boolean' ? nextVal : !compact;
    setCompact(target);
    if (!target) setView('main');
    await invoke('set_compact_mode', { compact: target }).catch(() => {});
  };

  // --- SHADOW SYSTEM AUDIO ---
  const startSystemAudio = async () => {
    setNotice('');
    if (!isConfigured()) {
      if (compact) await toggleCompact(false);
      setView('settings');
      flashNotice('Add an API key (Gemini / Groq / OpenAI / DeepSeek) or select Offline C++.', 3200);
      return;
    }
    try {
      await invoke('start_system_audio');
      setListening(true);
      playStartChime();
    } catch {
      setNotice('Could not connect to system audio. Run inside Shadow Desktop.');
    }
  };

  const stopSystemAudio = async () => {
    await invoke('stop_system_audio').catch(() => {});
    queueRef.current?.clear();
    setListening(false);
    setSpeaking(false);
    setAudioRms(0);
    playStopChime();
  };

  // --- NOTES GENERATION ---
  const handlePureAlgoBullets = () => {
    const list = extractBulletsPureAlgo(captionRef.current);
    setAlgoBullets(list);
    setAiDoc(null);
    if (!list.length) flashNotice('Capture captions first.');
    else playSuccessChime();
  };

  const handleGenerateAIDoc = async () => {
    if (!captionRef.current.trim()) return;
    if (cfgRef.current.provider === 'offline') {
      handlePureAlgoBullets();
      return;
    }
    if (!isConfigured()) {
      setView('settings');
      flashNotice('Add your API key in Settings to synthesize AI Notes.', 3000);
      return;
    }
    setBusyAI(true);
    setNotice('');
    try {
      const doc = await generateAIDocument({
        transcriptText: captionRef.current,
        mode: docMode,
        cfg: cfgRef.current,
      });
      setAiDoc(doc);
      playSuccessChime();
    } catch (err) {
      setNotice(err?.message || 'AI synthesis failed.');
    } finally {
      setBusyAI(false);
    }
  };

  // --- ASK THIS CALL ---
  const handleAskCall = async (e) => {
    e?.preventDefault();
    const q = askInput.trim();
    if (!q || !captionRef.current.trim()) return;
    if (cfgRef.current.provider === 'offline') {
      flashNotice('Switch to Gemini, Groq, OpenAI, or DeepSeek in Settings for Ask Call.', 3000);
      return;
    }
    setAsking(true);
    try {
      const ans = await askCallAI({ transcriptText: captionRef.current, question: q, cfg: cfgRef.current });
      setAskAnswer(ans);
      setAskInput('');
    } catch (err) {
      setNotice(err?.message || 'Ask Call failed.');
    } finally {
      setAsking(false);
    }
  };

  // --- WISPR FLOW MIC DICTATION ---
  const startFlowMic = async () => {
    if (micRecording) return;
    if (!isConfigured()) {
      if (compact) await toggleCompact(false);
      setView('settings');
      flashNotice('Add an API key or select Offline C++ in Settings.', 3200);
      return;
    }
    setNotice('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micChunksRef.current = [];
      const rec = new MediaRecorder(stream);
      rec.ondataavailable = (e) => { if (e.data.size > 0) micChunksRef.current.push(e.data); };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(micChunksRef.current, { type: rec.mimeType || 'audio/webm' });
        if (blob.size < 800) return;
        try {
          flashBadge('Typing...');
          const buf = await blob.arrayBuffer();
          const actx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
          const decoded = await actx.decodeAudioData(buf);
          const f32 = new Float32Array(decoded.getChannelData(0));
          actx.close().catch(() => {});
          const wavBase64 = float32ToWavBase64(f32, 16000);
          const rawText = await transcribeWithFailover({
            wavBase64,
            cfg: cfgRef.current,
            recentContext: flowRef.current.flowText.slice(-180),
            onFailover: (fb) => flashNotice(`Switched seamlessly to ${fb.toUpperCase()}`, 2200),
          });
          const st = flowRef.current;
          const res = applyFlowVoiceInput(st.flowText, rawText, st.flowHistory, st.dictionary, st.snippets);
          setFlowText(res.text);
          setFlowHistory(res.history);
          if (cfgRef.current.autoCopyFlow && res.text) {
            navigator.clipboard.writeText(res.text).catch(() => {});
            flashBadge(`${res.badge} Â· Copied`);
          } else {
            flashBadge(res.badge);
          }
          playSuccessChime();
        } catch (err) {
          setNotice(String(err?.message || err));
        }
      };
      mediaRecRef.current = rec;
      rec.start();
      setMicRecording(true);
      playStartChime();
    } catch {
      setNotice('Microphone permission denied.');
    }
  };

  const stopFlowMic = () => {
    if (mediaRecRef.current && mediaRecRef.current.state !== 'inactive') {
      mediaRecRef.current.stop();
    }
    setMicRecording(false);
    playStopChime();
  };

  const handleFlowAIPolish = async (style) => {
    if (!flowText.trim()) return;
    if (cfgRef.current.provider === 'offline') {
      flashNotice('Select a cloud provider in Settings to use AI Polish.', 2800);
      return;
    }
    setBusyAI(true);
    try {
      const polished = await polishFlowTextAI({ text: flowText, style, cfg: cfgRef.current });
      setFlowHistory((h) => [...h.slice(-25), flowText]);
      setFlowText(polished);
      if (cfgRef.current.autoCopyFlow) navigator.clipboard.writeText(polished).catch(() => {});
      flashBadge('Polished Â· Copied');
      playSuccessChime();
    } catch (err) {
      setNotice(err?.message || 'AI polish failed.');
    } finally {
      setBusyAI(false);
    }
  };

  // Hold Spacebar in Flow Pad
  useEffect(() => {
    const onKeyDown = (e) => {
      if (compact || view !== 'main' || appMode !== 'flow' || flowSub !== 'pad') return;
      if (e.code === 'Space' && !e.repeat && document.activeElement?.tagName !== 'TEXTAREA' && document.activeElement?.tagName !== 'INPUT') {
        e.preventDefault();
        startFlowMic();
      }
    };
    const onKeyUp = (e) => {
      if (appMode === 'flow' && e.code === 'Space' && micRecording) {
        e.preventDefault();
        stopFlowMic();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [compact, view, appMode, flowSub, micRecording]);

  // Listen to Rust Audio Events + Global Shortcuts (with FIFO Serial Queue!)
  useEffect(() => {
    const queue = new SerialAudioQueue({
      maxPending: 5,
      onError: (msg) => setNotice(msg),
    });
    queueRef.current = queue;

    const unsubs = [];
    listen('shadow-audio-level', (e) => {
      setSpeaking(Boolean(e.payload.speaking));
      setAudioRms(Number(e.payload.rms || 0));
    }).then((u) => unsubs.push(u));

    listen('shadow-audio-chunk', (e) => {
      const wavBase64 = e.payload.wavBase64;
      queue.enqueue(async () => {
        const text = await transcribeWithFailover({
          wavBase64,
          cfg: cfgRef.current,
          recentContext: captionRef.current.slice(-200),
          onFailover: (fb) => flashNotice(`Auto-failover to ${fb.toUpperCase()}`, 2200),
        });
        if (!text) return;
        setCaptionText((prev) => (prev ? `${prev} ${text}` : text));
      });
    }).then((u) => unsubs.push(u));

    listen('shadow-audio-error', (e) => {
      setListening(false);
      setNotice(String(e.payload));
    }).then((u) => unsubs.push(u));

    // Wire Ctrl+Shift+Space (Instant Synthesize Now!)
    listen('shadow-hotkey-action', async () => {
      await toggleCompact(false);
      setView('main');
      setAppMode('shadow');
      setShadowTab('notes');
      if (captionRef.current.trim()) {
        handleGenerateAIDoc();
      }
    }).then((u) => unsubs.push(u));

    // Wire Ctrl+Shift+G (Ghost Click-Through indicator)
    listen('shadow-ghost-changed', (e) => {
      setGhostMode(Boolean(e.payload));
    }).then((u) => unsubs.push(u));

    return () => {
      queue.clear();
      unsubs.forEach((u) => u());
      invoke('stop_system_audio').catch(() => {});
    };
  }, []);

  const toggleStealth = async () => {
    const next = !stealth;
    setStealth(next);
    await invoke('set_stealth_mode', { enabled: next }).catch(() => {});
  };

  const copyText = async (txt, kind = 'main') => {
    if (!txt) return;
    await navigator.clipboard.writeText(txt).catch(() => {});
    setCopiedType(kind);
    playSuccessChime();
    flashNotice(kind === 'wa' ? 'WhatsApp brief copied.' : kind === 'mail' ? 'Email draft copied.' : 'Copied.', 1500);
    setTimeout(() => setCopiedType(''), 1400);
  };

  const downloadMd = (docObj, fallbackTitle = 'shadow-notes') => {
    const md = docObj
      ? formatDocMarkdown(docObj)
      : `# ${fallbackTitle}\n\n${algoBullets.length ? algoBullets.map((b) => `- ${b}`).join('\n') : captionText}`;
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(docObj?.title || fallbackTitle).toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const confirmVaultSave = () => {
    const entry = {
      id: `v_${Date.now()}`,
      title: saveTitle.trim() || aiDoc?.title || `Session ${nowTime()}`,
      savedAt: new Date().toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
      mode: docMode,
      doc: aiDoc,
      bullets: algoBullets,
      captions: captionText,
    };
    saveVaultList([entry, ...vault]);
    setShowSaveBar(false);
    playSuccessChime();
    flashNotice('Saved to Vault.');
  };

  const activeVaultItem = vault.find((v) => v.id === openVaultId) || null;
  const activeProviderLabel = PROVIDERS.find((p) => p.id === provider)?.label || provider;

  // === DYNAMIC ISLAND COMPACT PILL MODE (Steve Jobs Minimalism) ===
  if (compact) {
    return (
      <div className={`island-pill ${ghostMode ? 'ghost-ring' : ''}`} data-tauri-drag-region>
        <span className={`ap-dot-status ${stealth ? 'stealth' : 'visible'}`} />
        <LiveWave rms={audioRms} active={listening && speaking} />
        <span className="island-label" data-tauri-drag-region>
          {listening ? (speaking ? 'Capturing...' : 'Listening') : 'Shadow'}
        </span>
        <div className="island-actions">
          {listening ? (
            <button className="island-btn stop" onClick={stopSystemAudio} title="Stop"><Square size={10} /></button>
          ) : (
            <button className="island-btn play" onClick={startSystemAudio} title="Listen"><Radio size={11} /></button>
          )}
          <button className="island-btn" onClick={() => toggleCompact(false)} title="Expand Shadow">
            <Maximize2 size={11} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`ap-window ${ghostMode ? 'ghost-ring' : ''}`}>
      {/* CALM, ZERO-CLUTTER HEADER */}
      <header className="ap-header" data-tauri-drag-region>
        <div className="ap-brand" data-tauri-drag-region>
          <span className={`ap-dot-status ${stealth ? 'stealth' : 'visible'}`} title={stealth ? 'Stealth Active' : 'Visible'} />
          <div className="mode-switcher">
            <button className={`mode-pill ${appMode === 'shadow' && view === 'main' ? 'active' : ''}`} onClick={() => { setAppMode('shadow'); setView('main'); }}>
              <Headphones size={10} /> Shadow
            </button>
            <button className={`mode-pill ${appMode === 'flow' && view === 'main' ? 'active' : ''}`} onClick={() => { setAppMode('flow'); setView('main'); }}>
              <Mic size={10} /> Flow
            </button>
          </div>
          {listening && <LiveWave rms={audioRms} active={speaking} />}
          {ghostMode && <span className="ghost-tag"><Ghost size={10} /> Ghost</span>}
        </div>

        <div className="ap-nav-actions">
          <button className="ap-icon-btn" onClick={() => toggleCompact(true)} title="Dynamic Island Pill Mode">
            <Minimize2 size={13} />
          </button>
          <button className="ap-icon-btn" onClick={toggleStealth} title="Toggle Screen-Share Stealth">
            {stealth ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
          <button className={`ap-icon-btn ${view === 'settings' ? 'active-nav' : ''}`} onClick={() => setView((v) => (v === 'settings' ? 'main' : 'settings'))} title="Settings & API Keys">
            <Sliders size={14} />
          </button>
          <button className={`ap-icon-btn ${view === 'vault' ? 'active-nav' : ''}`} onClick={() => { setOpenVaultId(null); setView((v) => (v === 'vault' ? 'main' : 'vault')); }} title={`Vault (${vault.length})`}>
            <FolderLock size={14} />
          </button>
          <button className="ap-icon-btn" onClick={() => getCurrentWindow().minimize().catch(() => {})}><Minus size={14} /></button>
          <button className="ap-icon-btn close-btn" onClick={() => getCurrentWindow().close().catch(() => {})}><X size={14} /></button>
        </div>
      </header>

      {/* === SETTINGS === */}
      {view === 'settings' && (
        <main className="ap-list-view">
          <div className="ap-section-head">
            <span>Intelligence, Keys &amp; Billing</span>
            <button className="ap-text-btn" onClick={() => setView('main')}>Done</button>
          </div>

          <section className="ai-card">
            <h4><Key size={11} /> Primary Engine (Auto-Failover Enabled)</h4>
            <div className="prov-grid">
              {PROVIDERS.map((p) => (
                <button key={p.id} className={`prov-btn ${provider === p.id ? 'active' : ''}`} onClick={() => setProvider(p.id)}>
                  <strong>{p.label}</strong>
                </button>
              ))}
            </div>
            <p className="set-hint">{PROVIDERS.find((p) => p.id === provider)?.desc}</p>

            {provider === 'gemini' && (
              <>
                <label className="set-label">Google Gemini API Key (aistudio.google.com)</label>
                <input type="password" className="set-input" value={keys.gemini} onChange={(e) => setKeys({ ...keys, gemini: e.target.value })} placeholder="AIzaSy..." />
              </>
            )}
            {provider === 'groq' && (
              <>
                <label className="set-label">Groq API Key (console.groq.com)</label>
                <input type="password" className="set-input" value={keys.groq} onChange={(e) => setKeys({ ...keys, groq: e.target.value })} placeholder="gsk_..." />
              </>
            )}
            {provider === 'openai' && (
              <>
                <label className="set-label">OpenAI API Key (platform.openai.com)</label>
                <input type="password" className="set-input" value={keys.openai} onChange={(e) => setKeys({ ...keys, openai: e.target.value })} placeholder="sk-..." />
              </>
            )}
            {provider === 'deepseek' && (
              <>
                <label className="set-label">DeepSeek API Key (platform.deepseek.com)</label>
                <input type="password" className="set-input" value={keys.deepseek} onChange={(e) => setKeys({ ...keys, deepseek: e.target.value })} placeholder="sk-..." />
              </>
            )}
            {provider === 'pro' && (
              <div className="billing-box">
                <div className="billing-row">
                  <span className="price-tag"><CreditCard size={13} /> {'\u20B9'}299 / month</span>
                  <a className="upgrade-btn" href={BILLING_CHECKOUT_URL} target="_blank" rel="noreferrer">Buy Shadow Pro &rarr;</a>
                </div>
                <label className="set-label">License Key</label>
                <input type="password" className="set-input" value={licenseKey} onChange={(e) => setLicenseKey(e.target.value)} placeholder="SHDW-PRO-XXXX-XXXX" />
              </div>
            )}
            {provider === 'offline' && (
              <div className="offline-box">
                <Cpu size={13} />
                <span>Native C++: <strong>{nativeReady ? 'Installed & Ready' : 'Run setup-native-engine.ps1'}</strong></span>
              </div>
            )}
            <div className="model-health-row">
              <span className="set-hint">
                Active Model: <strong>{customModel.trim() || getActiveModelLabel(provider, 'asr')}</strong>
              </span>
              <button
                className="ap-text-btn"
                onClick={() => {
                  clearModelCache();
                  flashNotice('Model cache refreshed â€” will auto-discover latest models on next call.');
                }}
              >
                Refresh Models
              </button>
            </div>
            <label className="set-label">Optional Model Override (leave blank for Auto-Discovery)</label>
            <input
              className="set-input"
              value={customModel}
              onChange={(e) => setCustomModel(e.target.value)}
              placeholder="Auto (recommended â€” never breaks on deprecations)"
            />
          </section>

          {updateInfo && (
            <section className="ai-card update-card">
              <div className="billing-row">
                <span className="price-tag">Update Available: v{updateInfo.version}</span>
                <a className="upgrade-btn" href={updateInfo.url} target="_blank" rel="noreferrer">Download &rarr;</a>
              </div>
              <p className="set-hint">Current version: v{APP_VERSION}. Download the latest release from GitHub.</p>
            </section>
          )}

          <section className="ai-card">
            <h4>Preferences &amp; Shortcuts</h4>
            <label className="set-label">Spoken Language</label>
            <div className="ai-seg">
              <button className={lang === 'auto' ? 'active' : ''} onClick={() => setLang('auto')}>Auto (HI+EN)</button>
              <button className={lang === 'hi' ? 'active' : ''} onClick={() => setLang('hi')}>Hindi</button>
              <button className={lang === 'en' ? 'active' : ''} onClick={() => setLang('en')}>English</button>
            </div>

            <label className="set-label">AI Notes Language</label>
            <div className="ai-seg">
              <button className={outputStyle === 'pro_en' ? 'active' : ''} onClick={() => setOutputStyle('pro_en')}>Executive English</button>
              <button className={outputStyle === 'original' ? 'active' : ''} onClick={() => setOutputStyle('original')}>Original Language</button>
            </div>

            <label className="set-check">
              <input type="checkbox" checked={autoCopyFlow} onChange={(e) => setAutoCopyFlow(e.target.checked)} />
              <span>Auto-copy Flow dictation to clipboard (instant Ctrl+V anywhere)</span>
            </label>

            <label className="set-label">Custom Indian / Brand Vocabulary</label>
            <textarea className="set-textarea" rows={2} value={customVocab} onChange={(e) => setCustomVocab(e.target.value)} />

            <div className="shortcut-list">
              <span><strong>Ctrl+Shift+H</strong> Hide / Show</span>
              <span><strong>Ctrl+Shift+Space</strong> Synthesize Now</span>
              <span><strong>Ctrl+Shift+G</strong> Ghost Click-Through</span>
            </div>
          </section>
        </main>
      )}

      {/* === VAULT === */}
      {view === 'vault' && (
        <main className="ap-list-view">
          {activeVaultItem ? (
            <div className="doc-canvas">
              <div className="ap-section-head">
                <button className="ap-text-btn" onClick={() => setOpenVaultId(null)}><ArrowLeft size={12} /> Vault</button>
                <div className="ap-mini-actions">
                  {activeVaultItem.doc && (
                    <>
                      <button className="ap-text-btn" onClick={() => copyText(formatDocWhatsApp(activeVaultItem.doc), 'wa')}>WhatsApp</button>
                      <button className="ap-text-btn" onClick={() => copyText(formatDocEmail(activeVaultItem.doc), 'mail')}>Email</button>
                    </>
                  )}
                  <button className="ap-text-btn" onClick={() => downloadMd(activeVaultItem.doc, activeVaultItem.title)}>
                    <Download size={12} /> .md
                  </button>
                </div>
              </div>
              <h1 className="doc-title">{activeVaultItem.title}</h1>
              {activeVaultItem.doc ? (
                <>
                  {(activeVaultItem.doc.sections || []).map((s, i) => (
                    <section key={i} className="doc-section">
                      <h3>{s.heading}</h3>
                      <ul>{(s.points || []).map((p, j) => <li key={j}>{p}</li>)}</ul>
                    </section>
                  ))}
                  {activeVaultItem.doc.actions?.length > 0 && (
                    <section className="doc-callout action">
                      <h4>Action Items</h4>
                      <ul>{activeVaultItem.doc.actions.map((a, i) => <li key={i}>{a}</li>)}</ul>
                    </section>
                  )}
                </>
              ) : activeVaultItem.bullets?.length > 0 ? (
                <ul className="raw-bullet-list">{activeVaultItem.bullets.map((b, i) => <li key={i}>{b}</li>)}</ul>
              ) : (
                <p className="raw-caption-flow">{activeVaultItem.captions}</p>
              )}
            </div>
          ) : (
            <>
              <div className="ap-section-head">
                <span>Permanent Vault ({vault.length})</span>
                <button className="ap-text-btn" onClick={() => setView('main')}>Back</button>
              </div>
              {vault.length === 0 ? (
                <div className="ap-empty-list">Live sessions stay strictly in RAM until you explicitly save them here.</div>
              ) : (
                <div className="ap-history-list">
                  {vault.map((v) => (
                    <div key={v.id} className="ap-saved-card" onClick={() => setOpenVaultId(v.id)}>
                      <div className="ap-saved-card-top">
                        <strong>{v.title}</strong>
                        <button className="ap-del-mini" onClick={(e) => { e.stopPropagation(); saveVaultList(vault.filter((x) => x.id !== v.id)); }}>
                          <Trash2 size={12} />
                        </button>
                      </div>
                      <div className="ap-saved-meta"><Clock size={11} /> {v.savedAt} Â· {(v.mode || 'video').toUpperCase()}</div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </main>
      )}

      {/* === MAIN STUDIO === */}
      {view === 'main' && (
        <>
          {appMode === 'shadow' ? (
            <div className="raw-tabs">
              <button className={shadowTab === 'captions' ? 'active' : ''} onClick={() => setShadowTab('captions')}>
                Live Captions
              </button>
              <button className={shadowTab === 'notes' ? 'active' : ''} onClick={() => setShadowTab('notes')}>
                Notes &amp; Ask Call
              </button>
            </div>
          ) : (
            <div className="raw-tabs">
              <button className={flowSub === 'pad' ? 'active' : ''} onClick={() => setFlowSub('pad')}>
                Flow Pad {flowBadge && <span className="flow-badge">{flowBadge}</span>}
              </button>
              <button className={flowSub === 'dict' ? 'active' : ''} onClick={() => setFlowSub('dict')}>
                <BookMarked size={11} /> Dictionary &amp; Snippets
              </button>
            </div>
          )}

          <main className="ap-stage">
            {notice && <div className="ap-notice">{notice}</div>}

            {/* SHADOW MODE */}
            {appMode === 'shadow' && (
              shadowTab === 'captions' ? (
                <div className="raw-caption-box">
                  {captionText ? (
                    <p className="raw-caption-flow">
                      {captionText}
                      {listening && <span className={`raw-cursor ${speaking ? 'speaking' : ''}`} />}
                    </p>
                  ) : (
                    <div className="ap-calm-center">
                      <h2>Shadow</h2>
                      <p>
                        {listening
                          ? 'Listening invisibly. Words flow in strict order with automatic failover.'
                          : 'Silent intelligence for Zoom, Meet, lectures, and podcasts.'}
                      </p>
                      {!isConfigured() && (
                        <button className="ap-ghost-pill" onClick={() => setView('settings')}>
                          <Key size={12} /> Connect Gemini / Groq / OpenAI
                        </button>
                      )}
                    </div>
                  )}
                  <div ref={endRef} />
                </div>
              ) : (
                <div className="raw-bullets-box">
                  {/* Live "Ask This Call" Co-Pilot Bar */}
                  <form className="ask-bar" onSubmit={handleAskCall}>
                    <input
                      value={askInput}
                      onChange={(e) => setAskInput(e.target.value)}
                      placeholder="Ask this call (e.g. What price did he quote?)..."
                      disabled={!captionText.trim() || asking}
                    />
                    <button type="submit" disabled={!askInput.trim() || !captionText.trim() || asking}>
                      <Send size={12} />
                    </button>
                  </form>

                  {askAnswer && (
                    <div className="ask-answer-card">
                      <div className="ask-head">
                        <span><Sparkles size={10} /> Instant Answer</span>
                        <button onClick={() => setAskAnswer('')}><X size={11} /></button>
                      </div>
                      <p>{askAnswer}</p>
                    </div>
                  )}

                  <div className="doc-mode-row">
                    {DOC_MODES.map((m) => {
                      const Icon = m.icon;
                      return (
                        <button key={m.id} className={`doc-mode-chip ${docMode === m.id ? 'active' : ''}`} onClick={() => setDocMode(m.id)}>
                          <Icon size={11} /> {m.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="dual-gen-row">
                    <button className="ap-ghost-pill flex1" disabled={!captionText.trim()} onClick={handlePureAlgoBullets}>
                      <List size={13} /> Pure Algo
                    </button>
                    <button className="ap-primary-pill flex1" disabled={!captionText.trim() || busyAI} onClick={handleGenerateAIDoc}>
                      <Sparkles size={13} /> {busyAI ? 'Organizing...' : 'Synthesize Notes'}
                    </button>
                  </div>

                  {aiDoc ? (
                    <div className="doc-canvas">
                      <div className="doc-header-row">
                        <h1 className="doc-title">{aiDoc.title}</h1>
                        <div className="ai-export-row">
                          <button className="ai-export-btn wa" onClick={() => copyText(formatDocWhatsApp(aiDoc), 'wa')}>
                            <MessageSquare size={11} /> {copiedType === 'wa' ? 'Copied' : 'WhatsApp'}
                          </button>
                          <button className="ai-export-btn mail" onClick={() => copyText(formatDocEmail(aiDoc), 'mail')}>
                            <Mail size={11} /> {copiedType === 'mail' ? 'Copied' : 'Email'}
                          </button>
                        </div>
                      </div>
                      {(aiDoc.sections || []).map((s, i) => (
                        <section key={i} className="doc-section">
                          <h3>{s.heading}</h3>
                          <ul>{(s.points || []).map((p, j) => <li key={j}>{p}</li>)}</ul>
                        </section>
                      ))}
                      {aiDoc.decisions?.length > 0 && (
                        <section className="doc-callout decision">
                          <h4>{docMode === 'study' ? 'Key Revision Rules' : 'Decisions & Core Insights'}</h4>
                          <ul>{aiDoc.decisions.map((d, i) => <li key={i}>{d}</li>)}</ul>
                        </section>
                      )}
                      {aiDoc.actions?.length > 0 && (
                        <section className="doc-callout action">
                          <h4>{docMode === 'video' ? 'Practical Takeaways' : 'Action Items'}</h4>
                          <ul>{aiDoc.actions.map((a, i) => <li key={i}>{a}</li>)}</ul>
                        </section>
                      )}
                      {aiDoc.keyFacts?.length > 0 && (
                        <div className="doc-facts">
                          {aiDoc.keyFacts.map((f, i) => <span key={i} className="ai-metric-chip">{f}</span>)}
                        </div>
                      )}
                    </div>
                  ) : algoBullets.length > 0 ? (
                    <ul className="raw-bullet-list">
                      {algoBullets.map((b, i) => <li key={i}>{b}</li>)}
                    </ul>
                  ) : (
                    <div className="ap-empty-list">
                      Press <strong>Ctrl+Shift+Space</strong> anytime during a call to synthesize structured notes instantly.
                    </div>
                  )}
                </div>
              )
            )}

            {/* WISPR FLOW MODE */}
            {appMode === 'flow' && (
              flowSub === 'pad' ? (
                <div className="flow-pad-wrap">
                  <textarea
                    className="flow-pad"
                    value={flowText}
                    onChange={(e) => setFlowText(e.target.value)}
                    placeholder={`Hold Spacebar & speak (${activeProviderLabel}). Auto-copies to clipboard for instant Ctrl+V anywhere.`}
                  />
                  <div className="flow-polish-row">
                    <button className="polish-chip" disabled={!flowText.trim() || busyAI} onClick={() => handleFlowAIPolish('clean')}>
                      <Sparkles size={10} /> Clean English
                    </button>
                    <button className="polish-chip" disabled={!flowText.trim() || busyAI} onClick={() => handleFlowAIPolish('whatsapp')}>
                      WhatsApp
                    </button>
                    <button className="polish-chip" disabled={!flowText.trim() || busyAI} onClick={() => handleFlowAIPolish('email')}>
                      Pro Email
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flow-dict-wrap">
                  <section className="ai-card">
                    <h4>Personal Dictionary</h4>
                    <div className="dict-add-row">
                      <input className="set-input" placeholder="Spoken (washist)" value={newSpoken} onChange={(e) => setNewSpoken(e.target.value)} />
                      <input className="set-input" placeholder="Exact (Vashishth)" value={newExact} onChange={(e) => setNewExact(e.target.value)} />
                      <button className="ap-primary-pill" onClick={() => {
                        if (!newSpoken.trim() || !newExact.trim()) return;
                        setDictionary([...dictionary, { spoken: newSpoken.trim(), exact: newExact.trim() }]);
                        setNewSpoken(''); setNewExact('');
                      }}>Add</button>
                    </div>
                    {dictionary.map((d, i) => (
                      <div key={i} className="dict-row">
                        <span>{d.spoken} &rarr; <strong>{d.exact}</strong></span>
                        <button className="ap-del-mini" onClick={() => setDictionary(dictionary.filter((_, idx) => idx !== i))}><Trash2 size={11} /></button>
                      </div>
                    ))}
                  </section>

                  <section className="ai-card">
                    <h4>Voice Snippets</h4>
                    <div className="dict-add-row">
                      <input className="set-input" placeholder="Trigger (my email)" value={newTrig} onChange={(e) => setNewTrig(e.target.value)} />
                      <input className="set-input" placeholder="Full expansion..." value={newExp} onChange={(e) => setNewExp(e.target.value)} />
                      <button className="ap-primary-pill" onClick={() => {
                        if (!newTrig.trim() || !newExp.trim()) return;
                        setSnippets([...snippets, { trigger: newTrig.trim(), expand: newExp.trim() }]);
                        setNewTrig(''); setNewExp('');
                      }}>Add</button>
                    </div>
                    {snippets.map((s, i) => (
                      <div key={i} className="dict-row">
                        <span>"{s.trigger}" &rarr; <strong>{s.expand}</strong></span>
                        <button className="ap-del-mini" onClick={() => setSnippets(snippets.filter((_, idx) => idx !== i))}><Trash2 size={11} /></button>
                      </div>
                    ))}
                  </section>
                </div>
              )
            )}
          </main>

          {showSaveBar && (
            <div className="ap-save-drawer">
              <label>Save session permanently to Vault?</label>
              <input value={saveTitle} onChange={(e) => setSaveTitle(e.target.value)} autoFocus />
              <div className="ap-save-actions">
                <button className="ap-ghost-pill" onClick={() => setShowSaveBar(false)}>Cancel</button>
                <button className="ap-primary-pill flex1" onClick={confirmVaultSave}><Save size={13} /> Confirm Save</button>
              </div>
            </div>
          )}

          <footer className="ap-footer">
            <div className="ap-action-row">
              {appMode === 'shadow' ? (
                <>
                  {listening ? (
                    <button className="ap-stop-pill" onClick={stopSystemAudio}><Square size={11} /> Stop</button>
                  ) : (
                    <button className="ap-primary-pill" onClick={startSystemAudio}><Radio size={13} /> Listen</button>
                  )}
                  <button
                    className="ap-save-btn flex1"
                    disabled={!captionText.trim()}
                    onClick={() => { setSaveTitle(aiDoc?.title || `Session ${nowTime()}`); setShowSaveBar(true); }}
                  >
                    <Save size={13} /> Save
                  </button>
                </>
              ) : (
                <>
                  <button
                    className={`flow-pill-btn flex1 ${micRecording ? 'recording' : ''}`}
                    onMouseDown={startFlowMic}
                    onMouseUp={stopFlowMic}
                    onMouseLeave={() => micRecording && stopFlowMic()}
                  >
                    <Mic size={14} /> {micRecording ? 'Release to Type...' : 'Hold to Talk (Space)'}
                  </button>
                  <button
                    className="ap-icon-square"
                    disabled={!flowHistory.length}
                    onClick={() => {
                      setFlowText(flowHistory[flowHistory.length - 1]);
                      setFlowHistory(flowHistory.slice(0, -1));
                      flashBadge('Undone');
                    }}
                    title="Undo"
                  >
                    <RotateCcw size={14} />
                  </button>
                </>
              )}

              <button
                className="ap-icon-square"
                onClick={() => {
                  const txt = appMode === 'flow'
                    ? flowText
                    : aiDoc
                      ? formatDocMarkdown(aiDoc)
                      : algoBullets.length
                        ? algoBullets.map((b) => `- ${b}`).join('\n')
                        : captionText;
                  copyText(txt, 'main');
                }}
                title="Copy"
              >
                {copiedType === 'main' ? <Check size={14} /> : <Copy size={14} />}
              </button>

              <button
                className="ap-icon-square danger"
                onClick={() => {
                  if (appMode === 'flow') { setFlowHistory((h) => [...h, flowText]); setFlowText(''); }
                  else { setCaptionText(''); setAlgoBullets([]); setAiDoc(null); setAskAnswer(''); }
                }}
                title="Clear"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </footer>
        </>
      )}
    </div>
  );
}
