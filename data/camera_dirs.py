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
import gzip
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
# 흔한 이름일수록 카메라 가까이 있는 것만 그 지명으로 봐요 (같은 이름 수 → 최대 거리)
#   하나뿐 8km · 30곳까지 3km · 100곳까지 2km · 그보다 흔하면(편의점 · 경로당 …) 1km
NAME_LIMITS = ((3, NAMED_MAX_M), (30, 3000.0), (100, 2000.0), (10 ** 9, 1000.0))
# 역 · IC · 시청 · 교차로 같은 큰 지명이 아니면(아파트 · 빌딩 · 가게 · 성당 …) 하나뿐이어도 3km 안만 — 동네 지명이에요
BIG_PLACE = re.compile(r"(역|IC|JC|TG|톨게이트|나들목|분기점|터미널|시청|군청|구청|도청|청사|대학교|대학|공항|항|휴게소|대교|터널|"
                       r"사거리|삼거리|오거리|교차로|로터리|광장|공원|산업단지|IC입구)$")
LOCAL_MAX_M = 3000.0
NEAR_PLACE_M = 300.0  # 지명이 이보다 가까우면 길 방향과 45° 안으로 맞을 때만 (바로 옆 건물은 방향을 잘 못 알려 줘요)
NEAR_SIDEWAYS_DEG = 45.0
SIDEWAYS_DEG = 75.0
AGREE_DEG = 60.0
OFFICE = re.compile(r"^(.*?)(시청|군청|구청)(앞|입구|방향|방면)?$")
OFFICE_MIN_M = 1500.0  # 시청 · 구청이 이보다 가까우면(그 동네 안) 방향을 못 정해요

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

def place_variants(name, guess=False):
    """설치장소 글의 지명 → 찾아볼 이름들 (먼저 나온 것부터). guess=True: '사거리' · '교차로' 를 붙여 본 이름"""
    n = clean(name)
    n = re.sub(r"\(.*?\)|\[.*?\]|【.*?】|<.*?>", "", n)
    n = re.sub(r"(방향|방면|쪽|행)$", "", n)
    n = re.sub(r"(앞|부근|인근|입구앞|건너편|맞은편)$", "", n)
    n = n.replace("4거리", "사거리").replace("3거리", "삼거리").replace("5거리", "오거리")
    n = n.replace("@", "아파트")  # '푸르지오@' = 푸르지오아파트
    n = re.sub(r"([가-힣])4$", r"\1사거리", n)  # '도림4' = 도림사거리 (줄여 쓴 것)
    n = re.sub(r"([가-힣])3$", r"\1삼거리", n)
    n = re.sub(r"([가-힣])5$", r"\1오거리", n)
    out = [n]
    for a, b in (("초교", "초등학교"), ("초등학교", "초교"), ("중학교", "중"), ("고교", "고등학교"), ("고등학교", "고"),
                 ("초", "초등학교"), ("중", "중학교"), ("고", "고등학교"),
                 ("사거리", "교차로"), ("교차로", "사거리"), ("삼거리", "교차로"), ("TG", "톨게이트"), ("톨게이트", "TG"),
                 ("나들목", "IC"), ("IC", "나들목")):
        if n.endswith(a):
            out.append(n[: -len(a)] + b)
    out = [v for i, v in enumerate(out) if v and v not in out[:i]]
    if guess:
        return [n + "사거리", n + "교차로", n + "삼거리"] if not re.search(r"(사거리|삼거리|오거리|교차로|IC|JC)$", n) else []
    return out


class Places:
    """지명 → 자리. 표준노드링크 노드 이름 + (있으면) 오픈스트리트맵 장소 이름(build_osm_places.py, ODbL)"""

    def __init__(self, nodelink, tf_to_xy=None, regions=None, osm=None):
        r, _ = _reader(nodelink, "MOCT_NODE")
        fields = [f[0].upper() for f in r.fields[1:]]
        iN = fields.index("NODE_NAME")
        self.named = defaultdict(list)
        self.area = defaultdict(list)
        self.addr = {}  # '신광면토성리705-1' · '수청동639' 같은 지번 이름 → 자리 (좌표 보정용)
        for shape, rec in zip(r.iterShapes(), r.iterRecords()):
            if not shape.points:
                continue
            x, y = shape.points[0]
            raw = str(rec[iN] or "").strip()
            if not raw or raw == "최소노드배치점":
                continue
            if re.search(r"\d", raw) and AREA_TOKEN.search(raw) and re.search(r"\d+(-\d+)?$", raw):
                # '신광면 토성리 705-1' · '수청동639' → 동 · 리 · 읍 · 면 이름으로
                for tok in AREA_TOKEN.findall(raw):
                    self.area[tok].append((x, y))
                self.addr.setdefault(clean(raw), (x, y))
                continue
            key = clean(raw)
            self.named[key].append((x, y))
            base = re.sub(r"\(.*?\)", "", key)
            if base != key:
                self.named[base].append((x, y))
        self.regions = regions or {}  # 이름 → (x, y)
        self.tf = tf_to_xy
        self._clusters = {}
        self.n_osm = 0
        if osm:
            self.add_osm(osm)

    def add_osm(self, path):
        names, lons, lats = [], [], []
        with gzip.open(path, "rt", encoding="utf-8") as f:
            for line in f:
                parts = line.rstrip("\n").split("\t")
                if len(parts) != 3:
                    continue
                try:
                    lons.append(float(parts[1]))
                    lats.append(float(parts[2]))
                except ValueError:
                    continue
                names.append(parts[0])
        xs, ys = self.tf.transform(lons, lats)
        for n, x, y in zip(names, xs, ys):
            k = clean(n)
            self.named[k].append((x, y))
            base = re.sub(r"\(.*?\)", "", k)
            if base != k:
                self.named[base].append((x, y))
        self.n_osm = len(names)

    def clusters(self, v):
        """같은 이름 점들을 한 장소(700m 안)씩 묶은 가운데 자리들 — 역 · 학교는 OSM 에 점이 여러 개라서"""
        c = self._clusters.get(v)
        if c is None:
            pts = self.named.get(v, ())
            if len(pts) > 300:
                c = [(p[0], p[1], 1) for p in pts]  # 아주 흔한 이름은 묶지 않아요 (어차피 1km 안만 봐요)
            else:
                groups = []
                for p in pts:
                    for g in groups:
                        if math.hypot(g[0] / g[2] - p[0], g[1] / g[2] - p[1]) <= 700:
                            g[0] += p[0]
                            g[1] += p[1]
                            g[2] += 1
                            break
                    else:
                        groups.append([p[0], p[1], 1])
                c = [(g[0] / g[2], g[1] / g[2], g[2]) for g in groups]
            self._clusters[v] = c
        return c

    def _nearest_place(self, v, x, y):
        """이름 v 의 카메라 가까운 장소 → 자리 · None(멀어요) · 'ambiguous'(같은 이름이 비슷한 거리에 다른 쪽으로 또)"""
        cl = self.clusters(v)
        near = sorted(cl, key=lambda p: (p[0] - x) ** 2 + (p[1] - y) ** 2)[:2]
        d1 = math.hypot(near[0][0] - x, near[0][1] - y)
        limit = next(m for n, m in NAME_LIMITS if len(cl) <= n)
        if not BIG_PLACE.search(v):
            limit = min(limit, LOCAL_MAX_M)
        if d1 > limit:
            return None
        if len(near) > 1:
            d2 = math.hypot(near[1][0] - x, near[1][1] - y)
            if d2 < d1 * 1.5 + 300 and angle_diff(bearing_xy(x, y, *near[0][:2]), bearing_xy(x, y, *near[1][:2])) > 60:
                return "ambiguous"
        return near[0][:2]

    def find(self, name, x, y, road_points):
        """카메라(x, y) 근처의 지명 자리 (x, y) 또는 None"""
        # '(가남읍 → 이천)' · '(목포→서울)' 처럼 시 · 군 이름이면 그 시 · 군 자리 먼저 (같은 이름 작은 마을과 헷갈리지 않게)
        vs = place_variants(name)
        if not vs:
            return None
        n0 = vs[0]
        for v in (n0, re.sub(r"(시|군)$", "", n0)):
            p = self.regions.get(v)
            if p and len(v) >= 2 and math.hypot(p[0] - x, p[1] - y) >= REGION_MIN_M:
                return p
        # 이름 그대로(· 초교 ↔ 초등학교 같은 줄임말) 먼저, 하나도 없을 때만 '사거리' · '교차로' 를 붙여 봐요
        base = [v for v in place_variants(name) if v in self.named]
        for v in base or [v for v in place_variants(name, guess=True) if v in self.named]:
            hit = self._nearest_place(v, x, y)
            if hit == "ambiguous":
                return None
            if hit:
                return hit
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

class NodeLink:
    """카메라 근처(200m)의 표준노드링크 링크 · 노드 — 방향 계산과 좌표 보정이 같이 써요 (한 번만 읽어요)"""

    REACH = 4  # 칸(50m) — 200m 안까지 찾을 수 있게

    def __init__(self, path, cams, log=print, osm_places=None):
        from pyproj import CRS, Transformer

        self.path = path
        self.osm_places = osm_places
        r, prj = _reader(path, "MOCT_LINK")
        crs = CRS.from_wkt(prj.decode("utf-8", "replace")) if prj else CRS.from_epsg(5186)
        self.tf = Transformer.from_crs("EPSG:4326", crs, always_xy=True)
        self.back = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
        xs, ys = self.tf.transform([c["lng"] for c in cams], [c["lat"] for c in cams])
        self.pts = list(zip(xs, ys))
        coarse, fine = set(), set()
        R = self.REACH
        for x, y in self.pts:
            cx, cy = int(x // COARSE), int(y // COARSE)
            fx, fy = int(x // CELL), int(y // CELL)
            for i in (-1, 0, 1):
                for j in (-1, 0, 1):
                    coarse.add((cx + i, cy + j))
            for i in range(-R, R + 1):
                for j in range(-R, R + 1):
                    fine.add((fx + i, fy + j))
        self.grid = defaultdict(list)
        self.links = {}
        for li, shape in enumerate(r.iterShapes()):
            bb = getattr(shape, "bbox", None)
            if not bb or len(shape.points) < 2:
                continue
            cells = [(i, j) for i in range(int(bb[0] // COARSE), int(bb[2] // COARSE) + 1)
                     for j in range(int(bb[1] // COARSE), int(bb[3] // COARSE) + 1)]
            if not any(c in coarse for c in cells):
                continue
            p = shape.points
            self.links[li] = p
            for k in range(len(p) - 1):
                x0, y0 = p[k]
                x1, y1 = p[k + 1]
                L = math.hypot(x1 - x0, y1 - y0)
                if L < 0.01:
                    continue
                n = max(1, int(math.ceil(L / (CELL / 2))))
                for c in {(int((x0 + (x1 - x0) * t / n) // CELL), int((y0 + (y1 - y0) * t / n) // CELL)) for t in range(n + 1)}:
                    if c in fine:
                        self.grid[c].append((li, x0, y0, x1, y1))
        log(f"  카메라 근처 링크 {len(self.links):,}개")
        self.name, self.fnode, self.tnode = {}, {}, {}
        fields = [f[0].upper() for f in r.fields[1:]]
        want = [f for f in ("ROAD_NAME", "F_NODE", "T_NODE") if f in fields]
        for li, rec in enumerate(r.iterRecords(fields=want)):
            if li in self.links:
                d = rec.as_dict()
                self.name[li] = clean(str(d.get("ROAD_NAME") or ""))
                self.fnode[li] = str(d.get("F_NODE") or "")
                self.tnode[li] = str(d.get("T_NODE") or "")
        self.by_name = defaultdict(list)
        self.node_xy, self.nbrs, self.links_in = {}, defaultdict(set), defaultdict(list)
        for li, p in self.links.items():
            if self.name.get(li):
                self.by_name[self.name[li]].append(li)
            f, t = self.fnode.get(li), self.tnode.get(li)
            if f and t:
                self.node_xy.setdefault(f, p[0])
                self.node_xy.setdefault(t, p[-1])
                self.nbrs[f].add(t)
                self.nbrs[t].add(f)
                self.links_in[t].append(li)
        self._places = None

    def places(self):
        if self._places is None:
            self._places = Places(self.path, self.tf, osm=self.osm_places)
        return self._places

    def segs(self, x, y, reach=2):
        fx, fy = int(x // CELL), int(y // CELL)
        for i in range(-reach, reach + 1):
            for j in range(-reach, reach + 1):
                yield from self.grid.get((fx + i, fy + j), ())

    def nearest(self, x, y, maxd, road=None):
        """가장 가까운 링크 → (거리, 링크, 점 x, 점 y, 방향) 또는 None. road 를 주면 그 이름 길만"""
        best = None
        reach = min(self.REACH, int(math.ceil(maxd / CELL)))
        for li, x0, y0, x1, y1 in self.segs(x, y, reach):
            if road and self.name.get(li) != road:
                continue
            dx, dy = x1 - x0, y1 - y0
            t = max(0.0, min(1.0, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy)))
            px, py = x0 + dx * t, y0 + dy * t
            d = math.hypot(x - px, y - py)
            if d <= maxd and (best is None or d < best[0]):
                best = (d, li, px, py, math.degrees(math.atan2(dx, dy)) % 360)
        return best

    def road_points(self, name, x, y, maxd):
        out = []
        for li in self.by_name.get(clean(name), ()):
            for px, py in self.links[li]:
                if math.hypot(px - x, py - y) <= maxd:
                    out.append((px, py))
        return out

    def link_heading(self, x, y, road):
        """카메라 자리 길의 방향 (0~360, 반대 방향도 같은 길) 또는 None"""
        road = clean(road)
        b = (self.nearest(x, y, SNAP_NAMED_M, road) if road else None) or self.nearest(x, y, SNAP_ANY_M)
        return b[4] if b else None


def camera_headings(nl, cams, log=print):
    """cams: [{'lat','lng','road','text','sigungu','sido', 'se'('S'/'E'/None), 'seclen'(km)}, ...]
    → ([방향(정수 도) 또는 None, ...], [(시점 번호, 종점 번호), ...] 구간단속 짝)"""
    pts = nl.pts
    link_heading = nl.link_heading
    road_points = nl.road_points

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

    log("  지명 읽는 중 (표준노드링크 노드 이름" + (" + 오픈스트리트맵 장소" if nl.osm_places else "") + ")…")
    places = nl.places()
    places.regions = regions
    if places.n_osm:
        log(f"  오픈스트리트맵 지명 {places.n_osm:,}줄")

    # 시청 · 군청 · 구청 자리: 같은 시 · 도 안의 그 시 · 군 · 구 카메라 평균 자리 (청사는 대개 가운데라서)
    #   '구청' · '중구청' 처럼 흔한 이름이 다른 도시와 섞이지 않게 시 · 도 이름과 같이 찾아요
    local = defaultdict(lambda: [0.0, 0.0, 0])
    for (x, y), c in zip(pts, cams):
        sd = clean(c.get("sido") or "")
        for t in (c.get("sigungu") or "").split():
            t = clean(t)
            for n in {t, re.sub(r"(시|군|구)$", "", t)}:
                if len(n) >= 1:
                    a = local[(sd, n)]
                    a[0] += x
                    a[1] += y
                    a[2] += 1
    local = {k: (a[0] / a[2], a[1] / a[2]) for k, a in local.items() if a[2] >= 3}

    def office_place(name, c, x, y):
        m = OFFICE.match(clean(name or ""))
        if not m:
            return None
        sd = clean(c.get("sido") or "")
        base, kind = m.group(1), m.group(2)
        if not base:  # '시청' · '구청' 만 쓴 곳 → 카메라가 있는 시 · 군 · 구
            toks = [clean(t) for t in (c.get("sigungu") or "").split()]
            want = {"시청": "시", "군청": "군", "구청": "구"}.get(kind)
            base = next((t for t in toks if want and t.endswith(want)), toks[0] if toks else "")
        for v in (base, re.sub(r"(시|군|구)$", "", base)):
            p = local.get((sd, v))
            if p and math.hypot(p[0] - x, p[1] - y) >= OFFICE_MIN_M:
                return p
        return None

    out = []
    stats = defaultdict(int)
    reasons = defaultdict(int)  # '지명 못 찾음' 이유 (한 카메라에 둘 다 있을 수 있어요)
    no_name = []  # 지명이 없는 설치장소 글 예시 (글 읽기 보강용, 골고루 뽑아요)
    unfound = defaultdict(int)  # 자리를 못 찾은 지명 → 횟수 (지명 찾기 보강할 때 보려고 기록에 남겨요)
    for (x, y), c in zip(pts, cams):
        ab = parse_text(c.get("text"))
        if ab == "both":
            stats["양방향 글"] += 1
            out.append(None)
            continue
        a, b = ab
        if not a and not b:
            stats["지명 없음"] += 1
            if len(no_name) < 60 and c.get("text") and len(no_name) * 150 <= stats["지명 없음"]:
                no_name.append(clean(c.get("text"))[:40])
            out.append(None)
            continue
        road_h = link_heading(x, y, c.get("road"))
        hs = []
        why = []
        for name, toward in ((b, True), (a, False)):
            if not name:
                continue
            # 이름 그대로 찾고, 못 찾은 시청 · 군청 · 구청만 그 시 · 군 · 구 가운데로
            p = places.find(name, x, y, road_points) or office_place(name, c, x, y)
            dp = math.hypot(p[0] - x, p[1] - y) if p else 0
            if not p:
                why.append("자리 못 찾음")
                unfound[clean(name)] += 1
                continue
            if dp < MIN_PLACE_M:
                why.append("너무 가까움")
                continue
            t = bearing_xy(x, y, p[0], p[1]) if toward else bearing_xy(p[0], p[1], x, y)
            if road_h is None:
                if dp >= NEAR_PLACE_M:
                    hs.append(t)
                continue
            h = min((road_h, (road_h + 180) % 360), key=lambda v: angle_diff(v, t))
            if angle_diff(h, t) <= (SIDEWAYS_DEG if dp >= NEAR_PLACE_M else NEAR_SIDEWAYS_DEG):
                hs.append(h)
            else:
                why.append("길과 옆으로 어긋남")
        if not hs:
            stats["지명 못 찾음"] += 1
            for w in set(why):
                reasons[w] += 1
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
            # 글의 목적지가 다르면 다른 방향 구간 ('(구리→포천)' 시점과 '(구리→용인)' 종점은 짝이 아니에요)
            tS, tE = parse_text(cams[si].get("text")), parse_text(cams[ei].get("text"))
            if isinstance(tS, tuple) and isinstance(tE, tuple) and tS[1] and tE[1] and clean(tS[1]) != clean(tE[1]):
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
    if reasons:
        log("  지명 못 찾음 이유: " + " · ".join(f"{k} {v:,}" for k, v in sorted(reasons.items(), key=lambda kv: -kv[1])))
    if unfound:
        top = sorted(unfound.items(), key=lambda kv: -kv[1])[:80]
        log(f"  자리 못 찾은 지명 {len(unfound):,}가지, 많은 순: " + ", ".join(f"{k}({v})" for k, v in top))
    if no_name:
        log("  지명 없는 글 예시: " + " | ".join(no_name))
    return out, pairs


# ---------- 좌표 보정 ----------
STOP_BACK_M = 12.0  # 교차로 가운데(노드)에서 정지선까지 대략


def _walk_back(points, dist_m):
    """선 끝에서 dist_m 만큼 거슬러 올라간 점"""
    left = dist_m
    for k in range(len(points) - 1, 0, -1):
        (x0, y0), (x1, y1) = points[k - 1], points[k]
        L = math.hypot(x1 - x0, y1 - y0)
        if L >= left:
            t = left / L
            return (x1 + (x0 - x1) * t, y1 + (y0 - y1) * t)
        left -= L
    return points[0]


def fix_positions(nl, cams, dirs, log=print):
    """카메라 좌표 보정 → [(위도, 경도) 또는 None(그대로), ...]
      1) 신호 카메라: 가까운 교차로(3갈래 이상 노드, 35m 안 · 어린이보호구역 30km/h 는 20m 안)로
         찍는 방향을 알면 그 방향으로 들어오는 길의 정지선 자리(교차로 12m 앞), 모르면 교차로 가운데
      2) 길에서 15m 넘게 떨어진 카메라: 같은 이름 길(200m 안)의 가장 가까운 자리로
      3) 같은 이름 길도 없고 아무 길도 25m 안에 없으면: 지번 주소를 표준노드링크의 지번 이름 노드에서 찾아 그 자리로 (3km 안)"""
    places = nl.places()
    out = []
    stats = defaultdict(int)
    moved = defaultdict(list)
    for i, c in enumerate(cams):
        x, y = nl.pts[i]
        road = clean(c.get("road"))
        named = nl.nearest(x, y, 200, road) if road else None
        new = None
        if c.get("code") == 2:
            maxd = 20 if (c.get("limit") or 99) <= 30 else 35
            rd = road if named else ""
            best = None
            for li, *_ in nl.segs(x, y, 1):
                if rd and nl.name.get(li) != rd:
                    continue
                for n in (nl.fnode.get(li), nl.tnode.get(li)):
                    if n and len(nl.nbrs[n]) >= 3:
                        nx, ny = nl.node_xy[n]
                        d = math.hypot(nx - x, ny - y)
                        if d <= maxd and (best is None or d < best[0]):
                            best = (d, n)
            if best:
                n = best[1]
                h = dirs[i]
                if h is None:
                    new = nl.node_xy[n]
                    stats["신호 → 교차로 가운데"] += 1
                else:
                    inc = None
                    for li in nl.links_in[n]:
                        if rd and nl.name.get(li) != rd:
                            continue
                        q = nl.links[li]
                        eb = bearing_xy(*q[-2], *q[-1])
                        ad = angle_diff(eb, h)
                        if ad <= 45 and (inc is None or ad < inc[0]):
                            inc = (ad, li)
                    if inc:
                        new = _walk_back(nl.links[inc[1]], STOP_BACK_M)
                        stats["신호 → 정지선"] += 1
                if new:
                    moved["신호"].append(math.hypot(new[0] - x, new[1] - y))
        if new is None and named and named[0] > 15:
            new = (named[2], named[3])
            stats["길 위로 (같은 이름 길)"] += 1
            moved["길 위로"].append(named[0])
        if new is None and not named and not nl.nearest(x, y, 25):
            toks = (c.get("jibun") or "").split()
            for k in (3, 2):
                p = places.addr.get(clean(" ".join(toks[-k:]))) if len(toks) >= k else None
                if p and math.hypot(p[0] - x, p[1] - y) <= 3000:
                    new = p
                    stats["지번 주소로"] += 1
                    moved["지번 주소로"].append(math.hypot(p[0] - x, p[1] - y))
                    break
            if new is None:
                stats["길에서 멀어 그대로"] += 1
        if new is None:
            out.append(None)
            continue
        lng, lat = nl.back.transform(new[0], new[1])
        out.append((lat, lng))
    log("  [좌표] " + " · ".join(f"{k} {v:,}" for k, v in stats.items()))
    for k, v in moved.items():
        v = sorted(v)
        log(f"    {k}: {len(v):,}곳, 옮긴 거리 중간값 {v[len(v) // 2]:.0f}m · 90% {v[int(len(v) * 0.9)]:.0f}m")
    return out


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
    got, _ = camera_headings(NodeLink(sys.argv[1], cams), cams)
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
