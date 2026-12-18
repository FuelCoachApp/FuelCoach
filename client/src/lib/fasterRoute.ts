// 주행 중 더 빠른 길 (티맵 · 카카오내비처럼)
//   주행 화면이 몇 분마다 지금 자리 · 달리는 방향에서 길을 다시 찾아 보고(DriveScreen), 아래 조건이면 그 길로 바꿔요
//   - 새 길이 지금 길과 다른 길이어야 해요 (같은 길이면 교통이 풀려 시간만 줄어든 것 → 바꿀 필요 없음)
//   - 남은 시간이 FASTER_MIN_SAVE_S(3분)와 남은 시간의 10% 중 큰 것 이상 줄어야 해요 (조금 빠른 걸로 자꾸 바꾸면 헷갈려요)
import { distanceM, projectOnPath, type LngLat } from './geo'

export const FASTER_CHECK_MS = 5 * 60_000 // 이만큼마다 다시 찾아봐요
export const FASTER_MIN_REMAIN_S = 10 * 60 // 남은 시간이 이보다 짧으면 안 찾아요
export const FASTER_MIN_SAVE_S = 3 * 60

/** 새 길(candidate)이 지금 길(current)의 남은 부분과 얼마나 겹치는지 (0~1) — 새 길을 약 150m마다 재서 지금 길 30m 안이면 겹친 것 */
export function overlapRatio(current: LngLat[], currentCum: number[], fromAlongM: number, candidate: LngLat[]) {
  if (candidate.length < 2 || current.length < 2) return 0
  let total = 0
  let same = 0
  let acc = 150
  for (let i = 1; i < candidate.length; i++) {
    acc += distanceM(candidate[i - 1], candidate[i])
    if (acc < 150) continue
    acc = 0
    total++
    const pr = projectOnPath(current, currentCum, candidate[i])
    if (pr && pr.offsetM <= 30 && pr.alongM >= fromAlongM - 50) same++
  }
  return total ? same / total : 1
}

/** 바꿀지: 다른 길이고 충분히 빠르면 줄어드는 시간(초), 아니면 null */
export function fasterBy(
  current: { path: LngLat[]; cum: number[]; fromAlongM: number; remainingS: number },
  candidate: { path: LngLat[]; duration: number },
) {
  const saved = current.remainingS - candidate.duration
  if (saved < Math.max(FASTER_MIN_SAVE_S, current.remainingS * 0.1)) return null
  if (overlapRatio(current.path, current.cum, current.fromAlongM, candidate.path) >= 0.85) return null
  return saved
}
