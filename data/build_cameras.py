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

    더 할 수 있는 것
      --region 경기   파일에 이 지역 카메라만 넣기 (전국 파일을 덮어쓰니 조심!)
      --dry-run       파일은 안 만들고 개수 · 예시만
    카카오 장소 검색으로 방향 · 좌표를 계산하던 --directions 는 뺐어요: 카카오 로컬 API 결과(좌표)와
    그걸로 가공한 값은 저장해서 쓸 수 없어요 (카카오 이용 정책). 방향 · 좌표는 공공데이터(표준노드링크)로만 계산해요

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
from datetime import date
from pathlib import Path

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
    """단속구간위치구분 (1/01 시점 · 2/02 종점) → 'S' · 'E' · None
    칸이 비면 설치장소 글의 '시점' · '종점'. 칸과 글이 서로 다르면(칸은 시점인데 글은 종점) 믿을 수 없어서 None"""
    s = (text(value) or "").upper().replace(" ", "").lstrip("0")
    col = None
    if s in ("1",) or s.startswith("S") or "시점" in s:
        col = "S"
    elif s in ("2",) or s.startswith("E") or "종점" in s:
        col = "E"
    p = place or ""
    txt = None
    if "시점" in p and "종점" not in p:
        txt = "S"
    elif "종점" in p and "시점" not in p:
        txt = "E"
    if col and txt and col != txt:
        return None
    return col or txt


REGION_ADDR = {"경기": r"^\s*경기", "천안": r"(충청남도|충남)\s*천안"}


def in_region(row, cols, name):
    """시도명 · 시군구명 · 주소 중 하나라도 그 지역이면"""
    pat = REGION_ADDR.get(name, "^\\s*" + re.escape(name))
    vals = [text(row[c]) for c in cols if text(row[c])]
    return any(re.search(pat, v) for v in vals)


def dist_m(a, b):
    return math.hypot((a[1] - b[1]) * math.cos(math.radians(a[0])) * 111320, (a[0] - b[0]) * 110540)


def main():
    ap = argparse.ArgumentParser(description="전국 단속카메라 CSV → client/public/data/cameras.json")
    ap.add_argument("csv")
    ap.add_argument("--nodelink", help="표준노드링크 zip (또는 압축 푼 폴더) — 찍는 방향 계산")
    ap.add_argument("--out", default=str(OUT))
    ap.add_argument("--osm-places", help="오픈스트리트맵 지명 표 (build_osm_places.py) — 방향 계산에 지명을 더 써요")
    ap.add_argument("--region", help="파일에 이 지역만 (예: 경기) — 전국 파일을 덮어써요")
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
    jibun_c = find_col(df, "지번주소")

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
                     "jibun": (text(row[jibun_c]) if jibun_c else None) or ""})
    if not rows:
        sys.exit("[오류] 카메라가 하나도 없어요. 파일 · 컬럼을 확인해 주세요.")

    dirs, pairs = [None] * len(rows), []
    if args.nodelink:
        from camera_dirs import NodeLink, camera_headings, fix_positions

        print("[표준노드링크] 카메라 근처 도로 읽는 중…")
        nl = NodeLink(args.nodelink, rows, osm_places=args.osm_places)
        print("[방향] 찍는 방향 계산 중…")
        dirs, pairs = camera_headings(nl, rows)
        print("[좌표] 신호 카메라는 교차로 정지선으로, 길에서 먼 카메라는 길 위로…")
        for r, p in zip(rows, fix_positions(nl, rows, dirs)):
            if p:
                r["lat"], r["lng"] = p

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
            row_to.append(hit)
            continue
        m = {**r, "dir": h}
        merged.append(m)
        row_to.append(m)
        grid.setdefault(k, []).append(m)
    skipped["같은 자리 중복"] = dup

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

    src = "공공데이터포털 전국무인교통단속카메라표준데이터 (15028200)" + (f" — {args.region}" if args.region else "")
    if args.nodelink:
        src += " · 방향 · 좌표 보정: 국토교통부 표준노드링크"
    if args.osm_places:
        src += " · 방향 계산 지명 일부: © OpenStreetMap contributors (ODbL 1.0)"
    out = {"source": src,
           "builtAt": date.today().isoformat(), "roads": roads, "cams": cams}
    if args.dry_run:
        kinds = {k: sum(1 for c in cams if c[2] == k) for k in (1, 2, 99)}
        print(f"[미리보기] 카메라 {len(cams):,}곳 (과속 {kinds[1]:,} · 신호 {kinds[2]:,} · 구간단속 {kinds[99]:,}), "
              f"방향 아는 곳 {sum(1 for d in out_dirs if d is not None):,}, 뺀 줄 {skipped} — 파일은 안 만들었어요")
        for c, m in list(zip(cams, merged))[:5]:
            print("  예시:", c, m["text"])
        return
    if args.nodelink:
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


if __name__ == "__main__":
    main()
