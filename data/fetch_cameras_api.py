"""
공공데이터포털 오픈API → 전국무인교통단속카메라표준데이터 CSV (build_cameras.py 가 읽는 한글 칸 이름으로)

Actions '단속카메라 데이터 갱신'이 매달 써요. 키: 환경변수 DATA_GO_KR_KEY (공공데이터포털 '일반 인증키(Decoding)')
  공공데이터포털에서 '전국무인교통단속카메라표준데이터'(15028200) 오픈API 를 활용신청하면 받아요
  키는 GitHub 저장소 Settings > Secrets and variables > Actions 에만 넣어요 (코드 · 채팅에 붙이지 않기)

사용법:  DATA_GO_KR_KEY=... python fetch_cameras_api.py --out cams.csv
  주소가 바뀌었으면 CAMERA_API_URL 환경변수로 바꿔 쓸 수 있어요
  응답 칸 이름이 아래 표와 다르면, 받은 칸 이름을 보여 주고 멈춰요 → 표(KNOWN)에 더해 주세요
"""
import argparse
import csv
import json
import os
import sys
import time
import urllib.parse
import urllib.request

URL = os.environ.get("CAMERA_API_URL") or "https://api.data.go.kr/openapi/tn_pubr_public_unmanned_traffic_camera_api"
ROWS = 1000

# 오픈API 영문 칸 → CSV 한글 칸 (공공데이터 표준 '무인교통단속카메라')
KNOWN = {
    "mnlssregltcameramanageno": "무인교통단속카메라관리번호",
    "ctprvnnm": "시도명",
    "signgunm": "시군구명",
    "roadknd": "도로종류",
    "roadrouteno": "도로노선번호",
    "roadroutenm": "도로노선명",
    "roadroutedrc": "도로노선방향",
    "rdnmadr": "소재지도로명주소",
    "lnmadr": "소재지지번주소",
    "latitude": "위도",
    "longitude": "경도",
    "itlpc": "설치장소",
    "regltse": "단속구분",
    "lmttve": "제한속도",
    "regltsctnlcse": "단속구간위치구분",
    "ovrspdregltsctnlt": "과속단속구간길이",
    "prtcareatype": "보호구역구분",
    "installationyear": "설치연도",
    "institutionnm": "관리기관명",
    "phonenumber": "관리기관전화번호",
    "referencedate": "데이터기준일자",
    "instt_code": "제공기관코드",
    "insttcode": "제공기관코드",
    "instt_nm": "제공기관명",
    "insttnm": "제공기관명",
}
NEED = ("위도", "경도", "단속구분", "제한속도", "설치장소")


def get(page, key):
    q = urllib.parse.urlencode({"serviceKey": key, "pageNo": page, "numOfRows": ROWS, "type": "json"})
    last = None
    for attempt in range(5):
        try:
            with urllib.request.urlopen(f"{URL}?{q}", timeout=120) as res:
                raw = res.read().decode("utf-8", "replace")
            try:
                return json.loads(raw)
            except json.JSONDecodeError:
                # 키 · 권한 오류는 XML 로 와요
                sys.exit(f"[오류] JSON 이 아닌 응답이 왔어요 (키 · 활용신청을 확인해 주세요):\n{raw[:600]}")
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(15 * (attempt + 1))
    sys.exit(f"[오류] {URL} 에 연결하지 못했어요: {last}")


def items_of(body):
    resp = body.get("response", body)
    head = resp.get("header", {})
    code = str(head.get("resultCode", "00"))
    if code not in ("00", "0", "INFO-000"):
        sys.exit(f"[오류] 오픈API 오류 {code}: {head.get('resultMsg')}")
    b = resp.get("body", {})
    items = b.get("items", [])
    if isinstance(items, dict):
        items = items.get("item", [])
    if isinstance(items, dict):
        items = [items]
    return items, int(b.get("totalCount") or 0)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    key = os.environ.get("DATA_GO_KR_KEY", "").strip()
    if not key:
        sys.exit("[오류] DATA_GO_KR_KEY 가 없어요")

    first, total = items_of(get(1, key))
    if not first:
        sys.exit("[오류] 받은 카메라가 없어요")
    keys = list(first[0].keys())
    mapping = {k: KNOWN.get(k.lower().replace("-", "_"), KNOWN.get(k.lower().replace("_", ""), k)) for k in keys}
    missing = [n for n in NEED if n not in mapping.values()]
    if missing:
        sys.exit(f"[오류] 칸 이름이 예상과 달라요 — 못 찾은 칸 {missing}\n  받은 칸: {keys}\n  첫 줄: {json.dumps(first[0], ensure_ascii=False)[:500]}\n"
                 "  → data/fetch_cameras_api.py 의 KNOWN 표에 더해 주세요")
    rows = list(first)
    pages = (total + ROWS - 1) // ROWS
    print(f"[오픈API] 전체 {total:,}줄, {pages}쪽")
    for page in range(2, pages + 1):
        items, _ = items_of(get(page, key))
        rows += items
        time.sleep(0.3)
    if total and len(rows) < total * 0.95:
        sys.exit(f"[오류] {total:,}줄 중 {len(rows):,}줄만 받았어요")
    with open(args.out, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow([mapping[k] for k in keys])
        for r in rows:
            w.writerow([r.get(k, "") for k in keys])
    dates = sorted({str(r.get(next((k for k in keys if mapping[k] == "데이터기준일자"), ""), "")) for r in rows} - {""})
    print(f"[저장] {args.out} — {len(rows):,}줄 (데이터 기준일 {dates[0] if dates else '?'} ~ {dates[-1] if dates else '?'})")


if __name__ == "__main__":
    main()
