"""
전국 단속카메라가 '어느 방향으로 달리는 차'를 찍는지 (도 · 북=0) — 인터넷 없이 국토교통부 표준노드링크로 계산

왜: 전국 카메라 데이터엔 찍는 방향이 없어서, 그대로 쓰면 반대 차로 카메라까지 알림이 울려요.
    (천안 카메라는 data/camera_directions.py 가 카카오 장소 검색으로 계산해 뒀어요. 전국 3만 곳은 검색이 너무 많아서 이 방법으로)

어떻게 (camera_directions.py 와 같은 생각):
  설치장소 글의 "(A→B)" · "B방향" · "B방면" 지명을 표준노드링크에서 찾아요
    - 노드 이름 (교차로 · 사거리 · 학교 · 아파트 …, '수청동639' 같은 주소 이름은 동 · 리 이름으로)
    - 링크 도로 이름 (B 가 '서광주로' 같은 길 이름일 때)
    - 시 · 군 · 구 이름 (먼 곳: '목포→서울', '부산방향') — 카메라 데이터의 시군구별 카메라 평균 자리
  카메라 → B (또는 A → 카메라) 방향을 카메라가 선 길(링크)의 두 방향 중 가까운 쪽으로 맞춰요
  못 정하면 None (앱은 양방향으로 알려요):
    - 지명을 못 찾았거나 너무 가깝거나(60m 안) 길과 옆으로(75° 넘게) 어긋날 때
    - A 와 B 가 서로 다른 방향을 가리킬 때
    - '양방향' · '↔'

(카메라가 길의 어느 쪽에 찍혀 있는지로 정하는 방법도 해 봤는데, 데이터 좌표가 기둥 자리가 아니라서 천안 기준 55%만 맞아 버렸어요)

정확도 확인 (천안 카메라의 카카오 검색 방향과 비교):
    python camera_dirs.py raw/2026-12-17.NODELINKDATA.zip raw/전국무인교통단속카메라표준데이터.csv
"""
import io
import math
import re
import sys
import zipfile
from collections import defaultdict

CELL = 50.0  # m — 링크 조각을 담는 칸
COARSE = 1000.0  # m — 카메라 근처 링크만 빨리 고르는 큰 칸
SNAP_NAMED_M = 60.0  # 같은 이름 길은 이 안까지
SNAP_ANY_M = 30.0  # 이름 모르면 이 안
MIN_PLACE_M = 60.0  # 지명이 이보다 가까우면 방향을 못 정해요
NAMED_MAX_M = 8000.0  # 교차로 · 건물 이름은 카메라 8km 안에서
AREA_MAX_M = 10000.0  # 동 · 리 이름은 10km 안에서
ROAD_MAX_M = 3000.0  # 길 이름은 3km 안에서
REGION_MIN_M = 3000.0  # 시 · 군 이름은 3km 넘게 떨어진 곳만 (그 시 안이면 방향이 안 나와요)
SIDEWAYS_DEG = 75.0
AGREE_DEG = 60.0

ARROW = re.compile(r"(→|->|－>|⇒|➝|➔|=>|>)")
BOTH = re.compile(r"양방향|↔|<->|<=>")
AREA_TOKEN = re.compile(r"([가-힣0-9]+?(?:동|리|읍|면|가))(?=\s|\d|산\d|$)")


def angle_diff(a, b):
    return abs((a - b + 540) % 360 - 180)


def bearing_xy(ax, ay, bx, by):
    return math.degrees(math.atan2(bx - ax, by - ay)) % 360


def clean(s):
    s = re.sub(r"\s+", "", s or "")
    return s.upper()


def _reader(path, layer):
    import shapefile

    if path.lower().endswith(".zip"):
        z = zipfile.ZipFile(path)
        names = z.namelist()
        shp = next((n for n in names if n.upper().endswith(layer + ".SHP")), None)
        if not shp:
            sys.exit(f"[오류] {path} 안에 {layer}.shp 가 없어요")
        base = shp[:-4]

        def part(ext):
            n = next((n for n in names if n[:-4] == base and n.lower().endswith(ext)), None)
            return z.read(n) if n else None

        return shapefile.Reader(shp=io.BytesIO(part(".shp")), shx=io.BytesIO(part(".shx")), dbf=io.BytesIO(part(".dbf")),
                                encoding="cp949", encodingErrors="replace"), part(".prj")
    base = path.rstrip("/") + "/" + layer
    try:
        prj = open(base + ".prj", "rb").read()
    except OSError:
        prj = None
    return shapefile.Reader(base, encoding="cp949", encodingErrors="replace"), prj


# ---------- 지명 → 자리 ----------

def place_variants(name):
    """설치장소 글의 지명 → 찾아볼 이름들 (먼저 나온 것부터)"""
    n = clean(name)
    n = re.sub(r"\(.*?\)|\[.*?\]|【.*?】|<.*?>", "", n)
    n = re.sub(r"(방향|방면|쪽|행)$", "", n)
    n = re.sub(r"(앞|부근|인근|입구앞|건너편|맞은편)$", "", n)
    n = n.replace("4거리", "사거리").replace("3거리", "삼거리").replace("5거리", "오거리")
    out = [n]
    for a, b in (("초교", "초등학교"), ("초등학교", "초교"), ("중학교", "중"), ("고교", "고등학교"), ("고등학교", "고"),
                 ("사거리", "교차로"), ("교차로", "사거리"), ("삼거리", "교차로"), ("TG", "톨게이트"), ("톨게이트", "TG"),
                 ("나들목", "IC"), ("IC", "나들목")):
        if n.endswith(a):
            out.append(n[: -len(a)] + b)
    if not re.search(r"(사거리|삼거리|오거리|교차로|IC|JC)$", n):
        out += [n + "사거리", n + "교차로", n + "삼거리"]
    return [v for i, v in enumerate(out) if v and v not in out[:i]]


class Places:
    def __init__(self, nodelink, tf_to_xy, regions):
        r, _ = _reader(nodelink, "MOCT_NODE")
        fields = [f[0].upper() for f in r.fields[1:]]
        iN = fields.index("NODE_NAME")
        self.named = defaultdict(list)
        self.area = defaultdict(list)
        for shape, rec in zip(r.iterShapes(), r.iterRecords()):
            if not shape.points:
                continue
            x, y = shape.points[0]
            raw = str(rec[iN] or "").strip()
            if not raw or raw == "최소노드배치점":
                continue
            if re.search(r"\d", raw) and AREA_TOKEN.search(raw) and re.search(r"\d+(-\d+)?$", raw):
                # '신광면 토성리 705-1' · '수청동639' → 동 · 리 · 읍 · 면 이름으로
                for tok in AREA_TOKEN.findall(raw.replace(" ", " ")):
                    self.area[tok].append((x, y))
                continue
            key = clean(raw)
            self.named[key].append((x, y))
            base = re.sub(r"\(.*?\)", "", key)
            if base != key:
                self.named[base].append((x, y))
        self.regions = regions  # 이름 → (x, y)
        self.tf = tf_to_xy

    def find(self, name, x, y, road_points):
        """카메라(x, y) 근처의 지명 자리 (x, y) 또는 None"""
        for v in place_variants(name):
            pts = self.named.get(v)
            if pts:
                best = min(pts, key=lambda p: (p[0] - x) ** 2 + (p[1] - y) ** 2)
                if math.hypot(best[0] - x, best[1] - y) <= NAMED_MAX_M:
                    return best
        n = place_variants(name)[0]
        for v in (n, n + "동", n + "읍", n + "면", n + "리"):
            pts = [p for p in self.area.get(v, ()) if math.hypot(p[0] - x, p[1] - y) <= AREA_MAX_M]
            if pts:
                return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))
        if re.search(r"(로|길|대로)\d*$", n):
            pts = road_points(re.sub(r"\d+$", "", n) if not n.endswith("길") else n, x, y, ROAD_MAX_M)
            if pts:
                return min(pts, key=lambda p: (p[0] - x) ** 2 + (p[1] - y) ** 2)
        for v in (n, re.sub(r"(시|군|구|IC|JC|TG)$", "", n)):
            p = self.regions.get(v)
            if p and math.hypot(p[0] - x, p[1] - y) >= REGION_MIN_M:
                return p
        return None


def parse_text(text):
    """설치장소 글 → (A, B) — 없으면 (None, None), 양방향이면 'both'"""
    s = text or ""
    if BOTH.search(s):
        return "both"
    m = list(ARROW.finditer(s))
    if m:
        k = m[-1]
        left, right = s[: k.start()], s[k.end():]
        a = re.split(r"[(\[【<]", left)[-1]
        b = re.split(r"[)\]】>]", right)[0]
        a = re.sub(r".*[,·/]", "", a).strip()
        b = re.split(r"[,·/]", b)[0].strip()
        return (a or None, b or None)
    m = re.search(r"([가-힣A-Za-z0-9]+?)\s*(방향|방면)", s)
    if m and m.group(1) not in ("상", "하", "양", "시점", "종점"):
        return (None, m.group(1))
    return (None, None)


# ---------- 메인 ----------

def camera_headings(nodelink, cams, log=print):
    """cams: [{'lat','lng','road','text','sigungu','sido', 'se'('S'/'E'/None), 'seclen'(km)}, ...]
    → ([방향(정수 도) 또는 None, ...], [(시점 번호, 종점 번호), ...] 구간단속 짝)"""
    from pyproj import CRS, Transformer

    r, prj = _reader(nodelink, "MOCT_LINK")
    crs = CRS.from_wkt(prj.decode("utf-8", "replace")) if prj else CRS.from_epsg(5186)
    tf = Transformer.from_crs("EPSG:4326", crs, always_xy=True)
    fields = [f[0].upper() for f in r.fields[1:]]
    iName = fields.index("ROAD_NAME") if "ROAD_NAME" in fields else None

    xs, ys = tf.transform([c["lng"] for c in cams], [c["lat"] for c in cams])
    pts = list(zip(xs, ys))

    # 시 · 군 · 구 자리: 그 이름 카메라들의 평균 자리
    acc = defaultdict(lambda: [0.0, 0.0, 0])
    for (x, y), c in zip(pts, cams):
        names = set()
        sg = (c.get("sigungu") or "").split()
        if sg:
            names.add(clean(sg[0]))
            names.add(re.sub(r"(시|군|구)$", "", clean(sg[0])))
        sd = clean(c.get("sido") or "")
        if sd:
            names.add(re.sub(r"(특별자치시|특별자치도|특별시|광역시|통합특별시|도)$", "", sd))
        for n in names:
            if len(n) >= 2:
                a = acc[n]
                a[0] += x
                a[1] += y
                a[2] += 1
    regions = {n: (a[0] / a[2], a[1] / a[2]) for n, a in acc.items() if a[2] >= 3}
    for short, full in (("전남", "전라남도"), ("광주", "광주"), ("서울", "서울")):
        if full in regions and short not in regions:
            regions[short] = regions[full]

    # 카메라 근처 링크 (도로 방향 · 이름)
    coarse, fine = set(), set()
    for x, y in pts:
        cx, cy = int(x // COARSE), int(y // COARSE)
        fx, fy = int(x // CELL), int(y // CELL)
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                coarse.add((cx + i, cy + j))
        for i in (-2, -1, 0, 1, 2):
            for j in (-2, -1, 0, 1, 2):
                fine.add((fx + i, fy + j))
    grid = defaultdict(list)
    near_links = {}
    for li, shape in enumerate(r.iterShapes()):
        bb = getattr(shape, "bbox", None)
        if not bb or len(shape.points) < 2:
            continue
        cells = [(i, j) for i in range(int(bb[0] // COARSE), int(bb[2] // COARSE) + 1)
                 for j in range(int(bb[1] // COARSE), int(bb[3] // COARSE) + 1)]
        if not any(c in coarse for c in cells):
            continue
        near_links[li] = shape.points
        p = shape.points
        for k in range(len(p) - 1):
            x0, y0 = p[k]
            x1, y1 = p[k + 1]
            L = math.hypot(x1 - x0, y1 - y0)
            if L < 0.01:
                continue
            n = max(1, int(math.ceil(L / (CELL / 2))))
            for c in {(int((x0 + (x1 - x0) * t / n) // CELL), int((y0 + (y1 - y0) * t / n) // CELL)) for t in range(n + 1)}:
                if c in fine:
                    grid[c].append((li, x0, y0, x1, y1))
    log(f"  카메라 근처 링크 {len(near_links):,}개")
    link_name = {}
    if iName is not None:
        for li, rec in enumerate(r.iterRecords(fields=["ROAD_NAME"])):
            if li in near_links:
                link_name[li] = clean(str(rec[0] or ""))
    by_name = defaultdict(list)
    for li, nm in link_name.items():
        if nm:
            by_name[nm].append(li)

    def road_points(name, x, y, maxd):
        out = []
        for li in by_name.get(clean(name), ()):
            for px, py in near_links[li]:
                if math.hypot(px - x, py - y) <= maxd:
                    out.append((px, py))
        return out

    def link_heading(x, y, road):
        """카메라 자리 길의 방향 (0~360, 반대 방향도 같은 길) 또는 None"""
        best_named = best_any = None
        fx, fy = int(x // CELL), int(y // CELL)
        road = clean(road)
        for i in (-2, -1, 0, 1, 2):
            for j in (-2, -1, 0, 1, 2):
                for li, x0, y0, x1, y1 in grid.get((fx + i, fy + j), ()):
                    dx, dy = x1 - x0, y1 - y0
                    t = max(0.0, min(1.0, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy)))
                    d = math.hypot(x - (x0 + dx * t), y - (y0 + dy * t))
                    h = math.degrees(math.atan2(dx, dy)) % 360
                    if road and link_name.get(li) == road and d <= SNAP_NAMED_M and (best_named is None or d < best_named[0]):
                        best_named = (d, h)
                    if d <= SNAP_ANY_M and (best_any is None or d < best_any[0]):
                        best_any = (d, h)
        b = best_named or best_any
        return b[1] if b else None

    log("  노드 이름 읽는 중…")
    places = Places(nodelink, tf, regions)

    out = []
    stats = defaultdict(int)
    for (x, y), c in zip(pts, cams):
        ab = parse_text(c.get("text"))
        if ab == "both":
            stats["양방향 글"] += 1
            out.append(None)
            continue
        a, b = ab
        if not a and not b:
            stats["지명 없음"] += 1
            out.append(None)
            continue
        road_h = link_heading(x, y, c.get("road"))
        hs = []
        for name, toward in ((b, True), (a, False)):
            if not name:
                continue
            p = places.find(name, x, y, road_points)
            if not p or math.hypot(p[0] - x, p[1] - y) < MIN_PLACE_M:
                continue
            t = bearing_xy(x, y, p[0], p[1]) if toward else bearing_xy(p[0], p[1], x, y)
            if road_h is None:
                hs.append(t)
                continue
            h = min((road_h, (road_h + 180) % 360), key=lambda v: angle_diff(v, t))
            if angle_diff(h, t) <= SIDEWAYS_DEG:
                hs.append(h)
        if not hs:
            stats["지명 못 찾음"] += 1
            out.append(None)
        elif len(hs) == 2 and angle_diff(hs[0], hs[1]) > AGREE_DEG:
            stats["A · B 어긋남"] += 1
            out.append(None)
        else:
            stats["정함"] += 1
            if len(hs) == 2:
                stats["(그중 A · B 둘 다 같은 방향)"] += 1
            out.append(int(round(hs[0])) % 360)
    # 구간단속: 글로 못 정한 시점 · 종점은 짝(같은 길, 구간 길이만큼 떨어진 종점)을 찾아 시점 → 종점 방향으로
    #   중앙분리 도로는 반대쪽 종점이 내 시점 바로 옆에 있어서, 400m 안의 종점은 짝으로 안 봐요
    starts = [i for i, c in enumerate(cams) if c.get("se") == "S"]
    ends = [i for i, c in enumerate(cams) if c.get("se") == "E"]
    filled = 0
    pairs = []
    for si in starts:
        sx, sy = pts[si]
        road = clean(cams[si].get("road"))
        L = (cams[si].get("seclen") or 0) * 1000
        best = None
        for ei in ends:
            if road and clean(cams[ei].get("road")) != road:
                continue
            D = math.hypot(pts[ei][0] - sx, pts[ei][1] - sy)
            if D < 400 or D > 40000:
                continue
            if L and not (0.4 * L <= D <= 1.15 * L):
                continue
            # 방향을 아는 시점 · 종점은 시점 → 종점 쪽을 보고 있어야 (중앙분리 도로의 반대쪽 종점과 안 섞이게)
            t = bearing_xy(sx, sy, *pts[ei])
            if any(out[i] is not None and angle_diff(out[i], t) > 100 for i in (si, ei)):
                continue
            score = abs(D - L) if L else D
            if best is None or score < best[0]:
                best = (score, ei)
        if not best:
            continue
        ei = best[1]
        pairs.append((si, ei))
        t = bearing_xy(sx, sy, *pts[ei])
        for i in (si, ei):
            if out[i] is not None:
                continue
            rh = link_heading(*pts[i], cams[i].get("road"))
            if rh is None:
                continue
            h = min((rh, (rh + 180) % 360), key=lambda v: angle_diff(v, t))
            if angle_diff(h, t) <= SIDEWAYS_DEG:
                out[i] = int(round(h)) % 360
                filled += 1
    if filled:
        stats["구간단속 짝으로 정함"] = filled
    stats["구간단속 짝"] = len(pairs)
    log("  " + " · ".join(f"{k} {v:,}" for k, v in stats.items()))
    return out, pairs


def main():
    """천안 카메라(카카오 장소 검색으로 정한 방향)로 정확도 확인"""
    import csv
    import json
    from pathlib import Path

    if len(sys.argv) < 3:
        sys.exit("사용법: python camera_dirs.py <표준노드링크 zip 또는 폴더> <전국 카메라 CSV>")
    p = Path(__file__).resolve().parent.parent / "client" / "src" / "data" / "cheonanCameras.json"
    d = json.loads(p.read_text(encoding="utf-8"))
    ref = {}
    for c, w in zip(d["cams"], d["dirs"]):
        ref.setdefault((round(c[0], 4), round(c[1], 4)), []).append(w)
    rows = None
    for enc in ("utf-8-sig", "cp949"):
        try:
            rows = list(csv.DictReader(open(sys.argv[2], encoding=enc)))
            break
        except UnicodeDecodeError:
            continue
    cams = [{"lat": float(x["위도"]), "lng": float(x["경도"]), "road": x["도로노선명"], "text": x["설치장소"],
             "sigungu": x["시군구명"], "sido": x["시도명"]} for x in rows if x["위도"] and x["경도"]]
    got, _ = camera_headings(sys.argv[1], cams)
    ok = bad = miss = 0
    for c, h in zip(cams, got):
        ws = ref.get((round(c["lat"], 4), round(c["lng"], 4)))
        if not ws or all(w is None for w in ws):
            continue
        w = next(w for w in ws if w is not None)
        if h is None:
            miss += 1
        elif angle_diff(h, w) <= 45:
            ok += 1
        else:
            bad += 1
            print("  틀림", c["road"], c["text"][:50], "정답", w, "추정", h)
    n = ok + bad + miss
    print(f"[천안 확인] 카카오로 방향을 정한 {n}곳: 맞음 {ok} · 틀림 {bad} · 못 정함 {miss} "
          f"(정한 것 중 {ok / max(1, ok + bad):.0%} 맞음, {(ok + bad) / max(1, n):.0%} 정함)")
    print(f"[전국] {sum(1 for h in got if h is not None):,} / {len(got):,}곳 방향을 정했어요")


if __name__ == "__main__":
    main()
