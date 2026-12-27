// 제한속도가 낮아지는 곳 (코칭 종류 LIMIT)
//   경로 앞 도로의 제한속도를 차로 타일(국토교통부 표준노드링크 MAX_SPD · 오픈스트리트맵 maxspeed)에서 읽어
//   '80 → 60'처럼 내려가는 곳을 코칭 지점으로 만들어요. 서버 · DB 없이 앱에서 해요 (차로 타일은 이미 받아 쓰고 있어서)
//   → 미리 발을 떼면 브레이크 없이 새 제한속도에 맞춰져요 (계획서 '제한속도 변경 지점' 감속 코칭)
//
// 데이터가 흔들리는 곳(교차로 안 · 짧은 연결로 · 옆길을 잘못 집은 점)에서 가짜 변경이 생기지 않게
//   - 25m 간격으로 읽고, 75m 보다 짧게 나온 값은 버려요
//   - 낮아지기 전 값이 100m 넘게, 낮아진 값이 150m 넘게 이어질 때만 '바뀌었다'고 봐요
//   - 10km/h 넘게 낮아질 때만 (100 → 90 같은 작은 변화 · 오르는 곳은 안 알려요)
import { type LngLat, pointAlong } from './geo'
import type { CoachPoint } from './coaching'

export const LIMIT_STEP_M = 25
const MIN_RUN_M = 75
const MIN_BEFORE_M = 100
const MIN_AFTER_M = 150
const MIN_DROP_KMH = 10
const MAX_GAP_M = 75 // 이만큼 짧게 모르는 점(null)이 끼어도 같은 값이면 이어진 걸로

export type LimitSample = { alongM: number; limit: number | null }
/** 그 자리 · 그 방향 도로의 제한속도 (모르면 null) */
export type LimitLookup = (pos: LngLat, heading: number) => number | null | undefined
export type LimitDrop = { alongM: number; fromKmh: number; toKmh: number }

/** 경로 위 fromM ~ toM 을 25m 간격(경로 처음부터 25m 단위로 맞춰서 — 다시 읽어도 같은 자리)으로 읽어요 */
export function limitProfile(path: LngLat[], cum: number[], fromM: number, toM: number, lookup: LimitLookup): LimitSample[] {
  const total = cum[cum.length - 1] ?? 0
  const out: LimitSample[] = []
  const end = Math.min(total, toM)
  for (let s = Math.ceil(Math.max(0, fromM) / LIMIT_STEP_M) * LIMIT_STEP_M; s <= end; s += LIMIT_STEP_M) {
    const { point, heading } = pointAlong(path, cum, s)
    const v = lookup(point, heading)
    out.push({ alongM: s, limit: typeof v === 'number' && v >= 20 && v <= 130 ? v : null })
  }
  return out
}

type Run = { v: number; a: number; b: number }
const runLen = (r: Run) => r.b - r.a + LIMIT_STEP_M

/** 같은 값이 이어지는 구간들 (짧게 끼인 null 은 건너뛰어요) */
export function limitRuns(samples: LimitSample[]): Run[] {
  const runs: Run[] = []
  for (const s of samples) {
    if (s.limit === null) continue
    const last = runs[runs.length - 1]
    if (last && last.v === s.limit && s.alongM - last.b <= MAX_GAP_M + LIMIT_STEP_M) last.b = s.alongM
    else runs.push({ v: s.limit, a: s.alongM, b: s.alongM })
  }
  return runs
}

/** 짧게 튄 값은 버리고, 버린 뒤 이웃이 같은 값이면 하나로 (첫 구간은 지금 달리는 길이라 짧아도 둬요) */
export function cleanRuns(runs: Run[]): Run[] {
  const kept = runs.filter((r, i) => i === 0 || runLen(r) >= MIN_RUN_M)
  const out: Run[] = []
  for (const r of kept) {
    const last = out[out.length - 1]
    if (last && last.v === r.v && r.a - last.b <= MIN_RUN_M * 2 + LIMIT_STEP_M) last.b = r.b
    else out.push({ ...r })
  }
  return out
}

/** 제한속도가 낮아지는 곳들 (경로 위 거리 · 전 · 후 제한속도) */
export function findLimitDrops(samples: LimitSample[]): LimitDrop[] {
  const runs = cleanRuns(limitRuns(samples))
  const out: LimitDrop[] = []
  for (let i = 1; i < runs.length; i++) {
    const before = runs[i - 1]
    const after = runs[i]
    if (before.v - after.v < MIN_DROP_KMH) continue
    if (runLen(before) < MIN_BEFORE_M || runLen(after) < MIN_AFTER_M) continue
    // 가짜 변경 — 본선 옆 출구 · 휴게소 연결로 · 나란한 옆길을 잘못 집은 것 (시험: 고속도로 100 → 40 · 110 → 50 · 시내 70 → 60)
    //   - 낮아졌다가 600m 안에 다시 원래 값 이상으로 올라오는 곳 (어린이보호구역처럼 짧은 구간은 그 코칭이 따로 맡아요)
    //   - 90 이상 길에서 30km/h 넘게 한 번에 떨어지는 곳은 낮은 값이 500m 넘게 이어질 때만 (자동차전용도로가 끝나는 곳)
    const back = runs[i + 1]
    if (back && back.v >= before.v && back.a - after.a < 600) continue
    if (before.v >= 90 && before.v - after.v > 30 && runLen(after) < 500) continue
    // 바뀐 자리: 마지막 옛 값 점과 첫 새 값 점 사이 (보통 교차로 · 링크 경계)
    out.push({ alongM: Math.round((before.b + after.a) / 2), fromKmh: before.v, toKmh: after.v })
  }
  return out
}

/** 이미 다른 코칭이 감속을 맡는 곳이면 제한속도 변경은 따로 알리지 않아요 */
export function coveredByOthers(drop: LimitDrop, others: (CoachPoint & { alongM: number })[]) {
  return others.some((p) => {
    const d = p.alongM - drop.alongM // + 면 변경 지점 뒤
    switch (p.type) {
      // 단속카메라 · 어린이보호구역이 바뀐 제한속도 바로 뒤에 있으면 그 코칭이 같은 속도로 안내해요
      case 'CAMERA':
        return d > -100 && d < 300 && (Number(p.attrs?.limitKmh) || 999) <= drop.toKmh + 5
      case 'SCHOOL_ZONE':
        return d > -100 && d < 250
      // 출구 · 톨게이트로 빠져나가며 낮아지는 곳 (연결로 제한속도)
      case 'RAMP':
      case 'TOLL':
        return d > -500 && d < 150
      // 교차로에서 돌아 느린 길로 들어가는 곳 — 회전 코칭이 이미 속도를 줄여요
      case 'TURN':
      case 'UTURN':
      case 'ROTARY':
        return d > -150 && d < 150
      case 'ARRIVE':
        return d > -50 && d < 300
      case 'CONGESTION':
        return Math.abs(d) < 150
      default:
        return false
    }
  })
}

/** 코칭 지점으로 (경로 처음에서 100m · 목적지 앞 150m 안은 빼요) */
export function limitDropPoints(
  path: LngLat[],
  cum: number[],
  drops: LimitDrop[],
  others: (CoachPoint & { alongM: number })[],
): (CoachPoint & { alongM: number })[] {
  const total = cum[cum.length - 1] ?? 0
  return drops
    .filter((d) => d.alongM > 100 && d.alongM < total - 150 && !coveredByOthers(d, others))
    .map((d) => {
      const [x, y] = pointAlong(path, cum, d.alongM).point
      return {
        id: `limit:${d.alongM}:${d.toKmh}`,
        type: 'LIMIT',
        x,
        y,
        alongM: d.alongM,
        attrs: { label: `앞 제한속도 ${d.toKmh}`, targetKmh: d.toKmh, fromKmh: d.fromKmh, toKmh: d.toKmh },
      }
    })
}
