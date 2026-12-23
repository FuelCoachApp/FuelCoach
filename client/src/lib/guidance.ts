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
import { hipassLaneVoice } from './hipassLanes'
import { angleDiff, bearingDeg, formatDistance, pointAlong, projectOnPath, type LngLat } from './geo'
import type { RouteGuide, RouteResult } from '../hooks/useRoute'

/** 길안내 카드 아이콘 모양 */
export type Turn =
  | 'ic' | 'right' | 'left' | 'straight' | 'uturn' | 'arrive'
  | 'bear-left' | 'bear-right' | 'rotary' | 'toll' | 'rest' | 'waypoint'

/**
 * 길안내 카드 그림 (티맵처럼 안내 종류마다 다른 그림)
 *   turn      기본 화살표 (좌 · 우회전, U턴, 목적지, 톨게이트, 휴게소 …)
 *   clock     n시 방향 — 정확한 각도로 꺾인 화살표 (rotary: 로터리 · 회전교차로 원 그림)
 *   branch    고속도로 · 도시고속도로 출구 · 입구 · 분기점 (본선에서 갈라지는 화살표 + IC · JC · 출구 · 입구 글자)
 *   underpass / overpass  지하차도 · 고가도로 진입 (가로지르는 도로 밑 · 위로 지나가는 화살표)
 *   side      지하차도 · 고가도로 옆길 (본선 옆으로 빠지는 화살표)
 *   keep      왼쪽 · 오른쪽 직진 (두 갈래 중 한쪽)
 *   merge     분기 후 합류
 *   ferry     페리 항로 진입 · 진출
 */
export type Glyph =
  | { k: 'turn'; turn: Turn }
  | { k: 'clock'; h: number; rotary: boolean }
  | { k: 'branch'; side: 'left' | 'right'; label: string; io?: 'in' | 'out' }
  | { k: 'underpass' }
  | { k: 'overpass' }
  | { k: 'side'; side: 'left' | 'right'; via: 'overpass' | 'underpass' }
  | { k: 'keep'; side: 'left' | 'right' }
  | { k: 'merge' }
  | { k: 'ferry' }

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
  // 카카오는 휴게소를 지나갈 때 '직진' · '12시 방향'(0 · 29) 안내에 휴게소 이름을 붙여 줘요 ('망향휴게소에서 12시 방향')
  //   → 휴게소 안내로 보여 줘요 (졸음쉼터는 그냥 직진)
  if ((t === 0 || t === 29) && /휴게소/.test(g.name ?? '') && !/졸음쉼터/.test(g.name ?? '')) return { turn: 'rest', word: '휴게소', group: 'facility' }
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

/** 고속도로 출입구 글자: 이름에 JC · 분기점이면 JC, IC · 나들목이면 IC, 아니면 출구 · 입구 */
function branchLabel(g: Pick<RouteGuide, 'name' | 'guidance'>, entrance: boolean) {
  const text = `${g.name ?? ''} ${g.guidance ?? ''}`
  if (/JC|분기점/.test(text)) return 'JC'
  if (/IC|나들목/.test(text)) return 'IC'
  return entrance ? '입구' : '출구'
}

/** 안내 종류 → 카드 그림 */
export function glyphOf(g: Pick<RouteGuide, 'type' | 'guidance' | 'name'>): Glyph {
  const t = g.type
  const kind = kindOf(g)
  if (kind.turn === 'rest') return { k: 'turn', turn: 'rest' } // '망향휴게소에서 12시 방향'도 휴게소 그림
  // 고속도로 출구(7~9) · 입구(10~12) · 도시고속도로 출구(42~44) · 입구(45~49): 방향이 없으면 오른쪽 (대부분 오른쪽으로 빠져요)
  if (t >= 7 && t <= 12) return { k: 'branch', side: t === 8 || t === 11 ? 'left' : 'right', label: branchLabel(g, t >= 10), io: t >= 10 ? 'in' : 'out' }
  if (t >= 42 && t <= 49) return { k: 'branch', side: t === 43 || t === 46 || t === 48 ? 'left' : 'right', label: branchLabel(g, t >= 45), io: t >= 45 ? 'in' : 'out' }
  if (t === 14) return { k: 'overpass' }
  if (t === 15) return { k: 'underpass' }
  if (t === 16 || t === 17) return { k: 'side', side: 'right', via: t === 16 ? 'overpass' : 'underpass' }
  if (t >= 18 && t <= 29) return { k: 'clock', h: t - 17, rotary: false }
  if (t >= 30 && t <= 41) return { k: 'clock', h: t - 29, rotary: true }
  if (t >= 70 && t <= 81) return { k: 'clock', h: t - 69, rotary: true }
  if (t === 61 || t === 62) return { k: 'ferry' }
  if (t === 82) return { k: 'keep', side: 'right' }
  if (t === 83) return { k: 'keep', side: 'left' }
  if (t === 86) return { k: 'merge' }
  // 종류 번호를 모를 때 문구로 짐작한 고속도로 출입구
  if (kind.turn === 'ic') {
    const entrance = /입구|진입/.test(g.guidance ?? '')
    return { k: 'branch', side: /왼쪽/.test(g.guidance ?? '') ? 'left' : 'right', label: branchLabel(g, entrance), io: entrance ? 'in' : 'out' }
  }
  return { k: 'turn', turn: kind.turn }
}

export type GuideOnPath = RouteGuide & {
  alongM: number
  turn: Turn
  /** 카드 그림 */
  glyph: Glyph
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

/** 교차로·지점 이름 (서초역사거리 …) — 방면을 모를 때 카드는 '○○ 방면 좌회전', 음성은 '○○ 좌회전' */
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
      return { ...g, alongM, turn: kind.turn, glyph: glyphOf(g), word: kind.word, group: kind.group, direction: directionFromText(`${g.guidance ?? ''}`) }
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
  return placeName(g) ? `${placeName(g)} 방면 ${g.word}` : g.word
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
  // 내림: 실제보다 먼 숫자를 말하지 않게 (225m → 200미터)
  const m = distM >= 200 ? Math.floor(distM / 50) * 50 : Math.floor(distM / 10) * 10
  return `${m}미터 앞`
}

/**
 * 소리로 읽을 문장 (티맵·카카오내비 말투)
 *   300미터 앞, 천안대로 방면 좌회전입니다.
 *   1킬로미터 앞, 천안 톨게이트입니다. 하이패스 차로를 이용하세요.
 *   잠시 후 목적지 부근입니다.
 */
export function guideVoice(g: GuideOnPath, distM: number, opts: VoiceOptions = {}) {
  const main = guideVoiceMain(g, distM, opts)
  const extra: string[] = []
  // 차로: 300미터 · 500미터 · 1킬로미터 앞에서만 (바로 앞에서는 차로를 바꾸기엔 늦어요). 지금 안내의 차로라서 '이어서'보다 먼저
  if (opts.lane?.voice && distM >= 80) extra.push(opts.lane.voice)
  // 고속도로 출구 · 분기점의 노면 색깔 유도선 (한국도로공사 데이터에 있을 때만)
  if (opts.guideLine && distM >= 80) extra.push(`${opts.guideLine} 유도선을 따라가세요.`)
  // 이어지는 안내: '이어서 100미터 앞 좌회전입니다.' (두 안내가 가까우면 미리 알려줘야 차로를 미리 잡아요)
  if (opts.then) extra.push(chainVoice(opts.then))
  // 목적지가 길 어느 쪽인지는 읽지 않아요 (사용자 요청으로 뺐어요)
  return [main, ...extra].join(' ')
}

export type VoiceOptions = {
  hipass?: boolean
  /** 이 톨게이트의 하이패스 차로 번호 (한국도로공사 데이터, 모르면 null) */
  hipassLanes?: number[] | null
  /** 차로 안내 (laneHint) */
  lane?: LaneHint | null
  /** 이 안내 바로 뒤에 이어지는 안내와 그 사이 거리 */
  then?: { guide: GuideOnPath; gapM: number } | null
  /** 목적지가 길 왼쪽 · 오른쪽 */
  destSide?: 'left' | 'right' | null
  /** 따라갈 노면 색깔 유도선 ('분홍색') */
  guideLine?: string | null
  /** 이 안내 바로 뒤가 목적지면 그 이름 — 카드처럼 '오른쪽 방향, 망향휴게소' 로 읽어요 */
  arriveName?: string | null
}

/** 바로 뒤 안내가 이만큼 안에 있으면 '이어서 …' 로 같이 읽어요 */
export const CHAIN_M = 200

function chainVoice({ guide, gapM }: { guide: GuideOnPath; gapM: number }) {
  const what = guide.turn === 'arrive' ? '목적지' : guide.turn === 'waypoint' ? '경유지' : guideTitle(guide)
  if (gapM < 80) return `이어서 ${what}입니다.`
  return `이어서 ${spokenAhead(gapM)} ${what}입니다.`
}

function guideVoiceMain(g: GuideOnPath, distM: number, opts: VoiceOptions) {
  // '300미터 앞,' 뒤에는 쉼표를 두고 '잠시 후' 뒤에는 바로 이어 읽어요
  const ahead = distM < 80 ? '잠시 후' : `${spokenAhead(distM)},`
  const near = distM < 80
  const dir = g.direction ? `${g.direction} 방면 ` : ''
  // 바로 뒤가 목적지(휴게소 · 주차장 들어가는 회전 등): 카드와 같게 목적지 이름으로
  if (opts.arriveName && g.group !== 'end') return `${ahead} ${g.word}, ${opts.arriveName}입니다.`
  switch (g.group) {
    case 'end':
      if (g.turn === 'arrive') return near ? '잠시 후 목적지 부근입니다.' : `${ahead} 목적지입니다.`
      return near ? '잠시 후 경유지 부근입니다.' : `${ahead} 경유지입니다.`
    case 'facility': {
      const title = guideTitle(g)
      if (g.turn === 'toll') {
        const tip = ` ${hipassLaneVoice(opts.hipassLanes ?? null)}` // 하이패스 차량이 아니어도 안내해요
        return `${ahead} ${title}입니다.${tip}`
      }
      return `${ahead} ${title}입니다.`
    }
    case 'highway': {
      const n = facilityName(g)
      return `${ahead} ${n ? `${n}에서 ` : ''}${dir}${g.word}입니다.`
    }
    case 'road':
      // 카드 윗줄과 같게 '○○ 방면 고가도로 옆길' (예전엔 방면을 빼고 읽어서 카드와 달랐어요)
      return `${ahead} ${dir}${g.word}입니다.`
    default:
      if (!dir && placeName(g)) return `${ahead} ${placeName(g)} 방면 ${g.word}입니다.`
      return `${ahead} ${dir}${g.word}입니다.`
  }
}

/** 안내를 읽는 단계 — far2 2km · far 1km · half 500m · mid 300m · near 잠시 후 */
export type VoiceStage = 'near' | 'mid' | 'half' | 'far' | 'far2'

/** 소리가 실제로 나오기까지 걸리는 시간(초) — 문장을 미리 받아 두어도 재생 준비에 이 정도 걸려요.
 *  이만큼 달릴 거리를 더해서 일찍 읽기 시작해야 '300미터 앞'이 정말 300m 앞에서 들려요 */
export const VOICE_LEAD_S = 1.5

/** '잠시 후' 를 읽는 거리: 지금 속도로 약 10초 남았을 때 (시내 시속 50km ≈ 140m, 고속도로 시속 100km ≈ 280m) */
export function nearM(speedKmh: number) {
  return Math.min(350, Math.max(60, (speedKmh / 3.6) * 10))
}

/** 단계별로 읽는 기준 거리 (티맵 · 카카오내비처럼 정해진 숫자로 말해요) */
const STAGE_M: Record<Exclude<VoiceStage, 'near'>, number> = { far2: 2000, far: 1000, half: 500, mid: 300 }

/** 이 안내를 어떤 단계들에서 읽는지 (먼 것부터) — 너무 자주 읽지 않게 미리 안내는 한 번(고속도로만 두 번)
 *   고속도로 출입구 · JC · 톨게이트 · 휴게소: 2km · 1km · 잠시 후
 *   그 밖의 안내(회전, 지하차도, 목적지 …): 미리 한 번 + 잠시 후
 *     미리 안내 거리는 속도에 따라: 시속 50km 미만 300m · 시속 50~80km 500m · 시속 80km 이상 1km */
export function voiceStages(g: GuideOnPath, speedKmh = 0): VoiceStage[] {
  if (g.group === 'highway' || g.group === 'facility') return ['far2', 'far', 'near']
  if (speedKmh >= 80) return ['far', 'near']
  if (speedKmh >= 50) return ['half', 'near']
  return ['mid', 'near']
}

/**
 * 지금 읽어야 할 단계와 말할 거리
 *   - 소리가 나오기까지 달릴 거리(VOICE_LEAD_S)만큼 미리 읽어요
 *   - 말하는 거리는 '300미터', '1킬로미터' 처럼 정해진 숫자. 경로를 늦게 받아서 이미 훨씬 가까우면 실제 거리로
 *   - 다음 단계 구간에 이미 들어왔으면 앞 단계는 건너뛰어요 (같은 안내를 연달아 두 번 읽지 않게)
 */
export function voiceTrigger(g: GuideOnPath, distM: number, speedKmh = 0): { stage: VoiceStage; sayM: number } | null {
  const lead = (Math.max(0, speedKmh) / 3.6) * VOICE_LEAD_S
  const near = nearM(speedKmh)
  if (distM - lead <= near) return { stage: 'near', sayM: 0 }
  const stages = voiceStages(g, speedKmh).filter((s): s is Exclude<VoiceStage, 'near'> => s !== 'near')
  // 가장 가까운 단계부터 보고, 그 기준 거리 안에 들어왔으면 그 단계
  for (let i = stages.length - 1; i >= 0; i--) {
    const m = STAGE_M[stages[i]]
    if (distM - lead <= m) {
      // 기준 거리에 막 들어왔으면 '500미터 앞'처럼 정해진 숫자로
      if (distM - lead >= m * 0.9) return { stage: stages[i], sayM: m }
      // 늦게 들어온 안내(앞 안내를 막 지나서 다음 안내가 이미 가까울 때)는 소리가 나올 때의 실제 거리로 말해요.
      // 미리 받아 둔 문장이 없어서 받는 데 1초쯤 더 걸리는 것까지 빼요 (예전엔 260m에서 '500미터 앞'이라고 해서 카드와 달랐어요)
      const sayAt = distM - lead - (Math.max(0, speedKmh) / 3.6) * 1
      // 곧 '잠시 후'를 읽을 거리면 미리 안내는 건너뛰어요 (110미터 앞 → 바로 잠시 후, 두 번 연달아 듣지 않게)
      if (sayAt < near + 60) return null
      return { stage: stages[i], sayM: sayAt }
    }
  }
  return null
}

/** 단계 기준 거리 (미리 받아 둘 문장을 만들 때) */
export function stageSayM(stage: VoiceStage) {
  return stage === 'near' ? 0 : STAGE_M[stage]
}

/* ---------- 차로 안내 ----------
   카카오 길찾기(웹 API)는 실제 차로 수 · 차로별 화살표를 주지 않아요 (내비 앱 SDK에만 있어요).
   예전엔 흔한 3차로 모양([좌회전][직진][직진+우회전])을 그려서 실제 도로와 안 맞았어요.
   그래서 오픈스트리트맵 차로 데이터(lib/osmLanes)로 안내해요 — 차로별 화살표(turn:lanes)가 있으면 그대로,
   차로 수만 있으면 티맵처럼 칸마다 화살표를 채워요 (도는 쪽 끝 차로에 회전, 나머지 직진). 둘 다 없으면 안 해요 */
export type LaneArrow = 'none' | 'up' | 'left' | 'right' | 'uturn' | 'bear-left' | 'bear-right' | 'up-left' | 'up-right'
export type LaneHint = {
  side: 'left' | 'right'
  /** 도는 방향 화살표 하나 (지어낸 옆 차로 없이) */
  lanes: LaneArrow[]
  active: number[]
  /** 카드에 쓰는 말 */
  text: string
  /** 음성으로 읽는 말 */
  voice: string
  /** 차로 화살표 데이터 없이 차로 수로 채운 것 (도는 쪽 끝 차로 + 나머지 직진) — 화면에는 따로 표시 안 함 */
  estimated?: boolean
  /** 추정 시 회전 차로가 직진 겸용(직진+좌회전 · 직진+우회전)인지 */
  sharedThrough?: boolean
  /** 그 방향 차로 수 */
  count?: number
}

/** 도로 이름 비교용 정규화 (공백 · 숫자 접미 공백 정리) */
const normRoadName = (name: string) => name.replace(/\s+/g, '').trim()

/**
 * 지금 자리에서 안내 지점까지 같은 길(꺾임 · 도로 전환 없이)로 가는지 — 차로 안내는 그 교차로로 들어가는 길 위에 올라섰을 때만 보여 줘요
 *   1) 현재 도로 이름과 교차로 진입 도로 이름이 다르면(예: 장안로 → 이목로) 아직 진입 전 → false (교차로 60m 안은 구간 경계 오차 허용)
 *   2) 경로 중간에 급격히 꺾이는 지점(15m 사이 25° 이상)이나 최종 진입 방향과 35° 넘게 다른 구간이 있으면 → false
 *   3) 현재 차 진행 방향이 아직 교차로 진입 방향과 35° 넘게 어긋나 있으면(직전 회전 중) → false
 */
export function onApproachRoad(
  path: LngLat[],
  cum: number[],
  fromM: number,
  toM: number,
  opts: {
    maxTurnDeg?: number
    kinkDeg?: number
    currentHeading?: number | null
    roads?: RouteResult['roads']
  } = {},
) {
  const maxTurnDeg = opts.maxTurnDeg ?? 35
  const kinkDeg = opts.kinkDeg ?? 25
  const dist = toM - fromM
  if (dist <= 25) return true
  const refStart = Math.max(0, toM - 35)
  const refEnd = Math.max(refStart + 5, toM - 5)
  const ref = bearingDeg(pointAlong(path, cum, refStart).point, pointAlong(path, cum, refEnd).point)

  // 현재 차가 아직 직전 교차로 회전 중이거나 다른 방향 길 위에 있으면 다음 교차로 차로를 미리 띄우지 않아요
  if (opts.currentHeading != null && angleDiff(opts.currentHeading, ref) > maxTurnDeg) return false

  // 현재 달리는 도로와 교차로 진입 도로의 이름이 다르면 아직 그 길에 들어서기 전이에요
  if (opts.roads?.length && dist > 60) {
    const curName = normRoadName(roadNameAt(opts.roads, cum, fromM))
    const targetName = normRoadName(roadNameAt(opts.roads, cum, Math.max(0, toM - 15)))
    if (curName && targetName && curName !== targetName) return false
  }

  let prevB: number | null = null
  const endM = Math.max(fromM, toM - 25)
  for (let m = fromM; m <= endM; m += 12) {
    const b = bearingDeg(pointAlong(path, cum, m).point, pointAlong(path, cum, Math.min(m + 15, toM - 5)).point)
    if (angleDiff(b, ref) > maxTurnDeg) return false
    if (prevB !== null && angleDiff(b, prevB) > kinkDeg) return false
    prevB = b
  }
  return true
}

/** 차로 그림을 보여 줄 거리 (고속도로 · 톨게이트는 멀리서부터, 시내는 속도에 맞춰 너무 이르지 않게) */
export function laneShowM(g: GuideOnPath, speedKmh = 0) {
  if (g.group === 'highway' || g.turn === 'toll') return speedKmh >= 80 ? 1200 : 1000
  if (speedKmh >= 80) return 500
  if (speedKmh >= 60) return 400
  return 300
}

/* ---------- 긴 직진 · 도로 이름 ---------- */

/** 받침이 있으면 '을', 없으면 '를' (천안대로를 · 번영로를 · 경부고속도로를) */
export function eulReul(word: string) {
  const c = word.trim().charCodeAt(word.trim().length - 1)
  if (c >= 0xac00 && c <= 0xd7a3) return (c - 0xac00) % 28 === 0 ? '를' : '을'
  return '을(를)'
}

/** 경로 위 이 거리에서 달리는 도로 이름 (모르면 '') */
export function roadNameAt(roads: RouteResult['roads'], cum: number[], alongM: number) {
  let name = ''
  for (const r of roads) {
    const start = cum[r.from] ?? 0
    const end = cum[r.to] ?? start
    if (alongM + 1 >= start && alongM <= end) name = (r.name ?? '').trim()
    if (start > alongM) break
  }
  return name
}

/** 직진 음성에서 '○○ 방면' 으로 부를 다음 안내 지점 이름 (망향휴게소, 천안IC, 천안대로, 서초역사거리) */
export function straightTarget(g: GuideOnPath | null | undefined) {
  if (!g) return null
  if (g.turn === 'arrive') return '목적지'
  if (g.turn === 'waypoint') return '경유지'
  if (g.group === 'facility' || g.group === 'highway') return facilityName(g) || g.direction || null
  return g.direction || placeName(g) || null
}

/** '망향휴게소 방면 13킬로미터 직진입니다.' / 이름을 모르면 '천안대로를 따라 …' / '다음 안내까지 …' */
export function straightVoice(distM: number, roadName: string, target?: string | null) {
  const km = Math.round(distM / 100) / 10
  const d = `${Number.isInteger(km) ? km : km.toFixed(1)}킬로미터`
  if (target === '목적지' || target === '경유지') return `${target}까지 ${d} 직진입니다.`
  if (target) return `${target} 방면 ${d} 직진입니다.`
  return roadName ? `${roadName}${eulReul(roadName)} 따라 ${d} 직진입니다.` : `다음 안내까지 ${d} 직진입니다.`
}

/** 주행 시작할 때 한 번: '15킬로미터 앞 망향휴게소 방면 직진입니다.' */
export function startStraightVoice(distM: number, roadName: string, target?: string | null) {
  const km = Math.round(distM / 100) / 10
  const d = distM >= 950 ? `${Number.isInteger(km) ? km : km.toFixed(1)}킬로미터` : `${Math.floor(distM / 50) * 50}미터`
  if (target === '목적지' || target === '경유지') return `${target}까지 ${d} 직진입니다.`
  if (target) return `${d} 앞 ${target} 방면 직진입니다.`
  return roadName ? `${roadName}${eulReul(roadName)} 따라 ${d} 직진입니다.` : `${d} 앞까지 직진입니다.`
}

/** 출발할 때: '목적지까지 12.3킬로미터, 약 25분 걸립니다.' */
export function tripVoice(distM: number, durationS: number) {
  const km = distM >= 1000 ? `${(Math.round(distM / 100) / 10).toString()}킬로미터` : `${Math.max(10, Math.round(distM / 10) * 10)}미터`
  const min = Math.max(1, Math.round(durationS / 60))
  const time = min >= 60 ? `${Math.floor(min / 60)}시간${min % 60 ? ` ${min % 60}분` : ''}` : `${min}분`
  return `목적지까지 ${km}, 약 ${time} 걸립니다.`
}

/** 목적지가 경로 끝에서 길 왼쪽 · 오른쪽 어디에 있는지 (경로 끝에서 10m 안이면 모름) */
export function destinationSide(path: LngLat[], dest: LngLat): 'left' | 'right' | null {
  if (path.length < 2) return null
  const end = path[path.length - 1]
  // 끝에서 조금 앞 점 (같은 점이 겹쳐 있을 수 있어서)
  let i = path.length - 2
  while (i > 0 && path[i][0] === end[0] && path[i][1] === end[1]) i--
  const a = path[i]
  const kx = Math.cos((end[1] * Math.PI) / 180)
  const vx = (end[0] - a[0]) * kx
  const vy = end[1] - a[1]
  const wx = (dest[0] - end[0]) * kx
  const wy = dest[1] - end[1]
  const offM = Math.hypot(wx, wy) * 111320
  if (offM < 10 || Math.hypot(vx, vy) === 0) return null
  const cross = vx * wy - vy * wx
  return cross > 0 ? 'left' : 'right'
}

/* ---------- 고속도로 모드 (티맵처럼 앞으로 나올 IC · JC · 휴게소 · 톨게이트 목록) ---------- */

/** 고속도로 · 도시고속도로를 달리는 중인지 (도로 이름으로) */
export function isExpressway(roadName: string) {
  return /고속도로|고속국도|도시고속|순환도로|외곽순환/.test(roadName)
}

export type HighwayStop = { key: string; kind: 'ic' | 'jc' | 'toll' | 'rest'; name: string; distM: number }

/** 지금 위치 앞의 고속도로 시설 (가까운 순, 최대 n개). 같은 자리에 겹친 안내(요금소 + 톨게이트)는 하나만 */
export function highwayStops(guides: GuideOnPath[], myAlongM: number, n = 3): HighwayStop[] {
  const out: HighwayStop[] = []
  for (const g of guides) {
    if (g.alongM <= myAlongM + 3) continue
    if (g.group !== 'highway' && g.group !== 'facility') continue
    const kind: HighwayStop['kind'] =
      g.turn === 'toll' ? 'toll' : g.turn === 'rest' ? 'rest' : g.glyph.k === 'branch' && g.glyph.label === 'JC' ? 'jc' : 'ic'
    const name = g.name?.trim() || (kind === 'toll' ? '톨게이트' : kind === 'rest' ? '휴게소' : g.word)
    const dup = out.find((s) => s.kind === kind && Math.abs(s.distM - (g.alongM - myAlongM)) < 150)
    if (dup) continue
    out.push({ key: `${g.x},${g.y},${g.type}`, kind, name, distM: g.alongM - myAlongM })
    if (out.length >= n) break
  }
  return out
}
