"""
천안 단속카메라가 '어느 방향으로 달리는 차'를 찍는지 계산해서 앱 데이터에 넣어요.
(client/src/data/cheonanCameras.json 의 dirs — 도, 북=0. 모르면 null = 양방향으로 안내)

어떻게 (2026-12-21 부터 카카오 없이 — 전국 카메라와 같은 방법, camera_dirs.py):
  공공데이터 '설치장소' 글에 "(북일고야구장→두정역사거리)" 처럼 화살표가 있으면 두 지명을
  국토교통부 표준노드링크(노드 · 도로 이름)와 오픈스트리트맵 장소 이름에서 찾아,
  카메라가 선 길의 두 방향 중 B 쪽(A 에서 멀어지는 쪽)을 카메라 방향으로 써요.
    - A · B 가 서로 다른 방향을 가리키면 믿을 수 없어서 null
  같은 자리에 반대 방향 카메라가 또 있거나(앞 · 건너편) 화살표가 없으면 null
  고속도로 구간단속은 '서울방향' · '부산방향' 글로 정해요 (같은 방향 시점 → 종점 좌표로 계산)

  예전에는 카카오 장소 검색 좌표로 계산했는데, 카카오 로컬 API 결과(좌표)와 그걸로 가공한 값은
  저장 · 정적 파일 공개가 안 된다고 카카오가 안내해서 바꿨어요 (devtalk.kakao.com/t/api-id/152228).

준비 (data/raw/ 에):
  1) 공공데이터포털 '충청남도_전국무인교통단속카메라 정보'(15118678) CSV
  2) 표준노드링크 zip — GitHub 릴리스 lane-data 의 2026-12-17.NODELINKDATA.zip
  3) (있으면 더 좋아요) 오픈스트리트맵 지명 — 릴리스 lane-data 의 osm-places.tsv.gz

사용법 (data 폴더에서, 가상환경 켠 상태):
    python camera_directions.py raw/충남카메라.csv --nodelink raw/2026-12-17.NODELINKDATA.zip --osm-places raw/osm-places.tsv.gz --dry-run
    python camera_directions.py raw/충남카메라.csv --nodelink raw/2026-12-17.NODELINKDATA.zip --osm-places raw/osm-places.tsv.gz
"""
import argparse
import csv
import json
import math
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
JSON_PATH = ROOT / "client" / "src" / "data" / "cheonanCameras.json"


def read_csv(path):
    for enc in ("utf-8-sig", "cp949"):
        try:
            with open(path, encoding=enc, newline="") as f:
                return list(csv.DictReader(f))
        except UnicodeDecodeError:
            continue
    sys.exit("[오류] CSV 인코딩을 읽지 못했어요.")


def bearing(a, b):
    """a, b = (경도, 위도) → 북=0 시계방향 도"""
    lon1, lat1, lon2, lat2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    y = math.sin(lon2 - lon1) * math.cos(lat2)
    x = math.cos(lat1) * math.sin(lat2) - math.sin(lat1) * math.cos(lat2) * math.cos(lon2 - lon1)
    return (math.degrees(math.atan2(y, x)) + 360) % 360


def dist(a, b):
    dx = (b[0] - a[0]) * math.cos(math.radians(a[1])) * 111320
    dy = (b[1] - a[1]) * 110540
    return math.hypot(dx, dy)


def adiff(a, b):
    return abs((a - b + 540) % 360 - 180)


_cache = {}


def num(v):
    """'1' · '1.0' · ' 50 ' → '1' · '1' · '50'"""
    try:
        f = float(str(v).strip())
        return str(int(f)) if f == int(f) else str(f)
    except (TypeError, ValueError):
        return str(v or "").strip()


def row_key(r):
    place = r.get("설치장소") or ""
    se = "S" if "시점" in place else "E" if "종점" in place else ""
    k = f"{float(r['위도']):.6f},{float(r['경도']):.6f},{num(r['단속구분'])},{num(r['제한속도'])}"
    return k + (f",{se}" if se else "")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("csv")
    ap.add_argument("--nodelink", required=True, help="표준노드링크 zip (또는 압축 푼 폴더)")
    ap.add_argument("--osm-places", help="오픈스트리트맵 지명 표 (build_osm_places.py)")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    data = json.loads(JSON_PATH.read_text(encoding="utf-8"))
    keys = []
    for c in data["cams"]:
        k = f"{c[0]:.6f},{c[1]:.6f},{c[2]},{c[3]}" + (f",{c[5]}" if len(c) > 5 and c[5] else "")
        keys.append(k)

    all_rows = [{(k or "").strip().lstrip("\ufeff"): v for k, v in r.items()} for r in read_csv(args.csv)]
    rows = [r for r in all_rows if "천안" in (r.get("시군구명") or "") and num(r.get("단속구분")) != "4"]
    by_key = {}
    for r in rows:
        try:
            by_key.setdefault(row_key(r), []).append(r)
        except (KeyError, ValueError):
            continue
    if not by_key:
        # 파일이 다른 데이터일 때: 무엇이 들어 있는지 보여 주고 멈춰요
        print(f"[오류] 이 CSV 에서 천안 과속 · 신호 카메라를 하나도 못 찾았어요. 전체 {len(all_rows)}줄")
        if all_rows:
            print("  컬럼:", list(all_rows[0].keys()))
            from collections import Counter
            print("  시군구명:", Counter(r.get("시군구명") for r in all_rows).most_common(5))
            print("  단속구분:", Counter(r.get("단속구분") for r in all_rows).most_common(5))
        sys.exit("  '충청남도_전국무인교통단속카메라 정보'(15118678) 파일이 맞는지 확인해 주세요. 천안시 구청 주정차 카메라 파일이면 안 돼요.")
    missing = [k for k in keys if k not in by_key]
    if missing:
        print(f"[주의] CSV 에서 못 찾은 카메라 {len(missing)}곳 (데이터가 바뀌었을 수 있어요) — 그 카메라는 null")

    # 고속도로 구간단속: 같은 방향 글의 시점 → 종점 좌표로
    hw = {}
    for r in rows:
        p = r.get("설치장소") or ""
        m = re.search(r"(서울|부산|[가-힣]{2})방향", p)
        if r.get("단속구분") == "99" and m:
            hw.setdefault(m.group(1), {})["S" if "시점" in p else "E"] = (float(r["경도"]), float(r["위도"]))

    # 화살표 글 방향: 충남 전체 줄로 계산해요 (시 · 군 이름 자리를 알려면 다른 시 · 군 카메라도 필요해서)
    from camera_dirs import NodeLink, camera_headings

    arrow_rows = [r for r in all_rows if r.get("위도") and r.get("경도") and re.search(r"→|->", r.get("설치장소") or "")]
    cams_in = [{"lat": float(r["위도"]), "lng": float(r["경도"]), "road": r.get("도로노선명") or "", "text": r.get("설치장소") or "",
                "sigungu": r.get("시군구명") or "", "sido": r.get("시도명") or ""} for r in all_rows if r.get("위도") and r.get("경도")]
    print(f"[방향] 충남 {len(cams_in):,}줄로 지명 · 도로 읽는 중 (화살표 글 {len(arrow_rows):,}줄)…")
    nl = NodeLink(args.nodelink, cams_in, osm_places=args.osm_places)
    heads, _ = camera_headings(nl, cams_in)
    head_of = {}
    for c, h in zip(cams_in, heads):
        head_of[(f"{c['lat']:.6f},{c['lng']:.6f}", c["text"])] = h

    dirs = []
    stats = {"화살표": 0, "방향 계산됨": 0, "구간단속": 0, "양방향/모름": 0}
    for k in keys:
        rs = by_key.get(k, [])
        cam = (float(k.split(",")[1]), float(k.split(",")[0]))
        d = None
        if rs and rs[0].get("단속구분") == "99":
            m = re.search(r"(서울|부산|[가-힣]{2})방향", rs[0].get("설치장소") or "")
            ends = hw.get(m.group(1)) if m else None
            if ends and "S" in ends and "E" in ends:
                d = bearing(ends["S"], ends["E"])
                stats["구간단속"] += 1
        elif rs:
            found = []
            for r in rs:
                p = r.get("설치장소") or ""
                if re.search(r"→|->", p):
                    stats["화살표"] += 1
                    found.append(head_of.get((f"{float(r['위도']):.6f},{float(r['경도']):.6f}", p)))
                else:
                    found.append(None)
            # 한 자리에 여러 줄이면: 모두 방향이 있고 서로 비슷해야 그 방향
            if found and all(f is not None for f in found) and all(adiff(found[0], f) <= 45 for f in found):
                d = round(found[0])
                stats["방향 계산됨"] += 1
        if d is None:
            stats["양방향/모름"] += 1
        dirs.append(None if d is None else round(d))

    print(json.dumps(stats, ensure_ascii=False))
    if args.dry_run:
        print("[미리보기] 파일은 바꾸지 않았어요.")
        return
    data["dirs"] = dirs
    JSON_PATH.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"[완료] {JSON_PATH.relative_to(ROOT)} 의 dirs 를 채웠어요. 커밋해서 올려 주세요.")


if __name__ == "__main__":
    main()
