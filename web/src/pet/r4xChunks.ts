// @splinetool/loader rewrites three's global ShaderChunk (shadow + light chunks from its own three version)
// when it loads and parses. With three 0.187 those chunks don't compile (vogelDiskSample errors) and break any
// material that compiles while they are swapped in. R4X only uses the file's geometry, so lock three's own
// chunks before the loader module runs (this file is imported ahead of it): reads always return the original,
// writes from the loader are ignored. New keys the loader adds are left alone.
import * as THREE from 'three'

const chunks = THREE.ShaderChunk as unknown as Record<string, string>
const PRISTINE: Record<string, string> = { ...chunks }

for (const k of Object.keys(PRISTINE)) {
  const value = PRISTINE[k]
  Object.defineProperty(chunks, k, { get: () => value, set: () => {}, enumerable: true, configurable: false })
}

/** Kept for callers; the lock above already keeps the chunks intact. */
export function restoreShaderChunks() {
  for (const k in PRISTINE) if (chunks[k] !== PRISTINE[k]) chunks[k] = PRISTINE[k]
}
