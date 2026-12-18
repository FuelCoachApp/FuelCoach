"""
도로안전표지 CSV에서 천안 지역의 '굽은도로 · 오르막 · 내리막 · 과속방지턱' 표지만 골라 coaching_points 에 넣어요.

데이터: 공공데이터포털 '전국도로안전표지표준데이터' (15028194) CSV
  - 표지마다 위도 · 경도 · 안전표지종별일련번호 · 안전표지설명이 있어요
  - 넣는 표지 (번호 또는 설명 글자로 찾아요)
      굽은도로 111~114 (우로 · 좌로 · 이중 굽은도로) → CURVE   (목표 속도 시속 40km)
      오르막경사 / 내리막경사                         → UPHILL / DOWNHILL
      과속방지턱 129                                  → BUMP
  - 오르막 · 내리막 표지는 한쪽 방향 차만 보고 서 있어요. 서버가 길찾기 때 경로 고도로 방향을 확인해서 맞는 것만 써요.
    경로로 찾은 급커브 · 내리막과 겹치면 서버가 표지 쪽을 빼요 (server/src/services/routeCoaching.js)

사용법 (data 폴더에서, 가상환경 켠 상태):
    python load_road_signs.py raw/도로안전표지.csv --dry-run   # 미리보기 (천안 표지 수, 종류별 개수)
    python load_road_signs.py raw/도로안전표지.csv             # DB에 넣기 (여러 번 돌려도 중복 안 생김)
    python load_road_signs.py raw/도로안전표지.csv --types CURVE,DOWNHILL,UPHILL   # 방지턱은 빼고
    python load_road_signs.py raw/도로안전표지.csv --all --dry-run   # 전국 (천안만 거르지 않아요) — 미리보기
    python load_road_signs.py raw/도로안전표지.csv --all             # 전국을 DB에 넣기 (서버가 경로 둘레 표지만 꺼내 써요)
"""
import argparse
import hashlib
import re
from datetime import datetime, timezone

import pandas as pd

from load_cameras import BBOX, REGION, filter_region, find_col, get_collection, num, read_csv, save, text

DATASET = "15028194"
CURVE_TARGET_KMH = 40  # 표지만 있고 반지름을 모르는 커브는 시속 40km 에 맞춰 코칭

# 안전표지종별일련번호 → 종류 (설명 글자로도 한 번 더 확인해요)
CODES = {
    "111": "CURVE",  # 우로굽은도로
    "112": "CURVE",  # 좌로굽은도로
    "113": "CURVE",  # 우좌로이중굽은도로
    "114": "CURVE",  # 좌우로이중굽은도로
    "129": "BUMP",  # 과속방지턱
}
WORDS = [
    (re.compile(r"굽은\s*도로|굽은도로|커브"), "CURVE"),
    (re.compile(r"내리막"), "DOWNHILL"),
    (re.compile(r"오르막"), "UPHILL"),
    (re.compile(r"과속\s*방지\s*턱"), "BUMP"),
]
LABEL = {"CURVE": "앞 급커브", "UPHILL": "앞 오르막", "DOWNHILL": "앞 내리막"}


def kind_of(code, desc):
    """설명 글자가 있으면 그걸 먼저 믿어요 (번호 체계가 기관마다 조금 달라서)"""
    for pattern, kind in WORDS:
        if desc and pattern.search(desc):
            return kind
    return CODES.get(code)


def build_docs(df, want, bbox=True):
    lat_c = find_col(df, "위도", required=True)
    lng_c = find_col(df, "경도", required=True)
    code_c = find_col(df, "안전표지종별일련번호", "종별일련번호", "표지종별")
    desc_c = find_col(df, "안전표지설명", "표지설명", "설명")
    id_c = find_col(df, "안전표지일련번호", "일련번호")
    org_c = find_col(df, "관리기관명")
    road_c = find_col(df, "도로노선명", "노선명")
    limit_c = find_col(df, "주행제한속도", "제한속도")
    date_c = find_col(df, "데이터기준일자")
    if not code_c and not desc_c:
        raise SystemExit(f"[오류] 표지 종류 컬럼(안전표지종별일련번호 · 안전표지설명)을 못 찾았어요. 파일의 컬럼: {list(df.columns)}")

    now = datetime.now(timezone.utc)
    docs, skipped, swapped, other = [], 0, 0, 0
    seen_codes = {}
    for row in df.to_dict("records"):
        code = (text(row[code_c]) or "").split(".")[0] if code_c else ""
        desc = text(row[desc_c]) if desc_c else None
        kind = kind_of(code, desc)
        if kind:
            key = f"{code or '-'} {desc or ''}".strip()
            seen_codes[(kind, key)] = seen_codes.get((kind, key), 0) + 1
        if kind not in want:
            other += 1
            continue
        lat, lng = num(row[lat_c]), num(row[lng_c])
        if lat is None or lng is None:
            skipped += 1
            continue
        if 124 <= lat <= 132 and 33 <= lng <= 39:  # 위도 · 경도가 뒤바뀐 행
            lat, lng = lng, lat
            swapped += 1
        if not (BBOX[0] <= lng <= BBOX[2] and BBOX[1] <= lat <= BBOX[3]) if bbox else not (33 <= lat <= 39 and 124 <= lng <= 132):
            skipped += 1
            continue

        limit = num(row[limit_c]) if limit_c else None
        attrs = {
            "sign": code or None,
            "signName": desc,
            "road": text(row[road_c]) if road_c else None,
            # 그 도로 제한속도 (참고용). 'limitKmh' 로 넣으면 앱이 단속카메라 제한속도처럼 써서 이름을 달리했어요
            "roadLimitKmh": int(limit) if limit and kind != "BUMP" and 10 <= limit <= 120 else None,
            "label": LABEL.get(kind),
            "targetKmh": CURVE_TARGET_KMH if kind == "CURVE" else None,
            "dataDate": text(row[date_c]) if date_c else None,
        }
        attrs = {k: v for k, v in attrs.items() if v is not None}

        org = text(row[org_c]) if org_c else ""
        sid = text(row[id_c]) if id_c else None
        source_id = f"{org}:{sid}" if sid else "h_" + hashlib.sha1(f"{lng:.6f},{lat:.6f},{kind}".encode()).hexdigest()[:16]
        docs.append({
            "type": kind,
            "location": {"type": "Point", "coordinates": [lng, lat]},  # [경도, 위도] 순서!
            "attrs": attrs,
            "source": {"dataset": DATASET, "sourceId": source_id, "fetchedAt": now},
        })
    return docs, skipped, swapped, other, seen_codes


def main():
    parser = argparse.ArgumentParser(description="도로안전표지 CSV → coaching_points (굽은도로 · 오르막 · 내리막 · 과속방지턱)")
    parser.add_argument("csv", help="CSV 파일 경로 (예: raw/도로안전표지.csv)")
    parser.add_argument("--types", default="CURVE,UPHILL,DOWNHILL,BUMP", help="넣을 종류 (기본 CURVE,UPHILL,DOWNHILL,BUMP)")
    parser.add_argument("--dry-run", action="store_true", help="DB에 넣지 않고 미리보기만")
    parser.add_argument("--all", action="store_true", help="전국 (천안만 거르지 않아요)")
    args = parser.parse_args()
    want = {t.strip().upper() for t in args.types.split(",") if t.strip()}

    df = read_csv(args.csv)
    print(f"[읽기] 전체 {len(df)}행, 컬럼 {len(df.columns)}개")
    if args.all:
        print("[지역] 전국")
    else:
        df, how = filter_region(df)
        print(f"[지역] {REGION}: {len(df)}행 ({how})")
        if df.empty:
            print(f"[알림] {REGION} 표지가 하나도 없어요. 이 파일에 {REGION}시가 등록한 자료가 없을 수 있어요.")
    docs, skipped, swapped, other, seen = build_docs(df, want, bbox=not args.all)
    print(f"[변환] 넣을 표지 {len(docs)}개 / 다른 종류 {other}개 / 좌표 없음·범위 밖 {skipped}개 / 위도·경도 바로잡음 {swapped}개")

    counts = pd.Series([d["type"] for d in docs]).value_counts()
    if len(counts):
        print("[종류]", ", ".join(f"{k} {v}개" for k, v in counts.items()))
    if seen:
        print("[표지 번호 · 설명 → 종류] (번호가 맞는지 확인해 주세요)")
        for (kind, key), n in sorted(seen.items(), key=lambda x: (x[0][0], -x[1])):
            print(f"  {kind:9} ← {key} ({n}개)")
    for d in docs[:3]:
        print("  예시:", d["type"], d["location"]["coordinates"], d["attrs"])

    if args.dry_run:
        print("[미리보기] --dry-run이라 DB에는 넣지 않았어요.")
        return
    inserted, updated = save(docs, get_collection())
    print(f"[저장] 새로 넣음 {inserted}개, 기존 표지 갱신 {updated}개")


if __name__ == "__main__":
    main()
