// 폰 센서로 '지금 내리막'을 알아채서 코칭 카드 · 음성을 만들어요 (경로가 없는 안심주행, 고도를 못 받은 길)
//   시속 25km 넘게 달리면서 경사 −4% 아래가 4초 넘게 이어지면 → "내리막이에요. 발을 떼고 관성으로 내려가세요"
//   카드는 8초만 보이고, 한 번 알린 뒤에는 평평한 길(−1.5% 위)이 10초 넘게 이어져야 다음 내리막을 알려요 (최소 2분 간격)
import { useRef } from 'react'

const MIN_KMH = 25
const DOWN_PCT = -4
const HOLD_MS = 4000
const SHOW_MS = 8000
const FLAT_PCT = -1.5
const REARM_MS = 10000
const GAP_MS = 120000

export type SlopeAlert = {
  id: string
  distance: string
  target: string
  message: string
  style: 'card'
  voice: string
}

export function useSlopeCoach(gradePct: number | null, speedKmh: number, enabled: boolean): SlopeAlert | null {
  const s = useRef({ downSince: null as number | null, flatSince: null as number | null, armed: true, shownAt: -Infinity, n: 0 }).current
  const now = Date.now()
  if (!enabled || gradePct === null) {
    s.downSince = null
    return null
  }
  if (gradePct <= DOWN_PCT && speedKmh >= MIN_KMH) {
    s.flatSince = null
    s.downSince ??= now
    if (s.armed && now - s.downSince >= HOLD_MS && now - s.shownAt >= GAP_MS) {
      s.armed = false
      s.shownAt = now
      s.n += 1
    }
  } else {
    s.downSince = null
    if (gradePct > FLAT_PCT) {
      s.flatSince ??= now
      if (now - s.flatSince >= REARM_MS) s.armed = true
    }
  }
  if (now - s.shownAt > SHOW_MS) return null
  return {
    id: `sensor-downhill:${s.n}`,
    distance: '지금',
    target: '내리막길',
    message: '발을 떼고 관성으로 내려가세요',
    style: 'card',
    voice: '내리막길이에요. 가속 페달에서 발을 떼고 관성으로 내려가세요.',
  }
}
