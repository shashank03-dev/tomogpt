import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  root,
  // Never load repo-root .env files into the browser bundle.
  envDir: fileURLToPath(new URL('./env', import.meta.url)),
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'spline-loader-three-compat',
      transform(code, id) {
        if (!id.includes('@splinetool/loader/build/SplineLoader.js')) return null
        return code.replace(/,CubeUVReflectionMapping as (\w+)\}from"three";/, '}from"three";const $1=306;')
      },
    },
  ],
  resolve: { alias: { '@shared': fileURLToPath(new URL('../shared', import.meta.url)) } },
  // @splinetool/loader imports CubeUVReflectionMapping, which three 0.187 no longer exports. Patch that one
  // import to the constant's old value (306) instead of pre-bundling (its CJS build breaks on three's CJS shim).
  optimizeDeps: { exclude: ['@splinetool/loader'] },
  server: {
    port: Number(process.env.WEB_PORT ?? 5173),
    proxy: { '/api': { target: 'http://localhost:8787', ws: true } },
  },
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 1500 },
})
