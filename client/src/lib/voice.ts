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
  coachVol: 70, // 길안내와 같은 크기 (예전 기본 85는 코칭만 크게 들렸어요)
  guideOn: true,
  guideVol: 70,
})

// 예전 기본값(코칭 85)이 저장된 사람은 한 번만 70으로 맞춰요. 직접 다른 값으로 바꾼 사람은 그대로 둬요
try {
  if (typeof localStorage !== 'undefined' && !localStorage.getItem('soz.voice.coach70')) {
    if (voiceSettings.get().coachVol === 85) voiceSettings.set((v) => ({ ...v, coachVol: 70 }))
    localStorage.setItem('soz.voice.coach70', '1')
  }
} catch {
  /* 저장소를 못 쓰는 환경이면 그냥 넘어가요 */
}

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
const GUIDE_WAIT_MS = 1500
const CLOUD_WAIT_MS = 4000 // 이 안에 소리를 못 받으면 기기 목소리로 (폰 데이터망 · 서버 → Azure 왕복까지 넉넉히)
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

/* ---------- 다른 앱 소리(음악 등)와 함께 쓰기 ----------
   안내 음성을 읽는 동안에만 다른 소리를 작게 하고, 다 읽으면 원래 크기로 돌려놔요.
   - 아이폰(사파리 16.4+): 평소엔 audioSession 을 'ambient'(다른 소리와 섞어서 · 줄이지 않음)로 두고,
     읽을 때만 'transient'(길안내용 — 잠깐 다른 소리를 줄였다가 끝나면 다시 키워요)로 바꿔요.
     'auto' 로 바꾸면 음악 앱이 '중단'으로 알아듣고 아예 멈출 때가 있었어요
   - 안드로이드(크롬): <audio> 소리가 5초보다 길면 크롬이 '오래 쓰는 소리'로 보고 소리 권한을 통째로 가져가요.
     그러면 음악 앱(특히 블루투스)이 멈추고 다시 안 켜져요 → 긴 안내(경로 재탐색 등)는 문장으로 나누고,
     그래도 4.5초가 넘는 소리는 <audio> 대신 효과음 통로(Web Audio, 소리 권한을 가져가지 않아요)로 재생해요
   - 다 읽으면 <audio> 에서 소리 파일을 떼요. 멈춘 채로 붙어 있으면 휴대폰이 '아직 재생 중'으로 보고 음악을 계속 작게 했어요
   - 소리를 안 낼 때는 효과음(AudioContext)을 멈춰 둬요. 켜져 있기만 해도 휴대폰이 '소리 내는 중'으로 봐서
     앱을 켜자마자(주행 전부터) 음악이 계속 작아졌어요 */
type AudioSessionLike = { type: string }
const audioSession = (typeof navigator !== 'undefined' ? (navigator as unknown as { audioSession?: AudioSessionLike }).audioSession : undefined) ?? null
function setSessionType(type: 'ambient' | 'transient') {
  try {
    if (audioSession && audioSession.type !== type) audioSession.type = type
  } catch {
    /* 바꿀 수 없는 환경 */
  }
}
setSessionType('ambient')

const RELEASE_MS = 700 // 다 읽고 이만큼 조용하면 다른 소리를 원래 크기로
let holds = 0 // 지금 소리를 내는 것 수 (안내 음성 · '띵')
let releaseTimer: ReturnType<typeof setTimeout> | null = null
/** 소리를 내기 직전에 불러요 — 안내가 잘 들리게 해요 */
function holdAudio() {
  holds += 1
  if (releaseTimer) clearTimeout(releaseTimer)
  releaseTimer = null
  setSessionType('transient')
}
/** 소리를 다 냈으면 불러요 — 조금 기다렸다가 다른 소리를 원래 크기로 */
function releaseAudio() {
  holds = Math.max(0, holds - 1)
  if (holds > 0 || releaseTimer) return
  releaseTimer = setTimeout(() => {
    releaseTimer = null
    if (holds > 0) return
    if (audioCtx?.state === 'running') void audioCtx.suspend().catch(() => {})
    setSessionType('ambient')
  }, RELEASE_MS)
}

/* ---------- 읽기 순서 ----------
   여러 문장이 겹치면 순서대로 읽어요. interrupt 면 읽던 것과 기다리던 것을 다 끊고 바로 읽어요. */
type Item = { text: string; volume: number; clip: Promise<string> | null; front?: boolean; valid?: () => boolean }
const queue: Item[] = []
let currentFront = false // 지금 읽는 문장이 길안내(front)인지
let playing = false
let lastSpokeAt = 0 // 마지막 음성(길안내·코칭)이 시작/끝난 시각
let lastGuideAt = 0 // 마지막 길안내(front) 음성이 시작/끝난 시각
let session = 0 // 끊을 때마다 올려서, 끊기 전에 시작한 재생은 무시해요
let player: HTMLAudioElement | null = null
let lastUtterance: SpeechSynthesisUtterance | null = null // 읽는 도중에 사라지지 않게 잡아 둬요

const wait = (ms: number) => new Promise<null>((r) => setTimeout(() => r(null), ms))
const clamp01 = (v: number) => Math.max(0, Math.min(1, v / 100))
const audio = () => (player ??= new Audio())
/** 이보다 긴 소리는 <audio> 로 재생하지 않아요 (안드로이드 크롬은 5초부터 음악을 멈춰요) */
const LONG_CLIP_S = 4.5
let bufferSource: AudioBufferSourceNode | null = null

/** <audio> 에서 소리 파일을 떼요 — 멈춘 채로 붙어 있으면 휴대폰이 소리 권한을 계속 쥐고 있어서 음악이 작게 남아요 */
function detachPlayer(a: HTMLAudioElement) {
  a.onended = null
  a.onerror = null
  try {
    a.pause()
    a.removeAttribute('src')
    a.load()
  } catch {
    /* 무시 */
  }
}

/** 소리 길이(초). 모르면 null */
const durations = new Map<string, Promise<AudioBuffer | null>>()
function decodeClip(url: string): Promise<AudioBuffer | null> {
  const hit = durations.get(url)
  if (hit) return hit
  const ctx = (() => {
    try {
      return soundCtx()
    } catch {
      return null
    }
  })()
  const job: Promise<AudioBuffer | null> = !ctx
    ? Promise.resolve(null)
    : fetch(url)
        .then((r) => r.arrayBuffer())
        .then((b) => new Promise<AudioBuffer>((ok, no) => ctx.decodeAudioData(b, ok, no)))
        .catch(() => null)
  durations.set(url, job)
  if (durations.size > MAX_CLIPS) durations.delete(durations.keys().next().value as string)
  return job
}

/** 효과음 통로(Web Audio)로 재생 — 소리 권한을 가져가지 않아서 음악이 멈추지 않아요. 못 하면 false */
async function playBuffer(buf: AudioBuffer, volume: number, done: () => void): Promise<boolean> {
  const ctx = audioCtx
  if (!ctx) return false
  try {
    if (ctx.state !== 'running') await ctx.resume()
    if (ctx.state !== 'running') return false
    const src = ctx.createBufferSource()
    const gain = ctx.createGain()
    src.buffer = buf
    gain.gain.value = clamp01(volume)
    src.connect(gain).connect(ctx.destination)
    let finished = false
    const end = () => {
      if (finished) return
      finished = true
      if (bufferSource === src) bufferSource = null
      done()
    }
    src.onended = end
    setTimeout(end, buf.duration * 1000 + 1500) // onended 가 안 오는 경우 대비
    bufferSource = src
    src.start()
    return true
  } catch {
    return false
  }
}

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
  currentFront = !!item?.front
  if (!item) {
    if (playing) releaseAudio()
    playing = false
    if (player && !unlocking) detachPlayer(player)
    return
  }
  if (!playing) holdAudio()
  playing = true
  lastSpokeAt = Date.now()
  if (item.front) lastGuideAt = lastSpokeAt
  const my = session
  const next = () => {
    lastSpokeAt = Date.now()
    if (item.front) lastGuideAt = lastSpokeAt
    if (my === session) void playNext()
  }
  // 차례를 기다리는 동안 이미 지나간 안내(예: 300m 앞이라고 하기엔 너무 가까워짐)는 읽지 않아요
  if (item.valid && !item.valid()) return next()
  // 길안내(front)는 서버 음성을 오래 기다리지 않아요: 1.5초 안에 안 오면 기기 목소리로 바로 읽어서 화면과 어긋나지 않게
  const url = item.clip ? await Promise.race([item.clip.catch(() => null), wait(item.front ? GUIDE_WAIT_MS : CLOUD_WAIT_MS)]) : null
  if (my !== session) return
  if (item.valid && !item.valid()) return next()
  if (url) {
    // 길이를 먼저 봐요. 긴 소리는 효과음 통로로 (음악이 멈추지 않게)
    const buf = await Promise.race([decodeClip(url), wait(1500)])
    if (my !== session) return
    if (buf && buf.duration >= LONG_CLIP_S && (await playBuffer(buf, item.volume, next))) return
    if (my !== session) return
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

/** 긴 안내를 문장으로 나눠요 — 한 번에 읽는 소리가 짧아야 음악이 멈추지 않고 잠깐 작아지기만 해요 */
export function splitSentences(text: string): string[] {
  const parts = text
    .split(/(?<=[.!?。])\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
  // 너무 짧은 조각은 앞 문장에 붙여요 (예: '네.')
  const out: string[] = []
  for (const p of parts) {
    if (out.length && (p.length < 6 || out[out.length - 1].length < 6)) out[out.length - 1] += ' ' + p
    else out.push(p)
  }
  return out.length ? out : [text]
}

/**
 * 문장을 소리로 읽어요. volume 0~100.
 * interrupt=true 면 읽던 문장을 끊고 바로 읽어요 (코칭처럼 급한 안내).
 */
export type SpeakOptions = {
  /** 줄 맨 앞에 끼워요 (길안내가 코칭 음성 뒤에서 기다리지 않게). 지금 읽는 문장은 끝까지 읽어요 */
  front?: boolean
  /** 읽기 직전에 확인해서 false 면 건너뛰어요 (기다리는 사이 이미 지나간 안내) */
  valid?: () => boolean
}

export function speak(text: string, volume: number, interrupt = false, opts: SpeakOptions = {}) {
  if (typeof window === 'undefined' || volume <= 0 || !text.trim()) return
  if (interrupt) {
    // 코칭처럼 끊고 읽는 문장이라도 길안내는 끊지 않아요: 지금 길안내를 읽는 중이면 그 뒤에, 기다리던 길안내는 그대로 앞에
    const keep = opts.front ? [] : queue.filter((q) => q.front)
    if (!opts.front && playing && currentFront) {
      queue.length = 0
      queue.push(...keep)
    } else {
      stopSpeaking()
      queue.push(...keep)
    }
  }
  const items: Item[] = splitSentences(text).map((part) => ({
    text: part,
    volume,
    clip: cloudOff ? null : fetchClip(part),
    front: opts.front,
    valid: opts.valid,
  }))
  if (opts.front) {
    // 앞에 끼운 다른 길안내 뒤, 코칭 같은 보통 문장 앞
    let at = 0
    while (at < queue.length && queue[at].front) at++
    queue.splice(at, 0, ...items)
  } else queue.push(...items)
  if (!playing) void playNext()
}

/** 곧 읽을 문장을 미리 받아 둬요 (서버 음성). 읽을 때 기다리지 않아서 안내가 늦지 않아요 */
export function prefetchSpeech(text: string) {
  if (typeof window === 'undefined' || cloudOff || !text.trim()) return
  for (const part of splitSentences(text)) fetchClip(part).catch(() => {})
}

export function isGuideSpeaking() {
  return (playing && currentFront) || queue.some((q) => q.front)
}

export function msSinceGuideVoice() {
  if (isGuideSpeaking()) return 0
  return lastGuideAt ? Date.now() - lastGuideAt : Infinity
}

export function msSinceAnyVoice() {
  if (playing || queue.length > 0) return 0
  return lastSpokeAt ? Date.now() - lastSpokeAt : Infinity
}

export function stopSpeaking() {
  session += 1
  queue.length = 0
  if (playing) releaseAudio()
  playing = false
  if (player) detachPlayer(player)
  if (bufferSource) {
    const src = bufferSource
    bufferSource = null
    src.onended = null
    try {
      src.stop()
    } catch {
      /* 이미 끝남 */
    }
  }
  lastUtterance = null
  window.speechSynthesis?.cancel()
}

/* 소리 잠금 풀기 (아이폰 · 사파리)
   아이폰은 사람이 화면을 '누른 그 순간' 안에서 소리를 한 번 내야, 그 뒤에도 안내 음성을 낼 수 있어요.
   - 손가락을 뗄 때(touchend) · 클릭(click) · 키보드만 '누름'으로 쳐 줘요. 손가락이 닿는 순간(pointerdown)은 안 돼서 거기서 하면 막혀요
   - 서버 음성(<audio>), 기기 목소리(speechSynthesis), '띵' 효과음(AudioContext)을 각각 한 번씩 열어 둬요
   - 실패하면 다음 누름 때 다시 해요 (성공할 때까지) */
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
let unlocking = false
let synthUnlocked = false
let silentUrl = ''
let ctxUnlocked = false
const UNLOCK_EVENTS = ['touchend', 'click', 'keydown']

function unlockAudio() {
  // '띵' 효과음: 누름 안에서 만들고 깨워야 아이폰에서 소리가 나요
  try {
    const ctx = soundCtx()
    // 누름 안에서 한 번 깨워 두면 나중에(누르지 않아도) 다시 깨울 수 있어요. 깨운 뒤엔 바로 재워요 (켜 두면 음악이 작아져요)
    if (ctx?.state === 'suspended' && !ctxUnlocked)
      void ctx.resume().then(() => {
        ctxUnlocked = true
        if (holds === 0) void ctx.suspend().catch(() => {})
      }).catch(() => {})
  } catch {
    /* 효과음을 못 내는 환경 */
  }
  // 기기 목소리: 아이폰은 처음 한 번을 누름 안에서 시작해야 해요 (소리 없는 짧은 문장)
  const synth = window.speechSynthesis
  if (synth && !synthUnlocked) {
    synthUnlocked = true
    const u = new SpeechSynthesisUtterance(' ')
    u.volume = 0
    synth.speak(u)
  }
  // 서버 음성: 안내에 쓰는 바로 그 <audio> 로 소리 없는 소리를 한 번 재생
  if (unlocked || unlocking) return
  const a = audio()
  if (!a.paused) {
    unlocked = true // 이미 소리가 나는 중이면 풀린 거예요
  } else {
    unlocking = true
    silentUrl ||= silentWav()
    a.src = silentUrl
    a.play()
      .then(() => {
        unlocked = true
        if (a.src === silentUrl) detachPlayer(a) // 그 사이 안내가 시작됐으면 멈추지 않아요
      })
      .catch(() => {
        /* 이번 누름으로는 못 열었어요 → 다음 누름 때 다시 */
      })
      .finally(() => {
        unlocking = false
        if (unlocked) for (const ev of UNLOCK_EVENTS) window.removeEventListener(ev, unlockAudio, true)
      })
  }
}
if (typeof window !== 'undefined') {
  for (const ev of UNLOCK_EVENTS) window.addEventListener(ev, unlockAudio, { capture: true, passive: true })
}

let audioCtx: AudioContext | null = null
function soundCtx() {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctx) return null
  audioCtx ??= new Ctx()
  return audioCtx
}
/** 과속방지턱처럼 짧은 효과음 '띵' */
export function ding(volume: number) {
  if (volume <= 0) return
  let ctx: AudioContext | null = null
  try {
    ctx = soundCtx()
  } catch {
    ctx = null
  }
  if (!ctx) return // 소리를 못 내는 환경이면 화면 알림만
  const c = ctx
  holdAudio()
  const play = () => {
    try {
      const osc = c.createOscillator()
      const gain = c.createGain()
      osc.frequency.value = 1320
      gain.gain.setValueAtTime((volume / 100) * 0.25, c.currentTime)
      gain.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.35)
      osc.connect(gain).connect(c.destination)
      osc.start()
      osc.stop(c.currentTime + 0.36)
    } catch {
      /* 소리를 못 내는 환경 */
    }
    setTimeout(releaseAudio, 400) // 다 울리면 다시 재워요
  }
  if (c.state === 'running') play()
  else c.resume().then(play, releaseAudio)
}
