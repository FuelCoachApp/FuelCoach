// 음성 안내 설정 + 말하기(TTS)
// 주행 화면 세부설정 시트와 설정 화면이 같은 값을 써요. 브라우저에 저장돼서 앱을 껐다 켜도 남아요.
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

/**
 * 문장을 소리로 읽어요. volume 0~100.
 * interrupt=true 면 읽던 문장을 끊고 바로 읽어요 (코칭처럼 급한 안내).
 */
export function speak(text: string, volume: number, interrupt = false) {
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined
  if (!synth || volume <= 0) return
  if (interrupt) synth.cancel()
  const u = new SpeechSynthesisUtterance(text)
  u.lang = 'ko-KR'
  const v = pickKoreanVoice()
  if (v) u.voice = v
  u.volume = Math.max(0, Math.min(1, volume / 100))
  u.rate = 1.05
  synth.speak(u)
}

export function stopSpeaking() {
  window.speechSynthesis?.cancel()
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
