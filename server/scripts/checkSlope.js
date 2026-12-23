// 오르막 · 내리막(경사) 데이터 점검 (server 폴더에서 실행 — 내 컴퓨터에서, 인터넷 필요)
//
//   node scripts/checkSlope.js                          미리 넣어 둔 시험 경로(천안 · 수원)로 점검
//   node scripts/checkSlope.js 36.8394,127.1500 36.8101,127.1466 백석대-천안역    내가 고른 출발 · 도착 (위도,경도)
//   node scripts/checkSlope.js --demo                   인터넷 없이 가짜 자료로 보고서 모양만 확인
//
// 하는 일 (앱이 쓰는 서버 코드를 그대로 불러서 — services/slope.js · elevation.js · kakao.js):
//   1) 카카오 길찾기로 경로를 받고 (server/.env 의 KAKAO_REST_API_KEY)
//   2) 앱과 똑같이 Open-Meteo 고도(Copernicus 90m)로 경사를 계산하고 → 내리막 코칭 지점
//   3) 다른 고도 자료(Open Topo Data · SRTM 30m)로 같은 점들의 높이를 받아 비교하고
//   4) 오픈스트리트맵에서 다리 · 터널 · 고가 · 지하차도를 찾아 그 구간 표시 (고도 자료는 땅 높이라 다리 · 터널에선 틀려요)
//   5) 200m 구간마다 두 자료의 경사 · 차이 · 의심 표시 → slope-check/<이름>.csv · .html (높이 그래프)
//
// 판정 (구간마다):
//   일치: 두 자료 경사 차이 1.5%p 안
//   차이 큼: 1.5%p 넘게 다름 / 방향 반대: 한쪽은 오르막(+2% 넘게), 한쪽은 내리막(-2% 넘게)
//   다리·터널: 그 구간 경사는 믿기 어려워요 (실제 도로는 평평하게 지나가요)
//   너무 가파름: 12% 넘게 (큰길엔 거의 없어요 — 자료 오류일 가능성)
// 무료 공개 API 라 천천히 불러요 (Open Topo Data 1초에 1번 · 하루 1000번). 국토지리정보원 DEM 은 쓰지 않아요 (국외 반출 문제)
const fs = require('node:fs');
const path = require('node:path');

const OUT_DIR = path.join(__dirname, '..', 'slope-check');
const SEG_M = 200;
const OTD_URL = 'https://api.opentopodata.org/v1/srtm30m';
const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';

// 시험 경로: 고개 · 다리 · 지하차도가 섞인 곳 (위도, 경도)
const SAMPLES = [
  { name: '백석대-천안역', from: [36.8394, 127.15], to: [36.8101, 127.1466] },
  { name: '천안IC-독립기념관', from: [36.8311, 127.173], to: [36.7839, 127.2228] },
  { name: '천안시청-각원사', from: [36.8151, 127.1139], to: [36.8366, 127.1727] },
  { name: '파장동-북수원IC-광교', from: [37.309, 126.9946], to: [37.2858, 127.0565] },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (g) => (g === null || g === undefined || Number.isNaN(g) ? '' : (g * 100).toFixed(1));

/* ---------- 다른 고도 자료: Open Topo Data (SRTM 30m) ---------- */
async function srtmElevations(points) {
  const out = new Array(points.length).fill(null);
  for (let i = 0; i < points.length; i += 100) {
    const batch = points.slice(i, i + 100);
    const locations = batch.map(([x, y]) => `${y.toFixed(6)},${x.toFixed(6)}`).join('|');
    let ok = false;
    for (let attempt = 0; attempt < 3 && !ok; attempt += 1) {
      try {
        const res = await fetch(`${OTD_URL}?locations=${encodeURIComponent(locations)}`, { signal: AbortSignal.timeout(15000) });
        if (res.status === 429) {
          await sleep(2000);
          continue;
        }
        const body = await res.json();
        (body.results || []).forEach((r, k) => {
          out[i + k] = Number.isFinite(r.elevation) ? r.elevation : null;
        });
        ok = true;
      } catch {
        await sleep(1500);
      }
    }
    await sleep(1100); // 1초에 1번까지
  }
  return out;
}

/* ---------- 다리 · 터널 (오픈스트리트맵) ---------- */
async function bridgesAndTunnels(pts) {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const bbox = [Math.min(...ys) - 0.002, Math.min(...xs) - 0.002, Math.max(...ys) + 0.002, Math.max(...xs) + 0.002].map((v) => v.toFixed(5)).join(',');
  const q = `[out:json][timeout:25];(way[highway][bridge~"yes|viaduct"](${bbox});way[highway][tunnel~"yes|building_passage"](${bbox});way[highway][layer~"^-"](${bbox}););out tags geom;`;
  try {
    const res = await fetch(OVERPASS_URL, { method: 'POST', body: new URLSearchParams({ data: q }), signal: AbortSignal.timeout(30000) });
    const body = await res.json();
    return (body.elements || []).map((w) => ({
      kind: w.tags?.tunnel && w.tags.tunnel !== 'no' ? '터널·지하' : '다리·고가',
      name: w.tags?.name || '',
      g: (w.geometry || []).map((n) => [n.lon, n.lat]),
    }));
  } catch (err) {
    console.warn(`  (다리 · 터널을 못 받았어요: ${err.message} — 표시 없이 계속)`);
    return [];
  }
}

function distToSegM(p, a, b) {
  const kx = 111320 * Math.cos((p[1] * Math.PI) / 180);
  const ax = (a[0] - p[0]) * kx;
  const ay = (a[1] - p[1]) * 110540;
  const bx = (b[0] - p[0]) * kx;
  const by = (b[1] - p[1]) * 110540;
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(ax + t * dx, ay + t * dy);
}
function structureAt(p, structs) {
  for (const s of structs) for (let i = 0; i + 1 < s.g.length; i += 1) if (distToSegM(p, s.g[i], s.g[i + 1]) < 12) return s
  return null;
}

/* ---------- 고르게 (앱과 같은 방식: 가운데 값 3 → 120m 이동 평균) ---------- */
function smoothLike(values, step) {
  const filled = values.slice();
  const known = filled.map((v, i) => (v === null ? -1 : i)).filter((i) => i >= 0);
  if (!known.length) return null;
  for (let i = 0; i < filled.length; i += 1) {
    if (filled[i] !== null) continue;
    const prev = [...known].reverse().find((k) => k < i);
    const next = known.find((k) => k > i);
    filled[i] = prev === undefined ? filled[next] : next === undefined ? filled[prev] : filled[prev] + ((filled[next] - filled[prev]) * (i - prev)) / (next - prev);
  }
  const med = filled.map((v, i) => (i === 0 || i === filled.length - 1 ? v : [filled[i - 1], v, filled[i + 1]].sort((a, b) => a - b)[1]));
  const h = Math.max(1, Math.round(60 / step));
  return med.map((_, i) => {
    let sum = 0;
    let n = 0;
    for (let k = Math.max(0, i - h); k <= Math.min(med.length - 1, i + h); k += 1) {
      sum += med[k];
      n += 1;
    }
    return sum / n;
  });
}

/* ---------- 한 경로 점검 ---------- */
async function checkRoute({ name, path: routePath, demo }) {
  const { analyzeSlopes } = require('../src/services/slope');
  console.log(`\n[${name}] 경로 ${(require('../src/services/pathGeo').cumulative(routePath).at(-1) / 1000).toFixed(1)}km`);
  const a = await analyzeSlopes(routePath);
  if (!a.profile) {
    console.log('  Open-Meteo 고도를 못 받았어요 (앱도 이 경로는 경사 코칭 없이 안내해요). 인터넷 · 방화벽을 확인해 주세요.');
    return null;
  }
  const { s, p, e, step } = a.profile;
  console.log(`  고도 점 ${s.length}개 (간격 ${Math.round(step)}m) · 내리막 코칭 지점 ${a.points.length}개`);

  const srtmRaw = demo ? demo.srtm(p) : await srtmElevations(p);
  const srtm = smoothLike(srtmRaw, step);
  const structs = demo ? demo.structs : await bridgesAndTunnels(p);
  const onStruct = p.map((pt) => structureAt(pt, structs));

  // 200m 구간
  const rows = [];
  let i0 = 0;
  while (i0 < s.length - 1) {
    let i1 = i0;
    while (i1 < s.length - 1 && s[i1] - s[i0] < SEG_M) i1 += 1;
    const len = Math.max(1, s[i1] - s[i0]);
    const gA = (e[i1] - e[i0]) / len;
    const gB = srtm ? (srtm[i1] - srtm[i0]) / len : null;
    const st = onStruct.slice(i0, i1 + 1).find(Boolean) || null;
    const flags = [];
    if (st) flags.push(`${st.kind}${st.name ? `(${st.name})` : ''}`);
    if (Math.abs(gA) > 0.12) flags.push('너무 가파름');
    if (gB !== null) {
      if (Math.sign(gA) !== Math.sign(gB) && Math.abs(gA) > 0.02 && Math.abs(gB) > 0.02) flags.push('방향 반대');
      else if (Math.abs(gA - gB) > 0.015) flags.push('차이 큼');
    }
    rows.push({ fromM: Math.round(s[i0]), toM: Math.round(s[i1]), at: p[i0], gA, gB, flags, struct: !!st });
    i0 = i1;
  }

  // 코칭 지점 (앱이 '발을 떼세요' 하는 내리막) — 두 번째 자료로도 내리막인지
  const coach = a.points.map((pt) => {
    const k = s.findIndex((v) => v >= pt.alongM);
    const k2 = s.findIndex((v) => v >= pt.alongM + Math.min(pt.attrs.lengthM, 600));
    const gB = srtm && k >= 0 && k2 > k ? (srtm[k2] - srtm[k]) / Math.max(1, s[k2] - s[k]) : null;
    const st = onStruct.slice(Math.max(0, k), k2 > 0 ? k2 + 1 : undefined).find(Boolean);
    const verdict = st ? '의심 (다리·터널 구간)' : gB === null ? '비교 못 함' : gB <= -0.02 ? '확인됨' : gB < 0 ? '약하게 맞음' : '의심 (다른 자료는 내리막 아님)';
    return { alongM: pt.alongM, gradePct: pt.attrs.gradePct, lengthM: pt.attrs.lengthM, dropM: pt.attrs.dropM, srtmPct: gB === null ? null : gB * 100, verdict, lat: pt.y, lng: pt.x };
  });

  // 요약
  const n = rows.length;
  const cnt = (f) => rows.filter((r) => r.flags.some((x) => x.startsWith(f))).length;
  const both = rows.filter((r) => r.gB !== null && !r.struct);
  const mae = both.length ? both.reduce((sum, r) => sum + Math.abs(r.gA - r.gB), 0) / both.length : null;
  const summary = {
    name,
    segments: n,
    agreeRate: both.length ? both.filter((r) => Math.abs(r.gA - r.gB) <= 0.015).length / both.length : null,
    meanAbsDiffPct: mae === null ? null : mae * 100,
    opposite: cnt('방향 반대'),
    bigDiff: cnt('차이 큼'),
    struct: rows.filter((r) => r.struct).length,
    tooSteep: cnt('너무 가파름'),
    coach,
  };
  console.log(
    `  200m 구간 ${n}개: 두 자료 일치 ${summary.agreeRate === null ? '-' : Math.round(summary.agreeRate * 100) + '%'}` +
      ` · 평균 차이 ${summary.meanAbsDiffPct === null ? '-' : summary.meanAbsDiffPct.toFixed(1) + '%p'}` +
      ` · 방향 반대 ${summary.opposite} · 차이 큼 ${summary.bigDiff} · 다리·터널 ${summary.struct} · 너무 가파름 ${summary.tooSteep}`,
  );
  for (const c of coach) console.log(`  내리막 코칭 ${(c.alongM / 1000).toFixed(2)}km: ${c.gradePct}% · ${c.lengthM}m · SRTM ${c.srtmPct === null ? '-' : c.srtmPct.toFixed(1) + '%'} → ${c.verdict}`);

  writeReport(name, { s, e, srtm, onStruct, rows, coach, summary });
  return summary;
}

/* ---------- 보고서 (CSV · HTML 그래프) ---------- */
function writeReport(name, { s, e, srtm, onStruct, rows, coach, summary }) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const safe = name.replace(/[^\p{L}\p{N}_-]+/gu, '_');
  const csv = [
    '시작m,끝m,위도,경도,경사_OpenMeteo_%,경사_SRTM_%,차이_%p,표시',
    ...rows.map((r) => [r.fromM, r.toM, r.at[1].toFixed(6), r.at[0].toFixed(6), pct(r.gA), pct(r.gB), r.gB === null ? '' : ((r.gA - r.gB) * 100).toFixed(1), `"${r.flags.join(' / ')}"`].join(',')),
  ].join('\n');
  fs.writeFileSync(path.join(OUT_DIR, `${safe}.csv`), '\uFEFF' + csv); // 엑셀에서 한글이 안 깨지게 BOM

  // 높이 그래프 (SVG)
  const W = 960;
  const H = 300;
  const all = [...e, ...(srtm || [])].filter(Number.isFinite);
  const lo = Math.min(...all) - 5;
  const hi = Math.max(...all) + 5;
  const X = (v) => 40 + ((W - 60) * v) / Math.max(1, s.at(-1));
  const Y = (v) => H - 30 - ((H - 50) * (v - lo)) / Math.max(1, hi - lo);
  const line = (vals, color) => `<polyline fill="none" stroke="${color}" stroke-width="2" points="${vals.map((v, i) => `${X(s[i]).toFixed(1)},${Y(v).toFixed(1)}`).join(' ')}"/>`;
  const bands = [];
  for (let i = 0; i < s.length; i += 1) {
    if (!onStruct[i]) continue;
    let j = i;
    while (j + 1 < s.length && onStruct[j + 1]) j += 1;
    bands.push(`<rect x="${X(s[i]).toFixed(1)}" y="10" width="${Math.max(2, X(s[j]) - X(s[i])).toFixed(1)}" height="${H - 40}" fill="${onStruct[i].kind.startsWith('터널') ? '#7a5af533' : '#f5a62333'}"/>`);
    i = j;
  }
  const marks = coach.map((c) => `<g><line x1="${X(c.alongM)}" x2="${X(c.alongM)}" y1="10" y2="${H - 30}" stroke="${c.verdict === '확인됨' ? '#1a9e5a' : '#d64545'}" stroke-dasharray="4 3"/><text x="${X(c.alongM) + 4}" y="22" font-size="11" fill="#333">${c.gradePct}%</text></g>`);
  const svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" style="background:#fff;border:1px solid #ddd">${bands.join('')}${line(e, '#2cc7b4')}${srtm ? line(srtm, '#3b6fd8') : ''}${marks.join('')}
    <text x="40" y="${H - 8}" font-size="11" fill="#666">0km</text><text x="${W - 60}" y="${H - 8}" font-size="11" fill="#666">${(s.at(-1) / 1000).toFixed(1)}km</text>
    <text x="4" y="${Y(hi - 5) + 4}" font-size="11" fill="#666">${Math.round(hi - 5)}m</text><text x="4" y="${Y(lo + 5) + 4}" font-size="11" fill="#666">${Math.round(lo + 5)}m</text></svg>`;
  const bad = rows.filter((r) => r.flags.length);
  const html = `<!doctype html><meta charset="utf-8"><title>경사 점검 · ${name}</title>
<style>body{font-family:system-ui,sans-serif;max-width:1000px;margin:24px auto;padding:0 16px;color:#222}table{border-collapse:collapse;width:100%;font-size:13px}td,th{border-bottom:1px solid #eee;padding:4px 6px;text-align:right}th{background:#f6f7f8}td:last-child,th:last-child{text-align:left}.k{display:inline-block;width:12px;height:12px;border-radius:2px;margin:0 4px 0 12px;vertical-align:-1px}</style>
<h1>경사 점검 · ${name}</h1>
<p>200m 구간 ${summary.segments}개 · 두 자료 일치 <b>${summary.agreeRate === null ? '-' : Math.round(summary.agreeRate * 100) + '%'}</b> · 평균 차이 ${summary.meanAbsDiffPct === null ? '-' : summary.meanAbsDiffPct.toFixed(1) + '%p'} · 방향 반대 ${summary.opposite} · 차이 큼 ${summary.bigDiff} · 다리·터널 ${summary.struct} · 너무 가파름 ${summary.tooSteep}</p>
<p><span class="k" style="background:#2cc7b4"></span>앱이 쓰는 고도 (Open-Meteo · Copernicus 90m, 고르게)<span class="k" style="background:#3b6fd8"></span>비교 고도 (SRTM 30m)<span class="k" style="background:#f5a62366"></span>다리·고가<span class="k" style="background:#7a5af566"></span>터널·지하차도 · 점선: 내리막 코칭 지점 (초록 확인됨 · 빨강 의심)</p>
${svg}
<h2>내리막 코칭 지점 ${coach.length}개</h2>
<table><tr><th>위치</th><th>앱 경사</th><th>길이</th><th>내려가는 높이</th><th>SRTM 경사</th><th>판정</th></tr>
${coach.map((c) => `<tr><td>${(c.alongM / 1000).toFixed(2)}km</td><td>${c.gradePct}%</td><td>${c.lengthM}m</td><td>${c.dropM ?? ''}m</td><td>${c.srtmPct === null ? '-' : c.srtmPct.toFixed(1) + '%'}</td><td>${c.verdict} <a href="https://map.kakao.com/link/map/${c.lat},${c.lng}" target="_blank">지도</a></td></tr>`).join('')}</table>
<h2>표시된 구간 ${bad.length}개</h2>
<table><tr><th>구간</th><th>앱 경사</th><th>SRTM 경사</th><th>차이</th><th>표시</th></tr>
${bad.map((r) => `<tr><td>${(r.fromM / 1000).toFixed(2)}~${(r.toM / 1000).toFixed(2)}km</td><td>${pct(r.gA)}%</td><td>${pct(r.gB)}%</td><td>${r.gB === null ? '' : ((r.gA - r.gB) * 100).toFixed(1) + '%p'}</td><td>${r.flags.join(' / ')} <a href="https://map.kakao.com/link/map/${r.at[1]},${r.at[0]}" target="_blank">지도</a></td></tr>`).join('')}</table>`;
  fs.writeFileSync(path.join(OUT_DIR, `${safe}.html`), html);
  console.log(`  → ${path.relative(process.cwd(), path.join(OUT_DIR, `${safe}.html`))} (그래프) · .csv (엑셀)`);
}

/* ---------- 가짜 자료 (--demo: 인터넷 없이 보고서 모양 확인) ---------- */
function demoSetup() {
  const elevation = require('../src/services/elevation');
  const hill = ([x, y]) => 60 + 40 * Math.sin((y - 36.8) * 400) + 25 * Math.cos((x - 127.1) * 300);
  // 앱 고도 (Open-Meteo 대신)
  elevation.elevationsAt = async (pts) => ({ elevations: pts.map(hill), source: 'open-meteo' });
  require.cache[require.resolve('../src/services/elevation')].exports = elevation;
  const pathPts = [];
  for (let i = 0; i <= 300; i += 1) pathPts.push([127.1 + i * 0.00012, 36.8 + i * 0.00009 + 0.0003 * Math.sin(i / 20)]);
  return {
    path: pathPts,
    srtm: (pts) => pts.map((p, i) => hill(p) + 3 * Math.sin(i / 7) + (i > 200 && i < 230 ? -12 : 0)),
    structs: [{ kind: '다리·고가', name: '가짜교', g: pathPts.slice(120, 140) }],
  };
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--demo') {
    const demo = demoSetup();
    await checkRoute({ name: '데모', path: demo.path, demo });
    return;
  }
  const routes =
    args.length >= 2
      ? [{ name: args[2] || '내 경로', from: args[0].split(',').map(Number), to: args[1].split(',').map(Number) }]
      : SAMPLES;
  for (const r of routes) {
    if (r.from.some(Number.isNaN) || r.to.some(Number.isNaN)) {
      console.log('출발 · 도착은 36.8394,127.1500 처럼 "위도,경도" 로 적어 주세요.');
      process.exitCode = 1;
      return;
    }
  }
  const config = require('../src/config'); // server/.env 를 읽어요 (KAKAO_REST_API_KEY)
  if (!config.kakaoKey) throw new Error('server/.env 에 KAKAO_REST_API_KEY 가 없어요.');
  const { getDirections } = require('../src/services/kakao');
  const summaries = [];
  for (const r of routes) {
    try {
      const [route] = await getDirections({ origin: { x: r.from[1], y: r.from[0] }, destination: { x: r.to[1], y: r.to[0] } });
      const sum = await checkRoute({ name: r.name, path: route.path });
      if (sum) summaries.push(sum);
    } catch (err) {
      console.log(`\n[${r.name}] 건너뜀: ${err.message}`);
    }
  }
  if (summaries.length > 1) {
    console.log('\n===== 전체 =====');
    const coach = summaries.flatMap((x) => x.coach);
    const ok = coach.filter((c) => c.verdict === '확인됨' || c.verdict === '약하게 맞음').length;
    console.log(`내리막 코칭 지점 ${coach.length}개 중 다른 자료로도 내리막: ${ok}개${coach.length ? ` (${Math.round((ok / coach.length) * 100)}%)` : ''}`);
    console.log(`slope-check 폴더의 .html 을 열어 그래프를 보고, 결과(콘솔 내용)를 그대로 보내 주세요.`);
  }
}

main().catch((err) => {
  console.error(`[오류] ${err.message}`);
  process.exitCode = 1;
});
