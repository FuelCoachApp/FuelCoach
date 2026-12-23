"""톨게이트(영업소) 하이패스 차로 데이터 → client/src/data/hipassLanes.json

데이터: 한국도로공사 고속도로 공공데이터 포털 '영업소 차로 운영현황' (apiId 0621, tolofCrgwOpPrss)
    https://data.ex.co.kr/openapi/trafficOprgPrcd/tolofCrgwOpPrss?key=…&type=json
    인증키는 환경변수 DATA_EX_KEY (없으면 포털 예시 키 'test' — 지금은 전체 자료가 나와요)

차로 세는 법 (2026-12-23 다시 정함)
  - 영업소 · 방향마다 차로 칸 odn1 ~ odn30 이 있어요. 칸 이름: 하이패스 · 다차로하이패스(2 · 3 · 4차로형) · 하이패스+TCS유인수납 ·
    화물차-하이패스 · 화물차-하이패스+TCS유인수납 · TCS유인수납 · 통행료정산기 · 미운영(토목차로) · 토목차로 · 미운영(운영가능) · 빈칸
  - 빈칸은 '지금 문을 닫은 차로'예요 (밤에 받으면 사람이 받는 TCS 차로가 빈칸이 많아져요 — 낮 313칸 → 저녁 238칸).
    그래서 빈칸도 차로 하나로 세요. 예전처럼 빈칸을 빼면 받은 시각에 따라 차로 번호가 바뀌었어요
    (천안 출구: 12-21 받은 것 하이패스 2 · 4 · 7 / 7차로 → 12-23 저녁 받은 것 1 · 3 · 6 / 6차로)
  - 미운영 · 토목차로는 늘 닫힌 차로라 빼고, 남은 차로를 왼쪽부터 1, 2, 3 … 으로 다시 세요 (북수원 입구 7칸 중 3 · 4번 미운영 → 5차로)
  - 마지막에 나온 칸 뒤의 빈칸은 차로가 없는 것인지 닫힌 것인지 몰라서 세지 않아요 → 낮에 받는 게 좋아요
  - 하이패스 차로 = 칸 이름에 '하이패스'가 들어간 차로 (화물차 하이패스도 하이패스 단말기가 있으면 승용차가 지나갈 수 있어요)

줄 모양: {영업소 이름: [[ 'I'(IC형) | 'B'(본선형), 방향('입구' · '출구' · '부산' 같은 도시), [하이패스 차로 번호], 차로 수 ], …]}

사용법 (data 폴더에서):
    python build_hipass_lanes.py            # 받아서 ../client/src/data/hipassLanes.json 에 쓰기
    python build_hipass_lanes.py --dry-run  # 쓰지 않고 바뀌는 곳만 보기
"""
import argparse
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "client" / "src" / "data" / "hipassLanes.json"
URL = "https://data.ex.co.kr/openapi/trafficOprgPrcd/tolofCrgwOpPrss"
CLOSED = re.compile(r"미운영|토목")


def fetch(key):
    rows, page = [], 1
    while True:
        q = urllib.parse.urlencode({"key": key, "type": "json", "numOfRows": 100, "pageNo": page})
        for attempt in range(3):
            try:
                with urllib.request.urlopen(f"{URL}?{q}", timeout=30) as res:
                    j = json.load(res)
                break
            except Exception as e:  # noqa: BLE001
                if attempt == 2:
                    sys.exit(f"[오류] 영업소 차로 운영현황을 못 받았어요: {e}")
                time.sleep(2 + attempt * 3)
        got = j.get("lcsTrafficLists") or []
        rows += got
        if not got or len(rows) >= int(j.get("count") or 0) or page > 30:
            return rows
        page += 1


def build(rows):
    out = {}
    for r in rows:
        cells = [r.get(f"odn{i}CrgwiClssNm") for i in range(1, 31)]
        last = max((i for i, c in enumerate(cells) if c), default=-1)
        lanes = [c for c in cells[: last + 1] if not (c and CLOSED.search(c))]  # 빈칸(지금 닫힘)은 차로로 세요
        hp = [i + 1 for i, c in enumerate(lanes) if c and "하이패스" in c]
        if not hp:
            continue
        out.setdefault(r["tolofNm"], []).append(["B" if r.get("crgwLoctNm") == "본선형" else "I", r.get("crgwDrnm") or "", hp, len(lanes)])
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--out", default=str(OUT))
    args = ap.parse_args()
    rows = fetch(os.environ.get("DATA_EX_KEY") or "test")
    data = build(rows)
    print(f"[받음] {len(rows)}줄 → 하이패스 차로가 있는 영업소 {len(data)}곳 · {sum(len(v) for v in data.values())}줄")
    if len(data) < 300:
        sys.exit("[오류] 영업소가 너무 적어요 (300곳 미만) — 데이터가 이상해서 쓰지 않아요")
    old = json.loads(Path(args.out).read_text()) if Path(args.out).exists() else {}
    changed = [k for k in data if old.get(k) != data[k]]
    gone = [k for k in old if k not in data]
    print(f"[비교] 바뀜 {len(changed)}곳 · 새로 {len([k for k in changed if k not in old])}곳 · 빠짐 {len(gone)}곳")
    for k in ["북수원", "천안", "판교", "서울"]:
        if k in data:
            print(f"  {k}: {data[k]}")
    if args.dry_run:
        return
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    Path(args.out).write_text(text)
    print(f"[저장] {args.out} ({len(text):,}자)")


if __name__ == "__main__":
    main()
