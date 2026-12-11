# 垃圾車清運點：GitHub Actions 每週一跑（.github/workflows/garbage.yml），把三個縣市的開放資料整理成精簡檔放 data/garbage/，
# 手機版直接從 Pages 抓（台南原始資料是 27.8 MB 的網頁，手機每次抓太重）。解析照電腦版 daily.py 的 parse_*_garbage。
# 只用標準函式庫。用法：python tools/garbage.py
import csv
import html
import io
import json
import os
import re
import ssl
import sys
import time
import urllib.request

SRC = {
    "tainan": "https://data.tainan.gov.tw/Resource/84df8cd6-8741-41ed-919c-5105a28ecd6d?handler=GoJson",
    "taipei": "https://data.taipei/api/dataset/6bb3304b-4f46-4bb0-8cd1-60c66dcd1cae/resource/a6e90031-7ec4-4089-afb5-361a4efe7202/download",
    "ntpc": "https://data.ntpc.gov.tw/api/datasets/edc3ad26-8ae7-4916-a00b-bc6048d19bf8/csv/file",
}
WD = "一二三四五六日"
TAIPEI_DAYS = "01345"   # 台北市：週日、週三不收
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "garbage")
# 台南的憑證缺 Subject Key Identifier，Python 3.13 起預設的嚴格檢查會擋，拿掉嚴格那一項（其他照常檢查）
CTX = ssl.create_default_context()
CTX.verify_flags &= ~getattr(ssl, "VERIFY_X509_STRICT", 0)
FIELDS = ["area", "village", "route", "order", "name", "time", "lat", "lon", "g", "r", "f", "memo"]


def get(url):
    for i in range(3):
        try:
            r = urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "lifeapp/1.0 (personal use)"}), timeout=180, context=CTX)
            return r.read()
        except Exception as e:  # noqa: BLE001
            print(f"{url[:60]} 第 {i + 1} 次失敗：{e}", flush=True)
            time.sleep(20)
    raise RuntimeError("抓不到 " + url)


def days(text):
    return "".join(str(WD.index(c)) for c in WD if c in str(text or ""))


def hm(t):
    t = re.sub(r"\D", "", str(t or ""))
    return f"{int(t[:-2]):02d}:{t[-2:]}" if len(t) in (3, 4) else ""


def row(area, village, route, order, name, t, lat, lon, g, r, f, memo):
    return [area, village, route, order, name, t, round(lat, 6), round(lon, 6), g, r, f, memo]


def tainan(page):
    m = re.search(r'<pre v-show="sourceType === type\.json">(.*?)</pre>', page, re.S)
    if not m:
        raise RuntimeError("台南垃圾車資料格式變了")
    out = []
    for x in json.loads(html.unescape(m.group(1))):
        try:
            lat, lon = float(x["LATITUDE"]), float(x["LONGITUDE"])
        except (TypeError, ValueError, KeyError):
            continue
        out.append(row(x.get("AREA", ""), x.get("VILLAGE", ""), str(x.get("ROUTEID", "")), x.get("ROUTEORDER") or 0, x.get("POINTNAME", ""),
                       hm(x.get("TIME")), lat, lon, days(x.get("WORKDAY") or x.get("WORDDAY")), days(x.get("RECYCLEDAY")), None, ""))
    return out


def taipei(text):
    out = []
    for x in csv.DictReader(io.StringIO(text)):
        try:
            lat, lon = float(x["緯度"]), float(x["經度"])
        except (TypeError, ValueError, KeyError):
            continue
        out.append(row(x.get("行政區", ""), x.get("里別", ""), f"{x.get('路線', '')} {x.get('車次', '')}".strip(), 0, x.get("地點", ""),
                       hm(x.get("抵達時間")), lat, lon, TAIPEI_DAYS, TAIPEI_DAYS, TAIPEI_DAYS,
                       f"停留到 {hm(x.get('離開時間'))}" if x.get("離開時間") else ""))
    return out


def ntpc(text):
    en = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
    out = []
    for x in csv.DictReader(io.StringIO(text)):
        try:
            lat, lon = float(x["latitude"]), float(x["longitude"])
        except (TypeError, ValueError, KeyError):
            continue
        d = lambda k: "".join(str(i) for i, w in enumerate(en) if (x.get(f"{k}{w}") or "").upper() == "Y")  # noqa: E731
        out.append(row(x.get("city", ""), x.get("village", ""), x.get("linename", ""), int(x.get("rank") or 0), x.get("name", ""),
                       hm(x.get("time")), lat, lon, d("garbage"), d("recycling"), d("foodscraps"), x.get("memo", "")))
    return out


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    os.makedirs(OUT, exist_ok=True)
    bad = 0
    for k, url in SRC.items():
        try:
            raw = get(url)
            rows = tainan(raw.decode("utf-8", "replace")) if k == "tainan" else \
                (taipei if k == "taipei" else ntpc)(raw.decode("utf-8-sig", "replace"))
            if len(rows) < 100:
                raise RuntimeError(f"只有 {len(rows)} 筆，資料可能有問題，不覆蓋舊檔")
        except Exception as e:  # noqa: BLE001
            print(f"⚠️ {k}：{e}（留舊檔）", flush=True)
            bad += 1
            continue
        rows.sort(key=lambda r: (r[0], r[2], r[5], r[3]))
        p = os.path.join(OUT, k + ".json")
        body = {"v": 1, "fields": FIELDS, "rows": rows}
        try:
            old = json.load(open(p, encoding="utf-8"))
            if old.get("rows") == rows:
                print(f"{k}：{len(rows)} 筆，沒變", flush=True)
                continue
        except (OSError, ValueError):
            pass
        body["updated"] = time.strftime("%Y-%m-%d %H:%M", time.gmtime(time.time() + 8 * 3600))
        with open(p, "w", encoding="utf-8") as f:
            json.dump(body, f, ensure_ascii=False, separators=(",", ":"))
        print(f"{k}：{len(rows)} 筆，{os.path.getsize(p) // 1024} KB", flush=True)
    return 1 if bad == len(SRC) else 0


if __name__ == "__main__":
    sys.exit(main())
