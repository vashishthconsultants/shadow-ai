// Converts 16kHz 16-bit Mono PCM WAV base64 from Rust WASAPI directly into Float32Array
// Zero AudioContext overhead, zero resampling loss.
export function wavBase64ToFloat32(b64) {
  const bin = atob(b64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const dataOffset = 44;
  if (len <= dataOffset) return new Float32Array(0);

  const sampleCount = Math.floor((len - dataOffset) / 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    out[i] = view.getInt16(dataOffset + i * 2, true) / 32768.0;
  }
  return out;
}