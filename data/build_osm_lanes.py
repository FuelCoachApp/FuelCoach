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

직접 돌릴 때 (입력은 둘 중 하나)
  1) osmium export 결과 (GeoJSON 한 줄에 길 하나, .github/workflows/lane-data.yml 참고)
       python build_osm_lanes.py lanes.geojsonseq --osm-base 2026-12-17T21:00:00Z
  2) Overpass 에서 받은 JSON (out tags geom) — 좁은 지역 시험용
       python build_osm_lanes.py raw/osm_lanes.json
  옵션: --out 타일 폴더 (기본 client/public/data/lanes) · --pack 한 파일로 묶기 (예: lanes.jsonl.gz)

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
        "turn:lanes", "turn:lanes:forward", "turn:lanes:backward", "name")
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
    args = ap.parse_args()

    tiles: dict[str, list] = {}
    n_ways = n_turn = 0
    for wid, tags, coords in read_ways(args.src):
        if tags.get("highway") not in DRIVE or len(coords) < 2:
            continue
        if not any(tags.get(k) for k in LANE_KEYS):
            continue
        t = {k: v for k, v in tags.items() if k in KEEP}
        flat = []
        keys = set()
        for lon, lat in coords:
            flat += [round(lon, 5), round(lat, 5)]
            keys.add(tile_key(lon, lat))
        way = {"id": wid, "t": t, "g": flat}
        for k in keys:  # 칸 경계를 넘는 길은 걸친 칸마다 넣어요 (앱에서 id 로 하나만 써요)
            tiles.setdefault(k, []).append(way)
        n_ways += 1
        n_turn += any(k.startswith("turn:lanes") for k in t)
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
    }
    index = {**meta, "tiles": sorted(tiles)}

    out = Path(args.out)
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    total = 0
    for k, ways in tiles.items():
        ways.sort(key=lambda w: w["id"])
        body = json.dumps({"ways": ways}, ensure_ascii=False, separators=(",", ":"))
        (out / f"{k}.json").write_text(body, encoding="utf-8")
        total += len(body.encode("utf-8"))
    (out / "index.json").write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"[저장] {out} — 길 {n_ways:,}개 (차로 화살표 있는 길 {n_turn:,}개), 칸 {len(tiles):,}개, {total / 1024 / 1024:.1f}MB")

    if args.pack:
        # 첫 줄: 목록, 그다음 줄마다 칸 하나 — client/scripts/laneData.mjs 가 펼쳐요
        with gzip.open(args.pack, "wt", encoding="utf-8", compresslevel=9) as f:
            f.write(json.dumps({"index": index}, ensure_ascii=False, separators=(",", ":")) + "\n")
            for k in sorted(tiles):
                f.write(json.dumps({"k": k, "ways": tiles[k]}, ensure_ascii=False, separators=(",", ":")) + "\n")
        print(f"[묶음] {args.pack} — {Path(args.pack).stat().st_size / 1024 / 1024:.1f}MB")
        Path(args.pack).with_name("lanes-version.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
