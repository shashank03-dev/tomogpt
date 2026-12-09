// @splinetool/loader rewrites three's global ShaderChunk (shadow + light chunks from its own three version)
// when it loads and parses. With three 0.187 those chunks don't compile (vogelDiskSample errors) and break every
// material on screen. R4X only uses the file's geometry, so keep three's own chunks: snapshot them before the
// loader module runs (this file is imported ahead of it) and put them back whenever they change.
import * as THREE from 'three'

const chunks = THREE.ShaderChunk as unknown as Record<string, string>
const PRISTINE: Record<string, string> = { ...chunks }

export function restoreShaderChunks() {
  for (const k in PRISTINE) if (chunks[k] !== PRISTINE[k]) chunks[k] = PRISTINE[k]
}
