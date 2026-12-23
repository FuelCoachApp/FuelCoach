"""
전국과속방지턱표준데이터(15028195) CSV → coaching_points 의 BUMP (방지턱 '자체' 위치)

도로안전표지의 방지턱 '표지'(load_road_signs.py)와 달리 실제 방지턱 자리예요. 표지를 안 올린 지역(서울 · 부산 …)도 채워요.
파일: 공공데이터포털 15028195 페이지의 URL(file.localdata.go.kr) 에서 브라우저로 받아요 (해외 서버는 막혀 있어요)
  WGS84위도 · WGS84경도 칸을 그대로 써요 (TM 좌표 변환 필요 없음)

좌표 거르기 (2026-12 전체 파일 확인 결과로 정했어요)
  - 좌표 없음 · 0,0 · 한국 밖 → 버림 (대전 1,970줄 · 충북 721줄이 0,0)
  - 위도 · 경도가 뒤바뀐 줄 → 바로잡음
  - 한 좌표에 10개 넘게 몰림 → 시청 · 바다 같은 임시값이라 버림 (예: 평택 575개가 한 점, 김포 37.000001, 126.000001)
  - 한 좌표에 2~10개 → 같은 방지턱을 여러 번 적은 것이라 하나만 (김해 · 계양은 거의 다 2개씩)
  - 그 시도 범위를 벗어난 점 → 버림 (예: 울산 자료에 성남 좌표)
  - 좌표를 못 믿는 기관 → 통째로 버림 (BAD_ORGS: 주소와 다른 곳에 흩어졌거나 대표점 몇 개에 몰림 — 표준노드링크 도로까지 거리로 확인)
  - 가상형(바닥에 그림만 그린 것)은 실제 턱이 없어서 기본으로 빼요 (--with-virtual 로 넣기)

DB 에는 없는 것만 넣어요 (load_road_signs.py 와 같은 방식, 기존 지점은 안 바꿔요)
  - 같은 방지턱(데이터셋 + 관리번호)이 있으면 건너뜀
  - 같은 데이터의 방지턱이 15m 안에 있으면 건너뜀 (방지턱 표지와는 비교 안 해요 — 표지는 방지턱 앞에 서 있어서,
    둘 다 있으면 서버가 길찾기 때 표지 쪽을 빼요: server/src/services/signPoints.js)

사용법 (data 폴더에서):
    python load_speed_bumps.py raw/과속방지턱정보.csv --dry-run
    python load_speed_bumps.py raw/과속방지턱정보.csv
"""
import argparse
from collections import Counter
from datetime import datetime, timezone

import pandas as pd

from load_cameras import find_col, num, read_csv, text
from load_road_signs import insert_new, open_db, pick_new, size_mb, NEAR_M

DATASET = "15028195"
BIG_GROUP = 10
# 좌표를 못 믿는 기관 (2026-12 확인: 표본의 대부분이 도로에서 수백 m · 주소와 다른 시군 · 대표점 몇 개)
BAD_ORGS = {
    "노원구청",  # 주소는 노원구인데 좌표가 양평 쪽까지 흩어짐 (도로까지 중앙값 254m)
    "사천시",  # 경남 곳곳에 흩어짐
    "경상남도",  # 사천시 주소 자료인데 경남 곳곳에 흩어짐
    "김포시청 도로관리과",  # 37.000001, 126.000001 같은 임시값 + 흩어짐
    "수원시 영통구 건설과",  # 195개가 26개 점에 몰림 (동 대표점)
}


def clean(df, with_virtual=False):
    lat_c = find_col(df, "WGS84위도", "위도", required=True)
    lng_c = find_col(df, "WGS84경도", "경도", required=True)
    stats = Counter()
    rows = []
    for r in df.to_dict("records"):
        lat, lng = num(r[lat_c]), num(r[lng_c])
        if lat is not None and lng is not None and 124 <= lat <= 132 and 33 <= lng <= 39:
            lat, lng = lng, lat
            stats["위도·경도 바로잡음"] += 1
        if lat is None or lng is None or not (33 <= lat <= 39 and 124 <= lng <= 132):
            stats["좌표 없음·0,0·한국 밖"] += 1
            continue
        if text(r.get("관리기관명")) in BAD_ORGS:
            stats["좌표를 못 믿는 기관"] += 1
            continue
        shape = text(r.get("과속방지턱형태구분")) or ""
        if "가상" in shape and not with_virtual:
            stats["가상형(그림만)"] += 1
            continue
        rows.append({**r, "_lat": lat, "_lng": lng, "_key": f"{lat:.6f},{lng:.6f}"})
    if not rows:
        return [], stats
    d = pd.DataFrame(rows)
    size = d.groupby("_key")["_key"].transform("size")
    stats["한 점에 10개 넘게 몰린 임시값"] += int((size > BIG_GROUP).sum())
    d = d[size <= BIG_GROUP]
    before = len(d)
    d = d.drop_duplicates("_key")
    stats["같은 좌표 여러 줄 → 하나로"] += before - len(d)
    # 시도 범위: 그 시도 점들의 1~99% 범위 + 0.05도(약 5km) — 밖이면 다른 지역 좌표
    sido = d["시도명"].fillna("") if "시도명" in d else pd.Series("", index=d.index)
    keep = pd.Series(True, index=d.index)
    for name, g in d.groupby(sido):
        if len(g) < 30:
            continue
        lo_la, hi_la = g["_lat"].quantile(0.01) - 0.05, g["_lat"].quantile(0.99) + 0.05
        lo_ln, hi_ln = g["_lng"].quantile(0.01) - 0.05, g["_lng"].quantile(0.99) + 0.05
        out = ~(g["_lat"].between(lo_la, hi_la) & g["_lng"].between(lo_ln, hi_ln))
        keep[g.index[out]] = False
    stats["시도 범위 밖"] += int((~keep).sum())
    return d[keep].to_dict("records"), stats


def build_docs(rows):
    now = datetime.now(timezone.utc)
    docs = []
    for r in rows:
        width = num(r.get("과속방지턱폭"))
        attrs = {
            "bumpShape": text(r.get("과속방지턱형태구분")),
            "widthM": width if width and 0 < width < 30 else None,
            "road": text(r.get("도로명")),
            "schoolZone": None,
            "dataDate": text(r.get("데이터기준일자")),
            "source": "bumpData",
        }
        docs.append(
            {
                "type": "BUMP",
                "location": {"type": "Point", "coordinates": [r["_lng"], r["_lat"]]},  # [경도, 위도]
                "attrs": {k: v for k, v in attrs.items() if v is not None},
                "source": {"dataset": DATASET, "sourceId": text(r.get("관리번호")) or r["_key"], "fetchedAt": now},
            }
        )
    return docs


def main():
    ap = argparse.ArgumentParser(description="전국과속방지턱표준데이터 CSV → coaching_points (BUMP)")
    ap.add_argument("csv")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--with-virtual", action="store_true", help="가상형(그림만 그린 것)도 넣기")
    args = ap.parse_args()

    df = read_csv(args.csv)
    print(f"[읽기] 전체 {len(df):,}행, 컬럼 {len(df.columns)}개")
    rows, stats = clean(df, args.with_virtual)
    for k, v in stats.items():
        print(f"  - {k}: {v:,}")
    docs = build_docs(rows)
    by_sido = Counter((r.get("시도명") or "?") for r in rows)
    print(f"[변환] 넣을 방지턱 {len(docs):,}개 — " + ", ".join(f"{k} {v:,}" for k, v in by_sido.most_common()))

    # 비교: 같은 데이터(방지턱 자체)끼리만 — 방지턱 표지(attrs.signName)와는 비교 안 해요
    collection = open_db(required=not args.dry_run)
    if collection is None:
        print(f"[미리보기] --dry-run이라 DB에는 넣지 않았어요. (전부 새로 들어가면 약 {size_mb(docs):.0f}MB)")
        return
    new, same, near = pick_new(docs, collection, {"BUMP"}, extra_query={"attrs.signName": {"$exists": False}})
    print(f"[비교] 새로 넣을 방지턱 {len(new):,}개 / 이미 있어서 그대로 둠 {same:,}개 / {NEAR_M}m 안에 이미 있어서 건너뜀 {near:,}개 · DB 약 {size_mb(new):.0f}MB 늘어요")
    if args.dry_run:
        print("[미리보기] --dry-run이라 DB에는 넣지 않았어요.")
        return
    inserted = insert_new(new, collection)
    print(f"[저장] 새로 넣음 {inserted:,}개 · 기존 지점은 하나도 바꾸지 않았어요")


if __name__ == "__main__":
    main()
