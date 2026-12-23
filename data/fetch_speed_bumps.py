"""
전국과속방지턱표준데이터(15028195) 전체 파일 받기 → speed-bumps.csv (UTF-8)

도로안전표지(표지 위치)와 달리 과속방지턱 '자체' 위치예요. 표지를 안 올린 지역도 채워 줄 수 있어요.
이 데이터는 오픈API 가 없고 파일 주소로만 줘요 (키 · 활용신청 필요 없음): file.localdata.go.kr
  좌표는 위경도가 아니라 Bessel 중부원점 TM(공공데이터포털 표기 EPSG:5174) — load_speed_bumps.py 가 바꿔요
Actions '과속방지턱 전국 받기'가 돌려서 릴리스 lane-data 에 speed-bumps.csv.gz 로 올려요 (공공데이터, 이용 제한 없음)

사용법:  python fetch_speed_bumps.py --out speed-bumps.csv   (국내 PC 에서도 돼요)
"""
import argparse
import csv
import io
import sys
import urllib.request
import zipfile
from collections import Counter

URL = "https://file.localdata.go.kr/file/speed_bump_info/info"


def say(*a):
    print(" ".join(str(x) for x in a), flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--url", default=URL)
    args = ap.parse_args()

    req = urllib.request.Request(
        args.url,
        headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
            "Referer": "https://www.data.go.kr/data/15028195/standard.do",
            "Accept": "text/csv,application/octet-stream,application/zip,*/*",
            "Accept-Language": "ko-KR,ko;q=0.9",
        },
    )
    with urllib.request.urlopen(req, timeout=300) as res:
        raw = res.read()
        say(f"[받기] {args.url} — {len(raw)/1e6:.1f}MB, {res.headers.get('Content-Type')}, {res.headers.get('Content-Disposition')}")
    if raw[:2] == b"PK":
        z = zipfile.ZipFile(io.BytesIO(raw))
        names = [n for n in z.namelist() if n.lower().endswith((".csv", ".txt"))] or z.namelist()
        say("[압축]", z.namelist())
        raw = z.read(names[0])
    text = None
    for enc in ("utf-8-sig", "cp949", "euc-kr"):
        try:
            text = raw.decode(enc)
            say(f"[글자] {enc}")
            break
        except UnicodeDecodeError:
            continue
    if text is None:
        sys.exit("[오류] 글자 인코딩을 못 읽었어요")
    if text.lstrip()[:1] == "<":
        sys.exit(f"[오류] CSV 가 아니라 웹 페이지가 왔어요:\n{text[:500]}")

    rows = list(csv.reader(io.StringIO(text)))
    head, body = rows[0], [r for r in rows[1:] if any(c.strip() for c in r)]
    say(f"[칸] {len(head)}개:", ", ".join(head))
    for r in body[:3]:
        say("[예시]", dict(zip(head, r)))
    addr = next((i for i, h in enumerate(head) if "도로명주소" in h or "지번주소" in h or "시도명" in h), None)
    if addr is not None:
        c = Counter((r[addr].split() or ["(없음)"])[0] if addr < len(r) else "(없음)" for r in body)
        say("[지역]", ", ".join(f"{k} {v:,}" for k, v in c.most_common(20)))
    with open(args.out, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(head)
        w.writerows(body)
    say(f"[저장] {args.out} — {len(body):,}줄")


if __name__ == "__main__":
    main()
