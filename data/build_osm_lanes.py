"""
오픈스트리트맵(OSM) 차로 정보 → 앱에 넣는 작은 파일 (client/public/data/osm-lanes.json)

앱은 주행 중에 교차로마다 OSM 서버(overpass-api.de)에 차로 정보를 물어봤는데,
무료 서버라 자주 거절(502 꽉 참 · 406)해서 차로 그림이 안 나오는 일이 많았어요.
→ 천안 차로 정보를 미리 받아 앱에 넣어 두고, 이 범위 밖에서만 서버에 물어봐요. (client/src/lib/osmLanes.ts)

1) 받기 — PowerShell (data\\raw 폴더에서). 서버가 꽉 차면 1~2분 뒤 다시
    $ua = "FuelCoach/1.0 (Baekseok Univ student project)"
    $q = '[out:json][timeout:180];way(36.76,127.07,36.89,127.23)[highway][~"^(lanes|turn:lanes)"~"."];out tags geom;'
    Invoke-WebRequest -UseBasicParsing -UserAgent $ua -Headers @{ Accept = "*/*" } -Uri "https://overpass-api.de/api/interpreter" -Method Post -Body @{ data = $q } -OutFile osm_lanes.json
   (범위 way(남, 서, 북, 동) 를 넓히면 더 넓게 받아요. 천안 전체: way(36.62,126.97,37.00,127.38) — 파일이 커져요)

2) 변환 (data 폴더에서)
    python build_osm_lanes.py raw/osm_lanes.json

데이터 © OpenStreetMap contributors, ODbL (앱 설정 > 오픈소스 라이선스에 표시)
"""
import argparse
import json
import sys
from datetime import date
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "client" / "public" / "data" / "osm-lanes.json"
KEEP = ("highway", "oneway", "junction", "lanes", "lanes:forward", "lanes:backward", "turn:lanes", "turn:lanes:forward", "turn:lanes:backward", "name")


def main():
    ap = argparse.ArgumentParser(description="OSM 차로 정보(Overpass JSON) → 앱용 작은 파일")
    ap.add_argument("src", help="Overpass 에서 받은 JSON (예: raw/osm_lanes.json)")
    ap.add_argument("--out", default=str(OUT))
    ap.add_argument("--area", default="36.76,127.07,36.89,127.23", help="받을 때 쓴 범위 '남,서,북,동' — 앱은 이 안에서만 이 파일을 믿어요")
    args = ap.parse_args()

    try:
        d = json.load(open(args.src, encoding="utf-8"))
    except Exception as err:  # 서버가 꽉 찼을 때 받은 에러 글 등
        sys.exit(f"[오류] JSON 을 읽지 못했어요 — {err}\n       받은 파일 앞부분을 열어 보세요. '502' · 'capacity' 면 1~2분 뒤 다시 받아요.")
    ways = [e for e in d.get("elements", []) if e.get("type") == "way" and e.get("geometry")]
    if not ways:
        sys.exit("[오류] 도로가 하나도 없어요. 범위 · 질의를 확인해 주세요.")

    out_ways, west, south, east, north = [], 999, 999, -999, -999
    n_turn = 0
    for w in ways:
        tags = {k: v for k, v in w.get("tags", {}).items() if k in KEEP}
        if any(k.startswith("turn:lanes") for k in tags):
            n_turn += 1
        flat = []
        for p in w["geometry"]:
            lon, lat = round(p["lon"], 6), round(p["lat"], 6)
            flat += [lon, lat]
            west, east, south, north = min(west, lon), max(east, lon), min(south, lat), max(north, lat)
        out_ways.append({"id": w["id"], "t": tags, "g": flat})

    out = {
        "source": "© OpenStreetMap contributors (ODbL)",
        "osmBase": d.get("osm3s", {}).get("timestamp_osm_base"),
        "builtAt": date.today().isoformat(),
        "bbox": [round(west, 4), round(south, 4), round(east, 4), round(north, 4)],
        # 받을 때 쓴 범위 [서, 남, 동, 북] — 이 안의 교차로는 이 파일로, 밖은 앱이 OSM 서버에 물어봐요
        "area": [float(args.area.split(",")[1]), float(args.area.split(",")[0]), float(args.area.split(",")[3]), float(args.area.split(",")[2])],
        "ways": out_ways,
    }
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    size = Path(args.out).stat().st_size / 1024
    print(f"[저장] {args.out} — 도로 {len(out_ways)}개 (차로 화살표 있는 도로 {n_turn}개), {size:.0f}KB, 범위 {out['bbox']}")


if __name__ == "__main__":
    main()
