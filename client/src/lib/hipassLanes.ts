// 톨게이트(영업소) 하이패스 차로 번호 — "하이패스 1, 2차로를 이용하세요."
// 데이터: 한국도로공사 고속도로 공공데이터 포털 '영업소 차로 운영현황'(tolofCrgwOpPrss, 2026-12-21 다시 받음) — 871줄 중 하이패스 차로가 있는 721줄 · 381곳
//   영업소 이름 · IC형/본선형 · 방향(입구 · 출구 또는 '부산' 같은 도시) · 하이패스 차로 번호 · 운영 차로 수
//   하이패스 = 차로 기기 이름에 '하이패스'가 들어간 차로 전부: 하이패스 · 다차로하이패스(2 · 3 · 4차로형) · 하이패스+TCS 혼용 ·
//     화물차-하이패스 · 화물차-하이패스+TCS (화물차 차로도 하이패스 단말기가 있으면 승용차가 지나갈 수 있어요)
//   미운영(토목차로 · 운영가능) · 토목차로 · 빈 번호는 빼고, 운영하는 차로만 왼쪽부터 1, 2, 3 … 다시 세요
//   예전(12-20)엔 공사 차로 번호를 그대로 써서 닫힌 차로까지 칸으로 그렸어요
//     (북수원 입구: 공사 번호 1~7 중 3 · 4번 미운영 → 실제 5차로, 하이패스 1 · 2 · 6번 → 1 · 2 · 4차로)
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
