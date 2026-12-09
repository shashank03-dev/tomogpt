import { useCallback, useEffect, useRef, useState } from 'react'
import type { ClientMsg, Emote, Meal, PetView, ServerMsg, ZoneId } from '@shared/types'

export type LiveStatus = 'idle' | 'connecting' | 'live' | 'error'
export interface TranscriptLine {
  id: number
  who: 'user' | 'pet'
  text: string
}

interface UseLiveOptions {
  onPet: (msg: { pet: PetView; emote?: Emote; meal?: Meal }) => void
  onError?: (message: string) => void
  /** The pet decided by voice to drive to a zone. */
  onGo?: (zone: ZoneId) => void
}

const MIC_RATE = 16000
const PET_RATE = 24000
const MIC_CHUNK_SAMPLES = 800 // 50 ms at 16 kHz
const PLAYBACK_LEAD_S = 0.06
const FRAME_INTERVAL_MS = 1000
const FRAME_MAX_SIDE = 512
const FRAME_JPEG_QUALITY = 0.7
const MAX_TRANSCRIPT_LINES = 30
const MAX_WS_BUFFERED_BYTES = 512 * 1024
const LEVEL_SMOOTHING = 0.25

// Runs on the audio thread: linear-interpolation resample to 16 kHz, Int16 out, ~50 ms chunks.
const DOWNSAMPLER_SOURCE = `
class Pcm16Downsampler extends AudioWorkletProcessor {
  constructor() {
    super()
    this.step = sampleRate / ${MIC_RATE}
    this.pos = 0
    this.prev = 0
    this.out = new Int16Array(${MIC_CHUNK_SAMPLES})
    this.count = 0
    this.sumSq = 0
  }
  process(inputs) {
    const input = inputs[0] && inputs[0][0]
    if (!input || input.length === 0) return true
    const len = input.length
    let pos = this.pos
    while (pos < len) {
      const i = Math.floor(pos)
      const a = i === 0 ? this.prev : input[i - 1]
      const b = input[i]
      let s = a + (b - a) * (pos - i)
      s = s > 1 ? 1 : s < -1 ? -1 : s
      this.sumSq += s * s
      this.out[this.count++] = s < 0 ? s * 0x8000 : s * 0x7fff
      if (this.count === this.out.length) {
        const rms = Math.sqrt(this.sumSq / this.count)
        this.port.postMessage({ pcm: this.out.buffer, rms }, [this.out.buffer])
        this.out = new Int16Array(${MIC_CHUNK_SAMPLES})
        this.count = 0
        this.sumSq = 0
      }
      pos += this.step
    }
    this.pos = pos - len
    this.prev = input[len - 1]
    return true
  }
}
registerProcessor('pcm16-downsampler', Pcm16Downsampler)
`

type AudioContextCtor = typeof AudioContext

function getAudioContextCtor(): AudioContextCtor | undefined {
  return window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext
}

function createAudioContext(Ctor: AudioContextCtor, sampleRate?: number): AudioContext {
  if (sampleRate === undefined) return new Ctor()
  try {
    return new Ctor({ sampleRate })
  } catch {
    return new Ctor()
  }
}

// When the front end is hosted apart from the API (Vercel + Render), the socket goes straight to the API host,
// which can't see our cookie. So we first get a short-lived one-time ticket through the same-origin /api proxy.
const LIVE_WS_URL = (import.meta.env.VITE_LIVE_WS_URL as string | undefined)?.trim()

async function liveUrl(): Promise<string> {
  if (!LIVE_WS_URL) return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live`
  const res = await fetch('/api/live/ticket', { method: 'POST', credentials: 'include' })
  if (!res.ok) throw new Error(res.status === 401 ? 'please log in again' : `ticket failed (${res.status})`)
  const { ticket } = (await res.json()) as { ticket: string }
  return `${LIVE_WS_URL}?ticket=${encodeURIComponent(ticket)}`
}

function micErrorMessage(err: unknown): string {
  const name = err instanceof DOMException ? err.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return 'Microphone access was blocked. Allow the mic for this site and try again.'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No microphone was found on this device.'
  if (name === 'NotReadableError') return 'The microphone is busy in another app. Close it and try again.'
  return `Could not start the microphone${err instanceof Error && err.message ? `: ${err.message}` : '.'}`
}

function cameraErrorMessage(err: unknown): string {
  const name = err instanceof DOMException ? err.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Camera access was blocked. Talking still works.'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera was found. Talking still works.'
  if (name === 'NotReadableError') return 'The camera is busy in another app. Talking still works.'
  return 'Could not start the camera. Talking still works.'
}

function stopStream(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop())
}

function rmsToLevel(rms: number): number {
  return Math.min(1, rms * 4)
}

interface Session {
  id: number
  ws: WebSocket | null
  mic: MediaStream | null
  camera: MediaStream | null
  captureCtx: AudioContext | null
  playCtx: AudioContext | null
  analyser: AnalyserNode | null
  worklet: AudioWorkletNode | null
  captureVideo: HTMLVideoElement | null
  canvas: HTMLCanvasElement | null
  frameTimer: number | null
  raf: number | null
  sources: Set<AudioBufferSourceNode>
  nextStartTime: number
  userTarget: number
  settleConnect: (() => void) | null
}

function newSession(id: number): Session {
  return {
    id,
    ws: null,
    mic: null,
    camera: null,
    captureCtx: null,
    playCtx: null,
    analyser: null,
    worklet: null,
    captureVideo: null,
    canvas: null,
    frameTimer: null,
    raf: null,
    sources: new Set(),
    nextStartTime: 0,
    userTarget: 0,
    settleConnect: null,
  }
}

export function useLive(opts: UseLiveOptions) {
  const [status, setStatus] = useState<LiveStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const [micOn, setMicOnState] = useState(true)
  const [cameraOn, setCameraOnState] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [transcript, setTranscript] = useState<TranscriptLine[]>([])
  const [petSpeaking, setPetSpeaking] = useState(false)

  const videoRef = useRef<HTMLVideoElement | null>(null)
  const petLevelRef = useRef(0)
  const userLevelRef = useRef(0)

  const optsRef = useRef(opts)
  optsRef.current = opts
  const sessionRef = useRef<Session | null>(null)
  const sessionCounterRef = useRef(0)
  const micOnRef = useRef(true)
  const openLineRef = useRef<{ id: number; who: 'user' | 'pet' } | null>(null)
  const lineIdRef = useRef(0)

  const isCurrent = (s: Session) => sessionRef.current === s

  const sendJson = (s: Session, msg: ClientMsg) => {
    if (s.ws?.readyState === WebSocket.OPEN) s.ws.send(JSON.stringify(msg))
  }

  const attachPreview = useCallback(() => {
    const video = videoRef.current
    const stream = sessionRef.current?.camera ?? null
    if (!video || video.srcObject === stream) return
    video.srcObject = stream
    if (stream) {
      video.muted = true
      video.playsInline = true
      video.play().catch(() => {})
    }
  }, [])

  const stopCamera = (s: Session) => {
    stopStream(s.camera)
    s.camera = null
    if (s.captureVideo) {
      s.captureVideo.pause()
      s.captureVideo.srcObject = null
      s.captureVideo = null
    }
    if (videoRef.current) videoRef.current.srcObject = null
  }

  const flushPlayback = (s: Session) => {
    for (const source of s.sources) {
      source.onended = null
      try {
        source.stop()
      } catch {
        // already stopped
      }
      source.disconnect()
    }
    s.sources.clear()
    s.nextStartTime = 0
    setPetSpeaking(false)
  }

  const teardown = (s: Session) => {
    if (s.ws) {
      s.ws.onopen = s.ws.onmessage = s.ws.onerror = s.ws.onclose = null
      if (s.ws.readyState === WebSocket.OPEN || s.ws.readyState === WebSocket.CONNECTING) s.ws.close(1000)
      s.ws = null
    }
    if (s.frameTimer !== null) clearInterval(s.frameTimer)
    if (s.raf !== null) cancelAnimationFrame(s.raf)
    s.frameTimer = s.raf = null
    flushPlayback(s)
    if (s.worklet) {
      s.worklet.port.onmessage = null
      s.worklet.disconnect()
      s.worklet = null
    }
    stopStream(s.mic)
    s.mic = null
    stopCamera(s)
    s.captureCtx?.close().catch(() => {})
    s.playCtx?.close().catch(() => {})
    s.captureCtx = s.playCtx = null
    s.analyser = null
    s.canvas = null
    petLevelRef.current = 0
    userLevelRef.current = 0
    if (sessionRef.current === s) sessionRef.current = null
    s.settleConnect?.()
    s.settleConnect = null
  }

  const fail = (s: Session, message: string) => {
    if (!isCurrent(s)) return
    teardown(s)
    setStatus('error')
    setError(message)
    setCameraOnState(false)
    optsRef.current.onError?.(message)
  }

  const appendTranscript = (who: 'user' | 'pet', text: string) => {
    if (!text) return
    const open = openLineRef.current
    if (open && open.who === who) {
      setTranscript((lines) => lines.map((line) => (line.id === open.id ? { ...line, text: line.text + text } : line)))
      return
    }
    const id = ++lineIdRef.current
    openLineRef.current = { id, who }
    setTranscript((lines) => [...lines, { id, who, text }].slice(-MAX_TRANSCRIPT_LINES))
  }

  const playChunk = (s: Session, data: ArrayBuffer) => {
    const ctx = s.playCtx
    const analyser = s.analyser
    const samples = Math.floor(data.byteLength / 2)
    if (!ctx || !analyser || samples === 0) return
    const pcm = new Int16Array(data, 0, samples)
    const buffer = ctx.createBuffer(1, samples, PET_RATE)
    const channel = buffer.getChannelData(0)
    for (let i = 0; i < samples; i++) channel[i] = pcm[i] / 0x8000

    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(analyser)
    const now = ctx.currentTime
    if (s.nextStartTime < now) s.nextStartTime = now + PLAYBACK_LEAD_S
    source.start(s.nextStartTime)
    s.nextStartTime += buffer.duration
    s.sources.add(source)
    source.onended = () => {
      s.sources.delete(source)
      source.disconnect()
      if (s.sources.size === 0 && isCurrent(s)) setPetSpeaking(false)
    }
    if (s.sources.size === 1) setPetSpeaking(true)
  }

  const handleServerMsg = (s: Session, msg: ServerMsg) => {
    switch (msg.type) {
      case 'ready':
        setStatus('live')
        break
      case 'transcript':
        appendTranscript(msg.who, msg.text)
        break
      case 'interrupted':
        flushPlayback(s)
        if (openLineRef.current?.who === 'pet') openLineRef.current = null
        break
      case 'turn_complete':
        openLineRef.current = null
        break
      case 'pet':
        optsRef.current.onPet({ pet: msg.pet, emote: msg.emote, meal: msg.meal })
        break
      case 'go':
        optsRef.current.onGo?.(msg.zone)
        break
      case 'error':
        setError(msg.message)
        optsRef.current.onError?.(msg.message)
        break
    }
  }

  const captureFrame = (s: Session) => {
    const ws = s.ws
    if (!s.camera || ws?.readyState !== WebSocket.OPEN || ws.bufferedAmount > MAX_WS_BUFFERED_BYTES) return
    const preview = videoRef.current
    const video = preview && preview.srcObject === s.camera && preview.videoWidth > 0 ? preview : s.captureVideo
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return
    const scale = Math.min(1, FRAME_MAX_SIDE / Math.max(video.videoWidth, video.videoHeight))
    const canvas = (s.canvas ??= document.createElement('canvas'))
    canvas.width = Math.round(video.videoWidth * scale)
    canvas.height = Math.round(video.videoHeight * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    const dataUrl = canvas.toDataURL('image/jpeg', FRAME_JPEG_QUALITY)
    const comma = dataUrl.indexOf(',')
    if (comma < 0) return
    sendJson(s, { type: 'frame', data: dataUrl.slice(comma + 1) })
  }

  const startCamera = async (s: Session): Promise<boolean> => {
    if (s.camera) return true
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
      })
    } catch (err) {
      if (isCurrent(s)) {
        setCameraError(cameraErrorMessage(err))
        setCameraOnState(false)
      }
      return false
    }
    if (!isCurrent(s) || s.camera) {
      stopStream(stream)
      return isCurrent(s)
    }
    s.camera = stream
    const captureVideo = document.createElement('video')
    captureVideo.muted = true
    captureVideo.playsInline = true
    captureVideo.srcObject = stream
    captureVideo.play().catch(() => {})
    s.captureVideo = captureVideo
    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      if (isCurrent(s) && s.camera === stream) {
        stopCamera(s)
        setCameraOnState(false)
      }
    })
    setCameraError(null)
    setCameraOnState(true)
    attachPreview()
    return true
  }

  const runLevelLoop = (s: Session) => {
    const analyser = s.analyser
    if (!analyser) return
    const buf = new Float32Array(analyser.fftSize)
    const tick = () => {
      if (!isCurrent(s)) return
      analyser.getFloatTimeDomainData(buf)
      let sumSq = 0
      for (let i = 0; i < buf.length; i++) sumSq += buf[i] * buf[i]
      const petTarget = s.sources.size > 0 ? rmsToLevel(Math.sqrt(sumSq / buf.length)) : 0
      petLevelRef.current += (petTarget - petLevelRef.current) * LEVEL_SMOOTHING
      const userTarget = micOnRef.current ? s.userTarget : 0
      userLevelRef.current += (userTarget - userLevelRef.current) * LEVEL_SMOOTHING
      s.raf = requestAnimationFrame(tick)
    }
    s.raf = requestAnimationFrame(tick)
  }

  const start = useCallback(async ({ camera }: { camera: boolean }) => {
    if (sessionRef.current) return
    const s = newSession(++sessionCounterRef.current)
    sessionRef.current = s

    setStatus('connecting')
    setError(null)
    setCameraError(null)
    setTranscript([])
    openLineRef.current = null
    micOnRef.current = true
    setMicOnState(true)
    setCameraOnState(false)

    const AudioCtx = getAudioContextCtor()
    if (!navigator.mediaDevices?.getUserMedia) {
      fail(s, 'This page needs a secure connection (HTTPS) to use the microphone.')
      return
    }
    if (!AudioCtx || typeof AudioWorkletNode === 'undefined') {
      fail(s, 'This browser cannot record audio here. Try a recent Chrome, Safari or Firefox.')
      return
    }

    // Created and resumed before any await so iOS Safari counts them as part of the click.
    s.captureCtx = createAudioContext(AudioCtx)
    s.playCtx = createAudioContext(AudioCtx, PET_RATE)
    const resumed = Promise.all([s.captureCtx.resume(), s.playCtx.resume()]).catch(() => {})

    try {
      s.mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      })
    } catch (err) {
      fail(s, micErrorMessage(err))
      return
    }
    if (!isCurrent(s)) {
      stopStream(s.mic)
      return
    }

    const blobUrl = URL.createObjectURL(new Blob([DOWNSAMPLER_SOURCE], { type: 'application/javascript' }))
    try {
      await s.captureCtx.audioWorklet.addModule(blobUrl)
    } catch (err) {
      fail(s, `Could not start audio processing${err instanceof Error ? `: ${err.message}` : '.'}`)
      return
    } finally {
      URL.revokeObjectURL(blobUrl)
    }
    await resumed
    if (!isCurrent(s) || !s.captureCtx || !s.playCtx || !s.mic) return

    const micSource = s.captureCtx.createMediaStreamSource(s.mic)
    const worklet = new AudioWorkletNode(s.captureCtx, 'pcm16-downsampler', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    })
    const sink = s.captureCtx.createGain()
    sink.gain.value = 0
    micSource.connect(worklet).connect(sink).connect(s.captureCtx.destination)
    worklet.port.onmessage = (e: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) => {
      s.userTarget = rmsToLevel(e.data.rms)
      const ws = s.ws
      if (!micOnRef.current || ws?.readyState !== WebSocket.OPEN || ws.bufferedAmount > MAX_WS_BUFFERED_BYTES) return
      ws.send(e.data.pcm)
    }
    s.worklet = worklet

    s.analyser = s.playCtx.createAnalyser()
    s.analyser.fftSize = 512
    s.analyser.connect(s.playCtx.destination)
    runLevelLoop(s)

    if (camera) await startCamera(s)
    if (!isCurrent(s)) return

    s.frameTimer = window.setInterval(() => captureFrame(s), FRAME_INTERVAL_MS)

    let url: string
    try {
      url = await liveUrl()
    } catch (err) {
      fail(s, `Could not connect to the pet${err instanceof Error ? `: ${err.message}` : '.'}`)
      return
    }
    if (!isCurrent(s)) return

    await new Promise<void>((resolve) => {
      s.settleConnect = resolve
      let ws: WebSocket
      try {
        ws = new WebSocket(url)
      } catch (err) {
        fail(s, `Could not connect to the pet${err instanceof Error ? `: ${err.message}` : '.'}`)
        return
      }
      ws.binaryType = 'arraybuffer'
      s.ws = ws
      ws.onopen = () => {
        s.settleConnect = null
        resolve()
      }
      ws.onmessage = (e: MessageEvent<ArrayBuffer | string>) => {
        if (!isCurrent(s)) return
        if (typeof e.data !== 'string') {
          playChunk(s, e.data)
          return
        }
        let msg: ServerMsg
        try {
          msg = JSON.parse(e.data) as ServerMsg
        } catch {
          return
        }
        handleServerMsg(s, msg)
      }
      ws.onerror = () => {
        // A close event always follows; it carries the reason.
      }
      ws.onclose = (e) => {
        const reason = e.reason ? `: ${e.reason}` : e.code === 1000 ? '.' : ` (code ${e.code}).`
        fail(s, `Connection to the pet closed${reason}`)
      }
    })
  }, [])

  const stop = useCallback(() => {
    const s = sessionRef.current
    if (s) teardown(s)
    openLineRef.current = null
    setStatus('idle')
    setError(null)
    setCameraOnState(false)
  }, [])

  const setMicOn = useCallback((on: boolean) => {
    micOnRef.current = on
    setMicOnState(on)
    const s = sessionRef.current
    if (!s) return
    s.mic?.getAudioTracks().forEach((track) => (track.enabled = on))
    if (!on) sendJson(s, { type: 'mic_end' })
  }, [])

  const setCameraOn = useCallback(async (on: boolean) => {
    const s = sessionRef.current
    if (!s) return
    if (on) {
      await startCamera(s)
      return
    }
    stopCamera(s)
    setCameraOnState(false)
  }, [])

  const sendText = useCallback((text: string) => {
    const s = sessionRef.current
    const trimmed = text.trim()
    if (s && trimmed) sendJson(s, { type: 'text', text: trimmed })
  }, [])

  const sendEvent = useCallback((text: string) => {
    const s = sessionRef.current
    const trimmed = text.trim()
    if (s && trimmed) sendJson(s, { type: 'event', text: trimmed })
  }, [])

  useEffect(() => {
    attachPreview()
  })

  useEffect(
    () => () => {
      const s = sessionRef.current
      if (s) teardown(s)
    },
    [],
  )

  return {
    status,
    error,
    start,
    stop,
    micOn,
    setMicOn,
    cameraOn,
    setCameraOn,
    cameraError,
    videoRef,
    transcript,
    sendText,
    sendEvent,
    petSpeaking,
    petLevelRef,
    userLevelRef,
  }
}
