use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde::Serialize;
use std::collections::VecDeque;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const TARGET_SR: usize = 16_000;
const VAD_THRESHOLD: f32 = 0.0075;
const PRE_ROLL_SAMPLES: usize = TARGET_SR * 4 / 10;
const MIN_SPEECH_SAMPLES: usize = TARGET_SR * 7 / 10;
const MAX_SPEECH_SAMPLES: usize = TARGET_SR * 10;
const SILENCE_FLUSH_MS: u128 = 700;

#[derive(Default)]
pub struct AudioController {
    pub running: Arc<AtomicBool>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AudioChunkPayload {
    speaker: String,
    wav_base64: String,
    duration_ms: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AudioLevelPayload {
    rms: f32,
    speaking: bool,
}

struct VadProcessor {
    src_rate: usize,
    channels: usize,
    phase: f64,
    pre_roll: VecDeque<i16>,
    utterance: Vec<i16>,
    in_speech: bool,
    last_voice_at: Instant,
    last_meter_emit: Instant,
}

impl VadProcessor {
    fn new(src_rate: usize, channels: usize) -> Self {
        Self {
            src_rate: src_rate.max(8_000),
            channels: channels.max(1),
            phase: 0.0,
            pre_roll: VecDeque::with_capacity(PRE_ROLL_SAMPLES + 1024),
            utterance: Vec::with_capacity(TARGET_SR * 6),
            in_speech: false,
            last_voice_at: Instant::now(),
            last_meter_emit: Instant::now(),
        }
    }

    fn push_f32(&mut self, interleaved: &[f32], app: &AppHandle) {
        let frames = interleaved.len() / self.channels;
        if frames == 0 {
            return;
        }

        let mut mono = Vec::with_capacity(frames);
        let mut sum_sq: f32 = 0.0;
        for f in 0..frames {
            let mut acc = 0.0f32;
            let base = f * self.channels;
            for c in 0..self.channels {
                acc += interleaved[base + c];
            }
            let sample = (acc / self.channels as f32).clamp(-1.0, 1.0);
            sum_sq += sample * sample;
            mono.push(sample);
        }
        let rms = (sum_sq / frames as f32).sqrt();

        let step = self.src_rate as f64 / TARGET_SR as f64;
        let mut out_16k = Vec::with_capacity((frames as f64 / step) as usize + 4);
        while (self.phase as usize) < mono.len() {
            let idx = self.phase as usize;
            let frac = (self.phase - idx as f64) as f32;
            let s0 = mono[idx];
            let s1 = mono.get(idx + 1).copied().unwrap_or(s0);
            let interp = s0 + (s1 - s0) * frac;
            out_16k.push((interp * 32767.0).clamp(-32768.0, 32767.0) as i16);
            self.phase += step;
        }
        self.phase -= mono.len() as f64;

        let now = Instant::now();
        let voiced = rms >= VAD_THRESHOLD;

        if voiced {
            self.last_voice_at = now;
            if !self.in_speech {
                self.in_speech = true;
                self.utterance.clear();
                self.utterance.extend(self.pre_roll.iter().copied());
            }
            self.utterance.extend_from_slice(&out_16k);
        } else if self.in_speech {
            self.utterance.extend_from_slice(&out_16k);
            let silence_ms = now.duration_since(self.last_voice_at).as_millis();
            if silence_ms >= SILENCE_FLUSH_MS {
                self.flush_utterance(app);
            }
        } else {
            for &s in &out_16k {
                if self.pre_roll.len() >= PRE_ROLL_SAMPLES {
                    self.pre_roll.pop_front();
                }
                self.pre_roll.push_back(s);
            }
        }

        if self.in_speech && self.utterance.len() >= MAX_SPEECH_SAMPLES {
            self.flush_utterance(app);
        }

        if now.duration_since(self.last_meter_emit) >= Duration::from_millis(80) {
            self.last_meter_emit = now;
            let _ = app.emit(
                "shadow-audio-level",
                AudioLevelPayload {
                    rms: (rms * 14.0).min(1.0),
                    speaking: self.in_speech,
                },
            );
        }
    }

    fn flush_utterance(&mut self, app: &AppHandle) {
        self.in_speech = false;
        if self.utterance.len() >= MIN_SPEECH_SAMPLES {
            let duration_ms = (self.utterance.len() as u64 * 1000) / TARGET_SR as u64;
            let peak = self.utterance.iter().map(|&s| (s as i32).abs()).max().unwrap_or(1).max(1) as f32;
            let gain = (24000.0 / peak).clamp(1.0, 4.5);
            let normalized: Vec<i16> = self.utterance.iter().map(|&s| ((s as f32 * gain).clamp(-32768.0, 32767.0)) as i16).collect();
            let wav = encode_wav_16k_mono(&normalized);
            let _ = app.emit(
                "shadow-audio-chunk",
                AudioChunkPayload {
                    speaker: "THEM".to_string(),
                    wav_base64: B64.encode(&wav),
                    duration_ms,
                },
            );
        }
        self.utterance.clear();
        self.pre_roll.clear();
    }
}

fn encode_wav_16k_mono(samples: &[i16]) -> Vec<u8> {
    let data_bytes = (samples.len() * 2) as u32;
    let mut buf = Vec::with_capacity(44 + data_bytes as usize);
    buf.extend_from_slice(b"RIFF");
    buf.extend_from_slice(&(36 + data_bytes).to_le_bytes());
    buf.extend_from_slice(b"WAVE");
    buf.extend_from_slice(b"fmt ");
    buf.extend_from_slice(&16u32.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes());
    buf.extend_from_slice(&(TARGET_SR as u32).to_le_bytes());
    buf.extend_from_slice(&((TARGET_SR * 2) as u32).to_le_bytes());
    buf.extend_from_slice(&2u16.to_le_bytes());
    buf.extend_from_slice(&16u16.to_le_bytes());
    buf.extend_from_slice(b"data");
    buf.extend_from_slice(&data_bytes.to_le_bytes());
    for &s in samples {
        buf.extend_from_slice(&s.to_le_bytes());
    }
    buf
}

fn select_capture_device(host: &cpal::Host) -> Result<(cpal::Device, cpal::SupportedStreamConfig, String), String> {
    #[cfg(target_os = "windows")]
    {
        if let Some(dev) = host.default_output_device() {
            if let Ok(cfg) = dev.default_output_config() {
                let name = dev.name().unwrap_or_else(|_| "System Speaker".into());
                return Ok((dev, cfg, format!("Speaker Loopback: {name}")));
            }
        }
    }

    // macOS & Linux (or Windows fallback): capture active audio input / virtual loopback
    let dev = host
        .default_input_device()
        .ok_or_else(|| "No audio capture device found. Check OS audio permissions.".to_string())?;
    let cfg = dev
        .default_input_config()
        .map_err(|_| "Could not read audio input config.".to_string())?;
    let name = dev.name().unwrap_or_else(|_| "Audio Input".into());
    Ok((dev, cfg, format!("Listening: {name}")))
}

#[tauri::command]
pub fn start_system_audio(
    app: AppHandle,
    state: tauri::State<'_, AudioController>,
) -> Result<String, String> {
    if state.running.swap(true, Ordering::SeqCst) {
        return Ok("Already capturing audio".into());
    }

    let running = state.running.clone();
    let app_handle = app.clone();

    std::thread::spawn(move || {
        let host = cpal::default_host();
        let (device, config, dev_label) = match select_capture_device(&host) {
            Ok(v) => v,
            Err(msg) => {
                let _ = app_handle.emit("shadow-audio-error", msg);
                running.store(false, Ordering::SeqCst);
                return;
            }
        };

        let src_rate = config.sample_rate().0 as usize;
        let channels = config.channels() as usize;
        let sample_format = config.sample_format();
        let stream_cfg: cpal::StreamConfig = config.into();

        let processor = Arc::new(Mutex::new(VadProcessor::new(src_rate, channels)));
        let err_app = app_handle.clone();
        let err_fn = move |err| {
            let _ = err_app.emit("shadow-audio-error", format!("Audio stream error: {err}"));
        };

        let stream_res = match sample_format {
            cpal::SampleFormat::F32 => {
                let p = processor.clone();
                let a = app_handle.clone();
                device.build_input_stream(
                    &stream_cfg,
                    move |data: &[f32], _| {
                        if let Ok(mut guard) = p.lock() {
                            guard.push_f32(data, &a);
                        }
                    },
                    err_fn,
                    None,
                )
            }
            cpal::SampleFormat::I16 => {
                let p = processor.clone();
                let a = app_handle.clone();
                device.build_input_stream(
                    &stream_cfg,
                    move |data: &[i16], _| {
                        let f32s: Vec<f32> = data.iter().map(|&s| s as f32 / 32768.0).collect();
                        if let Ok(mut guard) = p.lock() {
                            guard.push_f32(&f32s, &a);
                        }
                    },
                    err_fn,
                    None,
                )
            }
            cpal::SampleFormat::U16 => {
                let p = processor.clone();
                let a = app_handle.clone();
                device.build_input_stream(
                    &stream_cfg,
                    move |data: &[u16], _| {
                        let f32s: Vec<f32> = data
                            .iter()
                            .map(|&s| (s as f32 - 32768.0) / 32768.0)
                            .collect();
                        if let Ok(mut guard) = p.lock() {
                            guard.push_f32(&f32s, &a);
                        }
                    },
                    err_fn,
                    None,
                )
            }
            _ => {
                let _ = app_handle.emit("shadow-audio-error", "Unsupported audio sample format.");
                running.store(false, Ordering::SeqCst);
                return;
            }
        };

        let Ok(stream) = stream_res else {
            let _ = app_handle.emit("shadow-audio-error", "Failed to open audio stream.");
            running.store(false, Ordering::SeqCst);
            return;
        };

        if stream.play().is_err() {
            let _ = app_handle.emit("shadow-audio-error", "Failed to start audio capture.");
            running.store(false, Ordering::SeqCst);
            return;
        }

        let _ = app_handle.emit("shadow-audio-ready", dev_label);

        while running.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(60));
        }

        if let Ok(mut guard) = processor.lock() {
            guard.flush_utterance(&app_handle);
        }
        drop(stream);
        let _ = app_handle.emit(
            "shadow-audio-level",
            AudioLevelPayload {
                rms: 0.0,
                speaking: false,
            },
        );
    });

    Ok("Audio capture started".into())
}

#[tauri::command]
pub fn stop_system_audio(state: tauri::State<'_, AudioController>) -> Result<(), String> {
    state.running.store(false, Ordering::SeqCst);
    Ok(())
}