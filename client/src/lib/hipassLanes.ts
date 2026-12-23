// 톨게이트(영업소) 하이패스 차로 번호 — "하이패스 1, 2차로를 이용하세요."
// 데이터: 한국도로공사 고속도로 공공데이터 포털 '영업소 차로 운영현황'(tolofCrgwOpPrss) — data/build_hipass_lanes.py 로 만들고
//   GitHub Actions '하이패스 차로 데이터 갱신'이 매주 화요일 낮에 다시 받아요 (차로가 다 열려 있는 낮에)
//   영업소 이름 · IC형/본선형 · 방향(입구 · 출구 또는 '부산' 같은 도시) · 하이패스 차로 번호 · 차로 수
//   하이패스 = 칸 이름에 '하이패스'가 들어간 차로 전부 (다차로 · 혼용 · 화물차 하이패스 포함)
//   차로 세기: 늘 닫힌 미운영 · 토목차로만 빼고 왼쪽부터 1, 2, 3 …  지금 문 닫은 차로(빈칸)는 차로로 세요
//     (12-21 판은 빈칸까지 빼서 받은 시각에 따라 번호가 밀렸어요 — 천안 출구 저녁엔 1 · 3 · 6 / 6, 실제 2 · 4 · 7 / 8)
//   좌표가 없어서 길안내 톨게이트 이름으로 찾고, 입구 · 출구나 방향을 확실히 못 고르면 짐작하지 않고 null
import data from '../data/hipassLanes.json'

type Row = [loc: 'I' | 'B', dir: string, lanes: number[], total: number]
const RAW = data as unknown as Record<string, Row[]>

/** '천안 톨게이트' · '천안TG' · '서울요금소' · '가락(개방식)' → '천안' · '서울' · '가락' */
export function normToll(name: string) {
  return name
    .replace(/\(.*?\)/g, '')
    .replace(/\s/g, '')
    .replace(/(톨게이트|요금소|영업소|TG|나들목|IC)$/, '')
}

// 이름을 다듬어서 다시 묶어요. 다듬은 이름이 같은 영업소가 여럿이면(율암 · 율암(대구혁신도시) …) 어느 것인지 몰라서 표시해 둬요
const TABLE = new Map<string, { rows: Row[]; mixed: boolean }>()
for (const [name, rows] of Object.entries(RAW)) {
  const k = normToll(name)
  const t = TABLE.get(k)
  if (t) {
    t.rows.push(...rows)
    t.mixed = true
  } else TABLE.set(k, { rows: [...rows], mixed: false })
}
// '신둔 하이패스 전용' 같은 하이패스 전용 영업소는 길안내에 '신둔하이패스' · '신둔' 으로 올 수 있어서 그 이름으로도 찾아요 (겹치는 영업소가 없을 때만)
for (const [name, rows] of Object.entries(RAW)) {
  if (!/하이패스\s*전용/.test(name)) continue
  for (const alias of [normToll(name.replace(/\s*전용/, '')), normToll(name.replace(/\s*하이패스\s*전용/, ''))]) {
    if (alias && !TABLE.has(alias)) TABLE.set(alias, { rows: [...rows], mixed: false })
  }
}

const same = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i])

/** 폐쇄식 톨게이트인지: 한국도로공사 차로 데이터에서 '입구' · '출구'로만 나뉜 곳 (개방식은 '부산' · '서울'처럼 방향으로 나뉘어요). 모르면 false */
export function isClosedToll(name: string | null | undefined): boolean {
  if (!name) return false
  const t = TABLE.get(normToll(name))
  return !!t && t.rows.length > 0 && t.rows.every((r) => r[1] === '입구' || r[1] === '출구')
}

/**
 * 이 톨게이트의 하이패스 차로 번호. 모르거나 애매하면 null
 * @param name   길안내 톨게이트 이름
 * @param way    고속도로로 들어가는 길('입구') · 나오는 길('출구') · 모름(null)
 * @param hints  방향을 고를 때 쓸 글자들 (안내 문구 · 방면 · 다음 안내 이름 · 목적지)
 */
export function hipassLanesFor(name: string | null | undefined, way: '입구' | '출구' | null, hints: string[]): number[] | null {
  return hipassLaneInfo(name, way, hints)?.lanes ?? null
}

/** 하이패스 차로 번호와 그 방향 전체 차로 수 (차로 그림용). 모르거나 애매하면 null */
export function hipassLaneInfo(name: string | null | undefined, way: '입구' | '출구' | null, hints: string[]): { lanes: number[]; total: number } | null {
  if (!name) return null
  const t = TABLE.get(normToll(name))
  if (!t) return null
  const io = t.rows.filter((r) => r[1] === '입구' || r[1] === '출구')
  const dirRows = t.rows.filter((r) => r[1] !== '입구' && r[1] !== '출구')
  let pick: Row[] = []
  if (io.length && way) pick = io.filter((r) => r[1] === way)
  // 입구 · 출구를 몰라도 둘의 하이패스 차로 번호 · 차로 수가 같으면 그대로
  if (!pick.length && io.length && !way && io.every((r) => same(r[2], io[0][2]) && r[3] === io[0][3])) pick = [io[0]]
  if (!pick.length && dirRows.length) {
    const text = hints.join(' ')
    pick = dirRows.filter((r) => r[1] !== '상행' && r[1] !== '하행' && text.includes(r[1]))
    // 방향을 못 골랐어도 양방향 차로 번호가 같으면 그 번호
    if (pick.length !== 1 && dirRows.every((r) => same(r[2], dirRows[0][2]))) pick = [dirRows[0]]
  }
  if (!pick.length) return null
  // 고른 줄들이 서로 다르면(이름이 겹친 영업소 등) 짐작하지 않아요
  if (!pick.every((r) => same(r[2], pick[0][2]))) return null
  return { lanes: pick[0][2], total: pick[0][3] }
}

/** "하이패스 1, 2차로를 이용하세요." */
export function hipassLaneVoice(lanes: number[] | null) {
  return lanes?.length ? `하이패스 ${lanes.join(', ')}차로를 이용하세요.` : '하이패스 차로를 이용하세요.'
}
