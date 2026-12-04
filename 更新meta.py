# 生活助手手機版：從電腦版（8512）抓固定資料（城市、縣市座標、幣別、股票清單、轉盤預設…都是公開的清單，沒有個人資料）
# 寫成 src\meta.js（window.LIFE_META）。電腦版改了這些清單時再跑一次：py 更新meta.py
import json, os, urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
d = json.load(urllib.request.urlopen("http://localhost:8512/api/meta", timeout=30))["data"]
d.pop("has_tdx", None); d.pop("has_claude", None)   # 手機版自己判斷
with open(os.path.join(ROOT, "src", "meta.js"), "w", encoding="utf-8") as f:
    f.write("/* 自動產生（py 更新meta.py，來源：電腦版 /api/meta）：固定清單，不要手改 */\nwindow.LIFE_META = "
            + json.dumps(d, ensure_ascii=False, separators=(",", ":")) + ";\n")
print("好了：src/meta.js", len(d), "項")
