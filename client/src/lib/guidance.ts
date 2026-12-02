// 길안내(회전) 계산: 카카오 길찾기 guides 를 경로 위 거리로 바꾸고, 다음 안내를 골라요.
import { formatDistance, projectOnPath, type LngLat } from './geo'
import type { RouteGuide } from '../hooks/useRoute'

export type Turn = 'ic' | 'right' | 'left' | 'straight' | 'uturn' | 'arrive'

export type GuideOnPath = RouteGuide & { alongM: number; turn: Turn }

/** 카카오 안내 문구·종류로 화살표 모양을 정해요 */
export function turnOf(g: Pick<RouteGuide, 'type' | 'guidance' | 'name'>): Turn {
  const text = `${g.guidance ?? ''} ${g.name ?? ''}`
  if (g.type === 101 || /목적지|도착/.test(g.guidance ?? '')) return 'arrive'
  if (g.type === 300 || /톨게이트|요금소|IC|JC|나들목|분기점/.test(text)) return 'ic'
  if (/U턴|유턴/.test(text)) return 'uturn'
  if (/좌/.test(g.guidance ?? '')) return 'left'
  if (/우/.test(g.guidance ?? '')) return 'right'
  return 'straight'
}

/** 안내 지점마다 '출발지에서 몇 m' 인지 붙여요 (출발 안내는 빼요) */
export function guidesOnPath(guides: RouteGuide[], path: LngLat[], cum: number[]): GuideOnPath[] {
  return guides
    .filter((g) => g.type !== 100 && !/출발/.test(g.guidance ?? ''))
    .map((g) => ({ ...g, alongM: projectOnPath(path, cum, [g.x, g.y])?.alongM ?? 0, turn: turnOf(g) }))
    .sort((a, b) => a.alongM - b.alongM)
}

/** 지금 위치(경로 위 거리) 다음의 안내 2개 */
export function nextGuides(guides: GuideOnPath[], myAlongM: number) {
  const i = guides.findIndex((g) => g.alongM > myAlongM + 3)
  if (i < 0) return { next: null, after: null }
  return { next: guides[i], after: guides[i + 1] ?? null }
}

/** 카드 큰 제목: 도로·지명 이름이 있으면 그것, 없으면 안내 문구 */
export function guideTitle(g: GuideOnPath) {
  if (g.turn === 'arrive') return '목적지'
  return g.name?.trim() || g.guidance?.trim() || '직진'
}

/** '다음' 칸: 우회전 1.2km */
export function guideShort(g: GuideOnPath, fromAlongM: number) {
  const word: Record<Turn, string> = { ic: g.guidance || '진입', right: '우회전', left: '좌회전', straight: '직진', uturn: 'U턴', arrive: '도착' }
  return `${word[g.turn]} ${formatDistance(g.alongM - fromAlongM)}`
}

/** 소리로 읽을 문장 */
export function guideVoice(g: GuideOnPath, distM: number) {
  if (g.turn === 'arrive') return distM < 80 ? '목적지에 거의 도착했어요' : `${Math.round(distM / 10) * 10}미터 앞 목적지예요`
  const what = g.guidance?.trim() || guideShort(g, g.alongM).split(' ')[0]
  return distM < 80 ? `잠시 후 ${what}` : `${Math.round(distM / 10) * 10}미터 앞 ${what}`
}
