"""
국토지리정보원 수치표고모델(DEM)로 서버용 '천안 고도 격자'를 만들어요.

서버는 길찾기 때 경로 위 높이를 이 격자에서 바로 읽어서 내리막 · 오르막을 찾아요.
(격자가 없거나 범위 밖이면 Open-Meteo 고도 API 90m 를 써요 — server/src/services/elevation.js)
DEM 은 땅 높이라서 건물 · 나무 영향이 없고, 90m 보다 촘촘해서 짧은 경사도 잡혀요.

데이터: 국토정보플랫폼(map.ngii.go.kr) → 국토정보맵 → 공간정보 다운로드 → 수치표고모델(DEM)
        천안시 범위를 골라 내려받아 raw/dem/ 폴더에 풀어 두세요 (.img · .tif · .asc 또는 x y z 글자 파일 .txt · .xyz)

사용법 (data 폴더에서, 가상환경 켠 상태):
    python build_dem_grid.py raw/dem --dry-run                  # 파일만 읽어 보고 범위 · 좌표계 확인
    python build_dem_grid.py raw/dem                            # 25m 격자로 만들기 → ../server/src/data/dem/
    python build_dem_grid.py raw/dem --res 20 --check 127.1464,36.8101   # 20m 격자 + 천안역 높이 확인

만든 파일 두 개(cheonan.json · cheonan.bin.gz)를 GitHub에 올리면 Render 서버도 이 격자를 써요.
(25m 격자 기준 3~5MB 정도)
"""
import argparse
import gzip
import json
import math
import sys
from datetime import date
from pathlib import Path

import numpy as np

# 천안시 대략 범위 (경도 최소, 위도 최소, 경도 최대, 위도 최대) — load_cameras.py 와 같아요
BBOX = (126.95, 36.65, 127.40, 37.00)
NODATA = -32768
SCALE = 0.1  # 격자에는 0.1m 단위 정수로 저장 (예: 123.4m → 1234)
RASTER_EXT = {".img", ".tif", ".tiff", ".asc", ".dem", ".bil", ".hgt", ".vrt"}
XYZ_EXT = {".txt", ".xyz", ".csv", ".dat"}
OUT_DIR = Path(__file__).resolve().parent.parent / "server" / "src" / "data" / "dem"


def list_inputs(paths):
    files = []
    for p in map(Path, paths):
        if p.is_dir():
            files += [f for f in sorted(p.rglob("*")) if f.suffix.lower() in RASTER_EXT | XYZ_EXT]
        elif p.exists():
            files.append(p)
        else:
            sys.exit(f"[오류] 파일이나 폴더가 없어요: {p}")
    if not files:
        sys.exit("[오류] DEM 파일을 못 찾았어요. (.img .tif .asc 또는 x y z 글자 파일 .txt .xyz)")
    return files


def target_grid(bbox, res_m):
    west, south, east, north = bbox
    lat_mid = (south + north) / 2
    dlat = res_m / 111320
    dlon = res_m / (111320 * math.cos(math.radians(lat_mid)))
    cols = int(round((east - west) / dlon)) + 1
    rows = int(round((north - south) / dlat)) + 1
    # 격자 점이 west..east, north..south 양 끝에 딱 오게 간격을 다시 맞춰요 (서버 계산과 같은 방식)
    dlon = (east - west) / (cols - 1)
    dlat = (north - south) / (rows - 1)
    return {"west": west, "south": south, "east": east, "north": north, "cols": cols, "rows": rows, "dlon": dlon, "dlat": dlat}


def add_raster(path, grid, total, count, default_crs):
    import rasterio
    from rasterio.crs import CRS
    from rasterio.transform import from_origin
    from rasterio.warp import Resampling, reproject

    with rasterio.open(path) as src:
        src_crs = src.crs or CRS.from_string(default_crs)
        band = src.read(1, masked=True).astype("float32")
        data = band.filled(np.nan)
        dst = np.full((grid["rows"], grid["cols"]), np.nan, dtype="float32")
        # 격자 점이 칸 가운데 오도록 반 칸 밀어서
        transform = from_origin(grid["west"] - grid["dlon"] / 2, grid["north"] + grid["dlat"] / 2, grid["dlon"], grid["dlat"])
        reproject(
            source=data,
            destination=dst,
            src_transform=src.transform,
            src_crs=src_crs,
            src_nodata=np.nan,
            dst_transform=transform,
            dst_crs="EPSG:4326",
            dst_nodata=np.nan,
            resampling=Resampling.average,  # 5m → 25m 로 줄일 때 평균
        )
        ok = ~np.isnan(dst)
        total[ok] += dst[ok]
        count[ok] += 1
        return f"{src.width}×{src.height}칸, 좌표계 {src_crs.to_string() if src_crs else '?'}{'' if src.crs else ' (파일에 없어서 --crs 사용)'}"


def add_xyz(path, grid, total, count, crs):
    import pandas as pd
    from rasterio.warp import transform

    n = 0
    for chunk in pd.read_csv(path, sep=r"[\s,]+", engine="python", header=None, comment="#", chunksize=500_000):
        chunk = chunk.apply(pd.to_numeric, errors="coerce").dropna()
        if chunk.shape[1] < 3 or chunk.empty:
            continue
        x, y, z = chunk.iloc[:, 0].to_numpy(), chunk.iloc[:, 1].to_numpy(), chunk.iloc[:, 2].to_numpy()
        lon, lat = (x, y) if crs.upper() in ("EPSG:4326", "WGS84") else transform(crs, "EPSG:4326", x, y)
        lon, lat = np.asarray(lon), np.asarray(lat)
        c = np.rint((lon - grid["west"]) / grid["dlon"]).astype(int)
        r = np.rint((grid["north"] - lat) / grid["dlat"]).astype(int)
        ok = (c >= 0) & (c < grid["cols"]) & (r >= 0) & (r < grid["rows"]) & (z > -100) & (z < 3000)
        np.add.at(total, (r[ok], c[ok]), z[ok])
        np.add.at(count, (r[ok], c[ok]), 1)
        n += int(ok.sum())
    return f"x y z {n:,}점 (좌표계 {crs})"


def sample(grid, values, lon, lat):
    fx = (lon - grid["west"]) / grid["dlon"]
    fy = (grid["north"] - lat) / grid["dlat"]
    c0, r0 = int(fx), int(fy)
    if not (0 <= c0 < grid["cols"] - 1 and 0 <= r0 < grid["rows"] - 1):
        return None
    tx, ty = fx - c0, fy - r0
    v = values[r0:r0 + 2, c0:c0 + 2]
    if np.isnan(v).any():
        return None
    return float((v[0, 0] * (1 - tx) + v[0, 1] * tx) * (1 - ty) + (v[1, 0] * (1 - tx) + v[1, 1] * tx) * ty)


def main():
    parser = argparse.ArgumentParser(description="국토지리정보원 DEM → 서버용 천안 고도 격자")
    parser.add_argument("inputs", nargs="+", help="DEM 파일 또는 폴더 (예: raw/dem)")
    parser.add_argument("--res", type=float, default=25, help="격자 간격 m (기본 25)")
    parser.add_argument("--bbox", help="범위 '경도최소,위도최소,경도최대,위도최대' (기본 천안)")
    parser.add_argument("--crs", default="EPSG:5186", help="파일에 좌표계 정보가 없을 때 쓸 좌표계 (기본 EPSG:5186 중부원점)")
    parser.add_argument("--name", default="cheonan", help="만들 파일 이름 (기본 cheonan)")
    parser.add_argument("--out", default=str(OUT_DIR), help="저장 폴더 (기본 server/src/data/dem)")
    parser.add_argument("--check", action="append", default=[], help="높이를 찍어 볼 곳 '경도,위도' (여러 번 가능)")
    parser.add_argument("--dry-run", action="store_true", help="파일만 읽어 보고 저장하지 않기")
    args = parser.parse_args()

    bbox = tuple(map(float, args.bbox.split(","))) if args.bbox else BBOX
    grid = target_grid(bbox, args.res)
    print(f"[격자] 범위 {bbox}, 간격 {args.res}m → {grid['cols']}×{grid['rows']} = {grid['cols'] * grid['rows']:,}칸")

    total = np.zeros((grid["rows"], grid["cols"]), dtype="float64")
    count = np.zeros((grid["rows"], grid["cols"]), dtype="int32")
    files = list_inputs(args.inputs)
    for f in files:
        try:
            how = add_xyz(f, grid, total, count, args.crs) if f.suffix.lower() in XYZ_EXT else add_raster(f, grid, total, count, args.crs)
            print(f"  읽음: {f.name} — {how}")
        except Exception as err:  # 한 파일이 이상해도 나머지는 계속
            print(f"  [건너뜀] {f.name} — {err}")

    with np.errstate(invalid="ignore", divide="ignore"):
        values = np.where(count > 0, total / np.maximum(count, 1), np.nan)
    filled = int((~np.isnan(values)).sum())
    cover = filled / values.size * 100
    print(f"[결과] 높이가 있는 칸 {filled:,}개 ({cover:.1f}%)", end="")
    if filled:
        print(f", 가장 낮은 곳 {np.nanmin(values):.1f}m · 가장 높은 곳 {np.nanmax(values):.1f}m")
    else:
        print()
        sys.exit("[오류] 범위 안에 높이가 하나도 없어요. 좌표계(--crs)나 범위(--bbox)를 확인해 주세요.")
    if cover < 50:
        print("[주의] 범위의 절반도 안 채워졌어요. 천안 전체 도엽을 받았는지 확인해 주세요. (빈 곳은 서버가 Open-Meteo 로 채워요)")
    for spot in args.check:
        lon, lat = map(float, spot.split(","))
        e = sample(grid, values, lon, lat)
        print(f"[확인] {lon},{lat} 높이 = {'없음' if e is None else f'{e:.1f}m'}")

    if args.dry_run:
        print("[미리보기] --dry-run 이라 저장하지 않았어요.")
        return

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    ints = np.where(np.isnan(values), NODATA, np.clip(np.rint(values / SCALE), -32767, 32767)).astype("<i2")
    bin_name = f"{args.name}.bin.gz"
    with gzip.open(out / bin_name, "wb", compresslevel=9) as fh:
        fh.write(ints.tobytes())
    head = {
        "name": args.name,
        "file": bin_name,
        "west": grid["west"], "south": grid["south"], "east": grid["east"], "north": grid["north"],
        "cols": grid["cols"], "rows": grid["rows"],
        "scale": SCALE, "nodata": NODATA,
        "resolutionM": args.res,
        "order": "북쪽 줄부터, 줄마다 서쪽→동쪽, int16 little-endian",
        "source": "국토지리정보원 수치표고모델(DEM)",
        "builtAt": date.today().isoformat(),
        "coverPct": round(cover, 1),
    }
    (out / f"{args.name}.json").write_text(json.dumps(head, ensure_ascii=False, indent=2), encoding="utf-8")
    size = (out / bin_name).stat().st_size / 1024 / 1024
    print(f"[저장] {out / (args.name + '.json')} + {bin_name} ({size:.1f}MB)")
    print("       서버를 다시 켜면 '[고도] cheonan 25m + 그 밖은 Open-Meteo(90m)' 처럼 나와요.")


if __name__ == "__main__":
    main()
