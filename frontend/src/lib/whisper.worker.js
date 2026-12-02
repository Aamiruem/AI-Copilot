// Speech-to-text in a Web Worker (the page never freezes): OpenAI Whisper via transformers.js + ONNX Runtime (WASM).
// The runtime files are self-hosted under /ort/ (the Content-Security-Policy blocks CDN scripts); the model weights
// download once from huggingface.co and are cached by the browser. Audio never leaves the device.
import { env, pipeline } from '@huggingface/transformers'

env.allowLocalModels = false
env.useWasmCache = false // otherwise the runtime is imported from a blob: URL, which the CSP (rightly) refuses
env.backends.onnx.wasm.wasmPaths = {
  mjs: new URL('/ort/ort-wasm-simd-threaded.mjs', self.location.origin).href,
  wasm: new URL('/ort/ort-wasm-simd-threaded.wasm', self.location.origin).href,
}
env.backends.onnx.wasm.numThreads = 1 // threads need cross-origin isolation, which this site doesn't enable

const MODELS = { tiny: 'Xenova/whisper-tiny', base: 'Xenova/whisper-base' }
const loaded = {}

self.onmessage = async ({ data }) => {
  const { id, audio, model = 'tiny', language } = data
  const post = (msg) => self.postMessage({ id, ...msg })
  try {
    const name = MODELS[model] || MODELS.tiny
    loaded[name] ||= pipeline('automatic-speech-recognition', name, {
      dtype: 'q8',
      device: 'wasm',
      progress_callback: (p) => {
        if (p.status === 'progress' && p.total > 1e6) post({ type: 'download', file: p.file, progress: p.progress })
      },
    }).catch((e) => {
      delete loaded[name]
      throw e
    })
    const asr = await loaded[name]
    post({ type: 'transcribing' })
    const out = await asr(audio, {
      chunk_length_s: 30,
      stride_length_s: 5,
      return_timestamps: true,
      task: 'transcribe',
      ...(language ? { language } : {}),
    })
    post({ type: 'done', text: out.text || '', chunks: out.chunks || [] })
  } catch (e) {
    post({ type: 'error', message: String(e?.message || e) })
  }
}
