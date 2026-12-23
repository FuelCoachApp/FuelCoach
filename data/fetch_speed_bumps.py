"""
공공데이터포털 오픈API → 전국과속방지턱표준데이터(15028195) 전체 CSV

도로안전표지(표지 위치)와 달리 과속방지턱 '자체' 위치예요. 표지를 안 올린 지역도 채워 줄 수 있어요.
Actions '과속방지턱 전국 받기'가 돌려서 릴리스 lane-data 에 speed-bumps.csv.gz 로 올려요 (공공데이터)
  키: DATA_GO_KR_KEY (GitHub Secrets) — 15028195 오픈API 활용신청이 되어 있어야 해요
  API 주소 찾기 · 키 가리기 · 페이지 받기는 fetch_road_signs_api.py 와 같아요
  칸 이름은 아직 몰라서 영문 그대로 두고(위도 · 경도 등 표준 칸만 한글로), 받은 칸 · 첫 줄을 로그에 남겨요

사용법:  DATA_GO_KR_KEY=... python fetch_speed_bumps_api.py --out speed-bumps.csv
"""
import argparse
import csv
import json
import os
import sys
import time

import fetch_road_signs_api as base

base.DATASET = "15028195"
base.PAGES = [
    "https://www.data.go.kr/data/15028195/standard.do",
    "https://www.data.go.kr/tcs/dss/selectStdDataDetailView.do?publicDataPk=15028195",
]
base.CANDIDATES = [
    "tn_pubr_public_speed_bump_api",
    "tn_pubr_public_spdbmp_api",
    "tn_pubr_public_speedbump_api",
    "tn_pubr_public_road_speed_bump_api",
]
ROWS = 1000


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    if not base.KEY:
        sys.exit("[오류] DATA_GO_KR_KEY 가 없어요 (GitHub Secrets)")

    url, total = base.pick_url()
    rows = []
    pages = (total + ROWS - 1) // ROWS
    for page in range(1, pages + 1):
        body, err = base.call(url, page, ROWS)
        items, _, err2 = base.items_of(body) if body is not None else (None, 0, err)
        if items is None:
            sys.exit(f"[오류] {page}쪽: {base.hide(err2 or err)[:400]}")
        rows += items
        if page % 20 == 0 or page == pages:
            base.say(f"  … {page}/{pages}쪽, {len(rows):,}줄")
        time.sleep(0.2)
    if total and len(rows) < total * 0.95:
        sys.exit(f"[오류] {total:,}줄 중 {len(rows):,}줄만 받았어요")

    keys = list(dict.fromkeys(k for r in rows[:2000] for k in r.keys()))
    norm = {k: k.lower().replace("_", "").replace("-", "") for k in keys}
    head = [base.KNOWN.get(norm[k], k) for k in keys]
    base.say("[칸]", ", ".join(f"{k}→{h}" if k != h else k for k, h in zip(keys, head)))
    for r in rows[:3]:
        base.say("[예시]", json.dumps(r, ensure_ascii=False)[:600])
    with open(args.out, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(head)
        for r in rows:
            w.writerow([r.get(k, "") for k in keys])
    # 지역별 줄 수 (어디가 채워지는지)
    addr_k = next((k for k, h in zip(keys, head) if h in ("소재지도로명주소", "소재지지번주소")), None)
    if addr_k:
        from collections import Counter

        c = Counter((str(r.get(addr_k) or "").split() or ["(주소 없음)"])[0] for r in rows)
        base.say("[지역]", ", ".join(f"{k} {v:,}" for k, v in c.most_common(20)))
    base.say(f"[저장] {args.out} — {len(rows):,}줄")


if __name__ == "__main__":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    main()
