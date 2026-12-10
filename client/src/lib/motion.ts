// 휴대폰 동작 센서(가속도 · 자이로)로 재는 두 가지
//   1) 기울기 → 지금 길의 경사(%) : 내리막이면 '발을 떼고 관성으로' 코칭 (hooks/useSlopeCoach)
//   2) 회전   → 급회전 횟수       : 커브 · 교차로를 너무 빠르게 돈 횟수를 주행 기록에 남겨요
//
// 폰이 거치대에 어떤 방향으로 꽂혀 있든 재려고
//   - '위쪽'은 중력 방향으로 알아내고 (센서가 중력을 따로 줘요)
//   - '차 앞쪽'은 차가 출발 · 감속할 때 폰이 느낀 가속 방향과 GPS 속도 변화를 맞춰서 배워요 (주행 초반 1~2분)
//   - 경사 = 차 앞쪽이 위로 얼마나 들렸는지 (앞쪽 축 · 위쪽 축 사이 각도)
//   - 회전 = 자이로가 잰 회전 중 '위쪽 축' 둘레 성분 (차가 좌우로 도는 빠르기)
//   - 급회전 = 옆으로 쏠리는 힘(속도 × 회전 빠르기)이 0.35g(3.5m/s²) 넘게 0.6초 이어질 때
//     자이로가 없거나 권한이 없으면 GPS 진행 방향이 바뀌는 빠르기로 대신 재요
// 폰을 거치대에서 빼거나 돌리면(위쪽이 20도 넘게 바뀜) 차 앞쪽을 처음부터 다시 배워요

export type Vec3 = [number, number, number]
export type MotionStatus = 'off' | 'asking' | 'on' | 'denied' | 'unsupported'

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const len = (a: Vec3) => Math.sqrt(dot(a, a))
const norm = (a: Vec3): Vec3 | null => {
  const l = len(a)
  return l > 1e-6 ? scale(a, 1 / l) : null
}
const lerp = (a: Vec3, b: Vec3, k: number): Vec3 => add(a, scale(sub(b, a), k))
const smoothK = (dtS: number, tauS: number) => 1 - Math.exp(-Math.max(0, dtS) / tauS)
const DEG = Math.PI / 180

const UP_TAU_S = 0.5 // 위쪽 축을 고르게 (흔들림 줄이기)
const MEAN_UP_TAU_S = 300 // 오랫동안의 평균 위쪽 (길은 평균하면 평평하다고 보고 기준으로 써요)
const GRADE_TAU_S = 1.5
const YAW_TAU_S = 0.3
const MOVED_DEG = 20 // 폰이 이만큼 돌면 앞쪽을 다시 배워요
const LEARN_MIN_ACCEL = 0.5 // GPS 속도가 1초에 이만큼(m/s²) 넘게 바뀔 때만 앞쪽을 배워요
const LEARN_MAX_YAW_DPS = 6 // 도는 중에는 옆 가속이 섞여서 안 배워요
const LEARN_MIN_N = 6
const LEARN_CONSISTENCY = 0.5
const SHARP_LAT = 3.5 // 급회전: 옆 가속 m/s² (약 0.35g)
const SHARP_REARM = 2.0
const SHARP_HOLD_MS = 600
const SHARP_MIN_KMH = 15
const GPS_TURN_MIN_KMH = 20

export class MotionTracker {
  /** 위쪽(중력 반대) — 폰 좌표 */
  private up: Vec3 | null = null
  private meanUp: Vec3 | null = null
  private upRef: Vec3 | null = null
  private linSum: Vec3 = [0, 0, 0]
  private linT = 0
  private fwdSum: Vec3 = [0, 0, 0]
  private fwdAbs = 0
  private fwdN = 0
  private prevGps: { kmh: number; t: number } | null = null
  private prevHeading: { deg: number; t: number } | null = null
  private overSince: number | null = null
  private armed = true
  private gpsArmed = true
  private gyroAt = -Infinity
  private lastAt = -Infinity

  /** 회전 빠르기 (도/초, 왼쪽으로 돌면 +) */
  yawDps = 0
  /** 지금 길의 경사(%) — 오르막 +, 내리막 −. 차 앞쪽을 아직 못 배웠으면 null */
  gradePct: number | null = null
  speedMps = 0
  /** 옆으로 쏠리는 힘 (m/s²) */
  latAcc = 0
  /** 이번 주행 급회전 횟수 */
  sharpTurns = 0

  /** 센서 값이 최근(2초 안)에 왔는지 */
  receiving(now: number) {
    return now - this.lastAt < 2000
  }

  /** 폰 센서 한 번 (초당 수십 번) — ag: 중력 포함 가속도, a: 중력 뺀 가속도(없는 폰도 있어요), rot: 자이로(도/초) */
  onMotion(ag: Vec3, a: Vec3 | null, rot: { alpha: number; beta: number; gamma: number } | null, dtS: number, now: number) {
    this.lastAt = now
    const gravity = a ? sub(ag, a) : ag
    this.up = this.up ? lerp(this.up, gravity, smoothK(dtS, UP_TAU_S)) : gravity
    const u = norm(this.up)
    if (!u) return
    this.meanUp = this.meanUp ? lerp(this.meanUp, u, smoothK(dtS, MEAN_UP_TAU_S)) : u

    // 폰이 움직였으면 앞쪽을 다시 배워요
    if (!this.upRef) this.upRef = u
    else if (Math.acos(Math.max(-1, Math.min(1, dot(u, this.upRef)))) > MOVED_DEG * DEG) {
      this.resetForward()
      this.upRef = u
      this.meanUp = u
    }

    // 중력 뺀 가속 (GPS 한 번 사이 평균 → 앞쪽 배우기)
    const lin = a ?? sub(ag, this.up)
    this.linSum = add(this.linSum, scale(lin, dtS))
    this.linT += dtS

    // 회전: 자이로 (alpha: z축, beta: x축, gamma: y축 둘레) 를 위쪽 축으로
    if (rot && Number.isFinite(rot.alpha) && Number.isFinite(rot.beta) && Number.isFinite(rot.gamma)) {
      this.gyroAt = now
      const yaw = rot.beta * u[0] + rot.gamma * u[1] + rot.alpha * u[2]
      this.yawDps += (yaw - this.yawDps) * smoothK(dtS, YAW_TAU_S)
      this.latAcc = this.speedMps * Math.abs(this.yawDps) * DEG
      this.checkSharp(now)
    }

    // 경사
    const f = this.forward()
    if (!f) {
      this.gradePct = null
      return
    }
    const sin = Math.max(-0.4, Math.min(0.4, dot(f, u)))
    const grade = Math.tan(Math.asin(sin)) * 100
    this.gradePct = this.gradePct === null ? grade : this.gradePct + (grade - this.gradePct) * smoothK(dtS, GRADE_TAU_S)
  }

  /** GPS 속도 (1초에 한 번쯤) */
  onGps(kmh: number, t: number) {
    const prev = this.prevGps
    if (prev && t > prev.t) {
      const dtS = (t - prev.t) / 1000
      if (dtS >= 0.5 && dtS <= 3 && this.linT > 0.3) {
        const aGps = (kmh - prev.kmh) / 3.6 / dtS
        const lin = scale(this.linSum, 1 / this.linT)
        if (Math.abs(aGps) >= LEARN_MIN_ACCEL && Math.abs(this.yawDps) < LEARN_MAX_YAW_DPS && kmh > 5) {
          this.fwdSum = add(this.fwdSum, scale(lin, aGps))
          this.fwdAbs += len(lin) * Math.abs(aGps)
          this.fwdN += 1
        }
      }
    }
    this.linSum = [0, 0, 0]
    this.linT = 0
    this.prevGps = { kmh, t }
    this.speedMps = kmh / 3.6
  }

  /** GPS 진행 방향 — 자이로가 없을 때 급회전을 이걸로 재요 */
  onHeading(deg: number | null, kmh: number, t: number) {
    if (deg === null) {
      this.prevHeading = null
      return
    }
    const prev = this.prevHeading
    this.prevHeading = { deg, t }
    if (!prev || t - this.gyroAt < 3000) return // 자이로가 있으면 그쪽이 정확해요
    const dtS = (t - prev.t) / 1000
    if (dtS <= 0.3 || dtS > 2.5 || kmh < GPS_TURN_MIN_KMH) return
    let d = deg - prev.deg
    while (d > 180) d -= 360
    while (d < -180) d += 360
    const lat = (kmh / 3.6) * Math.abs(d / dtS) * DEG
    this.latAcc = lat
    if (lat < SHARP_REARM) this.gpsArmed = true
    else if (lat >= SHARP_LAT && this.gpsArmed) {
      this.gpsArmed = false
      this.sharpTurns += 1
    }
  }

  /** 차 앞쪽 (폰 좌표). 아직 못 배웠으면 null */
  forward(): Vec3 | null {
    if (this.fwdN < LEARN_MIN_N || this.fwdAbs <= 0) return null
    if (len(this.fwdSum) / this.fwdAbs < LEARN_CONSISTENCY) return null // 방향이 들쭉날쭉하면 아직
    const f = norm(this.fwdSum)
    if (!f) return null
    // 오랫동안의 평균 위쪽과 직각이 되게 (길은 평균하면 평평 → 거치 각도 때문에 생기는 치우침을 없애요)
    const m = this.meanUp
    return m ? norm(sub(f, scale(m, dot(f, m)))) : f
  }

  private checkSharp(now: number) {
    if (this.speedMps * 3.6 < SHARP_MIN_KMH || this.latAcc < SHARP_REARM) {
      this.armed = true
      this.overSince = null
      return
    }
    if (this.latAcc < SHARP_LAT) {
      this.overSince = null
      return
    }
    this.overSince ??= now
    if (this.armed && now - this.overSince >= SHARP_HOLD_MS) {
      this.armed = false
      this.sharpTurns += 1
    }
  }

  private resetForward() {
    this.fwdSum = [0, 0, 0]
    this.fwdAbs = 0
    this.fwdN = 0
    this.gradePct = null
  }
}

/* ---------- 권한 (아이폰) ----------
 * 아이폰 사파리는 동작 센서를 쓰려면 '화면을 누른 그 순간'에 권한을 물어야 해요 (안드로이드 · 컴퓨터는 필요 없음)
 * → 주행 시작 버튼을 누를 때 requestMotionAccess() 를 불러 두면, 주행 화면에서 바로 센서를 써요 */
type PermissionFn = () => Promise<'granted' | 'denied' | 'default'>
let access: 'unknown' | 'granted' | 'denied' | 'unsupported' = 'unknown'

function permissionFn(): PermissionFn | null {
  if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) return null
  const fn = (window.DeviceMotionEvent as unknown as { requestPermission?: PermissionFn }).requestPermission
  return typeof fn === 'function' ? fn.bind(window.DeviceMotionEvent) : null
}

export function motionSupported() {
  return typeof window !== 'undefined' && 'DeviceMotionEvent' in window
}

/** 권한을 따로 물어야 하는 기기(아이폰)인지 */
export function motionNeedsPermission() {
  return permissionFn() !== null
}

export function motionAccess() {
  if (!motionSupported()) return 'unsupported'
  if (!motionNeedsPermission()) return 'granted'
  return access
}

/** 버튼 누를 때 불러 주세요 (기다리지 않아도 돼요). 이미 허용했으면 다시 묻지 않아요 */
export async function requestMotionAccess(): Promise<'granted' | 'denied' | 'unsupported'> {
  if (!motionSupported()) return 'unsupported'
  const ask = permissionFn()
  if (!ask) return 'granted'
  if (access === 'granted' || access === 'denied') return access
  try {
    access = (await ask()) === 'granted' ? 'granted' : 'denied'
  } catch {
    return 'denied' // 누르는 순간이 아니어서 거절됐어요 → 'unknown' 그대로 두고 다음에 누를 때 다시
  }
  return access
}
