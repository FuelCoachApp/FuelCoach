// 음성 안내 설정 + 말하기(TTS)
// 소리는 서버 음성(Azure, 모든 기기에서 같은 목소리)을 먼저 쓰고, 안 되면 기기 목소리로 읽어요.
// 주행 화면 세부설정 시트와 설정 화면이 같은 값을 써요. 브라우저에 저장돼서 앱을 껐다 켜도 남아요.
import { apiFetch } from './auth'
import { createStore } from './store'

export type VoiceSettings = {
  /** 탄력주행 코칭 음성 */
  coachOn: boolean
  coachVol: number
  /** 길안내 음성 (회전, 차선) */
  guideOn: boolean
  guideVol: number
}

export const voiceSettings = createStore<VoiceSettings>('soz.voice', {
  coachOn: true,
  coachVol: 85,
  guideOn: true,
  guideVol: 70,
})

export function updateVoice(patch: Partial<VoiceSettings>) {
  voiceSettings.set((v) => ({ ...v, ...patch }))
}

// 젊은 여성 한국어 목소리 우선순위 (기기·브라우저마다 설치된 목소리가 달라서 있는 것 중 먼저 골라요)
const PREFERRED_KO_VOICE_PATTERNS = [
  'google 한국의', // Chrome (Google 한국의)
  'microsoft sunhi online', // Edge / Windows 자연스러운 여성 (Microsoft SunHi Online)
  'sunhi', // Windows / Edge (Microsoft SunHi)
  'yuna', // iPhone / iPad / Mac (Yuna)
  '유나', // iOS 한글 표기 대비
  'ko-kr-x-ism', // Android Google TTS 여성
  'ko-kr-x-kob', // Android Google TTS 여성
  'heami', // Windows 기본 여성 (Microsoft Heami)
  'sora', // macOS 여성
  'smtf', // Samsung TTS 여성
]

let koVoice: SpeechSynthesisVoice | null | undefined

function pickKoreanVoice(): SpeechSynthesisVoice | null {
  if (koVoice !== undefined && koVoice !== null) return koVoice
  const voices = typeof window !== 'undefined' ? (window.speechSynthesis?.getVoices() ?? []) : []
  const koVoices = voices.filter((v) => v.lang?.toLowerCase().startsWith('ko'))
  if (koVoices.length === 0) return null

  for (const pattern of PREFERRED_KO_VOICE_PATTERNS) {
    const matched = koVoices.find((v) => v.name?.toLowerCase().includes(pattern))
    if (matched) {
      koVoice = matched
      return koVoice
    }
  }

  koVoice = koVoices[0] ?? null
  return koVoice
}

// 브라우저는 목소리 목록을 비동기로 불러오므로, 목록이 준비되면 우선순위로 다시 골라요
if (typeof window !== 'undefined' && window.speechSynthesis) {
  window.speechSynthesis.getVoices()
  window.speechSynthesis.addEventListener?.('voiceschanged', () => {
    koVoice = undefined
    pickKoreanVoice()
  })
}

/* ---------- 서버 음성 (Azure, 모든 기기에서 같은 목소리) ----------
   서버 /api/tts 에서 mp3 를 받아 재생해요. 서버 음성이 꺼져 있거나, 늦거나, 실패하면 위의 기기 목소리로 읽어요. */
const CLOUD_WAIT_MS = 2500 // 이 안에 소리를 못 받으면 기기 목소리로
const MAX_CLIPS = 80 // 기억해 둘 문장 수 (같은 안내는 다시 받지 않아요)
const clips = new Map<string, Promise<string>>() // 문장 → mp3 주소(object URL)
let cloudOff = false // 서버가 '음성 꺼짐'이라고 하면 이번에 앱을 켠 동안은 기기 목소리만

function fetchClip(text: string): Promise<string> {
  const hit = clips.get(text)
  if (hit) {
    clips.delete(text)
    clips.set(text, hit)
    return hit
  }
  const job = apiFetch(`/api/tts?text=${encodeURIComponent(text)}`).then(async (res) => {
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string }
      // 키가 없거나(TTS_OFF) 서버가 아직 이 기능을 모르면(404) 더 묻지 않아요
      if (res.status === 404 || body.error === 'TTS_OFF') cloudOff = true
      throw new Error(body.error || `HTTP ${res.status}`)
    }
    return URL.createObjectURL(await res.blob())
  })
  job.catch(() => clips.delete(text))
  clips.set(text, job)
  if (clips.size > MAX_CLIPS) {
    const [oldText, old] = clips.entries().next().value as [string, Promise<string>]
    clips.delete(oldText)
    old.then((url) => URL.revokeObjectURL(url), () => {})
  }
  return job
}

/* ---------- 읽기 순서 ----------
   여러 문장이 겹치면 순서대로 읽어요. interrupt 면 읽던 것과 기다리던 것을 다 끊고 바로 읽어요. */
type Item = { text: string; volume: number; clip: Promise<string> | null }
const queue: Item[] = []
let playing = false
let session = 0 // 끊을 때마다 올려서, 끊기 전에 시작한 재생은 무시해요
let player: HTMLAudioElement | null = null
let lastUtterance: SpeechSynthesisUtterance | null = null // 읽는 도중에 사라지지 않게 잡아 둬요

const wait = (ms: number) => new Promise<null>((r) => setTimeout(() => r(null), ms))
const clamp01 = (v: number) => Math.max(0, Math.min(1, v / 100))
const audio = () => (player ??= new Audio())

/** 기기 목소리로 읽기. 다 읽으면 done */
function speakDevice(text: string, volume: number, done: () => void) {
  const synth = window.speechSynthesis
  if (!synth) return void setTimeout(done, 0)
  const u = new SpeechSynthesisUtterance(text)
  u.lang = 'ko-KR'
  const v = pickKoreanVoice()
  if (v) u.voice = v
  u.volume = clamp01(volume)
  u.rate = 1.05
  let finished = false
  const end = () => {
    if (finished) return
    finished = true
    done()
  }
  u.onend = end
  u.onerror = end
  // 일부 브라우저는 onend 를 안 줄 때가 있어서, 넉넉한 시간이 지나면 다음으로 넘어가요
  setTimeout(end, 2000 + text.length * 180)
  lastUtterance = u
  synth.speak(u)
}

async function playNext() {
  const item = queue.shift()
  if (!item) {
    playing = false
    return
  }
  playing = true
  const my = session
  const next = () => {
    if (my === session) void playNext()
  }
  const url = item.clip ? await Promise.race([item.clip.catch(() => null), wait(CLOUD_WAIT_MS)]) : null
  if (my !== session) return
  if (url) {
    const a = audio()
    let settled = false
    const fallback = () => {
      if (settled) return
      settled = true
      if (my === session) speakDevice(item.text, item.volume, next)
    }
    a.onended = () => {
      if (settled) return
      settled = true
      next()
    }
    a.onerror = fallback
    a.src = url
    a.volume = clamp01(item.volume)
    try {
      await a.play()
      return
    } catch {
      // 자동 재생이 막혔으면(아이폰에서 화면을 한 번도 안 눌렀을 때 등) 기기 목소리로
      fallback()
      return
    }
  }
  speakDevice(item.text, item.volume, next)
}

/**
 * 문장을 소리로 읽어요. volume 0~100.
 * interrupt=true 면 읽던 문장을 끊고 바로 읽어요 (코칭처럼 급한 안내).
 */
export function speak(text: string, volume: number, interrupt = false) {
  if (typeof window === 'undefined' || volume <= 0 || !text.trim()) return
  if (interrupt) stopSpeaking()
  queue.push({ text, volume, clip: cloudOff ? null : fetchClip(text) })
  if (!playing) void playNext()
}

export function stopSpeaking() {
  session += 1
  queue.length = 0
  playing = false
  if (player) {
    player.onended = null
    player.onerror = null
    player.pause()
  }
  lastUtterance = null
  window.speechSynthesis?.cancel()
}

/* 아이폰 · 사파리는 화면을 한 번 누르기 전에는 소리를 못 내요.
   처음 누를 때 소리 없는 짧은 소리를 한 번 재생해 두면, 그 뒤로는 안내 음성을 바로 낼 수 있어요. */
function silentWav() {
  const n = 800 // 0.05초 (16kHz)
  const buf = new ArrayBuffer(44 + n * 2)
  const v = new DataView(buf)
  const put = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)))
  put(0, 'RIFF')
  v.setUint32(4, 36 + n * 2, true)
  put(8, 'WAVE')
  put(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, 16000, true)
  v.setUint32(28, 32000, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  put(36, 'data')
  v.setUint32(40, n * 2, true)
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }))
}
let unlocked = false
function unlockAudio() {
  if (unlocked) return
  unlocked = true
  const a = audio()
  if (!a.src) {
    a.src = silentWav()
    a.play().then(() => a.pause(), () => {})
  }
  void audioCtx?.resume?.()
}
if (typeof window !== 'undefined') {
  for (const ev of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(ev, unlockAudio, { capture: true, passive: true })
}

let audioCtx: AudioContext | null = null
/** 과속방지턱처럼 짧은 효과음 '띵' */
export function ding(volume: number) {
  if (volume <= 0) return
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return
    audioCtx ??= new Ctx()
    const osc = audioCtx.createOscillator()
    const gain = audioCtx.createGain()
    osc.frequency.value = 1320
    gain.gain.setValueAtTime((volume / 100) * 0.25, audioCtx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.35)
    osc.connect(gain).connect(audioCtx.destination)
    osc.start()
    osc.stop(audioCtx.currentTime + 0.36)
  } catch {
    /* 소리를 못 내는 환경이면 화면 알림만 */
  }
}
