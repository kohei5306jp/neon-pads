// AIでのパート分離（Demucs / MIT License）。曲の音は端末の中だけで処理し、どこにも送らない。
// 外から取ってくるのはAIモデルのファイルだけ（初回のみ。以後は端末に保存したものを使う）。
import { prepareModelInput, standaloneMask, standaloneIspec } from './demucs/processor.js';
import { CONSTANTS } from './demucs/constants.js';
const { TRAINING_SAMPLES: T, MODEL_SPEC_BINS, MODEL_SPEC_FRAMES, SEGMENT_OVERLAP } = CONSTANTS;
export const MODEL_URL = 'https://huggingface.co/timcsy/demucs-web-onnx/resolve/main/htdemucs_embedded.onnx';
const CACHE = 'remix-ai-model-v1';
let ort = null, session = null, usingGPU = false;

export async function gpuOK() { try { if (!navigator.gpu) return false; const a = await navigator.gpu.requestAdapter(); return !!a } catch (e) { return false } }
export async function modelCached(url = MODEL_URL) { try { const c = await caches.open(CACHE); return !!(await c.match(url)) } catch (e) { return false } }
export async function forgetModel() { try { await caches.delete(CACHE) } catch (e) { } session = null }

async function getModel(url, onDl) {
  let c = null; try { c = await caches.open(CACHE) } catch (e) { }
  if (c) { const hit = await c.match(url); if (hit) return await hit.arrayBuffer() }
  const res = await fetch(url, { mode: 'cors' }); if (!res.ok) throw new Error('model download failed: ' + res.status);
  const total = +res.headers.get('Content-Length') || 0, rd = res.body.getReader(), parts = []; let got = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onDl && onDl(got, total) }
  const blob = new Blob(parts, { type: 'application/octet-stream' });
  if (c) { try { await c.put(url, new Response(blob)) } catch (e) { } }
  return await blob.arrayBuffer();
}

export async function load({ url = MODEL_URL, onDl, allowWasm = false } = {}) {
  if (session) return { gpu: usingGPU };
  const gpu = await gpuOK();
  if (!gpu && !allowWasm) throw new Error('nogpu');
  ort = await import('./ort.webgpu.min.mjs');
  ort.env.wasm.wasmPaths = new URL('./', import.meta.url).href; ort.env.wasm.numThreads = 1; ort.env.wasm.proxy = false;
  const buf = await getModel(url, onDl);
  session = await ort.InferenceSession.create(buf, { executionProviders: gpu ? ['webgpu'] : ['wasm'], graphOptimizationLevel: 'basic', enableCpuMemArena: false, enableMemPattern: false });
  usingGPU = gpu; return { gpu };
}

// 44.1kHz・ステレオで渡す。戻り値は drums と vocals（左右）だけ（メモリ節約）
export async function separate(L, R, { onProg, shouldStop } = {}) {
  if (!session) throw new Error('not loaded');
  const n = L.length, stride = Math.floor(T * (1 - SEGMENT_OVERLAP)), segs = Math.max(1, Math.ceil(Math.max(0, n - T) / stride) + 1);
  const out = { DL: new Float32Array(n), DR: new Float32Array(n), VL: new Float32Array(n), VR: new Float32Array(n) }, w = new Float32Array(n);
  const keep = [[0, 'DL', 'DR'], [3, 'VL', 'VR']];
  let si = 0;
  for (let start = 0; start < n; start += stride) {
    if (shouldStop && shouldStop()) throw new Error('cancel');
    const end = Math.min(start + T, n), sl = end - start, a = new Float32Array(T), b = new Float32Array(T);
    a.set(L.subarray(start, end)); b.set(R.subarray(start, end));
    const inp = prepareModelInput(a, b), feeds = {};
    feeds[session.inputNames[0]] = new ort.Tensor('float32', inp.waveform, [1, 2, T]);
    if (session.inputNames.length > 1) feeds[session.inputNames[1]] = new ort.Tensor('float32', inp.magSpec, [1, 4, MODEL_SPEC_BINS, MODEL_SPEC_FRAMES]);
    const res = await session.run(feeds);
    let td = null, tdim = null, fd = null;
    for (const nm of session.outputNames) { const t = res[nm]; if (t.dims.length === 4 && t.dims[2] === 2) { td = t.data; tdim = t.dims } else if (t.dims.length === 5 && t.dims[2] === 4) fd = t.data }
    if (!td) throw new Error('bad model output');
    const S = tdim[3], specs = fd ? standaloneMask(fd) : null;
    // 区切りのつなぎ目はなめらかに重ねる（曲の頭と終わりはフェードしない）
    const win = new Float32Array(sl);
    for (let i = 0; i < sl; i++) { const fi = start === 0 ? 1 : Math.min(i / (stride * .5), 1), fo = end >= n ? 1 : Math.min((sl - i) / (stride * .5), 1); win[i] = Math.max(1e-4, Math.min(fi, fo)) }
    for (const [t, kl, kr] of keep) {
      const fo = specs ? standaloneIspec(specs[t], T) : null, ol = out[kl], or = out[kr], bl = t * 2 * S, br = bl + S;
      for (let i = 0; i < sl; i++) { const wl = win[i]; ol[start + i] += (td[bl + i] + (fo ? fo.left[i] || 0 : 0)) * wl; or[start + i] += (td[br + i] + (fo ? fo.right[i] || 0 : 0)) * wl }
    }
    for (let i = 0; i < sl; i++) w[start + i] += win[i];
    si++; onProg && await onProg(si / segs);
    for (const t of Object.values(res)) { try { t.dispose && t.dispose() } catch (e) { } }
    if (end >= n) break;
  }
  for (const k of ['DL', 'DR', 'VL', 'VR']) { const x = out[k]; for (let i = 0; i < n; i++) if (w[i] > 0) x[i] /= w[i] }
  return out;
}
