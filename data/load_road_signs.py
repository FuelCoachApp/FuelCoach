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
    python load_road_signs.py raw/도로안전표지.csv             # DB에 넣기 (없는 표지만 넣어요, 여러 번 돌려도 중복 안 생김)
    python load_road_signs.py raw/도로안전표지.csv --types CURVE,DOWNHILL,UPHILL   # 방지턱은 빼고
    python load_road_signs.py raw/도로안전표지.csv --all --dry-run   # 전국 (천안만 거르지 않아요) — 미리보기
    python load_road_signs.py raw/도로안전표지.csv --all             # 전국을 DB에 넣기 (서버가 경로 둘레 표지만 꺼내 써요)
    python load_road_signs.py raw/도로안전표지.csv --region 경기 --dry-run   # 경기도 — 미리보기
    python load_road_signs.py raw/도로안전표지.csv --region 경기             # 경기도를 DB에 더 넣기 (천안 것은 그대로 남아요)

DB에 이미 있는 지점은 건드리지 않아요 (2026-12 바뀜)
  - 같은 표지(데이터셋 + 관리번호)가 이미 있으면 새 CSV 값이 달라도 덮어쓰지 않고 건너뛰어요
  - 관리번호가 달라도 같은 종류 지점이 15m 안에 이미 있으면 같은 것으로 보고 건너뛰어요
    (직접 손본 지점 · 예전 파일과 관리번호가 바뀐 표지를 지키려고)
  - 예전처럼 같은 표지를 새 CSV 값으로 덮어쓰려면 --update
  - --dry-run 도 data/.env 에 MONGODB_URI 가 있으면 DB를 읽기만 해서 '새로 들어갈 개수'를 미리 보여 줘요
"""
import argparse
import hashlib
import math
import os
import re
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

from load_cameras import BBOX, REGION, filter_region, find_col, get_collection, num, read_csv, save, text

# --region 으로 고를 수 있는 지역: 주소가 이 글자로 시작하는 줄 (주소가 비어 있으면 대략 범위 안의 좌표만)
#   경기 범위는 서울 · 인천도 조금 걸쳐요 — 주소가 있는 줄은 주소로 거르고, 범위는 주소가 빈 줄에만 써요
REGIONS = {
    "천안": {"addr": r"(충청남도|충남)\s*천안", "bbox": BBOX},
    "경기": {"addr": r"^\s*경기", "bbox": (126.35, 36.88, 127.87, 38.30)},
}


def filter_named_region(df, name):
    """주소(도로명 · 지번)로 지역 거르기. 주소가 둘 다 빈 줄은 좌표 범위로"""
    r = REGIONS[name]
    addr_cols = [c for c in (find_col(df, "도로명주소"), find_col(df, "지번주소")) if c]
    lat_c, lng_c = find_col(df, "위도", required=True), find_col(df, "경도", required=True)
    b = r["bbox"]
    keep = []
    for row in df.to_dict("records"):
        addrs = [text(row[c]) for c in addr_cols if text(row[c])]
        if addrs:
            keep.append(any(re.search(r["addr"], a) for a in addrs))
            continue
        lat, lng = num(row[lat_c]), num(row[lng_c])
        if lat is not None and lng is not None and 124 <= lat <= 132 and 33 <= lng <= 39:
            lat, lng = lng, lat
        keep.append(lat is not None and lng is not None and b[0] <= lng <= b[2] and b[1] <= lat <= b[3])
    return df[pd.Series(keep, index=df.index)], f"주소가 '{name}'(으)로 시작 · 주소 없는 줄은 좌표 범위"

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
    (re.compile(r"과[속석]\s*방지\s*[턱택]"), "BUMP"),  # '과석방지턱' · '과속방지택' 같은 오타도
]
LABEL = {"CURVE": "앞 급커브", "UPHILL": "앞 오르막", "DOWNHILL": "앞 내리막"}


def kind_of(code, desc):
    """설명 글자가 있으면 그것만 믿어요 (번호 칸에 기관 자체 일련번호를 넣은 곳이 있어서).
    설명이 있는데 굽은도로 · 오르막 · 내리막 · 과속방지턱이 아니면 번호가 111~114 · 129 여도 넣지 않아요
    (예: '114 대형버스진입금지', '112 양측방통행', '129 최고속도제한 30'). 번호는 설명이 비었을 때만 봐요"""
    if desc:
        for pattern, kind in WORDS:
            if pattern.search(desc):
                return kind
        return None
    return CODES.get(code)


def build_docs(df, want, bbox=True):
    """bbox: True = 천안 범위, False = 전국, (경도 최소, 위도 최소, 경도 최대, 위도 최대) = 그 범위"""
    box = BBOX if bbox is True else bbox
    lat_c = find_col(df, "위도", required=True)
    lng_c = find_col(df, "경도", required=True)
    code_c = find_col(df, "안전표지종별일련번호", "종별일련번호", "표지종별")
    desc_c = find_col(df, "안전표지설명", "표지설명", "설명")
    # 관리번호 칸 — '안전표지종별일련번호'(111 같은 종류 번호)를 잡지 않게 '종별'이 든 칸은 빼요
    id_c = find_col(df, "안전표지일련번호") or next((c for c in df.columns if "일련번호" in str(c) and "종별" not in str(c)), None)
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
        if not (box[0] <= lng <= box[2] and box[1] <= lat <= box[3]) if box else not (33 <= lat <= 39 and 124 <= lng <= 132):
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
    # 같은 관리번호인데 15m 넘게 떨어진 줄은 다른 표지예요 (관리번호 칸에 종류 번호를 넣은 기관이 있어서)
    #   → 뒤엣것은 관리번호에 위치를 붙여 따로 넣어요. 15m 안이면 같은 표지가 두 번 적힌 것이라 하나만 넣어요
    first = {}
    for d in docs:
        sid, c = d["source"]["sourceId"], d["location"]["coordinates"]
        if sid not in first:
            first[sid] = c
        elif _dist_m(first[sid], c) > NEAR_M:
            d["source"]["sourceId"] = f"{sid}@{c[0]:.5f},{c[1]:.5f}"
    return docs, skipped, swapped, other, seen_codes


NEAR_M = 15  # 같은 종류 지점이 이 거리 안에 이미 있으면 같은 것으로 봐요
_CELL = 0.0002  # 격자 한 칸 (위도 약 22m) — 이웃 칸까지 보면 15m 안은 다 찾아요


def _cell(lng, lat):
    return (math.floor(lng / (_CELL * 1.3)), math.floor(lat / _CELL))  # 경도 1도가 위도 1도보다 짧아서 1.3배


def _dist_m(a, b):
    lat = math.radians((a[1] + b[1]) / 2)
    dx = math.radians(b[0] - a[0]) * math.cos(lat) * 6371008.8
    dy = math.radians(b[1] - a[1]) * 6371008.8
    return math.hypot(dx, dy)


def pick_new(docs, collection, types, extra_query=None):
    """DB에 없는 표지만 골라요. DB는 읽기만 해요.
    돌려주는 것: (새로 넣을 것, 같은 표지가 있어서 건너뜀 수, 가까이에 같은 종류가 있어서 건너뜀 수)"""
    ids, grid = set(), {}
    fields = {"type": 1, "location.coordinates": 1, "source.dataset": 1, "source.sourceId": 1}
    for e in collection.find({"type": {"$in": sorted(types)}, **(extra_query or {})}, fields):
        src = e.get("source") or {}
        if src.get("dataset") and src.get("sourceId"):
            ids.add((src["dataset"], src["sourceId"]))
        c = (e.get("location") or {}).get("coordinates")
        if c and len(c) == 2:
            grid.setdefault((e["type"], _cell(*c)), []).append(c)

    new, same, near, taken = [], 0, 0, set()
    for d in docs:
        key = (d["source"]["dataset"], d["source"]["sourceId"])
        if key in taken:  # CSV 안에 같은 관리번호가 두 줄이면 한 번만
            continue
        taken.add(key)
        if key in ids:
            same += 1
            continue
        c = d["location"]["coordinates"]
        cx, cy = _cell(*c)
        if any(
            _dist_m(c, q) <= NEAR_M
            for dx in (-1, 0, 1)
            for dy in (-1, 0, 1)
            for q in grid.get((d["type"], (cx + dx, cy + dy)), ())
        ):
            near += 1
            continue
        new.append(d)
    return new, same, near


def insert_new(docs, collection, batch=1000):
    """새 지점만 넣어요 (기존 문서는 건드리지 않아요)"""
    from pymongo.errors import BulkWriteError

    now = datetime.now(timezone.utc)
    inserted = 0
    for i in range(0, len(docs), batch):
        part = [{**d, "createdAt": now, "updatedAt": now} for d in docs[i : i + batch]]
        try:
            inserted += len(collection.insert_many(part, ordered=False).inserted_ids)
        except BulkWriteError as e:
            inserted += e.details.get("nInserted", 0)
            print(f"[경고] {len(e.details.get('writeErrors', []))}개는 못 넣었어요: {e.details['writeErrors'][0].get('errmsg')}")
        print(f"  … {min(i + batch, len(docs))}/{len(docs)}")
    collection.create_index([("location", "2dsphere")])
    collection.create_index([("source.dataset", 1), ("source.sourceId", 1)])
    return inserted


def size_mb(docs):
    """DB에서 차지할 대략 크기 (문서 + 색인 여유 40%)"""
    try:
        import bson

        raw = sum(len(bson.encode({**d, "createdAt": d["source"]["fetchedAt"], "updatedAt": d["source"]["fetchedAt"]})) for d in docs)
    except Exception:
        raw = 330 * len(docs)
    return raw * 1.4 / 1024 / 1024


def open_db(required):
    """data/.env 에 MONGODB_URI 가 없으면 (미리보기일 때) None"""
    from dotenv import load_dotenv

    load_dotenv(Path(__file__).with_name(".env"))
    if not required and not os.getenv("MONGODB_URI"):
        return None
    try:
        return get_collection()
    except Exception as e:
        if required:
            raise
        print(f"[알림] DB에 연결하지 못해 '새로 들어갈 개수'는 못 봤어요 ({type(e).__name__}). Atlas 접속 허용 IP를 확인해 주세요.")
        return None


def main():
    parser = argparse.ArgumentParser(description="도로안전표지 CSV → coaching_points (굽은도로 · 오르막 · 내리막 · 과속방지턱)")
    parser.add_argument("csv", help="CSV 파일 경로 (예: raw/도로안전표지.csv)")
    parser.add_argument("--types", default="CURVE,UPHILL,DOWNHILL,BUMP", help="넣을 종류 (기본 CURVE,UPHILL,DOWNHILL,BUMP)")
    parser.add_argument("--dry-run", action="store_true", help="DB에 넣지 않고 미리보기만")
    parser.add_argument("--all", action="store_true", help="전국 (천안만 거르지 않아요)")
    parser.add_argument("--region", choices=sorted(REGIONS), help="이 지역만 (예: 경기). 없으면 천안")
    parser.add_argument("--update", action="store_true", help="이미 있는 같은 표지도 새 CSV 값으로 덮어쓰기 (기본은 없는 것만 넣어요)")
    args = parser.parse_args()
    want = {t.strip().upper() for t in args.types.split(",") if t.strip()}

    df = read_csv(args.csv)
    print(f"[읽기] 전체 {len(df)}행, 컬럼 {len(df.columns)}개")
    if len(df) in (50000, 49999, 50001):
        print("[경고] 딱 5만 줄이에요. 공공데이터포털 화면(그리드)에서 받으면 5만 건에서 잘려요 → '전체 파일' CSV를 다시 받아 주세요.")
    if args.all:
        print("[지역] 전국")
    elif args.region:
        df, how = filter_named_region(df, args.region)
        print(f"[지역] {args.region}: {len(df)}행 ({how})")
        if df.empty:
            print(f"[알림] {args.region} 표지가 하나도 없어요. 파일이 '전국도로안전표지표준데이터'(15028194)가 맞는지 확인해 주세요.")
    else:
        df, how = filter_region(df)
        print(f"[지역] {REGION}: {len(df)}행 ({how})")
        if df.empty:
            print(f"[알림] {REGION} 표지가 하나도 없어요. 이 파일에 {REGION}시가 등록한 자료가 없을 수 있어요.")
    # --region 은 주소로 이미 걸렀으니 좌표는 한국 안인지만 봐요 (경계 근처 표지도 주소가 그 지역이면 넣어요)
    docs, skipped, swapped, other, seen = build_docs(df, want, bbox=False if args.all or args.region else True)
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

    if args.update:
        if args.dry_run:
            print(f"[미리보기] --dry-run이라 DB에는 넣지 않았어요. (전부 넣으면 약 {size_mb(docs):.0f}MB)")
            return
        inserted, updated = save(docs, get_collection())
        print(f"[저장] 새로 넣음 {inserted}개, 기존 표지 덮어씀 {updated}개 (--update)")
        return

    collection = open_db(required=not args.dry_run)
    if collection is None:
        print(f"[미리보기] --dry-run이라 DB에는 넣지 않았어요. (전부 새로 들어가면 약 {size_mb(docs):.0f}MB)")
        return
    new, same, near = pick_new(docs, collection, want)
    print(f"[비교] 새로 넣을 표지 {len(new)}개 / 이미 있어서 그대로 둠 {same}개 / {NEAR_M}m 안에 같은 종류가 있어서 건너뜀 {near}개")
    if new:
        counts = pd.Series([d["type"] for d in new]).value_counts()
        print("[새 표지 종류]", ", ".join(f"{k} {v}개" for k, v in counts.items()), f"· DB 약 {size_mb(new):.0f}MB 늘어요")
    if args.dry_run:
        print("[미리보기] --dry-run이라 DB에는 넣지 않았어요.")
        return
    inserted = insert_new(new, collection)
    print(f"[저장] 새로 넣음 {inserted}개 · 기존 지점은 하나도 바꾸지 않았어요")


if __name__ == "__main__":
    main()
