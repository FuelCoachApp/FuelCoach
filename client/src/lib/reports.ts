// 리포트 API 부르기 + 화면에 쓰는 글자 만들기
//   GET /api/reports/monthly?month=2026-12  → 레포트 화면 달력·이번 달 합계·주행 목록
//   GET /api/reports/summary                → 지금까지 누적 (나의 정보, 레포트 위쪽 카드)
import { useEffect, useState } from 'react'
import { apiFetch } from './auth'

/** 주행 1건 (서버 /api/trips 와 같은 모양) */
export type TripItem = {
  id: string
  startedAt: string
  endedAt: string | null
  month: string
  originLabel: string
  destLabel: string
  distanceM: number
  durationS: number
  savedL: number
  savedWon: number
  estimatedL: number
  pricePerL: number | null
  /** 이 주행으로 에코 점수(내 점수)가 바뀐 만큼 (−10 ~ +10) */
  ecoDelta?: number | null
  /** 급가속 횟수 (재기 전의 옛 기록은 null) */
  hardAccel?: number | null
  /** 급회전 횟수 — 커브 · 교차로를 너무 빠르게 돈 횟수 (재기 전의 옛 기록은 null) */
  sharpTurn?: number | null
  coachingFollowed: number
  coachingTotal: number
  /** 월별 목록에서만: 며칠인지 (한국 시간) */
  day?: number
}

export type MonthlyReport = {
  month: string // "2026-12"
  prevMonth: string
  nextMonth: string
  hasNext: boolean // false 면 이번 달 → ▶ 버튼 막기
  today: number | null // 이번 달이면 오늘 날짜
  totals: { trips: number; distanceM: number; savedWon: number; savedL: number }
  prevMonthSavedWon: number
  days: Record<string, { savedWon: number; trips: number }>
  trips: TripItem[]
}

export type ReportSummary = {
  totals: {
    trips: number
    distanceM: number
    savedWon: number
    savedL: number
    /** 추정 연비 (계기판 연비가 아니에요: 공인연비 × 실제 도로 보정 + 코칭 절감) */
    avgKmL: number | null
    /** 추정의 기준이 된 공인연비 (주행한 차들, 거리 가중 평균) — 옛 서버면 없어요 */
    officialKmL?: number | null
    /** 실제 도로 보정 (0.85) */
    realWorldFactor?: number
  }
  latestTrip: TripItem | null
  /** 에코 점수 = 내 점수(누적, 0 ~ 100): 처음 50점 → 주행마다 코칭을 잘 지키면 오르고 안 지키면 내려가요 */
  ecoScore?: number
  /** 이번(최근) 주행으로 실제로 바뀐 점수 — 100점 · 0점에 닿으면 latestTrip.ecoDelta 보다 작아요 */
  ecoChange?: number | null
  /** 처음 점수 (50) */
  ecoStart?: number
}

async function getJson<T>(path: string): Promise<T> {
  let res: Response
  try {
    res = await apiFetch(path)
  } catch {
    throw new Error('서버에 연결하지 못했어요. server 폴더에서 npm run dev 를 켜 주세요.')
  }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.message || `불러오지 못했어요. (HTTP ${res.status})`)
  return body as T
}

export const fetchMonthly = (month?: string) =>
  getJson<MonthlyReport>(`/api/reports/monthly${month ? `?month=${encodeURIComponent(month)}` : ''}`)
export const fetchSummary = () => getJson<ReportSummary>('/api/reports/summary')

/** 서버에서 받아오는 동안 loading, 실패하면 error */
function useFetch<T>(load: () => Promise<T>, key: string) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let alive = true
    setLoading(true)
    setError(null)
    load()
      .then((d) => alive && setData(d))
      .catch((e: Error) => alive && setError(e.message))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return { data, error, loading }
}

/** month 를 비우면 이번 달 */
export const useMonthlyReport = (month?: string) => useFetch(() => fetchMonthly(month), month ?? '')
export const useReportSummary = () => useFetch(fetchSummary, 'summary')

/* ---------- 화면 글자 ---------- */
export const won = (n: number) => Math.round(n).toLocaleString('ko-KR')
export const liters = (l: number) => (l >= 10 ? l.toFixed(1) : l.toFixed(2))
export function km(m: number) {
  const k = m / 1000
  return k >= 100 ? `${Math.round(k).toLocaleString('ko-KR')}km` : `${k.toFixed(1)}km`
}
export const minutes = (s: number) => `${Math.max(1, Math.round(s / 60))}분`

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토']
/** "12월 2일 (화)" — 한국 시간 기준 */
export function dateLabel(iso: string) {
  const d = new Date(new Date(iso).getTime() + 9 * 3600 * 1000)
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 (${WEEKDAYS[d.getUTCDay()]})`
}
/** "오전 9:10" — 한국 시간 기준 */
export function timeLabel(iso: string) {
  const d = new Date(new Date(iso).getTime() + 9 * 3600 * 1000)
  const h = d.getUTCHours()
  return `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')}`
}
