"""
에너지공단 자동차 표시연비(공인연비) 데이터를 MongoDB car_models 컬렉션에 넣어요.
내 차 등록·수정 화면의 제조사 → 차 이름 → 연식 → 엔진 목록과 공인연비(복합·도심·고속)가 이 데이터에서 나와요.

넣을 수 있는 파일 두 가지 (칸 이름을 보고 알아서 구분해요)
  A) 수송통합운영시스템 '자동차 표시연비 검색' 엑셀 (.xlsx)  ← 추천: 출시년도·연료·배기량·변속이 있어요
     https://min24.energy.or.kr → 정보마당 → 자동차 표시연비 검색 → 출시년도 고르고 검색 → 엑셀 다운로드
  B) 공공데이터포털 '한국에너지공단_자동차 표시연비 정보'(15083023) CSV — 연식·연료 칸이 없어요
  C) discontinued_cars.csv — 에너지공단 자료에 없는 2010년 이후 국산 단종 모델 (제조사 발표 정부 신고 연비, 출처 칸 포함)
     연식시작~연식끝을 해마다 한 줄로 펼쳐 넣고, 에너지공단 자료에 같은 차·연식이 이미 있으면 그 연식은 건너뛰어요

사용법 (data 폴더에서, 가상환경 켠 상태)
    pip install openpyxl pymongo python-dotenv
    python load_car_models.py raw/kea_2010_2026.xlsx --dry-run    # DB에 안 넣고 미리보기만
    python load_car_models.py raw/kea_2010_2026.xlsx --replace    # 넣고, 다른 파일로 넣었던 옛 데이터는 지우기
    python load_car_models.py raw/새파일.xlsx --prune             # 같은 종류 파일을 새로 받았을 때 (없어진 모델만 지우기)
    python load_car_models.py discontinued_cars.csv              # 단종 모델 추가 (에너지공단 데이터를 넣은 뒤에)
--replace 는 에너지공단 데이터끼리만 바꿔요. 단종 모델(C)은 지우지 않아요.
여러 번 돌려도 중복이 생기지 않아요. 이미 등록한 차는 공인연비를 복사해 둬서 지워져도 지난 기록 계산은 안 바뀌어요.

연료 칸이 없으면(B) 모델명(예: '쏘렌토 2.2디젤', 'BMW 320d', 'K5 2.0LPI')으로 연료를 알아내고,
이름에도 없으면 휘발유로 보고 fuelGuessed=true 로 남겨요 → 화면에서 연료를 사람이 직접 고르게 해요.
전기차·수소차는 연료(L)를 쓰지 않아서 넣지 않아요.
"""
import argparse
import csv
import hashlib
import io
import os
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

COLLECTION = "car_models"
DATASET_PORTAL = "kea_min24"  # 수송통합운영시스템 엑셀 (연식 있음)
DATASET_CSV = "15083023"  # 공공데이터포털 CSV (연식 없음)
DATASET_DISCONTINUED = "discontinued_official"  # data/discontinued_cars.csv (단종 국산차, 정부 신고 연비를 손으로 모은 것)

# 제조사 이름 → 화면에 보여 줄 이름. 먼저 '주식회사' 같은 말과 띄어쓰기를 떼고 찾아요.
#   지금 이름으로 맞춰요 (예전 이름 · 예전 수입사도 지금 이름으로 묶어요)
#   - 쌍용 → KG모빌리티(KGM), 르노삼성 → 르노코리아, GM대우 → 한국지엠(쉐보레)
#   - 푸조 · 시트로엥 · DS(옛 한불모터스 · PSA) 와 지프 · 크라이슬러(옛 FCA코리아) → 스텔란티스코리아 한 곳
#   - 마세라티는 2024년부터 FMK 대신 마세라티코리아(스텔란티스) · FMK 는 페라리만 → 옛 FMK 줄은 차 이름으로 나눠요 (maserati_or_ferrari)
STELLANTIS = "지프 · 푸조 (스텔란티스)"
GM = "쉐보레 · 캐딜락 (GM)"
MAKER_EXACT = {
    "현대": "현대 · 제네시스", "현대자동차": "현대 · 제네시스", "제네시스": "현대 · 제네시스",
    "기아": "기아", "기아자동차": "기아",
    "케이지모빌리티": "KG모빌리티", "KG모빌리티": "KG모빌리티", "KGM": "KG모빌리티", "쌍용": "KG모빌리티", "쌍용자동차": "KG모빌리티",
    "르노코리아": "르노코리아", "르노코리아자동차": "르노코리아", "르노삼성": "르노코리아", "르노삼성자동차": "르노코리아",
    "한국지엠": GM, "한국GM": GM, "쉐보레": GM, "GM": GM, "GM대우": GM, "지엠대우": GM, "GM코리아": GM, "지엠코리아": GM,
    "지엠아시아퍼시픽지역본부": GM, "캐딜락": GM,
    "벤츠": "벤츠", "메르세데스-벤츠코리아": "벤츠", "메르세데스벤츠코리아": "벤츠",
    "BMW": "BMW", "BMW코리아": "BMW", "MINI": "MINI", "롤스로이스": "롤스로이스",
    "스텔란티스코리아": STELLANTIS, "PSAAutomobiles": STELLANTIS, "한불모터스": STELLANTIS, "푸조": STELLANTIS,
    "FCA코리아": STELLANTIS, "에프씨에이코리아": STELLANTIS, "크라이슬러코리아": STELLANTIS, "크라이슬러": STELLANTIS, "지프": STELLANTIS,
    "폭스바겐그룹코리아": "폭스바겐 · 아우디", "아우디폭스바겐코리아": "폭스바겐 · 아우디",
    "한국토요타자동차": "토요타 · 렉서스", "토요타": "토요타 · 렉서스", "렉서스": "토요타 · 렉서스",
    "포드세일즈서비스코리아": "포드 · 링컨", "포드": "포드 · 링컨", "링컨": "포드 · 링컨",
    "재규어랜드로버코리아": "재규어 · 랜드로버", "랜드로버": "재규어 · 랜드로버", "재규어": "재규어 · 랜드로버",
    "볼보자동차코리아": "볼보", "혼다코리아": "혼다", "한국닛산": "닛산 · 인피니티", "인피니티": "닛산 · 인피니티",
    "포르쉐코리아": "포르쉐", "벤틀리모터스코리아": "벤틀리",
    "에프엠케이": "페라리 · 마세라티", "포르자모터스코리아": "페라리 · 마세라티", "페라리코리아": "페라리",
    "마세라티코리아": "마세라티", "마세라티": "마세라티",
    "로터스카스코리아": "로터스", "Lotus": "로터스",
}
# 옛 FMK 줄: 마세라티 차 이름이면 마세라티, 아니면 페라리
RE_MASERATI = re.compile(r"마세라티|maserati|기블리|ghibli|르반떼|levante|콰트로포르테|quattroporte|그레칼레|grecale|그란투리스모|granturismo|그란카브리오|grancabrio|MC20", re.I)
CORP_WORDS = re.compile(r"\(주\)|㈜|\(유\)|주식회사|유한회사|\s+")

# 연료를 알아내는 규칙 (연료 칸이 없을 때 모델명에서 찾아요)
RE_HYBRID = re.compile(r"하이브리드|hybrid|\bHEV\b|\d{3}h\b", re.I)  # 렉서스 NX350h 같은 이름 포함
RE_DIESEL = re.compile(r"디젤|경유|diesel|\bTDI\b|CRDi|BlueHDi|dCi|\bSCR\b|e-XDi", re.I)
RE_DIESEL_CASE = re.compile(r"\d{2,3}\s?d\b|Drive\d{2}d\b|Cooper S?D\b|\bD\d{3}\b")  # BMW 320d, 벤츠 E 220 d, 랜드로버 D250
RE_LPG = re.compile(r"LP(G|i|I|e|Di|Li)(?![A-Za-z])")  # 2.0LPI_17인치, 2.5T-LPDi, LPLi
RE_PETROL = re.compile(r"가솔린|휘발유|GDI|TFSI|MPI|CVVL|터보|turbo|TSI|\b\d\.\d\s?T\b", re.I)
RE_HYDROGEN = re.compile(r"수소|넥쏘|nexo", re.I)
RE_YEAR = re.compile(r"(\d{2})\s?MY|MY\s?(\d{2})|\((\d{2})\)\s*$")  # 24MY, (MY23), (22)
COMPACT_NAMES = ("모닝", "레이", "캐스퍼", "스파크")

# 차 이름(카니발·쏘렌토…)을 뽑는 규칙
RE_NAME_PREFIX = re.compile(r"^(?:디\s*올\s*뉴|더\s*올\s*뉴|올\s*뉴|더\s*뉴|the\s+new|all\s+new|new)\s+", re.I)
RE_BRAND = re.compile(
    r"^(?:Mercedes-Benz|Mercedes-AMG|Mercedes-Maybach|메르세데스-벤츠|벤츠|BMW|MINI|미니|토요타|도요타|Toyota|렉서스|Lexus|"
    r"Peugeot|푸조|시트로엥|Citroen|캐딜락|Cadillac|CHEVROLET|쉐보레|짚|지프|Jeep|크라이슬러|Chrysler|닷지|Dodge|피아트|Fiat|"
    r"마세라티|Maserati|Rolls[- ]Royce|롤스로이스|볼보|Volvo|폭스바겐|Volkswagen|포드|Ford|링컨|Lincoln|혼다|Honda|닛산|Nissan|"
    r"인피니티|Infiniti|아우디|Audi|포르쉐|Porsche|재규어|Jaguar|로터스|Lotus|벤틀리|Bentley|페라리|Ferrari|람보르기니|Lamborghini)\s+",
    re.I,
)
# 첫 단어 뒤에 이 말이 오면 두 단어를 차 이름으로 봐요 ('*' = 항상)
TWO_WORD_NAMES = {
    "그랜드": "*",
    "RS": "*",  # 아우디 RS 6, RS Q8
    "GMC": "*",
    "Flying": {"Spur"},
    "레인지로버": {"벨라", "스포츠", "이보크", "Velar", "Sport", "Evoque"},
    "디스커버리": {"스포츠", "Sport"},
    "렉스턴": {"스포츠", "Sports"},
    "코란도": {"투리스모", "스포츠", "C"},
    "티볼리": {"에어", "Air"},  # 티볼리와 티볼리 에어는 다른 차
}
MINI_NAMES = ("Countryman", "Clubman", "Convertible", "Paceman", "Roadster", "Coupe")
FUEL_WORD = {"GASOLINE": "가솔린", "DIESEL": "디젤", "LPG": "LPG", "HYBRID": "하이브리드"}


# ---------------------------------------------------------------- 파일 읽기
def read_table(path):
    """(칸 이름 목록, 줄 목록[dict], 설명)"""
    p = Path(path)
    if p.suffix.lower() in (".xlsx", ".xlsm"):
        try:
            from openpyxl import load_workbook
        except ImportError:
            sys.exit("[오류] 엑셀을 읽으려면 먼저 설치해 주세요:  pip install openpyxl")
        ws = load_workbook(p, read_only=True, data_only=True).worksheets[0]
        grid = [[("" if v is None else str(v).strip()) for v in row] for row in ws.iter_rows(values_only=True)]
        # 맨 위에 제목 줄이 있을 수 있어서 '모델명'이 있는 줄을 칸 이름 줄로 써요
        head = next((i for i, r in enumerate(grid[:15]) if any("모델" in c or "MODEL" in c.upper() for c in r)), None)
        if head is None:
            sys.exit(f"[오류] 엑셀에서 '모델명' 칸을 못 찾았어요. 첫 줄: {grid[:2]}")
        cols = [c or f"칸{i + 1}" for i, c in enumerate(grid[head])]
        rows = [dict(zip(cols, r)) for r in grid[head + 1:] if any(r)]
        return cols, rows, "엑셀"
    if p.suffix.lower() == ".xls":
        sys.exit("[오류] .xls 파일은 엑셀에서 열어 'Excel 통합 문서(.xlsx)'로 다시 저장해 주세요.")
    raw = p.read_bytes()
    # 공공데이터 CSV는 cp949(한글 윈도우)인 경우가 많아서 두 가지를 차례로 시도해요.
    for enc in ("utf-8-sig", "cp949"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    else:
        sys.exit("[오류] 파일 인코딩을 읽지 못했어요. 엑셀에서 'CSV UTF-8'로 다시 저장해 주세요.")
    reader = csv.DictReader(io.StringIO(text))
    return reader.fieldnames or [], list(reader), f"CSV {enc}"


def find_col(cols, *keywords, exclude=()):
    """칸 이름이 조금 달라도 찾아요. 똑같은 이름 → 들어 있는 이름 순서로 봐요."""
    norm = {c: str(c).replace(" ", "").upper() for c in cols}
    for kw in keywords:
        for c in cols:
            if norm[c] == kw.upper():
                return c
    for kw in keywords:
        for c in cols:
            if kw.upper() in norm[c] and not any(x.upper() in norm[c] for x in exclude):
                return c
    return None


# ---------------------------------------------------------------- 값 다듬기
def clean(value):
    return " ".join(str(value or "").split())


def weight_of(value):
    """'1,250' → (1250, None) · '1250~1290' → (1250, 1290). 300~5000kg 밖이면 무시"""
    found = [float(x) for x in re.findall(r"\d+(?:\.\d+)?", str(value or "").replace(",", ""))]
    found = [int(round(x)) for x in found if 300 <= x <= 5000]
    if not found:
        return None, None
    lo, hi = min(found), max(found)
    return lo, (hi if hi != lo else None)


def num(value):
    m = re.search(r"\d+(\.\d+)?", str(value or "").replace(",", ""))
    if not m:
        return None
    v = float(m.group())
    return v if v > 0 else None  # 0 이나 빈칸은 '미집계'


def short_maker(raw, model_name=""):
    key = CORP_WORDS.sub("", raw)
    found = MAKER_EXACT.get(key)
    if not found:
        for name, alias in MAKER_EXACT.items():
            if len(name) >= 3 and key.startswith(name):
                found = alias
                break
    if found == "페라리 · 마세라티":  # 옛 FMK — 지금은 두 회사가 따로 팔아요
        return "마세라티" if RE_MASERATI.search(model_name or "") else "페라리"
    return found or key or raw


def fuel_from_columns(fuel_text, kind_text):
    """연료·차량형식 칸 → (연료, 하이브리드 유종, 건너뛸 이유) / 칸이 비었으면 None"""
    f, k = fuel_text or "", kind_text or ""
    if not f and not k:
        return None
    if "수소" in f or "FCEV" in k.upper() or "수소" in k:
        return None, None, "수소차"
    hybrid = "하이브리드" in k or "PHEV" in k.upper() or "+" in f or "하이브리드" in f
    base = "DIESEL" if ("경유" in f or "디젤" in f) else "LPG" if "LPG" in f.upper() else "GASOLINE" if ("휘발유" in f or "가솔린" in f) else None
    if hybrid:
        return "HYBRID", {"DIESEL": "diesel", "LPG": "lpg"}.get(base, "gasoline"), None
    if "전기" in f or k.strip() == "전기":
        return None, None, "전기차"
    if base:
        return base, None, None
    return None


def guess_fuel(name, grade_label, ev_range):
    """(연료, 하이브리드 유종, 추정했는지, 건너뛸 이유) — 연료 칸이 없을 때"""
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


# 차종(승용·SUV·경차·승합) 나누기 — 화면에서 차종 버튼을 누르면 그 차종 모델만 보여 줘요
# 엑셀(수송통합운영시스템)에는 SUV인지 알려 주는 칸이 없어서 차 이름으로 나눠요
SUV_FAMILIES = {
    "투싼", "싼타페", "팰리세이드", "코나", "베뉴", "GV70", "GV80", "맥스크루즈", "베라크루즈", "넥쏘",
    "쏘렌토", "스포티지", "셀토스", "모하비", "니로", "스토닉",
    "티볼리", "티볼리 에어", "코란도", "렉스턴", "렉스턴스포츠", "렉스턴스포츠칸", "토레스", "액티언", "무쏘",
    "QM6", "QM3", "XM3", "Arkana", "콜레오스", "캡처",
    "트레일블레이저", "트랙스", "Equinox", "Traverse", "Tahoe", "Colorado", "캡티바", "Escalade",
    "카이엔", "마칸", "디펜더", "랭글러", "그랜드 체로키", "레니게이드", "컴패스", "글래디에이터", "체로키",
    "2008", "3008", "5008", "DS7", "Explorer", "Bronco", "Expedition", "Ranger", "Navigator", "Aviator", "Nautilus", "Corsair",
    "RAV4", "Highlander", "CR-V", "Pilot", "HR-V", "Tiguan", "Touareg", "Atlas", "Bentayga", "Urus", "Cullinan",
    "르반떼", "그레칼레", "푸로산게", "MINI Countryman",
}
RE_SUV_FAMILY = re.compile(r"^(X\d|XM|S?Q\d|RS Q\d|XC\d\d|GL[ABCES]|G-클래스|M-클래스|NX|RX|UX|LX|GX|레인지로버|디스커버리|XT\d|QX\d|CX-\d|EX\d)")
VAN_FAMILIES = {"카니발", "스타리아", "그랜드 스타렉스", "스타렉스", "쏠라티", "Sienna", "Alphard", "Odyssey", "올란도", "LM"}  # 승합·미니밴


def guess_type(car_class, body, grade_label, name, family, suv_hint=None):
    """앱의 차종(sedan·suv·compact·van)"""
    if grade_label == "경형" or family in COMPACT_NAMES or name.startswith(COMPACT_NAMES):
        return "compact"
    if "승합" in car_class or family in VAN_FAMILIES:
        return "van"  # 승합차·미니밴(카니발·스타리아)은 '승합차'에서 찾아요 (16인승 이하는 통행료 1종)
    if family in SUV_FAMILIES or RE_SUV_FAMILY.match(family) or "다목적" in body or "SUV" in body.upper() or suv_hint:
        return "suv"  # 렉스턴스포츠처럼 화물로 신고된 픽업도 SUV 쪽에서 찾게
    if "화물" in car_class:
        return "van"  # 소형 화물(포터·봉고)도 '승합차'에서 찾아요
    return "sedan"


def load_suv_hints(path):
    """공공데이터포털 CSV의 '유형' 칸(다목적형 = SUV)으로 차 이름별 SUV 여부를 배워요 (엑셀에 없는 정보 보충)"""
    cols, rows, _ = read_table(path)
    name_c, maker_c, body_c = find_col(cols, "모델명"), find_col(cols, "제조", "수입사"), find_col(cols, "유형")
    range_c = find_col(cols, "충전")
    if not (name_c and maker_c and body_c):
        return {}
    votes = defaultdict(Counter)
    for r in rows:
        if range_c and num(r.get(range_c)):
            continue  # 전기차(아이오닉5 등)는 빼고 배워요
        maker = short_maker(clean(r.get(maker_c)), clean(r.get(name_c)))
        votes[(maker, family_of(clean(r.get(name_c)), maker))]["suv" if "다목적" in (r.get(body_c) or "") else "other"] += 1
    return {k: c["suv"] > c["other"] for k, c in votes.items()}


def family_of(name, maker):
    """모델명 → 차 이름 (예: '쏘렌토(MQ4 PE) 2.2디젤 …' → '쏘렌토', 'BMW 320d' → '3시리즈')"""
    s = name.strip()
    for _ in range(3):
        s = RE_NAME_PREFIX.sub("", RE_BRAND.sub("", s))
    s = re.sub(r"^(?:캐딜락|쉐보레|Cadillac)(?=[A-Z])", "", s)  # '캐딜락ATS' → 'ATS'
    s = re.sub(r"^그랜드(?=[가-힣])", "그랜드 ", s)  # '그랜드스타렉스' → '그랜드 스타렉스'
    s = re.sub(r"^렉스턴\s+스포츠", "렉스턴스포츠", s)
    tokens = [t.strip(",.'\"") for t in re.split(r"[\s_(\[/]+", s) if t.strip(",.'\"")]
    if not tokens:
        return name[:20]
    first = tokens[0]
    m = re.match(r"^([가-힣]{2,})[\d.]", first)  # '아반떼1.6' → '아반떼'
    if m:
        first = m.group(1)
    nxt = tokens[1] if len(tokens) > 1 else ""
    rule = TWO_WORD_NAMES.get(first)
    if rule and nxt and (rule == "*" or nxt in rule):
        return f"{first} {nxt}"

    lower = name.lower()
    if maker == "벤츠" or lower.startswith("mercedes") or lower.startswith("렉서스") or lower.startswith("lexus"):
        letters = re.match(r"[A-Z]+", first)  # 'GLC220' → 'GLC', 'E' → 'E-클래스', 'NX350h' → 'NX'
        if letters:
            first = letters.group()
            return f"{first}-클래스" if len(first) == 1 and maker == "벤츠" else first
    if lower.startswith("mini"):
        return "MINI " + next((n for n in MINI_NAMES if n.lower() in lower), "Cooper")
    if maker == "BMW" or lower.startswith("bmw"):
        series = re.match(r"^M?(\d)\d{2}", first)  # 320d·M340i → 3시리즈, X5·Z4·M2 는 그대로
        if series:
            return f"{series.group(1)}시리즈"
    if maker == "볼보" or lower.startswith("볼보") or lower.startswith("volvo"):
        v = re.match(r"^([SVX]C?\d{2})", first.upper())
        if v:
            return v.group(1)
    if first.isascii() and first.isalpha() and first.isupper() and len(first) > 3:
        first = first.capitalize()  # 'TRAVERSE' → 'Traverse'
    return first


def trim_of(name, fuel, cc):
    """엔진·구동·인승·타이어를 읽기 쉽게 (예: '2.2 디젤 · 2WD · 7인승 · 19인치'), 짧은 이름용 엔진 부분"""
    liters = round(cc / 1000, 1) if cc else None
    if not liters:
        m = re.search(r"(?<!\d)(\d\.\d)(?!\d)", name)
        liters = float(m.group(1)) if m else None
    turbo = bool(re.search(r"\d\.\dT(?![a-z])|터보|turbo", name, re.I))
    engine = " ".join(x for x in [f"{liters:.1f}{'T' if turbo else ''}" if liters else "", FUEL_WORD.get(fuel, "")] if x)
    parts = [engine] if engine else []
    drive = re.search(r"\b(2WD|4WD|AWD|FWD|RWD|4X4)\b", name, re.I)
    if drive:
        parts.append(drive.group(1).upper())
    elif re.search(r"xDrive|quattro|4MATIC|ALL4|4motion", name, re.I):
        parts.append("AWD")
    seats = re.search(r"(?<!\d)(\d{1,2})\s*인(?!치)(?:승)?", name)
    if seats:
        parts.append(f"{seats.group(1)}인승")
    tire = re.search(r"(?<!\d)(\d{2})\s*(?:인치|\"|”|“|''|inch)", name, re.I)
    if tire:
        parts.append(f"{tire.group(1)}인치")
    if re.search(r"빌트인\s*캠(?!\s*(?:무|미장착))|\(C\)", name):  # 같은 엔진인데 블랙박스(빌트인캠) 유무로 연비가 조금 달라요
        parts.append("빌트인캠")
    return " · ".join(parts), engine


# ---------------------------------------------------------------- 변환
def build_docs(cols, rows, from_year=None, suv_hints=None):
    c = {
        "name": find_col(cols, "모델명", "MODEL_NM", "모델"),
        "maker": find_col(cols, "업체명", "제조(수입사)", "COMP_NM", "제조", "수입사", "업체"),
        "combined": find_col(cols, "표시연비", "복합_연비", "DISPLAY_EFF", "TOTAL_MILEAGE", "복합"),
        "city": find_col(cols, "도심주행연비", "도심_연비", "URBAN_EFF", "CITY_MILEAGE", "도심"),
        "highway": find_col(cols, "고속도로연비", "고속도로_연비", "HIGHWAY_EFF", "HIGH_MILEAGE", "고속"),
        "grade": find_col(cols, "등급", "GRADE", "연비등급", exclude=("CO2",)),
        "range": find_col(cols, "1회충전주행거리", "RANGE_PER_CHARGE", "충전"),
        "year": find_col(cols, "출시년도", "출시연도", "YEAR", "출시"),
        "fuel": find_col(cols, "연료", "FUEL_NM", "FUEL_KIND_NM", exclude=("연료비", "COST", "연간")),
        "kind": find_col(cols, "차량형식", "CAR_TYPE", "CAR_TYPE_NM"),
        "class": find_col(cols, "자동차종류", "차종", "CAR_KIND", "CAR_GB_NM", "종류"),
        "body": find_col(cols, "유형"),
        "cc": find_col(cols, "배기량", "ENGINE_DISPLACEMENT", "BAEGI"),
        "gear": find_col(cols, "변속형식", "변속", "GEAR_TYPE", "GEAR_FORM_NM"),
        # 단종 모델 파일(C)에만 있는 칸
        "family": find_col(cols, "차이름"),
        "year_from": find_col(cols, "연식시작"),
        "year_to": find_col(cols, "연식끝"),
        "url": find_col(cols, "출처"),
        "basis": find_col(cols, "연비기준"),
        "note": find_col(cols, "비고"),
        # 공차중량 (kg) — 에너지공단 엑셀에 칸이 있으면 같이 읽어요. 단종 모델 파일은 '공차중량'(예: 1250 또는 1250~1290) · '무게출처'
        "weight": find_col(cols, "공차중량", "차량중량", "CURB_WEIGHT", "EMPTY_WEIGHT", "WEIGHT"),
        "weight_src": find_col(cols, "무게출처"),
    }
    missing = [k for k in ("name", "maker", "combined") if not c[k]]
    if missing:
        sys.exit(f"[오류] 꼭 필요한 칸({', '.join(missing)})을 못 찾았어요. 파일의 칸: {cols}")
    discontinued = bool(c["year_from"] and c["url"])
    dataset = DATASET_DISCONTINUED if discontinued else DATASET_PORTAL if c["year"] else DATASET_CSV
    get = lambda row, k: clean(row.get(c[k])) if c[k] else ""
    if discontinued:
        rows = expand_years(rows, c)

    now = datetime.now(timezone.utc)
    docs, skipped = {}, Counter()
    for row in rows:
        name, maker_raw = get(row, "name"), get(row, "maker")
        if not name or not maker_raw:
            skipped["이름·제조사 없음"] += 1
            continue
        year = row.get("_year") or (int(num(get(row, "year")) or 0) or None if c["year"] else None)
        if not year:
            m = RE_YEAR.search(name)
            year = 2000 + int(next(g for g in m.groups() if g)) if m else None
        if from_year and year and year < from_year:
            skipped[f"{from_year}년 이전"] += 1
            continue
        grade_label = get(row, "grade")
        by_col = fuel_from_columns(get(row, "fuel"), get(row, "kind"))
        if by_col:
            fuel, hybrid_fuel, skip = by_col
            guessed = False
        else:
            fuel, hybrid_fuel, guessed, skip = guess_fuel(name, grade_label, num(get(row, "range")))
        if skip:
            skipped[skip] += 1
            continue
        combined = num(get(row, "combined"))
        if not combined or combined > 60:
            skipped["복합연비 없음"] += 1
            continue

        maker = short_maker(maker_raw, name)
        family = get(row, "family") or family_of(name, maker)
        cc = num(get(row, "cc"))
        cc = int(cc) if cc and cc > 300 else None
        trim, engine = trim_of(name, fuel, cc)
        grade = re.match(r"([1-5])\s*등급", grade_label)
        # 같은 이름·같은 연식·같은 복합연비는 한 줄로 합쳐요 (도심·고속만 조금 다른 중복 줄이 있어요)
        source_id = hashlib.sha1(f"{maker_raw}|{name}|{year or ''}|{combined}".encode()).hexdigest()[:16]
        docs[source_id] = {
            "maker": maker,
            "makerRaw": maker_raw,
            "model": name,
            "family": family,
            "trim": trim or None,
            "label": " ".join(x for x in [family, engine] if x),
            "year": year,
            "fuel": fuel,
            "hybridFuel": hybrid_fuel,
            "fuelGuessed": guessed,
            "vehicleType": guess_type(get(row, "class"), get(row, "body"), grade_label, name, family, (suv_hints or {}).get((maker, family))),
            "carClass": get(row, "class") or None,
            "bodyType": get(row, "body") or None,
            "displacementCc": cc,
            "transmission": get(row, "gear") or None,
            "combinedKmL": combined,
            "cityKmL": num(get(row, "city")),
            "highwayKmL": num(get(row, "highway")),
            "grade": int(grade.group(1)) if grade else None,
            "gradeLabel": grade_label or None,
            # 공차중량: 앱 화면에는 보여 주지 않아요 (서버 /api/car-models 가 내보내지 않음) — 나중에 계산용
            "weightKg": weight_of(get(row, "weight"))[0],
            "weightMaxKg": weight_of(get(row, "weight"))[1],
            "source": {"dataset": dataset, "sourceId": source_id, "fetchedAt": now},
        }
        if discontinued:  # 어디서 가져온 값인지 남겨 둬요 (구연비는 2012년 이전 측정 방식이라 신연비보다 높게 나와요)
            docs[source_id]["source"].update(
                url=get(row, "url") or None, basis=get(row, "basis") or None, note=get(row, "note") or None,
                weightUrl=get(row, "weight_src") or None)
    return list(docs.values()), skipped, dataset, c


def expand_years(rows, c):
    """단종 모델 파일: '연식시작~연식끝' 한 줄 → 해마다 한 줄 (화면이 연식별로 고르게 돼 있어서)"""
    out = []
    for row in rows:
        start, end = num(row.get(c["year_from"])), num(row.get(c["year_to"]))
        if not start:
            continue
        start, end = int(start), int(end or start)
        for y in range(start, max(start, end) + 1):
            out.append({**row, "_year": y})
    return out


# ---------------------------------------------------------------- 저장
def save(docs, collection, dataset, prune=False, replace=False):
    from pymongo import ASCENDING, UpdateOne

    collection.create_index([("maker", ASCENDING), ("family", ASCENDING), ("year", ASCENDING)])
    collection.create_index([("source.dataset", ASCENDING), ("source.sourceId", ASCENDING)], unique=True)

    # 이미 들어 있는 모델을 한 번에 읽어 두고 → 새 모델은 넣고, 값이 바뀐 모델만 고쳐요 (같은 파일을 또 돌려도 0개)
    existing = {e["source"]["sourceId"]: e for e in collection.find({"source.dataset": dataset})}
    now = datetime.now(timezone.utc)
    new_docs, ops = [], []
    overlap = 0
    if dataset == DATASET_DISCONTINUED:
        # 에너지공단 자료에 같은 제조사·차 이름·연식이 있으면 그쪽을 써요 (공식 자료 우선, 목록에 두 번 안 나오게)
        official = {(e["maker"], e["family"], e.get("year")) for e in collection.find(
            {"source.dataset": {"$ne": DATASET_DISCONTINUED}}, {"maker": 1, "family": 1, "year": 1})}
        kept = [d for d in docs if (d["maker"], d["family"], d["year"]) not in official]
        overlap, docs = len(docs) - len(kept), kept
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
    if prune or replace:
        keep = {d["source"]["sourceId"] for d in docs}
        gone = [e["_id"] for sid, e in existing.items() if sid not in keep]
        if gone:
            removed += collection.delete_many({"_id": {"$in": gone}}).deleted_count
    if replace and dataset != DATASET_DISCONTINUED:  # 다른 에너지공단 파일(예: 연식 없는 CSV)로 넣었던 데이터 지우기 — 단종 모델은 남겨요
        removed += collection.delete_many({"source.dataset": {"$nin": [dataset, DATASET_DISCONTINUED]}}).deleted_count
    return len(new_docs), len(ops), removed, overlap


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
    parser = argparse.ArgumentParser(description="자동차 표시연비 엑셀·CSV → car_models")
    parser.add_argument("file", help="엑셀(.xlsx) 또는 CSV 파일 경로 (예: raw/kea_2010_2026.xlsx)")
    parser.add_argument("--dry-run", action="store_true", help="DB에 넣지 않고 미리보기만")
    parser.add_argument("--prune", action="store_true", help="같은 종류 파일로 넣었던 것 중 이번 파일에 없는 모델 지우기")
    parser.add_argument("--replace", action="store_true", help="이번 파일에 없는 모델은 전부 지우기 (다른 파일로 넣은 것 포함)")
    parser.add_argument("--from-year", type=int, default=2010, help="이 해보다 오래된 연식은 빼기 (기본 2010)")
    parser.add_argument("--export-json", metavar="PATH",
                        help="DB 대신 JSON으로 저장 (단종 모델: ../server/src/data/discontinuedCarModels.json — 서버가 켜질 때 자동으로 넣어요)")
    parser.add_argument("--types", help="SUV 구분에 참고할 공공데이터포털 CSV (기본: 같은 폴더의 car_models.csv가 있으면 자동)")
    args = parser.parse_args()

    cols, rows, how = read_table(args.file)
    print(f"[읽기] 전체 {len(rows)}행, 칸 {len(cols)}개 ({how})")
    types_file = args.types or (Path(args.file).with_name("car_models.csv") if Path(args.file).with_name("car_models.csv").exists() else None)
    suv_hints = {}
    if types_file and Path(types_file).resolve() != Path(args.file).resolve():
        suv_hints = load_suv_hints(types_file)
        print(f"[차종] {types_file} 의 '유형' 칸으로 SUV {sum(suv_hints.values())}개 차 이름을 참고했어요")
    docs, skipped, dataset, found = build_docs(cols, rows, args.from_year, suv_hints)
    print("[칸] " + ", ".join(f"{k}={v}" for k, v in found.items() if v))
    print(f"[변환] 넣을 모델 {len(docs)}개 / 건너뜀: " + (", ".join(f"{k} {v}개" for k, v in skipped.items()) or "없음"))

    years = Counter(d["year"] for d in docs)
    if any(years):
        known = sorted(y for y in years if y)
        print(f"[연식] {known[0]}~{known[-1]}년 —", ", ".join(f"{y} {years[y]}" for y in known),
              f"/ 연식 모름 {years[None]}개" if years[None] else "")
    else:
        print("[연식] 이 파일에는 연식이 없어요 (수송통합운영시스템 엑셀을 쓰면 연식이 들어가요)")
    fuels = Counter(d["fuel"] for d in docs)
    print("[연료]", ", ".join(f"{k} {v}개" for k, v in fuels.most_common()),
          f"(연료를 이름으로 짐작한 것 {sum(d['fuelGuessed'] for d in docs)}개)")
    types = Counter(d["vehicleType"] for d in docs)
    print("[차종]", ", ".join(f"{ {'sedan': '승용', 'suv': 'SUV', 'compact': '경차', 'van': '승합·화물'}.get(k, k)} {v}개" for k, v in types.most_common()))
    makers = Counter(d["maker"] for d in docs)
    print(f"[제조사] {len(makers)}곳 —", ", ".join(f"{k} {v}" for k, v in makers.most_common(12)), "…")
    families = defaultdict(set)
    for d in docs:
        families[(d["maker"], d["family"])].add(d["year"])
    print(f"[차 이름] {len(families)}개 — 예:", ", ".join(
        f"{f}({min(y for y in ys if y)}~{max(y for y in ys if y)})" if any(ys) else f
        for (_, f), ys in sorted(families.items(), key=lambda kv: -len(kv[1]))[:10]))
    for d in docs[:: max(1, len(docs) // 6)][:6]:
        print(f"  예시: [{d['maker']}] {d['family']} {d['year'] or ''} · {d['trim']} · 복합 {d['combinedKmL']}km/L  ← {d['model']}")

    if args.dry_run:
        print("[미리보기] --dry-run이라 DB에는 넣지 않았어요.")
        return
    if args.export_json:
        import json
        out = [{**d, "source": {k: v for k, v in d["source"].items() if k != "fetchedAt"}} for d in docs]
        out.sort(key=lambda d: (d["maker"], d["family"], d["year"] or 0, d["model"]))
        lines = ",\n".join(json.dumps(d, ensure_ascii=False, separators=(",", ":")) for d in out)  # 한 줄에 모델 하나
        Path(args.export_json).write_text(f"[\n{lines}\n]\n", encoding="utf-8")
        print(f"[저장] {args.export_json} 에 {len(out)}개를 썼어요.")
        return
    inserted, updated, removed, overlap = save(docs, get_collection(), dataset, args.prune, args.replace)
    print(f"[저장] 새로 넣음 {inserted}개, 바뀐 값 갱신 {updated}개" + (f", 지움 {removed}개" if args.prune or args.replace else "")
          + (f", 에너지공단 자료에 이미 있어 건너뜀 {overlap}개" if overlap else ""))


if __name__ == "__main__":
    main()
