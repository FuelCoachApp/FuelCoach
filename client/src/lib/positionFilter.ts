// GPS 위치 다듬기 — 받은 좌표를 그대로 쓰면 내 위치가 가만히 있어도 이리저리 흔들려요.
//   1) 튀는 값 버리기: 정확한 위치를 받고 있는데 갑자기 와이파이 · 기지국으로 짐작한 거친 위치(수백 m)가 오면 무시해요
//      (연달아 계속 오면 진짜로 옮겨 간 거라 받아들여요)
//   2) 칼만 필터: 정확도(accuracy)가 좋은 값일수록 더 믿고, 나쁜 값은 조금만 반영해요.
//      움직이는 속도만큼 '이동했을 수 있는 거리'를 열어 둬서, 달릴 때는 거의 그대로 따라가고 멈춰 있을 때는 흔들림이 잦아들어요.
import type { LngLat } from './geo'

const M_PER_DEG_LAT = 110540
const mPerDegLng = (lat: number) => Math.cos((lat * Math.PI) / 180) * 111320

/** 멈춰 있거나 천천히 걸을 때 1초에 움직였을 수 있는 거리 (m/s) */
const MIN_SPEED_MS = 1.5
/** 정확도 숫자가 없거나 너무 작을 때 쓰는 값 (m) — 휴대폰 GPS도 실제로는 이보다 좋지 않아요 */
const MIN_ACCURACY_M = 4
/** 이보다 정확도가 나쁘면 '거친 위치'로 봐요 */
const COARSE_M = 60
/** 거친 위치가 이만큼 연달아 오면 받아들여요 (실내로 들어가 GPS가 끊긴 경우 등) */
const MAX_REJECTS = 4

export type GpsFix = { lng: number; lat: number; accuracy?: number | null; speed?: number | null; t: number }

export function createPositionFilter() {
  let lat = 0
  let lng = 0
  let variance = -1 // 지금 추정 위치의 불확실함 (m²). 음수 = 아직 없음
  let lastT = 0
  let lastAcc = Infinity
  let rejects = 0

  return {
    /** 새 GPS 값을 넣으면 다듬은 위치를 돌려줘요. 튀는 값이라 버렸으면 null */
    push(fix: GpsFix): LngLat | null {
      const acc = Math.max(MIN_ACCURACY_M, fix.accuracy && Number.isFinite(fix.accuracy) ? fix.accuracy : 30)
      if (variance < 0) {
        lat = fix.lat
        lng = fix.lng
        variance = acc * acc
        lastT = fix.t
        lastAcc = acc
        return [lng, lat]
      }
      const dt = Math.max(0, (fix.t - lastT) / 1000)
      const speed = Math.max(MIN_SPEED_MS, fix.speed && fix.speed > 0 ? fix.speed : 0)
      const predicted = variance + dt * speed * speed // 그동안 움직였을 수 있는 만큼 불확실함이 커져요

      // 1) 튀는 값: 정확도가 크게 나빠졌고, 지금 위치에서 '있을 수 있는 거리'보다 훨씬 멀면 버려요
      const dist = Math.hypot((fix.lat - lat) * M_PER_DEG_LAT, (fix.lng - lng) * mPerDegLng(lat))
      const reach = 3 * Math.sqrt(predicted + acc * acc)
      if (acc > COARSE_M && acc > lastAcc * 2.5 && dist > reach && rejects < MAX_REJECTS) {
        rejects++
        return null
      }
      rejects = 0

      // 2) 칼만 필터
      const k = predicted / (predicted + acc * acc)
      lat += k * (fix.lat - lat)
      lng += k * (fix.lng - lng)
      variance = (1 - k) * predicted
      lastT = fix.t
      lastAcc = acc
      return [lng, lat]
    },
    /** 처음부터 다시 (모의 주행 ↔ 실제 주행 등) */
    reset() {
      variance = -1
      rejects = 0
      lastAcc = Infinity
    },
  }
}
