"""
오픈스트리트맵(OSM) 차로 정보 → 앱이 쓰는 차로 타일 (전국)

주행 화면 차로 그림(client/src/lib/osmLanes.ts)은 이 타일을 써요.
  - 전국을 0.1° 칸(약 11km × 9km)으로 나눠 칸마다 파일 하나: client/public/data/lanes/<위도칸>_<경도칸>.json
  - 목록 · 출처 · 기준 시각: client/public/data/lanes/index.json
  - 앱은 지금 위치 · 다음 교차로 근처 칸만 받아요 (전국을 한 번에 받지 않아요)

보통은 직접 돌릴 일이 없어요:
  GitHub > Actions > '차로 데이터 만들기 (전국 OSM)' > Run workflow 를 누르면
  전국 OSM(Geofabrik) → 이 스크립트 → 릴리스 'lane-data' 의 lanes.jsonl.gz 로 올라가고,
  화면(client)을 빌드할 때 그걸 받아서 펼쳐요 (client/scripts/laneData.mjs). 타일은 깃에 안 올라가요.

차로 수는 두 군데서 와요
  - 오픈스트리트맵: 차로 수(lanes) + 차로별 화살표(turn:lanes) — 봉사자가 채운 거라 빈 길이 많아요
  - 국토교통부 표준노드링크(공공데이터포털, 이용허락범위 제한 없음): 링크(한 방향)마다 공식 차로수(LANES)
    → 릴리스 'lane-data' 에 zip 을 올려 두면 Actions 가 같이 넣어요 (--nodelink). 앱은 차로 수를 이걸 먼저 봐요

직접 돌릴 때 (입력은 둘 중 하나)
  1) osmium export 결과 (GeoJSON 한 줄에 길 하나, .github/workflows/lane-data.yml 참고)
       python build_osm_lanes.py lanes.geojsonseq --osm-base 2026-12-17T21:00:00Z
  2) Overpass 에서 받은 JSON (out tags geom) — 좁은 지역 시험용
       python build_osm_lanes.py raw/osm_lanes.json
  옵션: --out 타일 폴더 (기본 client/public/data/lanes) · --pack 한 파일로 묶기 (예: lanes.jsonl.gz)
        --nodelink 표준노드링크 zip (pip install pyshp pyproj 필요)

데이터 © OpenStreetMap contributors, Open Database License(ODbL) 1.0 — 이 타일도 ODbL 이에요 (앱 설정 > 오픈소스 라이선스에 표시)
"""
import argparse
import gzip
import json
import math
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "client" / "public" / "data" / "lanes"
# 칸 크기: 1° 를 10칸 (앱 lib/osmLanes.ts TILE_PER_DEG 과 같아야 해요)
TILE_PER_DEG = 10
KEEP = ("highway", "oneway", "junction", "lanes", "lanes:forward", "lanes:backward",
        "turn:lanes", "turn:lanes:forward", "turn:lanes:backward", "name", "src", "maxspeed")
LANE_KEYS = ("lanes", "lanes:forward", "lanes:backward", "turn:lanes", "turn:lanes:forward", "turn:lanes:backward")
# 차가 다니는 길만 (인도 · 자전거길 · 공사 중 · 계획 도로는 빼요)
DRIVE = {
    "motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential",
    "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link",
    "living_street", "service", "road",
}
SOURCE = "© OpenStreetMap contributors"
LICENSE = "ODbL 1.0 (https://www.openstreetmap.org/copyright)"


def tile_key(lon: float, lat: float) -> str:
    return f"{math.floor(lat * TILE_PER_DEG)}_{math.floor(lon * TILE_PER_DEG)}"


def read_ways(src: str):
    """(id, tags, [[lon, lat], ...]) 를 하나씩 — osmium geojsonseq 또는 Overpass JSON"""
    with open(src, "rb") as f:
        head = f.read(4096).lstrip(b"\x1e \t\r\n")
    if head.startswith(b"{") and b'"elements"' in head:  # Overpass JSON (한 덩어리)
        try:
            d = json.load(open(src, encoding="utf-8"))
        except Exception as err:
            sys.exit(f"[오류] JSON 을 읽지 못했어요 — {err}\n       서버가 꽉 찼을 때 받은 에러 글일 수 있어요. 1~2분 뒤 다시 받아요.")
        for e in d.get("elements", []):
            if e.get("type") == "way" and e.get("geometry"):
                yield e["id"], e.get("tags", {}), [[p["lon"], p["lat"]] for p in e["geometry"]]
        return
    with open(src, encoding="utf-8") as f:  # osmium export -f geojsonseq (한 줄에 하나)
        for line in f:
            line = line.strip("\x1e \t\r\n")
            if not line:
                continue
            ft = json.loads(line)
            g = ft.get("geometry") or {}
            if g.get("type") != "LineString":
                continue
            fid = str(ft.get("id", ""))
            if not fid.startswith("w"):
                continue
            yield int(fid[1:]), ft.get("properties") or {}, g["coordinates"]


# 표준노드링크 도로등급(ROAD_RANK) → 비슷한 OSM 도로 종류 (차가 다니는 길 거르기용)
MOCT_RANK = {"101": "motorway", "102": "motorway", "103": "trunk", "104": "primary", "105": "secondary",
             "106": "secondary", "107": "tertiary", "108": "road"}


def simplify(pts, tol_m=2.0):
    """더글라스-포커: tol_m 미터 안으로 꺾이는 점은 빼요 (파일 크기 줄이기)"""
    if len(pts) < 3:
        return pts
    lat0 = math.radians(pts[0][1])
    kx, ky = 111320 * math.cos(lat0), 110540

    def dist(p, a, b):
        ax, ay = (a[0] - p[0]) * kx, (a[1] - p[1]) * ky
        bx, by = (b[0] - p[0]) * kx, (b[1] - p[1]) * ky
        dx, dy = bx - ax, by - ay
        L = dx * dx + dy * dy
        t = 0 if L == 0 else max(0, min(1, -(ax * dx + ay * dy) / L))
        return math.hypot(ax + t * dx, ay + t * dy)

    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        best, bi = 0, -1
        for k in range(i + 1, j):
            d = dist(pts[k], pts[i], pts[j])
            if d > best:
                best, bi = d, k
        if best > tol_m:
            keep[bi] = True
            stack += [(i, bi), (bi, j)]
    return [p for p, k in zip(pts, keep) if k]


def read_nodelink(zpath: str, min_lanes: int = 2):
    """국토교통부 표준노드링크 zip 의 MOCT_LINK → (id, tags, [[lon, lat], ...])
    링크는 한 방향 (그려진 순서 = 달리는 방향, 방향마다 따로 그려진 선), LANES = 그 방향 차로 수. id 는 OSM 과 안 겹치게 음수
    min_lanes 미만은 빼요 — 전국 158만 링크 중 73%가 1차로라, 다 넣으면 Vercel 무료 정적 파일 한도(100MB)를 넘어요
    (1차로 길은 어차피 차로 띠를 안 띄워요)"""
    import io
    import zipfile
    try:
        import shapefile
        from pyproj import CRS, Transformer
    except ImportError:
        sys.exit("[오류] 표준노드링크를 읽으려면: pip install pyshp pyproj")
    z = zipfile.ZipFile(zpath)
    names = z.namelist()
    shp = next((n for n in names if n.upper().endswith("MOCT_LINK.SHP")), None)
    if not shp:
        sys.exit(f"[오류] {zpath} 안에 MOCT_LINK.shp 가 없어요 (들어 있는 것: {names[:10]})")
    base = shp[:-4]

    def part(ext):
        n = next((n for n in names if n[:-4] == base and n.lower().endswith(ext)), None)
        return z.read(n) if n else None

    prj = part(".prj")
    crs = CRS.from_wkt(prj.decode("utf-8", "replace")) if prj else CRS.from_epsg(5186)
    tf = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
    r = shapefile.Reader(shp=io.BytesIO(part(".shp")), shx=io.BytesIO(part(".shx")), dbf=io.BytesIO(part(".dbf")),
                         encoding="cp949", encodingErrors="replace")
    fields = [f[0].upper() for f in r.fields[1:]]
    if "LANES" not in fields or "LINK_ID" not in fields:
        sys.exit(f"[오류] MOCT_LINK 에 LANES · LINK_ID 칸이 없어요 (칸: {fields})")
    iL, iID = fields.index("LANES"), fields.index("LINK_ID")
    iS = fields.index("MAX_SPD") if "MAX_SPD" in fields else None
    iR = fields.index("ROAD_RANK") if "ROAD_RANK" in fields else None
    for sr in r.iterShapeRecords():
        rec = sr.record
        try:
            lanes = int(rec[iL] or 0)
            lid = int(str(rec[iID]).strip())
        except ValueError:
            continue
        pts = sr.shape.points
        if lanes < min_lanes or lanes > 12 or len(pts) < 2:
            continue
        xs, ys = zip(*pts)
        lon, lat = tf.transform(xs, ys)
        coords = simplify([[a, b] for a, b in zip(lon, lat)])
        rank = str(rec[iR]).strip() if iR is not None else ""
        tags = {"highway": MOCT_RANK.get(rank, "road"), "oneway": "yes", "lanes": str(lanes), "src": "moct"}
        # 제한속도(MAX_SPD): 20 미만(10 등)은 연결로 · 주차장 같은 자리표시라 빼요
        try:
            spd = int(rec[iS] or 0) if iS is not None else 0
        except ValueError:
            spd = 0
        if 20 <= spd <= 130:
            tags["maxspeed"] = str(spd)
        yield -lid, tags, coords


def osm_base_of(src: str):
    if src.endswith(".json"):
        try:
            return json.load(open(src, encoding="utf-8")).get("osm3s", {}).get("timestamp_osm_base")
        except Exception:
            return None
    return None


def main():
    ap = argparse.ArgumentParser(description="OSM 차로 정보 → 앱용 차로 타일 (전국)")
    ap.add_argument("src", help="osmium geojsonseq 또는 Overpass JSON")
    ap.add_argument("--out", default=str(OUT), help="타일 폴더 (안에 있던 타일은 지우고 새로 써요)")
    ap.add_argument("--pack", help="타일을 한 파일로 묶어서도 저장 (예: lanes.jsonl.gz) — 릴리스에 올리는 것")
    ap.add_argument("--osm-base", help="OSM 데이터 기준 시각 (osmium fileinfo 의 replication timestamp)")
    ap.add_argument("--nodelink", help="국토교통부 표준노드링크 zip (MOCT_LINK.shp 가 들어 있는 것) — 공식 차로 수")
    args = ap.parse_args()

    tiles: dict[str, list] = {}
    moct: dict[str, list] = {}  # 칸 → 표준노드링크 압축 배열 [차로수, x0, y0, dx1, dy1, ...] (좌표 1e-5도 정수, 앞 점과의 차이)
    moct_spd: dict[str, list] = {}  # 칸 → 같은 순서의 제한속도 (0 = 모름) — 예전 앱이 'm' 을 그대로 읽게 따로 둬요
    n_ways = n_turn = n_moct = 0
    sources = [read_ways(args.src)] + ([read_nodelink(args.nodelink)] if args.nodelink else [])
    for wid, tags, coords in (w for src in sources for w in src):
        if tags.get("highway") not in DRIVE or len(coords) < 2:
            continue
        if not any(tags.get(k) for k in LANE_KEYS):
            continue
        t = {k: v for k, v in tags.items() if k in KEEP}
        keys = {tile_key(lon, lat) for lon, lat in coords}
        if t.get("src") == "moct":
            xs = [round(lon * 1e5) for lon, _ in coords]
            ys = [round(lat * 1e5) for _, lat in coords]
            arr = [int(t["lanes"]), xs[0], ys[0]]
            for i in range(1, len(xs)):
                arr += [xs[i] - xs[i - 1], ys[i] - ys[i - 1]]
            for k in keys:
                moct.setdefault(k, []).append(arr)
                moct_spd.setdefault(k, []).append(int(t.get("maxspeed", 0)))
            n_ways += 1
            n_moct += 1
            continue
        flat = []
        for lon, lat in coords:
            flat += [round(lon, 5), round(lat, 5)]
        way = {"id": wid, "t": t, "g": flat}
        for k in keys:  # 칸 경계를 넘는 길은 걸친 칸마다 넣어요 (앱에서 id 로 하나만 써요)
            tiles.setdefault(k, []).append(way)
        n_ways += 1
        n_turn += any(k.startswith("turn:lanes") for k in t)
        n_moct += t.get("src") == "moct"
    if not n_ways:
        sys.exit("[오류] 차로 정보가 있는 길이 하나도 없어요. 입력 파일을 확인해 주세요.")

    meta = {
        "source": SOURCE,
        "license": LICENSE,
        "osmBase": args.osm_base or osm_base_of(args.src),
        "builtAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "tilePerDeg": TILE_PER_DEG,
        "ways": n_ways,
        "turnWays": n_turn,
        "moctLinks": n_moct,
        "moctSource": Path(args.nodelink).name if args.nodelink else None,
    }
    all_keys = sorted(set(tiles) | set(moct))
    index = {**meta, "tiles": all_keys}

    out = Path(args.out)
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    def tile_body(k):
        ways = sorted(tiles.get(k, []), key=lambda w: w["id"])
        return {"ways": ways, **({"m": moct[k], "ms": moct_spd[k]} if k in moct else {})}

    total = 0
    for k in all_keys:
        body = json.dumps(tile_body(k), ensure_ascii=False, separators=(",", ":"))
        (out / f"{k}.json").write_text(body, encoding="utf-8")
        total += len(body.encode("utf-8"))
    (out / "index.json").write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"[저장] {out} — 길 {n_ways:,}개 (차로 화살표 있는 길 {n_turn:,}개, 표준노드링크 {n_moct:,}개), 칸 {len(all_keys):,}개, {total / 1024 / 1024:.1f}MB")
    if total > 80 * 1024 * 1024:
        print("[주의] 80MB 가 넘어요 — Vercel 무료(Hobby) 정적 파일 한도 100MB 에 가까워요")

    if args.pack:
        # 첫 줄: 목록, 그다음 줄마다 칸 하나 — client/scripts/laneData.mjs 가 펼쳐요
        with gzip.open(args.pack, "wt", encoding="utf-8", compresslevel=9) as f:
            f.write(json.dumps({"index": index}, ensure_ascii=False, separators=(",", ":")) + "\n")
            for k in all_keys:
                f.write(json.dumps({"k": k, **tile_body(k)}, ensure_ascii=False, separators=(",", ":")) + "\n")
        print(f"[묶음] {args.pack} — {Path(args.pack).stat().st_size / 1024 / 1024:.1f}MB")
        Path(args.pack).with_name("lanes-version.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
