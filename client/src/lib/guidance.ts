// 길안내 계산: 카카오 길찾기 guides 를 경로 위 거리로 바꾸고, 다음 안내 · 카드 글자 · 음성 문장을 만들어요.
//
// 카카오 안내 종류(type) — developers.kakaomobility.com 공통 코드
//   0 직진 · 1 좌회전 · 2 우회전 · 3 U턴 · 5 왼쪽 방향 · 6 오른쪽 방향
//   7~9 고속도로 출구(왼쪽·오른쪽) · 10~12 고속도로 입구(왼쪽·오른쪽)
//   14 고가도로 진입 · 15 지하차도 진입 · 16 고가도로 옆길 · 17 지하차도 옆길
//   18~29 1~12시 방향 · 30~41 로터리 1~12시 방향 · 70~81 회전교차로 1~12시 방향
//   42~44 도시고속도로 출구 · 45~49 도시고속도로 입구 · 61·62 페리 항로 진입·진출
//   82 오른쪽 직진 · 83 왼쪽 직진 · 84 요금소 진입 · 85 원톨링 구간 · 86 분기 후 합류
//   100 출발지 · 101 목적지 · 1000 경유지 · 300 톨게이트 · 301 휴게소
import { formatDistance, projectOnPath, type LngLat } from './geo'
import type { RouteGuide, RouteResult } from '../hooks/useRoute'

/** 길안내 카드 아이콘 모양 */
export type Turn =
  | 'ic' | 'right' | 'left' | 'straight' | 'uturn' | 'arrive'
  | 'bear-left' | 'bear-right' | 'rotary' | 'toll' | 'rest' | 'waypoint'

/** 안내를 어떤 무리로 읽을지 (고속도로 쪽은 1km 앞부터 알려줘요) */
type Group = 'turn' | 'highway' | 'facility' | 'road' | 'end'

type Kind = { turn: Turn; word: string; group: Group; clock?: number }

const side = (t: number, left: number, right: number) => (t === left ? '왼쪽 ' : t === right ? '오른쪽 ' : '')
/** 시계 방향(1~12시) → 화살표 모양 */
function clockTurn(h: number): Turn {
  if (h === 12) return 'straight'
  if (h === 6) return 'uturn'
  if (h <= 2) return 'bear-right'
  if (h <= 5) return 'right'
  if (h >= 10) return 'bear-left'
  return 'left'
}

/** 카카오 안내 종류 → 카드 아이콘 · 읽을 말 */
export function kindOf(g: Pick<RouteGuide, 'type' | 'guidance' | 'name'>): Kind {
  const t = g.type
  if (t === 101) return { turn: 'arrive', word: '목적지', group: 'end' }
  if (t === 1000) return { turn: 'waypoint', word: '경유지', group: 'end' }
  if (t === 300) return { turn: 'toll', word: '톨게이트', group: 'facility' }
  if (t === 84) return { turn: 'toll', word: '요금소', group: 'facility' }
  if (t === 85) return { turn: 'toll', word: '원톨링 구간', group: 'facility' }
  if (t === 301) return { turn: 'rest', word: '휴게소', group: 'facility' }
  if (t === 0) return { turn: 'straight', word: '직진', group: 'turn' }
  if (t === 1) return { turn: 'left', word: '좌회전', group: 'turn' }
  if (t === 2) return { turn: 'right', word: '우회전', group: 'turn' }
  if (t === 3) return { turn: 'uturn', word: 'U턴', group: 'turn' }
  if (t === 5) return { turn: 'bear-left', word: '왼쪽 방향', group: 'turn' }
  if (t === 6) return { turn: 'bear-right', word: '오른쪽 방향', group: 'turn' }
  if (t >= 7 && t <= 9) return { turn: 'ic', word: `${side(t, 8, 9)}고속도로 출구`, group: 'highway' }
  if (t >= 10 && t <= 12) return { turn: 'ic', word: `${side(t, 11, 12)}고속도로 입구`, group: 'highway' }
  if (t === 14) return { turn: 'straight', word: '고가도로 진입', group: 'road' }
  if (t === 15) return { turn: 'straight', word: '지하차도 진입', group: 'road' }
  if (t === 16) return { turn: 'bear-right', word: '고가도로 옆길', group: 'road' }
  if (t === 17) return { turn: 'bear-right', word: '지하차도 옆길', group: 'road' }
  if (t >= 18 && t <= 29) {
    const h = t - 17
    return { turn: clockTurn(h), word: `${h}시 방향`, group: 'turn', clock: h }
  }
  if (t >= 30 && t <= 41) {
    const h = t - 29
    return { turn: 'rotary', word: `로터리에서 ${h}시 방향`, group: 'turn', clock: h }
  }
  if (t >= 70 && t <= 81) {
    const h = t - 69
    return { turn: 'rotary', word: `회전교차로에서 ${h}시 방향`, group: 'turn', clock: h }
  }
  if (t >= 42 && t <= 44) return { turn: 'ic', word: `${side(t, 43, 44)}도시고속도로 출구`, group: 'highway' }
  if (t >= 45 && t <= 49) return { turn: 'ic', word: `${t === 46 || t === 48 ? '왼쪽 ' : t === 47 || t === 49 ? '오른쪽 ' : ''}도시고속도로 입구`, group: 'highway' }
  if (t === 61) return { turn: 'straight', word: '페리 항로 진입', group: 'road' }
  if (t === 62) return { turn: 'straight', word: '페리 항로 진출', group: 'road' }
  if (t === 82) return { turn: 'bear-right', word: '오른쪽 직진', group: 'turn' }
  if (t === 83) return { turn: 'bear-left', word: '왼쪽 직진', group: 'turn' }
  if (t === 86) return { turn: 'straight', word: '합류', group: 'road' }

  // 모르는 종류: 안내 문구로 짐작해요
  const text = `${g.guidance ?? ''} ${g.name ?? ''}`
  if (/목적지|도착/.test(g.guidance ?? '')) return { turn: 'arrive', word: '목적지', group: 'end' }
  if (/톨게이트|요금소/.test(text)) return { turn: 'toll', word: '톨게이트', group: 'facility' }
  if (/휴게소/.test(text)) return { turn: 'rest', word: '휴게소', group: 'facility' }
  if (/IC|JC|나들목|분기점/.test(text)) return { turn: 'ic', word: g.guidance?.trim() || '진입', group: 'highway' }
  if (/U턴|유턴/.test(text)) return { turn: 'uturn', word: 'U턴', group: 'turn' }
  if (/좌/.test(g.guidance ?? '')) return { turn: 'left', word: '좌회전', group: 'turn' }
  if (/우/.test(g.guidance ?? '')) return { turn: 'right', word: '우회전', group: 'turn' }
  return { turn: 'straight', word: g.guidance?.trim() || '직진', group: 'road' }
}

export type GuideOnPath = RouteGuide & {
  alongM: number
  turn: Turn
  /** 카드·음성에 쓰는 말: 좌회전, 오른쪽 고속도로 출구, 톨게이트 … */
  word: string
  group: Group
  /** 어느 방면인지 (안내 문구의 '○○ 방면', 없으면 돌고 나서 들어가는 도로 이름) */
  direction: string | null
}

/** 안내 문구에서 '○○ 방면' 꺼내기 */
function directionFromText(text: string) {
  // '경부고속도로 방면으로', '서울, 수원 방면' → '경부고속도로', '서울, 수원'
  const m = text.match(/((?:[^\s,()]+\s)?[^\s,()]+(?:,\s*[^\s,()]+)*)\s*방면/)
  if (!m) return null
  // '천안IC에서 서울' 처럼 앞말이 붙으면 떼요
  const words = m[1].trim().split(/\s+/)
  if (words.length > 1 && /(에서|으로)$/.test(words[0])) words.shift()
  return words.join(' ') || null
}

/** 교차로·지점 이름 (서초역사거리 …) — 방면을 모를 때 '○○에서 좌회전' 으로 써요 */
const placeName = (g: GuideOnPath) => {
  const n = g.name?.trim() ?? ''
  return n && n !== g.word && !/^(출발|목적지|경유지)/.test(n) ? n : ''
}

/** 안내 지점마다 '출발지에서 몇 m' 인지, 어느 방면인지 붙여요 (출발 안내는 빼요) */
export function guidesOnPath(guides: RouteGuide[], path: LngLat[], cum: number[], roads: RouteResult['roads'] = []): GuideOnPath[] {
  // 도로 이름이 시작되는 지점(경로 위 거리)
  const roadStarts = roads
    .map((r) => ({ name: (r.name ?? '').trim(), alongM: cum[r.from] ?? 0 }))
    .filter((r) => r.name)
  const list = guides
    .filter((g) => g.type !== 100 && !/^출발/.test(g.guidance ?? ''))
    .map((g) => {
      const alongM = projectOnPath(path, cum, [g.x, g.y])?.alongM ?? 0
      const kind = kindOf(g)
      return { ...g, alongM, turn: kind.turn, word: kind.word, group: kind.group, direction: directionFromText(`${g.guidance ?? ''}`) }
    })
    .sort((a, b) => a.alongM - b.alongM)
  // 안내 문구에 방면이 없으면: 돌고 나서 다음 안내 전까지 처음 나오는 이름 있는 도로
  //   (그것도 없으면 주행 화면에서 동 이름을 받아 와요 → withDirection)
  list.forEach((g, i) => {
    if (g.direction || !needsDirection(g)) return
    const until = list[i + 1]?.alongM ?? Infinity
    const road = roadStarts.find((r) => r.alongM >= g.alongM - 5 && r.alongM < until)
    g.direction = road?.name ?? null
  })
  return list
}

/** 방면을 붙이는 안내인지 (회전 · 고속도로 출입구) */
export function needsDirection(g: Pick<GuideOnPath, 'group' | 'turn'>) {
  return (g.group === 'turn' || g.group === 'highway') && g.turn !== 'straight'
}

/** 방면을 나중에 알아냈을 때 (동 이름 등) */
export function withDirection<T extends GuideOnPath | null>(g: T, direction: string | null | undefined): T {
  if (!g || g.direction || !direction || !needsDirection(g)) return g
  return { ...g, direction }
}

/** 지금 위치(경로 위 거리) 다음의 안내 2개 */
export function nextGuides(guides: GuideOnPath[], myAlongM: number) {
  const i = guides.findIndex((g) => g.alongM > myAlongM + 3)
  if (i < 0) return { next: null, after: null }
  return { next: guides[i], after: guides[i + 1] ?? null }
}

/** 시설 이름 (천안IC, 천안톨게이트, 망향휴게소 …) — 카카오 name 이 있으면 */
const facilityName = (g: GuideOnPath) => g.name?.trim() || ''

/** 카드 윗줄: '천안대로 방면 좌회전', '천안 톨게이트', '망향휴게소', '목적지' */
export function guideTitle(g: GuideOnPath) {
  if (g.turn === 'arrive') return '목적지'
  if (g.turn === 'waypoint') return '경유지'
  if (g.group === 'facility') {
    const n = facilityName(g)
    return n ? (n.includes(g.word) || /IC|JC/.test(n) ? n : `${n} ${g.word}`) : g.word
  }
  if (g.group === 'highway' && facilityName(g)) return `${facilityName(g)} · ${g.direction ? `${g.direction} 방면` : g.word}`
  if (g.direction) return `${g.direction} 방면 ${g.word}`
  return placeName(g) ? `${placeName(g)}에서 ${g.word}` : g.word
}

/** '다음' 칸: 우회전 1.2km, 톨게이트 3km */
export function guideShort(g: GuideOnPath, fromAlongM: number) {
  const word = g.turn === 'arrive' ? '도착' : g.word
  return `${word} ${formatDistance(g.alongM - fromAlongM)}`
}

/** 음성으로 읽을 거리: 1.2킬로미터 앞 / 300미터 앞 / 잠시 후 */
function spokenAhead(distM: number) {
  if (distM < 80) return '잠시 후'
  if (distM >= 950) {
    const km = Math.round(distM / 100) / 10
    return `${Number.isInteger(km) ? km : km.toFixed(1)}킬로미터 앞`
  }
  const m = distM >= 200 ? Math.round(distM / 50) * 50 : Math.round(distM / 10) * 10
  return `${m}미터 앞`
}

/**
 * 소리로 읽을 문장 (티맵·카카오내비 말투)
 *   300미터 앞, 천안대로 방면 좌회전입니다.
 *   1킬로미터 앞, 천안 톨게이트입니다. 하이패스 차로를 이용하세요.
 *   잠시 후 목적지에 도착합니다.
 */
export function guideVoice(g: GuideOnPath, distM: number, opts: { hipass?: boolean } = {}) {
  // '300미터 앞,' 뒤에는 쉼표를 두고 '잠시 후' 뒤에는 바로 이어 읽어요
  const ahead = distM < 80 ? '잠시 후' : `${spokenAhead(distM)},`
  const near = distM < 80
  const dir = g.direction ? `${g.direction} 방면 ` : ''
  switch (g.group) {
    case 'end':
      if (g.turn === 'arrive') return near ? '잠시 후 목적지에 도착합니다.' : `${ahead} 목적지입니다.`
      return near ? '잠시 후 경유지에 도착합니다.' : `${ahead} 경유지입니다.`
    case 'facility': {
      const title = guideTitle(g)
      if (g.turn === 'toll') {
        const tip = opts.hipass ? ' 하이패스 차로를 이용하세요.' : ''
        return `${ahead} ${title}입니다.${tip}`
      }
      return `${ahead} ${title}입니다.`
    }
    case 'highway': {
      const n = facilityName(g)
      return `${ahead} ${n ? `${n}에서 ` : ''}${dir}${g.word}입니다.`
    }
    case 'road':
      return `${ahead} ${g.word}입니다.`
    default:
      if (!dir && placeName(g)) return `${ahead} ${placeName(g)}에서 ${g.word}입니다.`
      return `${ahead} ${dir}${g.word}입니다.`
  }
}

/** 몇 m 앞에서 읽을지: 고속도로 출입구·톨게이트·휴게소는 1km·300m·직전, 나머지는 300m·직전 */
export function voiceStage(g: GuideOnPath, distM: number): 'near' | 'mid' | 'far' | null {
  if (distM <= 60) return 'near'
  if (distM <= 300) return 'mid'
  if ((g.group === 'highway' || g.group === 'facility') && distM <= 1000) return 'far'
  return null
}
