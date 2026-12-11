// 노면 색깔 유도선 (고속도로 분기점 · 나들목의 분홍 · 초록 유도선)
// 데이터: 공공데이터포털 '한국도로공사_노면색깔유도선 현황'(15118978, 2026-08-11 기준) — 시설 이름 · 방향 · 왼쪽 · 오른쪽 유도선 색
//   좌표가 없어서 길안내의 IC · JC 이름으로 찾아요. 방향(어느 도시 쪽)을 확실히 못 고르면 짐작하지 않고 null
import data from '../data/colorGuideLines.json'
import type { GuideOnPath } from './guidance'

type Code = 'G' | 'P' | 'B' | 'O' | 'L'
const TABLE = data as unknown as Record<string, [string, string][]>

export type GuideLine = { name: string; color: string }
const LINE: Record<Code, GuideLine> = {
  P: { name: '분홍색', color: '#F25C9A' },
  G: { name: '초록색', color: '#2FA866' },
  L: { name: '연두색', color: '#7FCB5C' },
  B: { name: '파란색', color: '#2F6FD6' },
  O: { name: '주황색', color: '#F08C00' },
}

/** '부평 나들목' · '부평IC' · '서운분기점(인천방향)' → '부평IC' · '서운JC' */
export function normFacility(name: string) {
  return name
    .replace(/\(.*?\)/g, '')
    .replace(/\s/g, '')
    .replace('하이패스나들목', 'IC')
    .replace('나들목', 'IC')
    .replace('분기점', 'JC')
    .replace('영업소', 'TG')
}

/** 이 안내(고속도로 출구 · 분기점)에서 따라갈 유도선 색. 모르거나 애매하면 null */
export function guideLineFor(g: GuideOnPath | null): GuideLine | null {
  if (!g || g.glyph.k !== 'branch') return null
  const side = g.glyph.side
  const names = [g.name ?? '', ...(g.guidance?.match(/[가-힣A-Za-z0-9]+(?:IC|JC|나들목|분기점)/g) ?? [])].map(normFacility).filter(Boolean)
  // 데이터에 'IC · JC' 없이 이름만 적힌 곳도 있어요 ('천안')
  const keys = names.flatMap((n) => [n, n.replace(/(IC|JC|TG)$/, '')])
  const rows = keys.map((n) => TABLE[n]).find((r) => r?.length)
  if (!rows) return null
  // 빠지는 쪽 유도선: 오른쪽으로 빠지면 오른쪽 색, 한 줄(한쪽만 있음)이면 그 색
  const pick = ([, c]: [string, string]) => {
    const [l, r] = [c[0], c[1]]
    const want = side === 'right' ? r : l
    if (want && want !== '-') return want as Code
    const only = [l, r].filter((x) => x !== '-')
    return only.length === 1 ? (only[0] as Code) : null
  }
  const text = `${g.direction ?? ''} ${g.guidance ?? ''}`
  const byDir = rows.filter(([d]) => d && text.includes(d))
  const cands = (byDir.length ? byDir : rows).map(pick).filter((x): x is Code => !!x)
  if (!cands.length) return null
  // 방향을 못 골랐는데 행마다 색이 다르면 짐작하지 않아요
  if (new Set(cands).size > 1) return null
  return LINE[cands[0]]
}
