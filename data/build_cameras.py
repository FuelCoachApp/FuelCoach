"""
전국 무인교통단속카메라 CSV → 앱이 주행 중에 받아 쓰는 파일 (client/public/data/cameras.json)

앱에는 천안 카메라(client/src/data/cheonanCameras.json, 찍는 방향까지 계산해 둔 것)가 들어 있고,
이 파일이 있으면 전국 카메라를 더해서 써요 (같은 자리 5m 안은 천안 것을 그대로). client/src/lib/cameras.ts

데이터: 공공데이터포털 '전국무인교통단속카메라표준데이터' (15028200) CSV
사용법 (data 폴더에서):
    python build_cameras.py raw/전국무인교통단속카메라표준데이터.csv
    → client/public/data/cameras.json 이 생겨요. 커밋해서 올리면 돼요 (약 1MB)

    경기도만 + 찍는 방향까지 (지금 앱이 쓰는 방식):
    python build_cameras.py raw/전국무인교통단속카메라표준데이터.csv --region 경기 --directions --dry-run   # 미리보기 (파일 안 만듦)
    python build_cameras.py raw/전국무인교통단속카메라표준데이터.csv --region 경기 --directions
      --region 경기   : 시도명(없으면 주소)이 경기인 카메라만
      --directions    : 설치장소 글로 찍는 방향을 계산해서 dirs 에 넣어요 (camera_directions.py 와 같은 방법)
                        '(A→B)' → B 쪽으로 가는 차 · 'OO방향' / 'OO방면' → 그쪽으로 가는 차 · 구간단속은 시점 → 종점
                        카카오 장소 검색을 써요 (server/.env 의 KAKAO_REST_API_KEY, 화면에 찍지 않아요). 수천 번 검색해서 10~30분 걸려요
                        못 정하면 null (양방향으로 안내)

파일 모양 (천안 파일과 같아요)
    { "source", "builtAt", "roads": [도로노선명...], "cams": [[위도, 경도, 단속구분, 제한속도, 도로번호, 구간단속 S/E], ...] }
    단속구분: 1 과속 · 2 신호(과속 겸용) · 99 구간단속 — 불법주정차(4) · 그 밖의 단속은 빼요
    dirs (--directions 일 때): cams 와 같은 순서로 찍는 방향(도, 북=0) 또는 null
"""
import argparse
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

from camera_directions import adiff, bearing, dist, read_key
from load_cameras import find_col, num, read_csv, text

OUT = Path(__file__).resolve().parent.parent / "client" / "public" / "data" / "cameras.json"


def code_of(value, section_pos):
    """단속구분 → 1 과속 · 2 신호 · 99 구간단속 · None(빼요)"""
    s = (text(value) or "").replace(" ", "")
    # '01+02' 처럼 여러 단속을 겸하면: 구간 > 신호 > 과속 (경기도 데이터에 있어요)
    if "+" in s:
        parts = {int(n) for n in (num(x) for x in s.split("+")) if n is not None}
        if 99 in parts or section_pos:
            return 99
        if 2 in parts:
            return 2
        if 1 in parts:
            return 1
        return None
    n = num(s)
    if n is not None:
        n = int(n)
        if n == 99 or section_pos:
            return 99
        return n if n in (1, 2) else None
    if "구간" in s or section_pos:
        return 99
    if "신호" in s:
        return 2
    if "속도" in s or "과속" in s:
        return 1
    return None


def section_of(value):
    """단속구간위치구분 → 'S'(시점) · 'E'(종점) · None"""
    s = (text(value) or "").upper().replace(" ", "")
    if not s or s in ("0", "NAN", "해당없음"):
        return None
    if s.startswith("S") or "시점" in s or s == "1":
        return "S"
    if s.startswith("E") or "종점" in s or s == "2":
        return "E"
    return None


REGION_ADDR = {"경기": r"^\s*경기", "천안": r"(충청남도|충남)\s*천안"}


def in_region(row, cols, name):
    """시도명 · 시군구명 · 주소 중 하나라도 그 지역이면"""
    pat = REGION_ADDR.get(name, "^\\s*" + re.escape(name))
    vals = [text(row[c]) for c in cols if text(row[c])]
    return any(re.search(pat, v) for v in vals)


_cache = {}
_calls = [0]


def find_place(key, name, near, radius, sort):
    """카카오 키워드 검색 (같은 이름 · 같은 근처는 한 번만)"""
    ck = (name, round(near[0], 2), round(near[1], 2), radius, sort)
    if ck in _cache:
        return _cache[ck]
    q = urllib.parse.urlencode({"query": name, "x": near[0], "y": near[1], "radius": radius, "sort": sort, "size": 1})
    req = urllib.request.Request(f"https://dapi.kakao.com/v2/local/search/keyword.json?{q}", headers={"Authorization": f"KakaoAK {key}"})
    docs = []
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=10) as res:
                docs = json.load(res).get("documents", [])
            break
        except Exception as e:  # noqa: BLE001
            if attempt == 2:
                print(f"  [검색 실패] {name}: {e}")
            time.sleep(1 + attempt)
    _calls[0] += 1
    hit = (float(docs[0]["x"]), float(docs[0]["y"])) if docs else None
    _cache[ck] = hit
    time.sleep(0.08)
    return hit


ARROW = re.compile(r"([^()→>,/]+?)\s*(?:→|->|⇒|>)\s*([^()→>,/]+)")
TOWARD = re.compile(r"([가-힣A-Za-z0-9·]{2,})\s*(?:방향|방면)")


def clean(name):
    return re.sub(r"\s+", " ", re.sub(r"(앞|부근|인근|입구|출구|교차로앞)$", "", name.strip())).strip()


def place_dir(key, place, cam):
    """설치장소 글 → 찍는 방향 (모르면 None)"""
    m = ARROW.search(place)
    if m:
        a_name, b_name = clean(m.group(1)), clean(m.group(2))
        a = find_place(key, a_name, cam, 3000, "distance") if len(a_name) >= 2 else None
        b = find_place(key, b_name, cam, 3000, "distance") if len(b_name) >= 2 else None
        d_b = bearing(cam, b) if b and dist(cam, b) >= 30 else None
        d_a = bearing(a, cam) if a and dist(cam, a) >= 30 else None
        if d_a is not None and d_b is not None:
            return None if adiff(d_a, d_b) > 60 else d_b
        return d_b if d_b is not None else d_a
    m = TOWARD.search(place)
    if m:
        name = clean(m.group(1))
        if name in ("양", "양방", "상행", "하행", "상", "하", "진행"):
            return None
        p = find_place(key, name, cam, 20000, "accuracy")
        # 너무 가까우면(300m 안) 방향을 믿기 어려워요
        return bearing(cam, p) if p and dist(cam, p) >= 300 else None
    return None


def main():
    ap = argparse.ArgumentParser(description="전국 단속카메라 CSV → client/public/data/cameras.json")
    ap.add_argument("csv")
    ap.add_argument("--out", default=str(OUT))
    ap.add_argument("--region", help="이 지역만 (예: 경기)")
    ap.add_argument("--directions", action="store_true", help="설치장소 글로 찍는 방향 계산 (카카오 검색)")
    ap.add_argument("--dry-run", action="store_true", help="파일은 안 만들고 결과만")
    args = ap.parse_args()

    df = read_csv(args.csv)
    if args.region:
        cols = [c for c in (find_col(df, "시도명"), find_col(df, "시군구명"), find_col(df, "도로명주소"), find_col(df, "지번주소")) if c]
        if not cols:
            sys.exit("[오류] 시도명 · 주소 컬럼이 없어 지역을 거를 수 없어요.")
        before = len(df)
        df = df[[in_region(r, cols, args.region) for r in df.to_dict("records")]]
        print(f"[지역] {args.region}: {len(df):,}줄 / 전체 {before:,}줄")
        if df.empty:
            sys.exit(f"[오류] {args.region} 카메라가 없어요. '전국무인교통단속카메라표준데이터'(15028200) 파일이 맞는지 확인해 주세요.")
    place_c = find_col(df, "설치장소")
    lat_c = find_col(df, "위도", required=True)
    lng_c = find_col(df, "경도", required=True)
    kind_c = find_col(df, "단속구분", required=True)
    limit_c = find_col(df, "제한속도")
    road_c = find_col(df, "도로노선명")
    sec_c = find_col(df, "단속구간위치구분", "구간위치")

    roads, road_idx, cams, seen, places = [], {}, [], {}, []
    skipped = {"좌표 없음": 0, "주정차 · 그 밖의 단속": 0, "같은 자리 중복": 0}
    for row in df.to_dict("records"):
        lat, lng = num(row[lat_c]), num(row[lng_c])
        if lat is None or lng is None:
            skipped["좌표 없음"] += 1
            continue
        if 124 <= lat <= 132 and 33 <= lng <= 39:  # 위도 · 경도가 뒤바뀐 행
            lat, lng = lng, lat
        if not (33 <= lat <= 39 and 124 <= lng <= 132):
            skipped["좌표 없음"] += 1
            continue
        se = section_of(row[sec_c]) if sec_c else None
        code = code_of(row[kind_c], se)
        if code is None:
            skipped["주정차 · 그 밖의 단속"] += 1
            continue
        limit = num(row[limit_c]) if limit_c else None
        road = (text(row[road_c]) if road_c else None) or ""
        key = (round(lat, 5), round(lng, 5), code, se)
        place = (text(row[place_c]) if place_c else None) or ""
        if key in seen:
            skipped["같은 자리 중복"] += 1
            places[seen[key]].append(place)  # 같은 자리 다른 방향 글이면 양방향으로 봐요
            continue
        seen[key] = len(cams)
        if road not in road_idx:
            road_idx[road] = len(roads)
            roads.append(road)
        cam = [round(lat, 6), round(lng, 6), code, int(limit) if limit else 0, road_idx[road]]
        if code == 99 and se:
            cam.append(se)
        cams.append(cam)
        places.append([place])

    if not cams:
        sys.exit("[오류] 카메라가 하나도 없어요. 파일 · 컬럼을 확인해 주세요.")
    out = {"source": "공공데이터포털 전국무인교통단속카메라표준데이터 (15028200)" + (f" — {args.region}" if args.region else ""),
           "builtAt": date.today().isoformat(), "roads": roads, "cams": cams}
    if args.directions:
        out["dirs"] = directions(cams, roads, places)
    if args.dry_run:
        kinds = {k: sum(1 for c in cams if c[2] == k) for k in (1, 2, 99)}
        print(f"[미리보기] 카메라 {len(cams):,}곳 (과속 {kinds[1]:,} · 신호 {kinds[2]:,} · 구간단속 {kinds[99]:,}), 뺀 줄 {skipped} — 파일은 안 만들었어요")
        for c, ps in list(zip(cams, places))[:5]:
            print("  예시:", c, ps[0])
        return
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    kinds = {k: sum(1 for c in cams if c[2] == k) for k in (1, 2, 99)}
    print(f"[저장] {args.out} — 카메라 {len(cams):,}곳 (과속 {kinds[1]:,} · 신호 {kinds[2]:,} · 구간단속 {kinds[99]:,}), "
          f"{Path(args.out).stat().st_size / 1024:.0f}KB, 뺀 줄 {skipped}")


def directions(cams, roads, places):
    """cams 와 같은 순서로 찍는 방향(도) 또는 None"""
    key = read_key()
    stats = {"설치장소 화살표·방향 글": 0, "방향 계산됨": 0, "구간단속": 0, "양방향/모름": 0}
    # 구간단속: 같은 도로 · 같은 방향 글의 시점 → 종점
    sec = {}
    for c, ps in zip(cams, places):
        p = ps[0]
        if c[2] == 99 and len(c) > 5:
            m = TOWARD.search(p)
            sec.setdefault((roads[c[4]], m.group(1) if m else ""), {}).setdefault(c[5], []).append((c[1], c[0]))
    dirs = []
    t0 = time.time()
    for i, (c, ps) in enumerate(zip(cams, places)):
        p = ps[0]
        if i and i % 200 == 0:
            print(f"  … {i:,}/{len(cams):,} (검색 {_calls[0]:,}번, {time.time() - t0:.0f}초)")
        cam = (c[1], c[0])
        d = None
        if c[2] == 99 and len(c) > 5:
            m = TOWARD.search(p)
            ends = sec.get((roads[c[4]], m.group(1) if m else ""), {})
            # 시점 · 종점이 하나씩일 때만 (여러 개면 어느 짝인지 몰라요)
            if len(ends.get("S", [])) == 1 and len(ends.get("E", [])) == 1 and dist(ends["S"][0], ends["E"][0]) >= 300:
                d = bearing(ends["S"][0], ends["E"][0])
                stats["구간단속"] += 1
        elif any(ARROW.search(x) or TOWARD.search(x) for x in ps):
            stats["설치장소 화살표·방향 글"] += 1
            found = [place_dir(key, x, cam) for x in dict.fromkeys(ps)]
            # 한 자리에 여러 줄이면: 모두 방향이 있고 서로 비슷해야 그 방향 (앞 · 건너편이면 양방향)
            if all(f is not None for f in found) and all(adiff(found[0], f) <= 45 for f in found):
                d = found[0]
                stats["방향 계산됨"] += 1
        if d is None:
            stats["양방향/모름"] += 1
        dirs.append(None if d is None else round(d))
    print("[방향]", json.dumps(stats, ensure_ascii=False), f"카카오 검색 {_calls[0]:,}번")
    return dirs


if __name__ == "__main__":
    main()
