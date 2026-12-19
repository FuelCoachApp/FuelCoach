"""
오픈스트리트맵 이름 있는 장소 → 단속카메라 방향 계산용 지명 표 (osm-places.tsv.gz)

왜: 단속카메라 설치장소 글 "(곡정초교→하고렴사거리)" 의 지명을 찾아 찍는 방향을 정하는데(camera_dirs.py),
    표준노드링크 노드 이름에는 학교 · 아파트 · 가게 이름이 적어서 못 찾는 곳이 많아요.
    오픈스트리트맵에는 이런 이름이 많고, 출처만 밝히면 저장해서 써도 돼요 (ODbL 1.0).

입력: osmium export 로 뽑은 geojsonseq (Actions '단속카메라 데이터 갱신'이 Geofabrik 대한민국 파일로 만들어요)
    osmium tags-filter kr.osm.pbf nwr/name nwr/name:ko -o named.osm.pbf
    osmium export named.osm.pbf -f geojsonseq -x print_record_separator=false -o named.geojsonseq
출력: 한 줄에 "이름<TAB>경도<TAB>위도" (gzip). 점 · 면만 (길 · 철도 · 강 같은 선은 가운데 자리가 의미 없어서 빼요),
    시 · 도 · 시군구 경계(admin_level 6 이하)도 빼요 (너무 넓어요)
사용법: python build_osm_places.py named.geojsonseq --out osm-places.tsv.gz
데이터 © OpenStreetMap contributors, ODbL 1.0
"""
import argparse
import gzip
import json
import re

NAME_KEYS = ("name", "name:ko", "official_name", "short_name", "alt_name", "name:ko_rm")


def rep_point(geom):
    t = geom.get("type")
    c = geom.get("coordinates")
    if t == "Point":
        return c
    if t == "Polygon" and c and c[0]:
        ring = c[0][:-1] or c[0]
    elif t == "MultiPolygon" and c and c[0] and c[0][0]:
        ring = max((p[0] for p in c if p and p[0]), key=len)
        ring = ring[:-1] or ring
    else:
        return None
    return [sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    seen = set()
    n_feat = n_out = 0
    with open(args.src, encoding="utf-8") as f, gzip.open(args.out, "wt", encoding="utf-8") as out:
        for line in f:
            line = line.strip().lstrip("\x1e")
            if not line:
                continue
            try:
                ft = json.loads(line)
            except json.JSONDecodeError:
                continue
            n_feat += 1
            tags = ft.get("properties") or {}
            if tags.get("boundary") == "administrative":
                try:
                    if int(tags.get("admin_level") or 0) <= 6:
                        continue
                except ValueError:
                    continue
            p = rep_point(ft.get("geometry") or {})
            if not p:
                continue
            lon, lat = round(p[0], 5), round(p[1], 5)
            if not (124 <= lon <= 132 and 33 <= lat <= 39):
                continue
            names = set()
            for k in NAME_KEYS:
                for v in str(tags.get(k) or "").split(";"):
                    v = re.sub(r"\s+", " ", v).strip()
                    if 2 <= len(v) <= 40 and re.search(r"[가-힣]", v):
                        names.add(v)
            for v in names:
                key = (v, lon, lat)
                if key in seen:
                    continue
                seen.add(key)
                out.write(f"{v}\t{lon}\t{lat}\n")
                n_out += 1
    print(f"[오픈스트리트맵 장소] 이름 있는 것 {n_feat:,}개 → 지명 {n_out:,}줄 ({args.out})")


if __name__ == "__main__":
    main()
