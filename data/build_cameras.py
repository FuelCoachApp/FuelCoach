"""
전국 무인교통단속카메라 CSV → 앱이 주행 중에 받아 쓰는 파일 (client/public/data/cameras.json)

앱에는 천안 카메라(client/src/data/cheonanCameras.json, 찍는 방향까지 계산해 둔 것)가 들어 있고,
이 파일이 있으면 전국 카메라를 더해서 써요 (같은 자리 5m 안은 천안 것을 그대로). client/src/lib/cameras.ts

데이터: 공공데이터포털 '전국무인교통단속카메라표준데이터' (15028200) CSV
사용법 (data 폴더에서):
    python build_cameras.py raw/전국무인교통단속카메라표준데이터.csv
    → client/public/data/cameras.json 이 생겨요. 커밋해서 올리면 돼요 (약 1MB)

파일 모양 (천안 파일과 같아요)
    { "source", "builtAt", "roads": [도로노선명...], "cams": [[위도, 경도, 단속구분, 제한속도, 도로번호, 구간단속 S/E], ...] }
    단속구분: 1 과속 · 2 신호(과속 겸용) · 99 구간단속 — 불법주정차(4) · 그 밖의 단속은 빼요
"""
import argparse
import json
import sys
from datetime import date
from pathlib import Path

from load_cameras import find_col, num, read_csv, text

OUT = Path(__file__).resolve().parent.parent / "client" / "public" / "data" / "cameras.json"


def code_of(value, section_pos):
    """단속구분 → 1 과속 · 2 신호 · 99 구간단속 · None(빼요)"""
    s = (text(value) or "").replace(" ", "")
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


def main():
    ap = argparse.ArgumentParser(description="전국 단속카메라 CSV → client/public/data/cameras.json")
    ap.add_argument("csv")
    ap.add_argument("--out", default=str(OUT))
    args = ap.parse_args()

    df = read_csv(args.csv)
    lat_c = find_col(df, "위도", required=True)
    lng_c = find_col(df, "경도", required=True)
    kind_c = find_col(df, "단속구분", required=True)
    limit_c = find_col(df, "제한속도")
    road_c = find_col(df, "도로노선명")
    sec_c = find_col(df, "단속구간위치구분", "구간위치")

    roads, road_idx, cams, seen = [], {}, [], set()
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
        if key in seen:
            skipped["같은 자리 중복"] += 1
            continue
        seen.add(key)
        if road not in road_idx:
            road_idx[road] = len(roads)
            roads.append(road)
        cam = [round(lat, 6), round(lng, 6), code, int(limit) if limit else 0, road_idx[road]]
        if code == 99 and se:
            cam.append(se)
        cams.append(cam)

    if not cams:
        sys.exit("[오류] 카메라가 하나도 없어요. 파일 · 컬럼을 확인해 주세요.")
    out = {"source": "공공데이터포털 전국무인교통단속카메라표준데이터 (15028200)", "builtAt": date.today().isoformat(), "roads": roads, "cams": cams}
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    kinds = {k: sum(1 for c in cams if c[2] == k) for k in (1, 2, 99)}
    print(f"[저장] {args.out} — 카메라 {len(cams):,}곳 (과속 {kinds[1]:,} · 신호 {kinds[2]:,} · 구간단속 {kinds[99]:,}), "
          f"{Path(args.out).stat().st_size / 1024:.0f}KB, 뺀 줄 {skipped}")


if __name__ == "__main__":
    main()
