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

let koVoice: SpeechSynthesisVoice | null | undefined
function pickKoreanVoice() {
  if (koVoice !== undefined && koVoice !== null) return koVoice
  const voices = window.speechSynthesis?.getVoices() ?? []
  koVoice = voices.find((v) => v.lang?.toLowerCase().startsWith('ko')) ?? null
  return koVoice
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
