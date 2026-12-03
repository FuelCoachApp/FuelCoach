"""
에너지공단 '자동차 표시연비' CSV를 MongoDB car_models 컬렉션에 넣어요.
내 차 등록·수정 화면의 제조사·모델 목록과 공인연비(복합·도심·고속)가 이 데이터에서 나와요.

데이터: 공공데이터포털 '한국에너지공단_자동차 표시연비 정보' (15083023) CSV — 로그인 없이 다운로드, 1년에 한 번 갱신
사용법 (data 폴더에서, 가상환경 켠 상태):
    python load_car_models.py raw/표시연비.csv --dry-run   # DB에 안 넣고 미리보기만
    python load_car_models.py raw/표시연비.csv             # DB에 넣기 (여러 번 돌려도 중복 안 생김)
    python load_car_models.py raw/새파일.csv --prune       # 새 파일에 없는 옛 모델은 지우기 (1년 뒤 갱신할 때)

이 CSV에는 '연료' 칸이 없어요. 그래서 모델명(예: '쏘렌토 2.2디젤 ...', 'BMW 320d', 'K5 2.0LPI')과
등급(PHEV)·1회충전주행거리(전기차)로 연료를 알아내요. 이름에 표시가 없으면 휘발유로 보고 fuelGuessed=true 로 남겨요.
전기차·수소차는 연료(L)를 쓰지 않아서 넣지 않아요.
"""
import argparse
import csv
import hashlib
import io
import os
import re
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

DATASET = "15083023"
COLLECTION = "car_models"

# 제조(수입사) 칸의 회사 이름 → 화면에 보여 줄 짧은 이름 (없으면 '주식회사' 같은 말만 떼고 써요)
MAKER_ALIAS = {
    "현대자동차": "현대 · 제네시스",
    "기아": "기아",
    "케이지모빌리티": "KG모빌리티",
    "르노코리아": "르노코리아",
    "한국지엠": "쉐보레 (한국GM)",
    "지엠아시아퍼시픽지역본부": "쉐보레 · 캐딜락 (수입)",
    "메르세데스-벤츠코리아": "메르세데스-벤츠",
    "BMW코리아": "BMW · MINI",
    "폭스바겐그룹코리아": "폭스바겐 · 아우디",
    "포르쉐코리아": "포르쉐",
    "스텔란티스코리아": "지프 · 푸조 (스텔란티스)",
    "재규어랜드로버코리아": "재규어 · 랜드로버",
    "한국토요타자동차": "토요타 · 렉서스",
    "포드세일즈서비스코리아": "포드 · 링컨",
    "볼보자동차코리아": "볼보",
    "혼다코리아": "혼다",
    "한국닛산": "닛산",
    "에프엠케이": "페라리 · 마세라티",
    "로터스카스코리아": "로터스",
}
CORP_WORDS = re.compile(r"\(주\)|㈜|\(유\)|주식회사|유한회사|\s+")

# 연료를 알아내는 규칙 (모델명에서 찾아요)
RE_HYBRID = re.compile(r"하이브리드|hybrid|\bHEV\b|\d{3}h\b", re.I)  # 렉서스 NX350h 같은 이름 포함
RE_DIESEL = re.compile(r"디젤|경유|diesel|\bTDI\b|CRDi|BlueHDi|dCi|\bSCR\b|e-XDi", re.I)
RE_DIESEL_CASE = re.compile(r"\d{2,3}\s?d\b|Drive\d{2}d\b|Cooper S?D\b|\bD\d{3}\b")  # BMW 320d, 벤츠 E 220 d, 랜드로버 D250
RE_LPG = re.compile(r"LP(G|i|I|e|Di|Li)(?![A-Za-z])")  # 2.0LPI_17인치, 2.5T-LPDi, LPLi
RE_PETROL = re.compile(r"가솔린|휘발유|GDI|TFSI|MPI|CVVL|터보|turbo|TSI|\b\d\.\d\s?T\b", re.I)
RE_HYDROGEN = re.compile(r"수소|넥쏘|nexo", re.I)
RE_YEAR = re.compile(r"(\d{2})\s?MY|MY\s?(\d{2})|\((\d{2})\)\s*$")  # 24MY, (MY23), (22)
COMPACT_NAMES = ("모닝", "레이", "캐스퍼", "스파크")


def read_rows(path):
    # 공공데이터 CSV는 cp949(한글 윈도우)인 경우가 많아서 두 가지를 차례로 시도해요.
    raw = Path(path).read_bytes()
    for enc in ("utf-8-sig", "cp949"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    else:
        sys.exit("[오류] 파일 인코딩을 읽지 못했어요. 엑셀에서 'CSV UTF-8'로 다시 저장해 주세요.")
    reader = csv.DictReader(io.StringIO(text))
    return reader.fieldnames or [], list(reader), enc


def find_col(cols, *keywords, required=False):
    # 컬럼 이름이 조금 달라도 찾을 수 있게 키워드가 들어 있는 컬럼을 찾아요.
    for kw in keywords:
        for col in cols:
            if kw in str(col).replace(" ", ""):
                return col
    if required:
        sys.exit(f"[오류] '{keywords[0]}' 컬럼을 못 찾았어요. 파일의 컬럼: {cols}")
    return None


def clean(value):
    return " ".join(str(value or "").split())


def num(value):
    m = re.search(r"\d+(\.\d+)?", str(value or "").replace(",", ""))
    if not m:
        return None
    v = float(m.group())
    return v if v > 0 else None  # 0 이나 빈칸은 '미집계'


def short_maker(raw):
    key = CORP_WORDS.sub("", raw)
    for name, alias in MAKER_ALIAS.items():
        if key.startswith(name):
            return alias
    return key or raw


def guess_fuel(name, grade_label, ev_range):
    """(연료, 하이브리드 유종, 추정했는지, 건너뛸 이유)"""
    if grade_label == "FCEV" or RE_HYDROGEN.search(name):
        return None, None, False, "수소차"
    lpg = bool(RE_LPG.search(name))
    diesel = bool(RE_DIESEL.search(name) or RE_DIESEL_CASE.search(name))
    if grade_label == "PHEV" or RE_HYBRID.search(name):
        return "HYBRID", "diesel" if diesel else "lpg" if lpg else "gasoline", False, None
    if ev_range:
        return None, None, False, "전기차"
    if diesel:
        return "DIESEL", None, False, None
    if lpg:
        return "LPG", None, False, None
    return "GASOLINE", None, not RE_PETROL.search(name), None


def guess_type(car_class, body, grade_label, name):
    """앱의 차종(sedan·suv·compact·van). 화물차처럼 맞는 게 없으면 None → 화면에서 고른 값 유지"""
    if grade_label == "경형" or name.startswith(COMPACT_NAMES):
        return "compact"
    if "승합" in car_class:
        return "van"
    if "화물" in car_class:
        return None
    if "다목적" in body:
        return "suv"
    return "sedan"


def build_docs(cols, rows):
    name_c = find_col(cols, "모델명", required=True)
    maker_c = find_col(cols, "제조", "수입사", required=True)
    combined_c = find_col(cols, "복합", required=True)
    class_c = find_col(cols, "차종")
    body_c = find_col(cols, "유형")
    city_c = find_col(cols, "도심")
    highway_c = find_col(cols, "고속")
    grade_c = find_col(cols, "등급")
    range_c = find_col(cols, "충전")

    now = datetime.now(timezone.utc)
    docs, skipped = {}, Counter()
    for row in rows:
        name = clean(row.get(name_c))
        maker_raw = clean(row.get(maker_c))
        if not name or not maker_raw:
            skipped["이름·제조사 없음"] += 1
            continue
        grade_label = clean(row.get(grade_c)) if grade_c else ""
        ev_range = num(row.get(range_c)) if range_c else None
        fuel, hybrid_fuel, guessed, skip = guess_fuel(name, grade_label, ev_range)
        if skip:
            skipped[skip] += 1
            continue
        combined = num(row.get(combined_c))
        if not combined or combined > 60:
            skipped["복합연비 없음"] += 1
            continue

        car_class = clean(row.get(class_c)) if class_c else ""
        body = clean(row.get(body_c)) if body_c else ""
        grade = re.match(r"([1-5])\s*등급", grade_label)
        year = RE_YEAR.search(name)
        # 같은 이름·같은 복합연비는 한 줄로 합쳐요 (도심·고속만 조금 다른 중복 줄이 있어요)
        source_id = hashlib.sha1(f"{maker_raw}|{name}|{combined}".encode()).hexdigest()[:16]

        docs[source_id] = {
            "maker": short_maker(maker_raw),
            "makerRaw": maker_raw,
            "model": name,
            "year": 2000 + int(next(g for g in year.groups() if g)) if year else None,
            "fuel": fuel,
            "hybridFuel": hybrid_fuel,
            "fuelGuessed": guessed,
            "vehicleType": guess_type(car_class, body, grade_label, name),
            "carClass": car_class or None,
            "bodyType": body or None,
            "combinedKmL": combined,
            "cityKmL": num(row.get(city_c)) if city_c else None,
            "highwayKmL": num(row.get(highway_c)) if highway_c else None,
            "grade": int(grade.group(1)) if grade else None,
            "gradeLabel": grade_label or None,
            "source": {"dataset": DATASET, "sourceId": source_id, "fetchedAt": now},
        }
    return list(docs.values()), skipped


def save(docs, collection, prune):
    from pymongo import ASCENDING, UpdateOne

    collection.create_index([("maker", ASCENDING), ("model", ASCENDING)])
    collection.create_index([("source.dataset", ASCENDING), ("source.sourceId", ASCENDING)], unique=True)

    # 이미 들어 있는 모델을 한 번에 읽어 두고 → 새 모델은 넣고, 값이 바뀐 모델만 고쳐요 (같은 파일을 또 돌려도 0개)
    existing = {e["source"]["sourceId"]: e for e in collection.find({"source.dataset": DATASET})}
    now = datetime.now(timezone.utc)
    new_docs, ops = [], []
    for d in docs:
        fields = {k: v for k, v in d.items() if k != "source"}
        old = existing.get(d["source"]["sourceId"])
        if old is None:
            new_docs.append({**d, "createdAt": now, "updatedAt": now})
        elif any(old.get(k) != v for k, v in fields.items()):
            ops.append(UpdateOne({"_id": old["_id"]}, {"$set": {**fields, "source.fetchedAt": now, "updatedAt": now}}))
    if new_docs:
        collection.insert_many(new_docs, ordered=False)
    if ops:
        collection.bulk_write(ops, ordered=False)
    removed = 0
    if prune:
        keep = {d["source"]["sourceId"] for d in docs}
        gone = [e["_id"] for sid, e in existing.items() if sid not in keep]
        if gone:
            removed = collection.delete_many({"_id": {"$in": gone}}).deleted_count
    return len(new_docs), len(ops), removed


def get_collection():
    from dotenv import load_dotenv
    from pymongo import MongoClient

    load_dotenv(Path(__file__).with_name(".env"))
    uri = os.getenv("MONGODB_URI")
    if not uri:
        sys.exit("[오류] data/.env에 MONGODB_URI가 비어 있어요. (data/.env.example 참고)")
    client = MongoClient(uri, serverSelectionTimeoutMS=10000)
    client.admin.command("ping")
    db = client.get_default_database(default="fuelcoach")
    print(f"[DB] 연결 성공: DB 이름 {db.name}")
    return db[COLLECTION]


def main():
    parser = argparse.ArgumentParser(description="자동차 표시연비 CSV → car_models")
    parser.add_argument("csv", help="CSV 파일 경로 (예: raw/표시연비.csv)")
    parser.add_argument("--dry-run", action="store_true", help="DB에 넣지 않고 미리보기만")
    parser.add_argument("--prune", action="store_true", help="이번 파일에 없는 옛 모델은 DB에서 지우기")
    args = parser.parse_args()

    cols, rows, enc = read_rows(args.csv)
    print(f"[읽기] 전체 {len(rows)}행, 컬럼 {len(cols)}개 ({enc})")
    docs, skipped = build_docs(cols, rows)
    print(f"[변환] 넣을 모델 {len(docs)}개 / 건너뜀: " + (", ".join(f"{k} {v}개" for k, v in skipped.items()) or "없음"))

    fuels = Counter(d["fuel"] for d in docs)
    print("[연료]", ", ".join(f"{k} {v}개" for k, v in fuels.most_common()),
          f"(이름에 연료 표시가 없어 휘발유로 본 것 {sum(d['fuelGuessed'] for d in docs)}개)")
    types = Counter(d["vehicleType"] or "(그대로)" for d in docs)
    print("[차종]", ", ".join(f"{k} {v}개" for k, v in types.most_common()))
    makers = Counter(d["maker"] for d in docs)
    print(f"[제조사] {len(makers)}곳 —", ", ".join(f"{k} {v}" for k, v in makers.most_common(12)), "…")
    for d in docs[:: max(1, len(docs) // 5)][:5]:
        print(f"  예시: [{d['maker']}] {d['model']} · {d['fuel']} · 복합 {d['combinedKmL']}km/L · {d['gradeLabel']}")

    if args.dry_run:
        print("[미리보기] --dry-run이라 DB에는 넣지 않았어요.")
        return
    inserted, updated, removed = save(docs, get_collection(), args.prune)
    print(f"[저장] 새로 넣음 {inserted}개, 바뀐 값 갱신 {updated}개" + (f", 옛 모델 삭제 {removed}개" if args.prune else ""))


if __name__ == "__main__":
    main()
