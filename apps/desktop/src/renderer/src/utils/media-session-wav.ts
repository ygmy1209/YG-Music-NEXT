/**
 * 生成 10 秒 8kHz 单声道 16-bit PCM WAV 静音保活缓冲区（纯字节合成，零外部依赖）：
 * - 时长 10s（> Chromium MediaSession 5s 短音效过滤阈值）；
 * - 写入极低幅值 5Hz 次声波（±1 LSB ≈ -90dBFS，再叠加上层 volume=0.001 ≈ -150dBFS，完全不可闻），
 *   配合 `autoplay-policy=no-user-gesture-required` 在 libmpv 独立发声时稳定激活
 *   Windows SMTC / macOS Now Playing / Linux MPRIS2。
 */
export function buildSilentKeepAliveWavBytes(durationSec = 10, sampleRate = 8000): Uint8Array {
  const numChannels = 1;
  const bitsPerSample = 16;
  const numSamples = Math.max(sampleRate, Math.round(durationSec * sampleRate));
  const dataSize = numSamples * numChannels * (bitsPerSample / 8);
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * (bitsPerSample / 8), true); // byte rate
  view.setUint16(32, numChannels * (bitsPerSample / 8), true); // block align
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  // 写入 5Hz ±1 LSB 次声波（人耳与常规音频硬件底噪以下）
  const omega = (2 * Math.PI * 5) / sampleRate;
  for (let i = 0; i < numSamples; i += 1) {
    const sample = Math.round(Math.sin(i * omega));
    view.setInt16(44 + i * 2, sample, true);
  }

  return new Uint8Array(buffer);
}
