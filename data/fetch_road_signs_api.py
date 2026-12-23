"""
공공데이터포털 오픈API → 전국도로안전표지표준데이터(15028194) 전체 CSV (load_road_signs.py 가 읽는 한글 칸 이름으로)

공공데이터포털 화면에서 받으면 5만 줄에서 잘려요 → 전체는 오픈API 로만 받을 수 있어요.
Actions '도로안전표지 전국 받기'가 돌려서 릴리스 lane-data 에 road-signs.csv.gz 로 올려요 (공공데이터, 이용 제한 없음)
  키: 환경변수 DATA_GO_KR_KEY (공공데이터포털 '일반 인증키(Decoding)') — GitHub Secrets 에만 둬요
  공공데이터포털 15028194 페이지에서 오픈API 활용신청이 되어 있어야 해요 (보통 바로 승인)

사용법:  DATA_GO_KR_KEY=... python fetch_road_signs_api.py --out road-signs.csv
  내 PC(Windows PowerShell): $env:DATA_GO_KR_KEY="키"; python fetch_road_signs_api.py --out raw\road-signs.csv
    (키는 파일 · 채팅에 남기지 말고 그 창에서만. 창을 닫으면 사라져요. data/.env 에 넣어도 읽어요 — .env 는 커밋 안 돼요)
    공공데이터포털이 해외(GitHub) 서버를 막거나 새벽 점검일 때는 국내 PC 에서 돌리면 돼요
  API 주소: SIGN_API_URL 환경변수 > 데이터 페이지에서 찾은 주소 > 아래 후보 순서로 시도해요
  응답 칸 이름이 KNOWN 표에 없으면 값을 보고 추측하고, 받은 칸 이름 · 첫 줄을 로그에 남겨요
  로그 · 오류 메시지에는 키를 *** 로 가려요 (로그 파일을 공개 릴리스에 올려서)
"""
import argparse
import csv
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

DATASET = "15028194"
ROWS = 1000
BASE = "https://api.data.go.kr/openapi/"
CANDIDATES = [
    "tn_pubr_public_road_safety_mark_api",  # 2026-12 데이터 페이지에서 확인
    "tn_pubr_public_road_safety_sign_api",
    "tn_pubr_public_traffic_safety_sign_api",
    "tn_pubr_public_safety_sign_api",
    "tn_pubr_public_rd_safety_sign_api",
    "tn_pubr_public_road_sign_api",
]
PAGES = [
    f"https://www.data.go.kr/data/{DATASET}/standard.do",
    f"https://www.data.go.kr/tcs/dss/selectStdDataDetailView.do?publicDataPk={DATASET}",
    f"https://www.data.go.kr/catalog/{DATASET}/standard.json",
]

# 오픈API 영문 칸(소문자, _ 뺀 것) → CSV 한글 칸 (load_road_signs.py 가 찾는 이름)
KNOWN = {
    "latitude": "위도",
    "longitude": "경도",
    "institutionnm": "관리기관명",
    "phonenumber": "관리기관전화번호",
    "referencedate": "데이터기준일자",
    "roadknd": "도로종류",
    "roadrouteno": "도로노선번호",
    "roadroutenm": "도로노선명",
    "roadroutedrc": "도로노선방향",
    "rdnmadr": "소재지도로명주소",
    "lnmadr": "소재지지번주소",
    "insttcode": "제공기관코드",
    "insttnm": "제공기관명",
    # 2026-12 실제 응답에서 확인한 도로안전표지 칸
    "sflblsn": "안전표지일련번호",
    "sflblse": "안전표지구분",
    "asortsn": "안전표지종별일련번호",
    "lmttve": "주행제한속도",
    "sflbldc": "안전표지설명",
    "roadstle": "도로형태",
    "cartrkco": "차로수",
    "roadbt": "도로폭",
    "pllrfom": "지주형식",
    "secondaryfgggmark": "제2외국어표기여부",
    "instldate": "설치일자",
}
# 표지 칸은 이름이 확실하지 않아서 글자 조각으로 찾아요 (먼저 맞는 것)
PARTS = [
    (("knd",), "안전표지종별일련번호"),
    (("dc",), "안전표지설명"),
    (("desc",), "안전표지설명"),
    (("spd",), "주행제한속도"),
    (("speed",), "주행제한속도"),
    (("sgn", "sn"), "안전표지일련번호"),
    (("sign", "sn"), "안전표지일련번호"),
    (("sign", "no"), "안전표지일련번호"),
    (("mark", "sn"), "안전표지일련번호"),
    (("mark", "no"), "안전표지일련번호"),
]
SIGN_WORDS = re.compile(r"표지|굽은|방지턱|횡단보도|금지|제한|주의|보호|서행|정지|일방|양보|커브|오르막|내리막|교차로|최고속도")
NEED = ("위도", "경도")

def _key():
    try:
        from dotenv import load_dotenv

        load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))
    except ImportError:
        pass
    k = os.environ.get("DATA_GO_KR_KEY", "").strip().strip('"')
    # 'Encoding' 키(%2B 같은 글자가 든 것)를 넣었으면 풀어서 써요 — 아래에서 한 번 더 인코딩하니까
    return urllib.parse.unquote(k) if "%" in k else k


KEY = _key()


def hide(text):
    """키가 로그에 남지 않게"""
    s = str(text)
    for k in {KEY, urllib.parse.quote(KEY, safe=""), urllib.parse.quote_plus(KEY)}:
        if k:
            s = s.replace(k, "***")
    return s


def say(*a):
    print(hide(" ".join(str(x) for x in a)), flush=True)


def fetch_text(url, timeout=60):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (SOZ data script)"})
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return res.read().decode("utf-8", "replace")


def discover():
    """데이터 페이지에서 오픈API 주소 찾기"""
    found = []
    for page in PAGES:
        try:
            html = fetch_text(page, timeout=20)
        except Exception as e:  # noqa: BLE001
            say(f"[찾기] {page} 못 읽음: {type(e).__name__}")
            continue
        for name in re.findall(r"(tn_pubr_public_[a-z0-9_]+?_api)", html):
            if name not in found:
                found.append(name)
    if found:
        say("[찾기] 데이터 페이지에 나온 오픈API 이름:", ", ".join(found))
    return found


def call(url, page, rows):
    q = urllib.parse.urlencode({"serviceKey": KEY, "pageNo": page, "numOfRows": rows, "type": "json"})
    last = None
    for attempt in range(3):
        try:
            raw = fetch_text(f"{url}?{q}", timeout=60)
            try:
                return json.loads(raw), None
            except json.JSONDecodeError:
                return None, raw[:600]  # 키 · 권한 · 주소 오류는 XML 로 와요
        except urllib.error.HTTPError as e:
            if 400 <= e.code < 500:  # 주소 · 키 문제는 다시 해도 같아요
                try:
                    detail = e.read().decode("utf-8", "replace")[:300]
                except Exception:  # noqa: BLE001
                    detail = ""
                return None, f"HTTP {e.code} {detail}"
            last = e
        except Exception as e:  # noqa: BLE001
            last = e
        time.sleep(5 * (attempt + 1))
    return None, f"연결 실패: {type(last).__name__}: {last}"


def items_of(body):
    resp = body.get("response", body)
    head = resp.get("header", {})
    code = str(head.get("resultCode", "00"))
    if code not in ("00", "0", "INFO-000"):
        return None, 0, f"오픈API 오류 {code}: {head.get('resultMsg')}"
    b = resp.get("body", {})
    items = b.get("items", [])
    if isinstance(items, dict):
        items = items.get("item", [])
    if isinstance(items, dict):
        items = [items]
    return items, int(b.get("totalCount") or 0), None


def pick_url():
    env = os.environ.get("SIGN_API_URL", "").strip()
    names = ([env] if env else []) + [BASE + n for n in discover()] + [BASE + n for n in CANDIDATES]
    tried, not_registered = [], []
    for url in dict.fromkeys(names):
        body, err = call(url, 1, 5)
        if body is not None:
            items, total, err = items_of(body)
            if err is None and items:
                say(f"[주소] {url} — 전체 {total:,}줄")
                return url, total
        say(f"[주소] {url} 안 됨: {hide(err)[:300]}")
        tried.append(url)
        if err and "SERVICE_KEY_IS_NOT_REGISTERED" in err:
            not_registered.append(url)
    if not_registered:
        sys.exit(
            f"[오류] 주소는 맞는데({not_registered[0]}) 키가 이 오픈API 에 아직 등록되지 않았어요.\n"
            f"  공공데이터포털 {DATASET} 페이지 > 오픈API > 활용신청 (키를 발급받은 계정으로). 승인 뒤 반영까지 길게는 1시간쯤 걸려요"
        )
    sys.exit(
        "[오류] 오픈API 주소를 못 찾았어요.\n"
        f"  공공데이터포털 {DATASET} 페이지 > 오픈API 탭의 '요청주소'를 Actions 변수 SIGN_API_URL 로 넣거나 CANDIDATES 에 더해 주세요.\n"
        "  'SERVICE_KEY_IS_NOT_REGISTERED' · 'SERVICE ACCESS DENIED' 면 이 데이터의 오픈API 활용신청을 먼저 해 주세요."
    )


def make_mapping(keys, rows):
    norm = {k: k.lower().replace("_", "").replace("-", "") for k in keys}
    mapping = {k: KNOWN[n] for k, n in norm.items() if n in KNOWN}
    used = set(mapping.values())
    for k, n in norm.items():
        if k in mapping:
            continue
        for parts, name in PARTS:
            if name not in used and all(p in n for p in parts):
                mapping[k] = name
                used.add(name)
                break
    # 설명 칸을 이름으로 못 찾았으면 값으로: 표지 이름 글자가 가장 많이 든 칸
    if "안전표지설명" not in used:
        best, score = None, 0
        for k in keys:
            if k in mapping:
                continue
            vals = [str(r.get(k) or "") for r in rows]
            hit = sum(1 for v in vals if SIGN_WORDS.search(v))
            if hit > score:
                best, score = k, hit
        if best and score >= max(5, len(rows) * 0.2):
            mapping[best] = "안전표지설명"
            say(f"[칸] '{best}' 를 값으로 보고 안전표지설명으로 썼어요 ({score}/{len(rows)}줄에 표지 이름)")
    return {k: mapping.get(k, k) for k in keys}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    if not KEY:
        sys.exit("[오류] DATA_GO_KR_KEY 가 없어요 (GitHub Secrets)")

    url, total = pick_url()
    rows = []
    pages = (total + ROWS - 1) // ROWS
    for page in range(1, pages + 1):
        body, err = call(url, page, ROWS)
        items, _, err2 = items_of(body) if body is not None else (None, 0, err)
        if items is None:
            sys.exit(f"[오류] {page}쪽: {hide(err2 or err)[:400]}")
        rows += items
        if page % 20 == 0 or page == pages:
            say(f"  … {page}/{pages}쪽, {len(rows):,}줄")
        time.sleep(0.2)
    if total and len(rows) < total * 0.95:
        sys.exit(f"[오류] {total:,}줄 중 {len(rows):,}줄만 받았어요")

    keys = list(dict.fromkeys(k for r in rows[:2000] for k in r.keys()))
    mapping = make_mapping(keys, rows[:2000])
    say("[칸]", ", ".join(f"{k}→{v}" if k != v else k for k, v in mapping.items()))
    say("[첫 줄]", json.dumps(rows[0], ensure_ascii=False)[:600])
    missing = [n for n in NEED if n not in mapping.values()]
    if missing or not ({"안전표지설명", "안전표지종별일련번호"} & set(mapping.values())):
        sys.exit(f"[오류] 꼭 필요한 칸을 못 찾았어요: {missing or '표지 설명 · 종별'} → KNOWN 표에 더해 주세요")

    with open(args.out, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow([mapping[k] for k in keys])
        for r in rows:
            w.writerow([r.get(k, "") for k in keys])
    date_k = next((k for k in keys if mapping[k] == "데이터기준일자"), None)
    dates = sorted({str(r.get(date_k) or "") for r in rows} - {""}) if date_k else []
    orgs = len({str(r.get(next((k for k in keys if mapping[k] == "관리기관명"), ""), "")) for r in rows})
    say(f"[저장] {args.out} — {len(rows):,}줄, 관리기관 {orgs}곳, 데이터 기준일 {dates[0] if dates else '?'} ~ {dates[-1] if dates else '?'}")


if __name__ == "__main__":
    main()
