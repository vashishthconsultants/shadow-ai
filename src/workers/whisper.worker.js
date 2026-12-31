import { pipeline, env } from '@huggingface/transformers';

env.allowLocalModels = false;
env.useBrowserCache = true;

let transcriberPromise = null;
let loadedModel = null;

async function loadModel(modelId) {
  if (transcriberPromise && loadedModel === modelId) {
    return transcriberPromise;
  }
  loadedModel = modelId;
  self.postMessage({
    type: 'status',
    stage: 'loading',
    progress: 5,
    message: `Loading ${modelId.split('/').pop()} (cached after first run)...`,
  });

  transcriberPromise = pipeline('automatic-speech-recognition', modelId, {
    dtype: 'q8',
    device: 'wasm',
    progress_callback: (info) => {
      if (info.status === 'progress' && typeof info.progress === 'number') {
        self.postMessage({
          type: 'status',
          stage: 'downloading',
          progress: Math.round(info.progress),
          message: `Caching AI model (${Math.round(info.progress)}%)...`,
        });
      }
    },
  });

  const model = await transcriberPromise;
  self.postMessage({
    type: 'ready',
    message: 'Local AI Ready',
  });
  return model;
}

self.addEventListener('message', async (event) => {
  const {
    type,
    audio,
    modelId = 'onnx-community/whisper-tiny',
    language = 'auto',
    id,
  } = event.data || {};

  try {
    if (type === 'warmup') {
      await loadModel(modelId);
      return;
    }

    if (type === 'transcribe') {
      const transcriber = await loadModel(modelId);
      const opts = {
        chunk_length_s: 10,
        stride_length_s: 1,
        task: 'transcribe',
        return_timestamps: false,
      };
      if (language === 'hi') opts.language = 'hindi';
      else if (language === 'en') opts.language = 'english';

      const output = await transcriber(audio, opts);
      const text = (output?.text || '').trim();
      self.postMessage({ type: 'result', id, text });
    }
  } catch (err) {
    self.postMessage({
      type: 'error',
      id,
      message: err?.message || 'Local Whisper worker error',
    });
  }
});