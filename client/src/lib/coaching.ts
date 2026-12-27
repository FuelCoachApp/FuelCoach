// 코칭 알림 규칙: 어떤 지점을, 몇 m 앞에서, 어떤 문장으로 알려 줄지
// 주행 화면(경로 위 지점)과 안심주행 화면(주변 지점)이 같이 써요.
import { type LngLat, angleDiff, bearingDeg, distanceM, formatDistance, pointAlong } from './geo'

// 서버 지점(공공데이터): CAMERA BUMP DROWSY_REST CURVE SIGNAL SCHOOL_ZONE
//   CURVE 는 서버가 경로 모양으로도 찾아요 (attrs.targetKmh = 그 커브를 편하게 도는 속도, attrs.label = '앞 왼쪽 급커브')
// 서버가 경로 고도로 찾은 지점: DOWNHILL(내리막이 시작되는 고개 마루) UPHILL(오르막이 시작되는 곳)
// 서버가 교통 정보로 찾은 지점: CRUISE(막힘 없는 길이 2km 넘게 이어지는 곳 — '일정한 속도로 가세요')
// 경로에서 만든 지점(주행 화면): TURN(좌 · 우회전, n시 방향) UTURN ROTARY(회전교차로) RAMP(고속도로 출구) TOLL ARRIVE CONGESTION(서행 · 정체 시작)
//   LIMIT(제한속도가 낮아지는 곳 — 차로 타일의 표준노드링크 제한속도, lib/limitDrops.ts)
export type CoachType =
  | 'CAMERA' | 'BUMP' | 'DROWSY_REST' | 'CURVE' | 'SIGNAL' | 'SCHOOL_ZONE'
  | 'TURN' | 'UTURN' | 'ROTARY' | 'RAMP' | 'TOLL' | 'ARRIVE' | 'CONGESTION'
  | 'DOWNHILL' | 'UPHILL' | 'CRUISE'
  | string

export type CoachPoint = {
  id: string
  type: CoachType
  x: number
  y: number
  attrs?: {
    limitKmh?: number
    enforcement?: string
    /** 단속카메라가 선 도로 이름 (공공데이터 '도로노선명') */
    road?: string
    /** 이 방향(도, 북=0)으로 달리는 차만 찍는 카메라 (직접 추가한 카메라) */
    heading?: number
    /** heading 과 이만큼(도) 넘게 다르게 달리면 내 방향 카메라가 아니에요 (직접 추가 60 · 지명으로 계산한 방향 90) */
    headingTol?: number
    /** 구간단속 시점: 짝인 종점 카메라 id (전국 데이터에서 같은 길 · 구간 길이로 찾은 것) */
    sectionEnd?: string
    /** 경로에서 만든 지점: 카드 큰 글씨 옆 ('앞 우회전') */
    label?: string
    /** 이 지점에서 맞출 속도 (서행 · 정체 구간은 그 구간 속도, 급커브는 편하게 도는 속도) */
    targetKmh?: number
    /** 오르막 · 내리막 평균 경사(%) — 내리막은 음수 */
    gradePct?: number
    /** 이 지점까지 다가가는 길(앞 250m)의 경사(%) — 오르막이면 발을 떼도 빨리 느려져서 코칭을 늦게 시작해요 */
    approachGradePct?: number
    /** 막힘 없는 길(CRUISE) · 경사 구간 길이(m) */
    lengthM?: number
  } & Record<string, unknown>
}

type Rule = {
  /** 고정 알림 거리(m) — 감속 지점이 아닌 것(졸음쉼터)과 작은 알림(방지턱)만. 나머지는 coachStartM 으로 계산해요 */
  alertM?: number
  /** 몇 초 앞에서 알릴지 — 맞출 속도가 없는 곳(오르막 · 내리막: 시작되기 몇 초 전에 페달 조절) */
  leadS?: number
  /** leadS 알림을 아무리 느려도 이만큼 앞에서는 (기본 80m) */
  leadMinM?: number
  /** 이보다 느리면 알리지 않아요 (기본 시속 20km) */
  minKmh?: number
  /** 카드 큰 글씨 옆 */
  target: string
  /** 카드 둘째 줄 (민트 굵은 글씨) */
  message: string
  /** '다음 코칭' 배지에 쓰는 짧은 이름 */
  short: string
  /** 과속방지턱은 큰 카드 대신 작은 알림 + 효과음 */
  style: 'card' | 'chip'
  /** 길안내 음성이 이미 그 지점을 말해 줘서, 코칭 음성은 '지금 발을 떼세요'만 읽어요 (회전 · 출구 …) */
  shortVoice?: boolean
}

const LIFT = '지금 가속 페달에서 발을 떼세요'
const RULES: Record<string, Rule> = {
  CAMERA: { target: '앞 단속카메라', message: LIFT, short: '단속카메라', style: 'card' },
  SCHOOL_ZONE: { target: '앞 어린이보호구역', message: LIFT, short: '어린이보호구역', style: 'card' },
  CURVE: { target: '앞 급커브', message: LIFT, short: '급커브', style: 'card' },
  // 내리막길: 고개 마루에 닿을 때 발을 떼면 내리막에서 연료를 안 쓰고(연료 차단) 관성으로 내려가요
  //   예전엔 8초 앞(아직 오르막)에서 '발을 떼세요'가 나와서 오르막에서 발을 떼라는 것처럼 들렸어요 → 마루 바로 앞(약 2초)에서
  DOWNHILL: { leadS: 2, leadMinM: 25, target: '앞 내리막길', message: '발을 떼고 관성으로 내려가세요', short: '내리막길', style: 'card' },
  SIGNAL: { target: '앞 신호등', message: LIFT, short: '신호등', style: 'card' },
  TURN: { target: '앞 회전', message: LIFT, short: '회전', style: 'card', shortVoice: true },
  UTURN: { target: '앞 유턴', message: LIFT, short: '유턴', style: 'card', shortVoice: true },
  ROTARY: { target: '앞 회전교차로', message: LIFT, short: '회전교차로', style: 'card', shortVoice: true },
  RAMP: { target: '앞 출구', message: LIFT, short: '출구', style: 'card', shortVoice: true },
  TOLL: { target: '앞 톨게이트', message: LIFT, short: '톨게이트', style: 'card', shortVoice: true },
  ARRIVE: { target: '앞 목적지', message: LIFT, short: '목적지', style: 'card', shortVoice: true },
  CONGESTION: { target: '앞 정체 구간', message: LIFT, short: '정체', style: 'card' },
  // 제한속도가 낮아지는 곳 (lib/limitDrops.ts — 차로 타일의 도로 제한속도): 미리 발을 떼면 브레이크 없이 새 제한속도에 맞춰져요
  LIMIT: { target: '앞 제한속도 변경', message: LIFT, short: '제한속도', style: 'card' },
  // 막힘 없는 길: 속도를 올렸다 내렸다 하지 않고 일정하게 가는 게 연비에 가장 좋아요 (크루즈 컨트롤이 있으면 켜기 좋은 곳)
  CRUISE: { alertM: 150, minKmh: 40, target: '막힘 없는 길', message: '지금 속도를 일정하게 유지하세요', short: '정속 주행', style: 'card' },
  DROWSY_REST: { alertM: 1000, target: '앞 졸음쉼터', message: '피곤하면 쉬었다 가세요', short: '졸음쉼터', style: 'card' },
  BUMP: { alertM: 100, target: '앞 과속방지턱', message: '', short: '과속방지턱', style: 'chip' },
}
const FALLBACK: Rule = { target: '앞 코칭 지점', message: LIFT, short: '코칭 지점', style: 'card' }

export function ruleOf(type: CoachType) {
  return RULES[type] ?? FALLBACK
}

/* ---------- 코칭 시작 거리: 지금 발을 떼면 그 지점에서 목표 속도가 되는 곳 ----------
 * 브레이크 없이 가속 페달에서 발만 뗐을 때 차가 느려지는 힘(감속도, m/s²) = C0 + C2·v²
 *   C0: 구름저항 + 엔진 브레이크(연료 차단) — 보통 승용차 약 0.45
 *   C2·v²: 공기저항 — 빠를수록 커져요 (시속 90km에서 약 0.38)
 * v0 에서 vt 까지 줄어드는 거리 = ln((C0 + C2·v0²) / (C0 + C2·vt²)) / (2·C2)
 *   예) 시속 60 → 30km: 약 190m / 80 → 30km: 약 350m / 100 → 30km: 약 520m
 * 여기에 알림을 듣고 발을 떼기까지 걸리는 시간(COACH_REACT_S)만큼 달릴 거리를 더해서 알려요 */
const COAST_C0 = 0.45
const COAST_C2 = 0.0006
export const COACH_TARGET_KMH = 30
export const COACH_REACT_S = 2
/** 오르막 · 내리막(leadS) 알림: 이보다 느리면 안 알려요 · 아무리 느려도 이만큼 앞에서는 알려요 */
const LEAD_MIN_KMH = 20
const LEAD_MIN_M = 80

/** 내리막에서는 발만 떼서는 잘 안 느려져서 거리가 아주 길어져요 → 이 거리보다 앞에서는 알리지 않아요 */
const COAST_MAX_M = 700
const GRAVITY = 9.81

/**
 * 발을 떼고 fromKmh → toKmh 까지 줄어드는 거리(m). 이미 느리면 0
 * @param gradePct 그 길의 경사(%) — 오르막(+)이면 중력이 더 세게 잡아당겨 빨리 느려지고, 내리막(−)이면 늦게 느려져요
 *   예) 시속 80 → 30km: 평지 약 350m / 오르막 5% 약 190m / 내리막 3% 약 700m(최대)
 */
export function coastDistanceM(fromKmh: number, toKmh: number, gradePct = 0) {
  const v0 = fromKmh / 3.6
  const vt = Math.max(0, toKmh) / 3.6
  if (v0 <= vt) return 0
  // 감속도 = C0 + g·경사 + C2·v² (경사가 커서 거의 안 느려지면 0.08 로 막고 최대 거리로)
  const c0 = Math.max(0.08 - COAST_C2 * vt * vt, COAST_C0 + GRAVITY * (gradePct / 100))
  const d = Math.log((c0 + COAST_C2 * v0 * v0) / (c0 + COAST_C2 * vt * vt)) / (2 * COAST_C2)
  return Math.min(COAST_MAX_M, d)
}

/** 이 지점에서 맞출 속도: 단속카메라는 제한속도, 서행 · 정체는 그 구간 속도, 나머지(회전 · 회전교차로 · 출구 …)는 시속 30km */
export function coachTargetKmh(point: CoachPoint) {
  if (point.type === 'CAMERA') return Number(point.attrs?.limitKmh) || COACH_TARGET_KMH
  const t = Number(point.attrs?.targetKmh)
  return t > 0 ? t : COACH_TARGET_KMH
}

/** 지금 속도에서 몇 m 앞부터 코칭할지. 이미 목표 속도 이하면 0 (코칭할 필요 없어요) */
export function alertDistance(point: CoachPoint, speedKmh: number) {
  if (point.type === 'UPHILL') return 0
  const r = ruleOf(point.type)
  if (r.minKmh !== undefined && speedKmh < r.minKmh) return 0
  if (r.alertM !== undefined) return r.alertM
  if (r.leadS !== undefined) return speedKmh < LEAD_MIN_KMH ? 0 : Math.max(r.leadMinM ?? LEAD_MIN_M, Math.round((speedKmh / 3.6) * r.leadS))
  const target = coachTargetKmh(point)
  if (speedKmh <= target + 2) return 0
  const grade = Number(point.attrs?.approachGradePct) || 0
  return Math.round(coastDistanceM(speedKmh, target, grade) + (speedKmh / 3.6) * COACH_REACT_S)
}

/** 카드에 보여 줄 글자 */
export function alertText(point: CoachPoint, distM: number) {
  const r = ruleOf(point.type)
  let target = point.attrs?.label ?? r.target
  if (point.type === 'CAMERA' && point.attrs?.enforcement?.includes('신호')) target = '앞 신호 단속카메라'
  // 제한속도는 카드에 쓰지 않아요: 왼쪽 속도 표지판에 이미 보이고, 숫자 길이에 따라 카드 크기가 바뀌어서요. 소리로만 읽어요
  const limit = point.type === 'CAMERA' ? Number(point.attrs?.limitKmh) || null : null
  const distance = formatDistance(distM)
  // 막힘 없는 길: 큰 글씨는 그 길의 길이 — '3.2km 막힘 없는 길 · 지금 속도를 일정하게 유지하세요'
  if (point.type === 'CRUISE') {
    const len = formatDistance(Number(point.attrs?.lengthM) || 0)
    return { distance: len, target, message: r.message, style: r.style, badge: '정속 주행 코칭', voice: `앞으로 ${spokenDistance(len)} 막힘 없는 길입니다. ${r.message}.` }
  }
  // 내리막길: 마루 바로 앞이라 거리 대신 '곧'
  if (point.type === 'DOWNHILL') {
    return { distance, target, message: r.message, style: r.style, voice: `곧 내리막길입니다. 가속 페달에서 ${r.message}.` }
  }
  // 제한속도가 낮아지는 곳: '300미터 앞부터 제한속도 50킬로미터입니다. 지금 가속 페달에서 발을 떼세요'
  if (point.type === 'LIMIT') {
    const to = Number(point.attrs?.toKmh) || null
    const voice = to ? `${spokenDistance(distance)} 앞부터 제한속도 ${to}킬로미터입니다. ${r.message}` : `${spokenDistance(distance)} ${target}. ${r.message}`
    return { distance, target, message: r.message, style: r.style, voice }
  }
  // 졸음쉼터: '1킬로미터 앞 ○○졸음쉼터입니다.' (이름을 모르면 '졸음쉼터')
  if (point.type === 'DROWSY_REST') {
    const n = String(point.attrs?.name ?? '').trim()
    const name = n ? (n.includes('졸음쉼터') ? n : `${n}졸음쉼터`) : '졸음쉼터'
    return { distance, target, message: r.message, style: r.style, voice: `${spokenDistance(distance.replace(".0km", "km"))} 앞 ${name}입니다.` }
  }
  return {
    distance,
    target,
    message: r.message,
    style: r.style,
    /** 소리로 읽을 문장 */
    voice: r.style === 'chip' ? '' : r.shortVoice ? `${r.message}.` : `${spokenDistance(distance)} ${target}${limit ? `, 제한속도 ${limit}` : ''}. ${r.message}`,
  }
}

/* ---------- 단속카메라 위치 음성 (길안내 음성으로) ----------
   코칭 카드와 따로, 내비처럼 카메라 위치와 제한속도를 먼저 알려요.
   예) "300미터 앞, 과속 단속 카메라가 있습니다. 제한속도 50킬로미터입니다." */
export function cameraKind(point: CoachPoint) {
  const e = point.attrs?.enforcement ?? ''
  if (e.includes('구간')) return '구간 단속 카메라'
  if (e.includes('신호')) return '신호 단속 카메라'
  return '과속 단속 카메라'
}

/** 몇 m 앞에서 알릴지: 빠를수록 일찍 (시속 80km 이상이면 600m, 아니면 350m 앞) */
export function cameraAnnounceM(speedKmh: number) {
  return speedKmh >= 80 ? 600 : 350
}

/** 소리로 읽을 문장 (거리는 100m 단위로 내려서: 340m → '300미터') */
export function cameraVoice(point: CoachPoint, distM: number) {
  const limit = Number(point.attrs?.limitKmh) || null
  const where = distM < 100 ? '잠시 후' : `${spokenDistance(formatDistance(Math.floor(distM / 100) * 100))} 앞,`
  return `${where} ${cameraKind(point)}가 있습니다.${limit ? ` 제한속도 ${limit}킬로미터입니다.` : ''}`
}

/** '300m' → '300미터', '1.2km' → '1.2킬로미터' */
export function spokenDistance(text: string) {
  return text.endsWith('km') ? text.replace('km', '킬로미터') : text.replace('m', '미터')
}

export function nextHint(point: CoachPoint, distM: number) {
  const short = point.attrs?.label?.replace(/^앞\s*/, '') ?? ruleOf(point.type).short
  return `다음 · ${short} ${formatDistance(distM)}`
}

export type Upcoming = { point: CoachPoint; distM: number }

/**
 * 앞에 있는 지점들(가까운 순, distM = 남은 거리)에서
 *   active: 지금 알릴 지점 (알림 거리 안에 들어왔고, 아직 지나치지 않음)
 *   next  : 그다음 지점
 */
export function pickAlerts(upcoming: Upcoming[], speedKmh: number, latched?: Map<string, number>) {
  const ahead = upcoming.filter((u) => u.distM > -15).sort((a, b) => a.distM - b.distM)
  // 한 번 코칭을 시작한 지점은 지나칠 때까지 계속 (발을 떼서 느려지면 필요한 거리도 줄어서, 안 그러면 카드가 꺼졌다 켜져요)
  //   latched: 지점 id → 코칭을 시작한 거리(m). 그보다 50m 넘게 멀어지면(모의 주행을 처음부터 다시 · 경로가 바뀌어 뒤로 감)
  //   붙잡아 둔 걸 풀어요 — 예전엔 풀지 않아서 '2.3km 앞 오르막'처럼 아주 먼 지점 코칭이 떴어요
  //   이미 목표 속도보다 느리면(알림 거리 0) 새로 시작하지 않아요 — 멈춰 있을 때 바로 옆 지점에 '0m 앞 … 발을 떼세요'가 뜨던 것
  if (latched) {
    const now = new Map(upcoming.map((u) => [u.point.id, u.distM]))
    for (const [id, startM] of latched) {
      const d = now.get(id)
      if (d === undefined || d < -15 || d > startM + 50) latched.delete(id)
    }
  }
  const activeIdx = ahead.findIndex((u) => {
    if (latched?.has(u.point.id)) return true
    const at = alertDistance(u.point, speedKmh)
    return at > 0 && u.distM <= at
  })
  const active = activeIdx >= 0 ? ahead[activeIdx] : null
  if (active && latched && !latched.has(active.point.id)) latched.set(active.point.id, active.distM)
  const next = active ? ahead.slice(activeIdx + 1).find((u) => u.distM > 0) ?? null : ahead.find((u) => u.distM > 0) ?? null
  return { active, next }
}

/** 앞 1km 안의 가장 가까운 단속카메라 (제한속도를 모르면 limit: null) */
/** 단속카메라 빨간 깜빡임 · 카메라 표지판을 보여 주는 거리 (카메라 이만큼 앞부터 지나칠 때까지) */
export const CAMERA_ALERT_M = 600

/** 앞 단속카메라 표지판 (제한속도 · 남은 거리) — 빨간 깜빡임과 같은 거리(600m)부터 */
export function upcomingCamera(upcoming: Upcoming[]) {
  const cam = upcoming
    .filter((u) => u.point.type === 'CAMERA' && u.distM > -15 && u.distM <= CAMERA_ALERT_M)
    .sort((a, b) => a.distM - b.distM)[0]
  if (!cam) return null
  const limit = Number(cam.point.attrs?.limitKmh) || null
  return { limit, distM: cam.distM, point: cam.point }
}

/** 앞에 있는 단속카메라 중 1km 안에 있는 것의 제한속도 */
export function upcomingLimit(upcoming: Upcoming[]) {
  const cam = upcoming
    .filter((u) => u.distM > -15 && u.distM < 1000 && u.point.attrs?.limitKmh)
    .sort((a, b) => a.distM - b.distM)[0]
  return cam?.point.attrs?.limitKmh ?? null
}

/**
 * 단속카메라가 내 경로를 달리는 차를 찍는 카메라인지 (주행에 맞춰서 안 맞는 카메라는 빼요)
 *   1) 경로선에서 25m 넘게 떨어져 있으면 옆길 · 반대편 길 카메라
 *   2) 도는 교차로(50m 안) 근처인데, 카메라가 교차로에서 '들어오던 방향 그대로 직진한 쪽'에 있고
 *      내가 빠져나가는 쪽이 아니면 → 직진 차를 찍는 카메라 (좌회전 · 우회전하면 안 지나가요)
 */
export function cameraOnRoute(
  cam: LngLat,
  proj: { alongM: number; offsetM: number } | null,
  turns: { alongM: number }[],
  path: LngLat[],
  cum: number[],
  maxOffsetM = 25,
) {
  if (!proj) return false
  if (proj.offsetM > maxOffsetM) return false
  for (const g of turns) {
    if (Math.abs(proj.alongM - g.alongM) > 50) continue
    const J = pointAlong(path, cum, g.alongM).point
    const d = distanceM(J, cam)
    if (d < 8) continue // 교차로 한가운데 — 어느 쪽인지 몰라서 그대로
    const hIn = pointAlong(path, cum, Math.max(0, g.alongM - 30)).heading
    const hOut = pointAlong(path, cum, g.alongM + 30).heading
    const b = bearingDeg(J, cam)
    if (angleDiff(b, hIn) < 35 && angleDiff(b, hOut) > 35) return false
  }
  return true
}

/* ---------- 코칭 지점 앞길의 경사 ----------
 * 서버가 준 경로 고도(route.elevation: 경로 위 거리 s · 높이 e)로 지점 앞 lenM 동안 경사(%)를 재요 */
export function approachGradePct(elev: { s: number[]; e: number[] } | null | undefined, alongM: number, lenM = 250) {
  if (!elev || elev.s.length < 2) return undefined
  const at = (m: number) => {
    const { s, e } = elev
    if (m <= s[0]) return e[0]
    if (m >= s[s.length - 1]) return e[e.length - 1]
    let i = 1
    while (s[i] < m) i += 1
    const t = (m - s[i - 1]) / Math.max(1, s[i] - s[i - 1])
    return e[i - 1] + (e[i] - e[i - 1]) * t
  }
  const from = Math.max(0, alongM - lenM)
  if (alongM - from < 50) return undefined
  return Math.round(((at(alongM) - at(from)) / (alongM - from)) * 1000) / 10
}

