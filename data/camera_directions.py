"""
천안 단속카메라가 '어느 방향으로 달리는 차'를 찍는지 계산해서 앱 데이터에 넣어요.
(client/src/data/cheonanCameras.json 의 dirs — 도, 북=0. 모르면 null = 양방향으로 안내)

어떻게:
  공공데이터 '설치장소' 글에 "(북일고야구장→두정역사거리)" 처럼 화살표가 있으면
  카카오 장소 검색으로 두 지명을 카메라 근처(3km 안)에서 찾아, A→B 로 가는 방향을 카메라 방향으로 써요.
    - B 를 찾으면: 카메라 → B 방향
    - A 만 찾으면: A → 카메라 방향
    - 둘 다 찾았는데 두 방향이 60° 넘게 다르면: 믿을 수 없어서 null
  같은 자리에 반대 방향 카메라가 또 있거나(앞 · 건너편) 화살표가 없으면 null
  고속도로 구간단속은 '서울방향' · '부산방향' 글로 정해요 (시점 → 종점 좌표로 계산)

준비:
  1) 공공데이터포털 '충청남도_전국무인교통단속카메라 정보'(15118678) CSV 를 받아 data/raw/ 에 둬요
  2) 카카오 REST API 키: server/.env 의 KAKAO_REST_API_KEY 를 그대로 읽어요 (키를 화면에 찍지 않아요)

사용법 (data 폴더에서, 가상환경 켠 상태):
    python camera_directions.py raw/충남카메라.csv --dry-run   # 파일은 안 바꾸고 결과만 보기
    python camera_directions.py raw/충남카메라.csv             # cheonanCameras.json 의 dirs 를 채워요
"""
import argparse
import csv
import json
import math
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
JSON_PATH = ROOT / "client" / "src" / "data" / "cheonanCameras.json"
ENV_PATHS = [ROOT / "server" / ".env", ROOT / "data" / ".env"]
SEARCH_RADIUS_M = 3000
MIN_DIST_M = 30  # 지명이 카메라와 이보다 가까우면 방향을 못 정해요
AGREE_DEG = 60


def read_key():
    for p in ENV_PATHS:
        if not p.exists():
            continue
        for line in p.read_text(encoding="utf-8").splitlines():
            m = re.match(r"\s*KAKAO_REST_API_KEY\s*=\s*(.+)\s*$", line)
            if m:
                return m.group(1).strip().strip('"').strip("'")
    sys.exit("[오류] server/.env 에 KAKAO_REST_API_KEY 가 없어요.")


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


def find_place(key, name, near):
    """카메라 근처에서 지명 찾기 (카카오 키워드 검색, 가까운 순 첫 결과)"""
    ck = (name, round(near[0], 3), round(near[1], 3))
    if ck in _cache:
        return _cache[ck]
    q = urllib.parse.urlencode({"query": name, "x": near[0], "y": near[1], "radius": SEARCH_RADIUS_M, "sort": "distance", "size": 1})
    req = urllib.request.Request(f"https://dapi.kakao.com/v2/local/search/keyword.json?{q}", headers={"Authorization": f"KakaoAK {key}"})
    try:
        with urllib.request.urlopen(req, timeout=10) as res:
            docs = json.load(res).get("documents", [])
    except Exception as e:  # noqa: BLE001
        print(f"  [검색 실패] {name}: {e}")
        docs = []
    hit = (float(docs[0]["x"]), float(docs[0]["y"])) if docs else None
    _cache[ck] = hit
    time.sleep(0.1)
    return hit


def arrow_dir(key, place, cam):
    m = re.search(r"\(([^()]*?)\s*(?:→|->)\s*([^()]*?)\)", place)
    if not m:
        return None
    a_name, b_name = m.group(1).strip(), m.group(2).strip()
    a = find_place(key, a_name, cam) if a_name else None
    b = find_place(key, b_name, cam) if b_name else None
    d_b = bearing(cam, b) if b and dist(cam, b) >= MIN_DIST_M else None
    d_a = bearing(a, cam) if a and dist(cam, a) >= MIN_DIST_M else None
    if d_a is not None and d_b is not None:
        return None if adiff(d_a, d_b) > AGREE_DEG else d_b
    return d_b if d_b is not None else d_a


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

    key = None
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
                    key = key or read_key()
                    found.append(arrow_dir(key, p, cam))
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
