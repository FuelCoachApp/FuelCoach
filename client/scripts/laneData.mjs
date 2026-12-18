// 차로 타일(전국 오픈스트리트맵 차로 정보) 받기
//   GitHub 릴리스 'lane-data' 의 lanes.jsonl.gz (GitHub Actions '차로 데이터 만들기'가 만들어요, data/build_osm_lanes.py)
//   → public/data/lanes/<칸>.json + index.json 으로 펼쳐요. 타일은 깃에 안 올려요 (.gitignore)
//   - Vercel 빌드: 매번 새로 받아요 (vite.config.ts 의 laneDataPlugin)
//   - 내 컴퓨터: npm run dev / build 때 없으면 한 번 받아요. 새로 받기: npm run lanes
//   - 못 받아도 빌드는 계속해요 (그땐 앱이 교차로마다 OSM 서버에 물어보는 예전 방식으로 동작)
import { gunzipSync } from 'node:zlib'
import { existsSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const LANES_URL = process.env.LANES_URL || 'https://github.com/FuelCoachApp/FuelCoach/releases/download/lane-data/lanes.jsonl.gz'
const TILE_NAME = /^-?\d{1,4}_-?\d{1,4}$/ // 칸 이름만 파일 이름으로 써요 (받은 데이터로 엉뚱한 경로에 쓰지 않게)

/** 받아서 펼치기. 이미 있고 force 가 아니면 그대로 둬요 */
export async function fetchLaneData({ dir, force = false }) {
  if (!force && existsSync(path.join(dir, 'index.json'))) return { kept: true }
  const res = await fetch(LANES_URL, { redirect: 'follow' })
  if (!res.ok) throw new Error(`HTTP ${res.status}${res.status === 404 ? ' — 아직 GitHub Actions 에서 차로 데이터를 안 만들었어요' : ''}`)
  // 통째로 받은 뒤 풀어요 (전국 6MB 남짓 — 받으면서 풀면 Node fetch 가 가끔 멈춰요)
  const text = gunzipSync(Buffer.from(await res.arrayBuffer())).toString('utf8')
  const tmp = `${dir}.tmp`
  await rm(tmp, { recursive: true, force: true })
  await mkdir(tmp, { recursive: true })
  let index = null
  let tiles = 0
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    const o = JSON.parse(line)
    if (o.index) {
      index = o.index
      continue
    }
    if (typeof o.k !== 'string' || !TILE_NAME.test(o.k) || !Array.isArray(o.ways)) continue
    // ways: 오픈스트리트맵 길, m: 국토교통부 표준노드링크 (압축 배열), ms: 그 링크들의 제한속도 — k(칸 이름) 말고 다 그대로
    const { k, ...tile } = o
    await writeFile(path.join(tmp, `${k}.json`), JSON.stringify(tile))
    tiles++
  }
  if (!index || !tiles) throw new Error('받은 파일에 차로 정보가 없어요')
  await writeFile(path.join(tmp, 'index.json'), JSON.stringify(index))
  await rm(dir, { recursive: true, force: true })
  await rename(tmp, dir)
  return { tiles, ways: index.ways, osmBase: index.osmBase }
}

/** Vite 플러그인: 빌드 · 개발 서버 시작할 때 차로 타일 준비 */
export function laneDataPlugin() {
  let dir = ''
  let force = false
  return {
    name: 'fuelcoach-lane-data',
    configResolved(c) {
      dir = path.join(c.publicDir, 'data', 'lanes')
      force = c.command === 'build' && !!process.env.VERCEL
    },
    async buildStart() {
      try {
        const r = await fetchLaneData({ dir, force })
        if (!r.kept) console.log(`[차로 데이터] 받음 — 칸 ${r.tiles}개, 길 ${r.ways?.toLocaleString?.() ?? r.ways}개 (OSM ${r.osmBase ?? '기준 시각 모름'})`)
      } catch (err) {
        console.warn(`[차로 데이터] 못 받았어요 (${err.message}). 차로 그림은 교차로마다 OSM 서버에 물어보는 예전 방식으로 동작해요.`)
      }
    },
  }
}

// npm run lanes — 새로 받기
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'data', 'lanes')
  fetchLaneData({ dir, force: true })
    .then((r) => console.log(`[차로 데이터] 받음 — 칸 ${r.tiles}개, 길 ${r.ways}개 (OSM ${r.osmBase ?? '기준 시각 모름'}) → ${dir}`))
    .catch((err) => {
      console.error(`[차로 데이터] 못 받았어요: ${err.message}`)
      process.exit(1)
    })
}
