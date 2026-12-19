"""
전국 무인교통단속카메라 CSV → 앱이 주행 중에 받아 쓰는 파일 (client/public/data/cameras.json)

앱에는 천안 카메라(client/src/data/cheonanCameras.json, 찍는 방향까지 계산해 둔 것)가 들어 있고,
이 파일이 있으면 전국 카메라를 더해서 써요. client/src/lib/cameras.ts
  천안 카메라 근처(30m 안, 또는 같은 길 · 같은 종류로 100m 안)의 전국 카메라는 빼요 — 같은 카메라가 두 번 울리지 않게

데이터: 공공데이터포털 '전국무인교통단속카메라표준데이터' (15028200) CSV
사용법 (data 폴더에서):
    python build_cameras.py raw/전국무인교통단속카메라표준데이터.csv --nodelink raw/2026-12-17.NODELINKDATA.zip
    → client/public/data/cameras.json 이 생겨요. 커밋해서 올리면 돼요 (약 1.5MB)
    --nodelink (국토교통부 표준노드링크, 릴리스 lane-data 에 있어요)를 주면 찍는 방향(dirs)도 계산해요 (camera_dirs.py, 1~2분)
    없으면 방향 없이 (앱은 모든 카메라를 양방향으로 알려요)

    더 할 수 있는 것 (같이 써도 돼요)
      --directions          카카오 장소 검색으로도 방향 계산 (server/.env 의 KAKAO_REST_API_KEY, 화면에 찍지 않아요)
                            표준노드링크 방향과 같으면 그대로, 노드링크로 못 정한 곳은 카카오 방향, 둘이 반대면 null
      --kakao-region 경기   카카오 검색은 이 지역 카메라만 (전국은 검색이 6만 번 넘어서 몇 시간 걸려요)
      --region 경기         파일에 이 지역 카메라만 넣기 (전국 파일을 덮어쓰니 조심!)
      --dry-run             파일은 안 만들고 개수 · 예시만

파일 모양 (천안 파일과 같아요)
    { "source", "builtAt", "roads": [도로노선명...], "cams": [[위도, 경도, 단속구분, 제한속도, 도로번호, 구간단속 S/E], ...],
      "dirs": [찍는 방향(도, 북=0) 또는 null, ...], "pairs": [[구간단속 시점 번호, 종점 번호], ...] }
    단속구분: 1 과속 · 2 신호(과속 겸용) · 99 구간단속 — 불법주정차(4) · 그 밖의 단속(3)은 빼요
    데이터 코드: '01+02' · '1+2'(과속 + 신호)는 2, 앞의 0 은 떼요 ('02' = 2)
    구간단속인데 시점 · 종점을 모르면(칸도 비고 글에도 없으면) 과속(1)으로 — 앱이 엉뚱한 구간을 만들지 않게
"""
import argparse
import json
import math
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

from camera_directions import adiff, bearing, dist, read_key
from load_cameras import find_col, num, read_csv, text

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "client" / "public" / "data" / "cameras.json"
CHEONAN = ROOT / "client" / "src" / "data" / "cheonanCameras.json"
MERGE_M = 8  # 같은 종류 카메라가 이 안에 또 있으면 하나로 (차로마다 따로 적힌 줄)


def codes_of(value):
    s = (text(value) or "").replace(" ", "")
    return {int(p) for p in re.split(r"[+,/·]", s) if p.strip().isdigit()}, s


def code_of(value, section_pos):
    """단속구분 → 1 과속 · 2 신호 · 99 구간단속 · None(빼요)"""
    nums, s = codes_of(value)
    if nums:
        if 99 in nums:
            return 99
        if 1 in nums and section_pos:
            return 99
        if 2 in nums:
            return 2
        if 1 in nums:
            return 1
        return None  # 3 · 4 (주정차 등)
    if "주정차" in s:
        return None
    if "구간" in s:
        return 99
    if "신호" in s:
        return 2
    if "속도" in s or "과속" in s:
        return 1
    return None


def section_of(value, place=""):
    """단속구간위치구분 (1/01 시점 · 2/02 종점) → 'S' · 'E' · None — 칸이 비면 설치장소 글의 '시점' · '종점'"""
    s = (text(value) or "").upper().replace(" ", "").lstrip("0")
    if s in ("1",) or s.startswith("S") or "시점" in s:
        return "S"
    if s in ("2",) or s.startswith("E") or "종점" in s:
        return "E"
    p = place or ""
    if "시점" in p and "종점" not in p:
        return "S"
    if "종점" in p and "시점" not in p:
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


def clean_place(name):
    return re.sub(r"\s+", " ", re.sub(r"(앞|부근|인근|입구|출구|교차로앞)$", "", name.strip())).strip()


def place_dir(key, place, cam):
    """설치장소 글 → 찍는 방향 (모르면 None)"""
    m = ARROW.search(place)
    if m:
        a_name, b_name = clean_place(m.group(1)), clean_place(m.group(2))
        a = find_place(key, a_name, cam, 3000, "distance") if len(a_name) >= 2 else None
        b = find_place(key, b_name, cam, 3000, "distance") if len(b_name) >= 2 else None
        d_b = bearing(cam, b) if b and dist(cam, b) >= 30 else None
        d_a = bearing(a, cam) if a and dist(cam, a) >= 30 else None
        if d_a is not None and d_b is not None:
            return None if adiff(d_a, d_b) > 60 else d_b
        return d_b if d_b is not None else d_a
    m = TOWARD.search(place)
    if m:
        name = clean_place(m.group(1))
        if name in ("양", "양방", "상행", "하행", "상", "하", "진행"):
            return None
        p = find_place(key, name, cam, 20000, "accuracy")
        # 너무 가까우면(300m 안) 방향을 믿기 어려워요
        return bearing(cam, p) if p and dist(cam, p) >= 300 else None
    return None


def dist_m(a, b):
    return math.hypot((a[1] - b[1]) * math.cos(math.radians(a[0])) * 111320, (a[0] - b[0]) * 110540)


def main():
    ap = argparse.ArgumentParser(description="전국 단속카메라 CSV → client/public/data/cameras.json")
    ap.add_argument("csv")
    ap.add_argument("--nodelink", help="표준노드링크 zip (또는 압축 푼 폴더) — 찍는 방향 계산")
    ap.add_argument("--out", default=str(OUT))
    ap.add_argument("--region", help="파일에 이 지역만 (예: 경기) — 전국 파일을 덮어써요")
    ap.add_argument("--directions", action="store_true", help="카카오 장소 검색으로도 찍는 방향 계산")
    ap.add_argument("--kakao-region", help="카카오 검색은 이 지역 카메라만 (예: 경기)")
    ap.add_argument("--dry-run", action="store_true", help="파일은 안 만들고 결과만")
    args = ap.parse_args()

    df = read_csv(args.csv)
    region_cols = [c for c in (find_col(df, "시도명"), find_col(df, "시군구명"), find_col(df, "도로명주소"), find_col(df, "지번주소")) if c]
    if args.region:
        if not region_cols:
            sys.exit("[오류] 시도명 · 주소 컬럼이 없어 지역을 거를 수 없어요.")
        before = len(df)
        df = df[[in_region(r, region_cols, args.region) for r in df.to_dict("records")]]
        print(f"[지역] {args.region}: {len(df):,}줄 / 전체 {before:,}줄")
        if df.empty:
            sys.exit(f"[오류] {args.region} 카메라가 없어요. '전국무인교통단속카메라표준데이터'(15028200) 파일이 맞는지 확인해 주세요.")
    lat_c = find_col(df, "위도", required=True)
    lng_c = find_col(df, "경도", required=True)
    kind_c = find_col(df, "단속구분", required=True)
    limit_c = find_col(df, "제한속도")
    road_c = find_col(df, "도로노선명")
    sec_c = find_col(df, "단속구간위치구분", "구간위치")
    len_c = find_col(df, "과속단속구간길이", "구간길이")
    place_c = find_col(df, "설치장소")
    sgg_c = find_col(df, "시군구명")
    sido_c = find_col(df, "시도명")

    cheonan = json.loads(CHEONAN.read_text(encoding="utf-8"))
    ch_cams = [(c[0], c[1], c[2], cheonan["roads"][c[4]].replace(" ", "")) for c in cheonan["cams"]]
    ch_box = (min(c[0] for c in ch_cams) - 0.01, max(c[0] for c in ch_cams) + 0.01,
              min(c[1] for c in ch_cams) - 0.01, max(c[1] for c in ch_cams) + 0.01)

    def near_cheonan(lat, lng, code, road):
        if not (ch_box[0] <= lat <= ch_box[1] and ch_box[2] <= lng <= ch_box[3]):
            return False
        for c in ch_cams:
            d = dist_m((lat, lng), c)
            if d < 30 or (d < 100 and road and c[3] == road and (c[2] == code or {c[2], code} == {1, 2})):
                return True
        return False

    rows = []
    skipped = {"좌표 없음": 0, "주정차 · 그 밖의 단속": 0, "천안 카메라와 같은 것": 0, "구간 시점·종점 몰라 과속으로": 0}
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
        place = (text(row[place_c]) if place_c else None) or ""
        se = section_of(row[sec_c] if sec_c else None, place)
        code = code_of(row[kind_c], se)
        if code is None:
            skipped["주정차 · 그 밖의 단속"] += 1
            continue
        if code == 99 and not se:
            code = 1
            skipped["구간 시점·종점 몰라 과속으로"] += 1
        if code != 99:
            se = None
        road = (text(row[road_c]) if road_c else None) or ""
        if near_cheonan(lat, lng, code, road.replace(" ", "")):
            skipped["천안 카메라와 같은 것"] += 1
            continue
        limit = num(row[limit_c]) if limit_c else None
        seclen = num(row[len_c]) if len_c else None
        rows.append({"lat": lat, "lng": lng, "code": code, "limit": int(limit) if limit and 0 < limit <= 130 else 0,
                     "road": road, "se": se, "seclen": seclen if seclen and 0.2 <= seclen <= 60 else None, "text": place,
                     "sigungu": (text(row[sgg_c]) if sgg_c else None) or "", "sido": (text(row[sido_c]) if sido_c else None) or "",
                     "kakao": bool(args.directions and (not args.kakao_region or in_region(row, region_cols, args.kakao_region)))})
    if not rows:
        sys.exit("[오류] 카메라가 하나도 없어요. 파일 · 컬럼을 확인해 주세요.")

    dirs, pairs = [None] * len(rows), []
    if args.nodelink:
        from camera_dirs import camera_headings

        print("[방향] 표준노드링크로 찍는 방향 계산 중…")
        dirs, pairs = camera_headings(args.nodelink, rows)

    # 같은 자리(8m 안) 같은 종류 카메라는 하나로 — 방향이 서로 다르거나 하나라도 모르면 양방향(null)
    merged, grid, row_to = [], {}, []
    dup = 0
    for r, h in zip(rows, dirs):
        k = (round(r["lat"] * 2000), round(r["lng"] * 2000))
        hit = None
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                for m in grid.get((k[0] + i, k[1] + j), ()):
                    if m["code"] == r["code"] and m["se"] == r["se"] and dist_m((m["lat"], m["lng"]), (r["lat"], r["lng"])) < MERGE_M:
                        hit = m
        if hit:
            dup += 1
            if hit["dir"] is not None and (h is None or abs((hit["dir"] - h + 540) % 360 - 180) > 45):
                hit["dir"] = None
            hit["limit"] = hit["limit"] or r["limit"]
            hit["texts"].append(r["text"])
            row_to.append(hit)
            continue
        m = {**r, "dir": h, "texts": [r["text"]]}
        merged.append(m)
        row_to.append(m)
        grid.setdefault(k, []).append(m)
    skipped["같은 자리 중복"] = dup

    if args.directions:
        kakao_dirs(merged)

    roads, road_idx, cams, out_dirs = [], {}, [], []
    for i, m in enumerate(merged):
        m["i"] = i
        if m["road"] not in road_idx:
            road_idx[m["road"]] = len(roads)
            roads.append(m["road"])
        cam = [round(m["lat"], 6), round(m["lng"], 6), m["code"], m["limit"], road_idx[m["road"]]]
        if m["code"] == 99 and m["se"]:
            cam.append(m["se"])
        cams.append(cam)
        out_dirs.append(m["dir"])

    out = {"source": "공공데이터포털 전국무인교통단속카메라표준데이터 (15028200)" + (f" — {args.region}" if args.region else ""),
           "builtAt": date.today().isoformat(), "roads": roads, "cams": cams}
    if args.dry_run:
        kinds = {k: sum(1 for c in cams if c[2] == k) for k in (1, 2, 99)}
        print(f"[미리보기] 카메라 {len(cams):,}곳 (과속 {kinds[1]:,} · 신호 {kinds[2]:,} · 구간단속 {kinds[99]:,}), "
              f"방향 아는 곳 {sum(1 for d in out_dirs if d is not None):,}, 뺀 줄 {skipped} — 파일은 안 만들었어요")
        for c, m in list(zip(cams, merged))[:5]:
            print("  예시:", c, m["text"])
        return
    if args.nodelink or args.directions:
        out["dirs"] = out_dirs
        # 구간단속 짝 [시점 번호, 종점 번호] — 앱은 이 짝으로 구간을 만들어요 (반대쪽 시점 · 종점과 섞이지 않게)
        out["pairs"] = sorted({(row_to[s]["i"], row_to[e]["i"]) for s, e in pairs})
        if not out["pairs"]:
            del out["pairs"]
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    kinds = {k: sum(1 for c in cams if c[2] == k) for k in (1, 2, 99)}
    with_dir = sum(1 for d in out_dirs if d is not None)
    print(f"[저장] {args.out} — 카메라 {len(cams):,}곳 (과속 {kinds[1]:,} · 신호 {kinds[2]:,} · 구간단속 {kinds[99]:,}), "
          f"방향 아는 곳 {with_dir:,}, 구간단속 짝 {len(out.get('pairs', [])):,}, {Path(args.out).stat().st_size / 1024:.0f}KB")
    print(f"  뺀 줄 {skipped}")


def kakao_dirs(merged):
    """카카오 장소 검색으로 찍는 방향 (구간단속은 빼요 — 표준노드링크 짝으로 정해요)
    표준노드링크 방향과 45° 안이면 그대로(길 방향에 맞춘 것), 노드링크로 못 정했으면 카카오, 둘이 90° 넘게 다르면 null"""
    key = read_key()
    todo = [m for m in merged if m.get("kakao") and m["code"] != 99 and any(ARROW.search(t) or TOWARD.search(t) for t in m["texts"])]
    stats = {"검색한 카메라": len(todo), "카카오로 새로 정함": 0, "노드링크와 같음": 0, "둘이 반대라 null": 0}
    t0 = time.time()
    for i, m in enumerate(todo):
        if i and i % 200 == 0:
            print(f"  … {i:,}/{len(todo):,} (검색 {_calls[0]:,}번, {time.time() - t0:.0f}초)")
        cam = (m["lng"], m["lat"])
        found = [place_dir(key, t, cam) for t in dict.fromkeys(m["texts"])]
        # 한 자리에 여러 줄이면: 모두 방향이 있고 서로 비슷해야 (앞 · 건너편이면 양방향)
        if not found or any(f is None for f in found) or any(adiff(found[0], f) > 45 for f in found):
            continue
        k = round(found[0]) % 360
        if m["dir"] is None:
            m["dir"] = k
            stats["카카오로 새로 정함"] += 1
        elif adiff(m["dir"], k) > 90:
            m["dir"] = None
            stats["둘이 반대라 null"] += 1
        else:
            stats["노드링크와 같음"] += 1
    print("[카카오 방향]", json.dumps(stats, ensure_ascii=False), f"검색 {_calls[0]:,}번")


if __name__ == "__main__":
    main()
