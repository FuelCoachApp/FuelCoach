// 코칭 알림 규칙: 어떤 지점을, 몇 m 앞에서, 어떤 문장으로 알려 줄지
// 주행 화면(경로 위 지점)과 안심주행 화면(주변 지점)이 같이 써요.
import { formatDistance } from './geo'

export type CoachType = 'CAMERA' | 'BUMP' | 'DROWSY_REST' | 'CURVE' | 'SIGNAL' | 'SCHOOL_ZONE' | string

export type CoachPoint = {
  id: string
  type: CoachType
  x: number
  y: number
  attrs?: { limitKmh?: number; enforcement?: string } & Record<string, unknown>
}

type Rule = {
  /** 알림 시작 거리(m). 빠를수록 더 일찍 알려요 (speedFactor) */
  alertM: number
  speedFactor?: number
  /** 카드 큰 글씨 옆 */
  target: string
  /** 카드 둘째 줄 (민트 굵은 글씨) */
  message: string
  /** '다음 코칭' 배지에 쓰는 짧은 이름 */
  short: string
  /** 과속방지턱은 큰 카드 대신 작은 알림 + 효과음 */
  style: 'card' | 'chip'
}

const RULES: Record<string, Rule> = {
  CAMERA: { alertM: 300, speedFactor: 5, target: '앞 단속카메라', message: '지금 가속 페달에서 발을 떼세요', short: '단속카메라', style: 'card' },
  SCHOOL_ZONE: { alertM: 300, speedFactor: 5, target: '앞 어린이보호구역', message: '미리 발을 떼고 시속 30km로 줄여 주세요', short: '어린이보호구역', style: 'card' },
  CURVE: { alertM: 200, speedFactor: 4, target: '앞 급커브', message: '미리 발을 떼고 속도를 줄여 주세요', short: '급커브', style: 'card' },
  SIGNAL: { alertM: 150, speedFactor: 3, target: '앞 신호등', message: '지금 발을 떼세요', short: '신호등', style: 'card' },
  DROWSY_REST: { alertM: 1000, target: '앞 졸음쉼터', message: '피곤하면 쉬었다 가세요', short: '졸음쉼터', style: 'card' },
  BUMP: { alertM: 100, target: '앞 과속방지턱', message: '', short: '과속방지턱', style: 'chip' },
}
const FALLBACK: Rule = { alertM: 200, target: '앞 코칭 지점', message: '미리 발을 떼세요', short: '코칭 지점', style: 'card' }

export function ruleOf(type: CoachType) {
  return RULES[type] ?? FALLBACK
}

/** 지금 속도에서 몇 m 앞부터 알릴지 (60km/h → 300m, 80km/h → 400m) */
export function alertDistance(type: CoachType, speedKmh: number) {
  const r = ruleOf(type)
  return Math.max(r.alertM, r.speedFactor ? Math.round((speedKmh * r.speedFactor) / 10) * 10 : 0)
}

/** 카드에 보여 줄 글자 */
export function alertText(point: CoachPoint, distM: number) {
  const r = ruleOf(point.type)
  let target = r.target
  if (point.type === 'CAMERA' && point.attrs?.enforcement?.includes('신호')) target = '앞 신호 단속카메라'
  // 제한속도는 카드에 쓰지 않아요: 왼쪽 속도 표지판에 이미 보이고, 숫자 길이에 따라 카드 크기가 바뀌어서요. 소리로만 읽어요
  const limit = point.type === 'CAMERA' ? Number(point.attrs?.limitKmh) || null : null
  const distance = formatDistance(distM)
  return {
    distance,
    target,
    message: r.message,
    style: r.style,
    /** 소리로 읽을 문장 */
    voice: r.style === 'chip' ? '' : `${spokenDistance(distance)} ${target}${limit ? `, 제한속도 ${limit}` : ''}. ${r.message}`,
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
  return `다음 코칭 · ${ruleOf(point.type).short} ${formatDistance(distM)}`
}

export type Upcoming = { point: CoachPoint; distM: number }

/**
 * 앞에 있는 지점들(가까운 순, distM = 남은 거리)에서
 *   active: 지금 알릴 지점 (알림 거리 안에 들어왔고, 아직 지나치지 않음)
 *   next  : 그다음 지점
 */
export function pickAlerts(upcoming: Upcoming[], speedKmh: number) {
  const ahead = upcoming.filter((u) => u.distM > -15).sort((a, b) => a.distM - b.distM)
  const activeIdx = ahead.findIndex((u) => u.distM <= alertDistance(u.point.type, speedKmh))
  const active = activeIdx >= 0 ? ahead[activeIdx] : null
  const next = active ? ahead.slice(activeIdx + 1).find((u) => u.distM > 0) ?? null : ahead.find((u) => u.distM > 0) ?? null
  return { active, next }
}

/** 앞 1km 안의 가장 가까운 단속카메라 (제한속도를 모르면 limit: null) */
export function upcomingCamera(upcoming: Upcoming[]) {
  const cam = upcoming
    .filter((u) => u.point.type === 'CAMERA' && u.distM > -15 && u.distM < 1000)
    .sort((a, b) => a.distM - b.distM)[0]
  if (!cam) return null
  const limit = Number(cam.point.attrs?.limitKmh) || null
  return { limit, distM: cam.distM }
}

/** 앞에 있는 단속카메라 중 1km 안에 있는 것의 제한속도 */
export function upcomingLimit(upcoming: Upcoming[]) {
  const cam = upcoming
    .filter((u) => u.distM > -15 && u.distM < 1000 && u.point.attrs?.limitKmh)
    .sort((a, b) => a.distM - b.distM)[0]
  return cam?.point.attrs?.limitKmh ?? null
}
