# Shadow + Flow v5.0 (Jobs Edition)

Invisible, Apple-grade desktop intelligence combining **Shadow** (System Audio + Live Waveform + Dynamic Island Pill + Ask-This-Call + Pure Algo/AI Notes) and **Flow** (Wispr-style Voice Dictation + Auto-Clipboard + Voice Commands).

## What's New in v5.0
- **Dynamic Island Compact Pill:** Collapse Shadow into a tiny `280x56` floating pill with a live 60fps audio waveform during calls.
- **Strict FIFO Serial Audio Queue (`serialQueue.js`):** Zero out-of-order captions and built-in 429 backoff.
- **Automatic Multi-Provider Failover:** If your primary API (Gemini / Groq / OpenAI / DeepSeek) hits a limit mid-meeting, Shadow seamlessly fails over to your backup key or local Native C++ engine.
- **Wired Global Hotkeys:** `Ctrl+Shift+H` (Hide/Show), `Ctrl+Shift+Space` (Synthesize Notes Instantly), `Ctrl+Shift+G` (Ghost Click-Through).
- **Live "Ask This Call" Co-Pilot:** Ask any question about the ongoing call and get a 2-second answer.
- **Tactile Audio Chimes & Auto-Copy Flow:** Subtle Web Audio chimes + instant clipboard copy for `Ctrl+V` anywhere.

## Quick Start
```powershell
npm install
npm run tauri dev
```
