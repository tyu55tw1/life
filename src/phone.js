/* 🧰 生活助手手機版（Fold8 手機程式，2026-12-04 起）：畫面整份照電腦版（app.js、money.js、fun.js、ui.js、ui.css、app.css 從
   E:\程式相關\網頁版-plain\web 複製，只在標「手機版」的地方改），這支檔案把「呼叫電腦 /api/xxx」換成手機自己查。
   - 載入順序：ui.js → meta.js → phone.js → app.js：在 app.js 拿 UI.api 之前換掉。
   - 金鑰（TDX、Gemini、氣象署、環境部）只存這支手機 localStorage「lifephone.keys」，不進 repo、不搬到電腦。
   - 很多資料網站不給瀏覽器直接查（沒有 CORS）→ 安卓外殼 LifeBridge.http 代查；TDX 用 LifeBridge.tdx（同公車手機版）。
   - 快取（12/01 使用者：從一開始就做）：PHONE.cached(名稱, 秒數, 查詢函式)。固定資料存手機（localStorage「lifephone.cache」，
     有版本號、對不上自動重抓）；即時資料只放記憶體幾十秒；下拉重新整理、設定「全部重新抓」一定重問。
   - 還沒搬的功能：丟白話錯誤「手機版還在做這一項」，畫面照電腦版的錯誤框顯示。 */
"use strict";
(() => {
  const PV = "0.28";   // 手機版版本（改版要跟 sw.js 的 VER 一起加）
  const IS_BETA = /\/beta\//.test(location.pathname);
  const {store} = UI;
  const KK = "lifephone.keys", CK = "lifephone.cache", CACHE_VER = 1, CACHE_MAX = 1500000;

  class PhoneError extends Error {
    constructor(msg, busy) { super(msg); this.busy = busy || 0; }
  }
  const keys = () => Object.assign({tdxId: "", tdxSecret: "", gemini: "", cwa: "", moenv: ""}, store.get(KK, {}));
  const setKeys = k => store.set(KK, Object.assign(keys(), k));

  // ── 外殼代查：每次一個 id，外殼查完呼叫 window.onHttp／onTdx(id, 文字, 錯誤) ──
  let seq = 0;
  const wait = {};
  function call(start, ms) {
    const id = "q" + (++seq);
    return new Promise((res, rej) => {
      const t = setTimeout(() => { delete wait[id]; rej(new PhoneError("等太久了，網站沒有回應")); }, ms || 45000);
      wait[id] = {res: v => { clearTimeout(t); res(v); }, rej: e => { clearTimeout(t); rej(e); }};
      start(id);
    });
  }
  const back = (id, text, err) => { const w = wait[id]; if (!w) return; delete wait[id]; if (err) w.rej(new PhoneError(err, /查太頻繁/.test(err) ? 1 : 0)); else w.res(text); };
  window.onHttp = back;
  window.onTdx = back;
  const B = () => window.LifeBridge;

  // http(網址, {method, headers, body}) → {status, body（文字）}；有外殼用外殼查（不受 CORS 限制），沒有（電腦瀏覽器測試）就直接 fetch
  async function http(url, opt = {}) {
    const {method = "GET", headers = {}, body = ""} = opt;
    if (B() && B().http) {
      const t = await call(id => B().http(id, method, url, JSON.stringify(headers), body || ""), opt.timeout);
      return JSON.parse(t);
    }
    let r;
    try { r = await fetch(url, {method, headers, body: body || undefined}); }
    catch (e) { throw new PhoneError(B() ? "連不到網站（手機有沒有網路？）" : "這個網站要在生活助手 App 裡才查得到（瀏覽器會被擋）"); }
    if (headers["X-Want"] === "base64") {
      const u = new Uint8Array(await r.arrayBuffer());
      let s = "";
      for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
      return {status: r.status, body: btoa(s), b64: true};
    }
    return {status: r.status, body: await r.text()};
  }
  async function getJson(url, opt) {
    const r = await http(url, opt);
    if (r.status === 429) throw new PhoneError("資料網站說查太頻繁了，等一下再試", 1);
    if (r.status >= 400) throw new PhoneError(`資料網站暫時有問題（HTTP ${r.status}），等一下再試`);
    try { return JSON.parse(r.body); } catch (e) { throw new PhoneError("資料網站回的內容看不懂，等一下再試"); }
  }
  // TDX：路徑是 api/basic/ 後面那段（advanced/、maas/ 開頭接在 api/ 後面）
  async function tdx(path) {
    const k = keys();
    if (!k.tdxId || !k.tdxSecret) throw new PhoneError("要先到設定輸入 TDX 金鑰（停車、國道、加油站要用）");
    if (!B() || !B().tdx) throw new PhoneError("要在生活助手 App 裡才查得到（瀏覽器不能直接查 TDX）");
    const t = await call(id => B().tdx(id, path, k.tdxId, k.tdxSecret));
    try { return JSON.parse(t); } catch (e) { throw new PhoneError("TDX 回的內容看不懂，等一下再試"); }
  }

  // ── 快取 ──
  // 記憶體：{名稱: {at, v}}；persist＝true 的也存 localStorage（固定資料：清運點、國道路段、停車場清單…）
  const MEM = {};
  let DISK = store.get(CK, null);
  if (!DISK || DISK.ver !== CACHE_VER) DISK = {ver: CACHE_VER, d: {}};
  let forceUntil = 0;   // 下拉重新整理後 3 秒內的查詢都不用快取
  let diskT = null;
  function saveDisk() {
    clearTimeout(diskT);
    diskT = setTimeout(() => {
      let s = JSON.stringify(DISK);
      // 太大：從最舊的丟，丟到 1.5 MB 以下
      const ks = Object.keys(DISK.d).sort((a, b) => DISK.d[a].at - DISK.d[b].at);
      while (s.length > CACHE_MAX && ks.length) { delete DISK.d[ks.shift()]; s = JSON.stringify(DISK); }
      try { localStorage.setItem(CK, s); } catch (e) { DISK.d = {}; try { localStorage.removeItem(CK); } catch (e2) { /* 算了 */ } }
    }, 300);
  }
  const inflight = {};
  // ttl 秒；opt.persist 存手機；opt.force 一定重問；查失敗但有舊的 → 給舊的（標 stale），沒有才丟錯
  async function cached(name, ttl, fn, opt = {}) {
    const force = opt.force || Date.now() < forceUntil;
    const hit = MEM[name] || (opt.persist && DISK.d[name]);
    if (!force && hit && Date.now() - hit.at < ttl * 1000) return hit.v;
    if (inflight[name]) return inflight[name];
    const p = (async () => {
      try {
        const v = await fn();
        const e = {at: Date.now(), v};
        MEM[name] = e;
        if (opt.persist) { DISK.d[name] = e; saveDisk(); }
        return v;
      } catch (err) {
        if (hit && !opt.noStale) return Object.assign(Array.isArray(hit.v) ? hit.v : {...hit.v}, {stale: true});
        throw err;
      } finally { delete inflight[name]; }
    })();
    inflight[name] = p;
    return p;
  }
  function clearCache() {
    for (const k of Object.keys(MEM)) delete MEM[k];
    DISK = {ver: CACHE_VER, d: {}};
    try { localStorage.removeItem(CK); } catch (e) { /* 算了 */ }
  }
  // 下拉重新整理：包住 UI.ptr，拉的時候 3 秒內的查詢都重問
  const ptr0 = UI.ptr;
  UI.ptr = (el, fn) => ptr0(el, (...a) => { forceUntil = Date.now() + 3000; return fn(...a); });

  // ── 天氣（第 2 步，12/04）：跟電腦版一樣用 wttr.in（core.parse_weather／api.wx_hourly 照搬），氣象署之後再加 ──
  const toInt = (v, d = 0) => { const n = parseInt(parseFloat(v), 10); return isNaN(n) ? d : n; };
  const ZH_WX = {113: "晴朗", 116: "局部多雲", 119: "多雲", 122: "陰天", 143: "薄霧", 176: "局部有雨", 179: "局部有雪",
    182: "局部有凍雨", 185: "局部有凍毛毛雨", 200: "局部有雷雨", 227: "吹雪", 230: "暴風雪", 248: "有霧",
    260: "凍霧", 263: "零星毛毛雨", 266: "毛毛雨", 281: "凍毛毛雨", 284: "強凍毛毛雨", 293: "零星小雨",
    296: "小雨", 299: "時有中雨", 302: "中雨", 305: "時有大雨", 308: "大雨", 311: "小凍雨", 314: "凍雨",
    317: "小冰霰", 320: "冰霰", 323: "零星小雪", 326: "小雪", 329: "零星中雪", 332: "中雪", 335: "零星大雪",
    338: "大雪", 350: "冰珠", 353: "小陣雨", 356: "大陣雨", 359: "豪雨", 362: "小陣冰霰", 365: "陣冰霰",
    368: "小陣雪", 371: "陣雪", 374: "小陣冰珠", 377: "陣冰珠", 386: "局部雷陣雨", 389: "強雷陣雨",
    392: "局部雷陣雪", 395: "強雷陣雪"};
  const EN_ZH = [["thunder", "雷雨"], ["blizzard", "暴風雪"], ["snow", "下雪"], ["sleet", "冰霰"], ["freezing", "凍雨"],
    ["heavy rain", "大雨"], ["torrential", "豪雨"], ["moderate rain", "中雨"], ["light rain", "小雨"],
    ["shower", "陣雨"], ["drizzle", "毛毛雨"], ["rain", "有雨"], ["fog", "有霧"], ["mist", "薄霧"],
    ["overcast", "陰天"], ["partly", "局部多雲"], ["cloud", "多雲"], ["sunny", "晴朗"], ["clear", "晴朗"]];
  const wxText = n => { try { return n["lang_zh-tw"][0].value; } catch (e) { try { return n.weatherDesc[0].value; } catch (e2) { return ""; } } };
  function zhDesc(n) {
    n = n || {};
    if (ZH_WX[n.weatherCode]) return ZH_WX[n.weatherCode];
    const t = wxText(n);
    if (/[一-鿿]/.test(t)) return t.replace(/[A-Za-z][A-Za-z\s\-/']*/g, "").trim();
    const low = t.toLowerCase();
    for (const [k, v] of EN_ZH) if (low.includes(k)) return v;
    return low ? "—" : "";
  }
  function wxIcon(desc) {
    const d = desc.toLowerCase(), has = (...a) => a.some(x => d.includes(x));
    if (has("雷", "thunder")) return "⛈️";
    if (has("雪", "snow", "sleet")) return "❄️";
    if (has("雨", "rain", "drizzle", "shower")) return "🌧️";
    if (has("霧", "fog", "mist")) return "🌫️";
    if (has("晴", "sunny", "clear")) return "☀️";
    if (has("多雲", "partly")) return "⛅";
    if (has("雲", "cloud", "陰", "overcast")) return "☁️";
    return "⛅";
  }
  function clothing(feel, rain, uv) {
    let s = feel >= 30 ? "🔥 非常炎熱!穿短袖短褲,多喝水、注意防曬與中暑。" : feel >= 25 ? "😎 天氣偏熱,建議透氣的短袖或薄衫。" :
      feel >= 20 ? "😊 舒適宜人,短袖搭配薄外套即可。" : feel >= 15 ? "🍃 有點涼意,建議長袖、帽T或夾克。" :
      feel >= 10 ? "🧥 天氣寒冷,請穿厚外套或毛衣,注意保暖。" : "🥶 極冷!羽絨衣、圍巾、手套全副武裝。";
    if (rain >= 40) s += "\n☔ 降雨機率偏高,出門記得帶傘。";
    if (uv >= 6) s += "\n🧴 紫外線強,外出請擦防曬、戴帽子。";
    return s;
  }
  const ymd = s => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s || ""); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null; };
  function parseWeather(j) {
    const cur = j.current_condition[0];
    const days = (j.weather || []).slice(0, 3).map(d => {
      const hours = d.hourly || [];
      const rain = Math.max(0, ...hours.map(h => toInt(h.chanceofrain)));
      const mid = hours.length > 4 ? hours[4] : (hours[Math.floor(hours.length / 2)] || null);
      const dt = ymd(d.date);
      const desc = mid ? zhDesc(mid) : "";
      return {label: dt ? `${dt.getMonth() + 1}/${dt.getDate()} (${"日一二三四五六"[dt.getDay()]})` : (d.date || ""),
        hi: d.maxtempC || "-", lo: d.mintempC || "-", rain, desc, icon: wxIcon(desc)};
    });
    let area = "";
    try { area = j.nearest_area[0].areaName[0].value; } catch (e) { /* 沒有就空的 */ }
    const desc = zhDesc(cur);
    let en = "";
    try { en = cur.weatherDesc[0].value; } catch (e) { /* 沒有就空的 */ }
    return {area: (window.LIFE_META.area_zh || {})[area] || area, temp: cur.temp_C || "-", feel: cur.FeelsLikeC || "-",
      humid: cur.humidity || "-", wind: cur.windspeedKmph || "-", uv: cur.uvIndex || "0", vis: cur.visibility || "-",
      desc: desc || en, icon: wxIcon(`${desc} ${en}`), rain: days.length ? days[0].rain : 0, days};
  }
  // 逐 3 小時（從當地現在往後 n 格）：wttr 只給 UTC 觀測時間，用經度推時差
  function wxHourly(j, n = 9) {
    const cur = j.current_condition[0];
    let loc = null;
    try {
      const m = /^(\d\d):(\d\d) (AM|PM)$/.exec(cur.observation_time || "");
      const lon = parseFloat(j.nearest_area[0].longitude);
      const d0 = ymd(j.weather[0].date);
      if (m && d0 && !isNaN(lon)) {
        const mins = ((+m[1] % 12 + (m[3] === "PM" ? 12 : 0)) * 60 + +m[2] + Math.round(lon / 15) * 60 + 2880) % 1440;
        loc = new Date(d0.getTime() + mins * 60000);
      }
    } catch (e) { /* 推不出來就全部列 */ }
    const out = [];
    for (const d of j.weather || []) {
      const day = ymd(d.date);
      if (!day) continue;
      for (const h of d.hourly || []) {
        const t = new Date(day.getTime() + Math.floor(toInt(h.time) / 100) * 3600000);
        if (loc && t.getTime() + 3 * 3600000 <= loc.getTime()) continue;
        const desc = zhDesc(h);
        out.push({t: `${String(t.getHours()).padStart(2, "0")}時`, day: t.toDateString() !== (loc || t).toDateString(),
          temp: h.tempC || "-", rain: toInt(h.chanceofrain), desc, icon: wxIcon(desc)});
      }
    }
    if (out.length) out[0].t = "現在";
    return out.slice(0, n);
  }
  // 原始資料：10 分鐘內共用（首頁、天氣頁）；查失敗有舊的就給舊的
  const wxRaw = city => cached("wx:" + city, 600,
    () => getJson(`https://wttr.in/${encodeURIComponent(city)}?format=j1&lang=zh-tw`, {timeout: 20000}));

  // ── 天氣主要用中央氣象署（0.9，12/11；12/03 使用者：wttr.in 常回 500）：官網鄉鎮頁自己用的公開檔，不用金鑰。
  //    台灣 13 個城市各取一個代表區（市政府那一區）；國外城市、氣象署連不上才用 wttr.in。電腦版、家人雲端版不動。
  //    檔案：/V8/C/W/Town/MOD/3hr|Week/鄉鎮_PC.html（逐時、一週表格）、/Data/js/GT/TableData_GT_T_縣市.js（現在的溫度、體感、濕度）
  //    網址要帶 ?T=YYYYMMDDHH-（分鐘/10），不帶會被官網防火牆擋（跟官網 GetDataTime 'M' 一樣） ──
  const CWA_TOWN = {Taipei: "6300500", "New Taipei": "6500100", Taoyuan: "6800100", Taichung: "6600600", Tainan: "6703200",
    Kaohsiung: "6400800", Hsinchu: "1001801", Keelung: "1001704", Yilan: "1000201", Hualien: "1001501", Taitung: "1001401",
    Chiayi: "1002001", Pingtung: "1001301"};
  const cwaT = () => { const d = new Date(Date.now() + 8 * 3600000), p = n => String(n).padStart(2, "0");
    return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}-${Math.floor(d.getUTCMinutes() / 10)}`; };
  const tagText = s => String(s || "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&le;/g, "≤").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  // 表格 → {列名: [{t: 文字, a: 圖示說明}]}，colspan 攤開成一格一格（逐時表前幾小時一格、後面三小時合一格）
  function cwaRows(html) {
    const out = {};
    for (const tr of html.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) || []) {
      const cells = [...tr.matchAll(/<t([hd])([^>]*)>([\s\S]*?)<\/t\1>/g)];
      if (cells.length < 2) continue;
      const vals = [];
      for (const c of cells.slice(1)) {
        const alt = /\b(?:title|alt)="([^"]*)"/.exec(c[3]);
        const v = {t: tagText(c[3]), a: alt ? alt[1].replace(/^.*，/, "") : ""};
        for (let n = +((/colspan="(\d+)"/.exec(c[2]) || [0, 1])[1]); n > 0; n--) vals.push(v);
      }
      out[tagText(cells[0][3])] = vals;
    }
    return out;
  }
  // 氣象署的「晴時多雲／多雲時晴」用 ⛅（wxIcon 先看到「晴」會給 ☀️）
  const cwaIcon = d => /晴/.test(d) && /雲/.test(d) && !/雨|雷|雪/.test(d) ? "⛅" : wxIcon(d);
  const firstInt = s => { const m = /-?\d+/.exec(s || ""); return m ? +m[0] : null; };
  const mdLabel = s => { const m = /(\d+)\/(\d+)\s*星期(.)/.exec(s || ""); return m ? `${+m[1]}/${+m[2]} (${m[3]})` : s || ""; };
  async function cwaRaw(tid) {
    const cid = tid.startsWith("100") ? tid.slice(0, 5) : tid.slice(0, 2), T = cwaT();
    const get = async (u, ok) => {
      const r = await http(`https://www.cwa.gov.tw${u}?T=${T}`, {timeout: 20000});
      if (r.status >= 400 || !ok.test(r.body)) throw new PhoneError("氣象署網站暫時連不上，等一下再試");
      return r.body;
    };
    const [h3, wk, gt] = await Promise.all([get(`/V8/C/W/Town/MOD/3hr/${tid}_3hr_PC.html`, /<tr/), get(`/V8/C/W/Town/MOD/Week/${tid}_Week_PC.html`, /<tr/),
      get(`/Data/js/GT/TableData_GT_T_${cid}.js`, /var GT/).catch(() => "")]);
    const g = new RegExp(`'${tid}':\\{([^}]*)\\}`).exec(gt);
    const now = {};
    if (g) for (const [, k, v] of g[1].matchAll(/'(\w+)':'([^']*)'/g)) now[k] = v;
    return {h: cwaRows(h3), w: cwaRows(wk), now};
  }
  function cwaParse(raw, area) {
    const {h, w, now} = raw, col = (r, i) => ((h[r] || [])[i] || {t: "", a: ""});
    const n = (h["時間"] || []).length;
    if (!n) throw new PhoneError("氣象署這次沒給資料，等一下再試");
    const descOf = i => col("天氣狀況", i).a || col("天氣狀況", i).t;
    // 逐 3 小時：第一格（現在這個小時）＋之後整點是 3 的倍數，共 9 格
    const hours = [];
    for (let i = 0; i < n && hours.length < 9; i++) {
      const hh = firstInt(col("時間", i).t);
      if (i && hh % 3) continue;
      const desc = descOf(i);
      hours.push({t: i ? `${String(hh).padStart(2, "0")}時` : "現在", day: col("日期", i).t !== col("日期", 0).t,
        temp: String(firstInt(col("溫度", i).t) ?? "-"), rain: firstInt(col("降雨機率", i).t) || 0, desc, icon: cwaIcon(desc)});
    }
    // 三天：今天用逐時表剩下的小時，明後天用一週表（白天＋晚上）
    const days = [];
    const today = [...Array(n).keys()].filter(i => col("日期", i).t === col("日期", 0).t);
    const temps = today.map(i => firstInt(col("溫度", i).t)).filter(x => x != null);
    const noon = today.find(i => firstInt(col("時間", i).t) >= 12) ?? today[0];
    const d0 = descOf(noon);
    days.push({label: mdLabel(col("日期", 0).t), hi: temps.length ? String(Math.max(...temps)) : "-", lo: temps.length ? String(Math.min(...temps)) : "-",
      rain: Math.max(0, ...today.map(i => firstInt(col("降雨機率", i).t) || 0)), desc: d0, icon: cwaIcon(d0)});
    const wd = w["日期"] || [], wc = (r, i) => ((w[r] || [])[i] || {t: "", a: ""});
    for (const dt of [...new Set(wd.map(x => x.t))]) {
      if (dt === col("日期", 0).t || days.length >= 3) continue;
      const ix = [...wd.keys()].filter(j => wd[j].t === dt), i = ix[0];
      const his = ix.map(j => firstInt(wc("最高溫", j).t)).filter(x => x != null), los = ix.map(j => firstInt(wc("最低溫", j).t)).filter(x => x != null);
      const desc = wc("天氣狀況", i).a || wc("天氣狀況", i).t;
      days.push({label: mdLabel(wd[i].t), hi: his.length ? String(Math.max(...his)) : "-", lo: los.length ? String(Math.min(...los)) : "-",
        rain: Math.max(0, ...ix.map(j => firstInt(wc("降雨機率", j).t) || 0)), desc, icon: cwaIcon(desc)});
    }
    const desc = descOf(0), ms = firstInt(col("風速(m/s)", 0).t), nowT = firstInt(now.C_T);
    // 12/13：現在實測 28° 但今天預報最高 25°，畫面看起來矛盾 → 今天的最高／最低把實測也算進去
    if (nowT != null && days[0].hi !== "-") { days[0].hi = String(Math.max(+days[0].hi, nowT)); days[0].lo = String(Math.min(+days[0].lo, nowT)); }
    return {area, temp: now.C_T || String(firstInt(col("溫度", 0).t) ?? "-"), feel: now.C_AT || String(firstInt(col("體感溫度", 0).t) ?? "-"),
      humid: now.RH || String(firstInt(col("相對溼度", 0).t) ?? "-"), wind: ms == null ? "-" : String(Math.round(ms * 3.6)),
      uv: String(firstInt(wc("紫外線", 0).t) ?? 0), vis: "-", sunrise: now.Sunrise || "", sunset: now.Sunset || "", desc, icon: cwaIcon(desc), rain: days[0].rain, days, hours, src: "中央氣象署"};
  }

  // ── 空氣品質（life.py 的 parse_aqi／aqi_level 照搬）──
  const AQI_URL = "https://data.moenv.gov.tw/api/v2/aqx_p_432";
  const MOENV_PUBLIC_KEY = "e8dd42e6-9b8b-43f8-991e-b3dee723a52d";   // 環境部公開的示範金鑰（電腦版也是用這把當預設）
  const num = v => { const x = parseFloat(String(v == null ? "" : v).replace(/,/g, "").trim()); return isFinite(x) && /^\s*[-+]?[\d.,]/.test(String(v)) ? x : null; };
  function aqiLv(v) {
    if (v == null) return {name: "設備維護", col: "#888", tip: "測站暫時沒有資料。"};
    const L = window.LIFE_META.aqi_levels || [];
    const hit = L.find(x => v <= x[0]) || L[L.length - 1];
    return {name: hit[1], col: hit[2], tip: hit[3]};
  }

  // ── 國定假日／補班、連假、請假攻略（第 2 步，12/05）：life.parse_calendar／long_weekends／leave_hacks 照搬；
  //    資料是人事總處行事曆的 jsDelivr 鏡像（有 CORS）。日期一律用 "YYYY-MM-DD" 字串，加減天數用 UTC 算，不受手機時區影響 ──
  const CAL_URL = "https://cdn.jsdelivr.net/gh/ruyut/TaiwanCalendar/data/{year}.json";
  const dAdd = (s, n) => new Date(Date.UTC(+s.slice(0, 4), s.slice(5, 7) - 1, +s.slice(8, 10)) + n * 86400000).toISOString().slice(0, 10);
  const dWd = s => (new Date(Date.UTC(+s.slice(0, 4), s.slice(5, 7) - 1, +s.slice(8, 10))).getUTCDay() + 6) % 7;   // 週一＝0（同 Python）
  const dDiff = (a, b) => Math.round((Date.UTC(+a.slice(0, 4), a.slice(5, 7) - 1, +a.slice(8, 10)) - Date.UTC(+b.slice(0, 4), b.slice(5, 7) - 1, +b.slice(8, 10))) / 86400000);
  const twYear = () => new Date(Date.now() + 8 * 3600000).getUTCFullYear();
  async function calYear(year) {
    const rows = await getJson(CAL_URL.replace("{year}", year));
    const out = [];
    for (const r of Array.isArray(rows) ? rows : []) {
      const m = /^(\d{4})(\d\d)(\d\d)$/.exec(String(r.date || ""));
      if (!m) continue;
      const d = `${m[1]}-${m[2]}-${m[3]}`, off = !!r.isHoliday;
      out.push({date: d, off, desc: (r.description || "").trim(), makeup: !off && dWd(d) >= 5});
    }
    return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }
  function longWeekends(days, minLen = 3) {
    const out = [];
    let run = [];
    for (const d of days.concat([{date: null, off: false}])) {
      if (d.off) { run.push(d); continue; }
      if (run.length >= minLen) {
        let names = run.filter(x => x.desc && x.desc !== "補假").map(x => x.desc);
        if (!names.length) names = run.filter(x => x.desc).map(x => x.desc);
        out.push({start: run[0].date, end: run[run.length - 1].date, days: run.length, name: [...new Set(names.filter(n => n))].join("、") || "連假"});
      }
      run = [];
    }
    return out;
  }
  function leaveHacks(days, maxLeave = 2, minGain = 4) {
    const idx = {};
    for (const d of days) idx[d.date] = d;
    const out = [], seen = new Set();
    const work = days.filter(d => !d.off && dWd(d.date) < 5).map(d => d.date);
    work.forEach((start, i) => {
      for (let k = 1; k <= maxLeave; k++) {
        const leave = work.slice(i, i + k);
        if (leave.length < k || dDiff(leave[k - 1], leave[0]) !== k - 1) continue;   // 請的假要連續
        let lo = dAdd(leave[0], -1);
        while (idx[lo] && idx[lo].off) lo = dAdd(lo, -1);
        let hi = dAdd(leave[k - 1], 1);
        while (idx[hi] && idx[hi].off) hi = dAdd(hi, 1);
        lo = dAdd(lo, 1); hi = dAdd(hi, -1);
        const total = dDiff(hi, lo) + 1;
        let hasHoliday = false;
        for (let j = 0; j < total; j++) { const x = idx[dAdd(lo, j)]; if (x && x.desc) { hasHoliday = true; break; } }
        if (total >= minGain && hasHoliday && !seen.has(lo + hi) && total - k >= 3) {
          seen.add(lo + hi);
          out.push({leave, start: lo, end: hi, days: total, cost: k});
        }
      }
    });
    // 重疊的區間視為同一段假期；每段假期、每種請假天數只留連休最長的，且多請一天要至少多休 2 天才列出（同電腦版）
    out.sort((a, b) => (a.start + a.end < b.start + b.end ? -1 : a.start + a.end > b.start + b.end ? 1 : 0));
    const groups = [];
    let cur = [], curEnd = null;
    for (const x of out) {
      if (cur.length && x.start > curEnd) { groups.push(cur); cur = []; }
      cur.push(x);
      curEnd = curEnd && cur.length > 1 ? (curEnd > x.end ? curEnd : x.end) : x.end;
    }
    if (cur.length) groups.push(cur);
    const res = [];
    for (const g of groups) {
      const byCost = {};
      for (const x of g) if (!byCost[x.cost] || x.days > byCost[x.cost].days) byCost[x.cost] = x;
      let prev = 0;
      for (const k of Object.keys(byCost).map(Number).sort((a, b) => a - b))
        if (byCost[k].days >= prev + 2) { res.push(byCost[k]); prev = byCost[k].days; }
    }
    return res.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.cost - b.cost));
  }

  // ── 各 API 的手機版（一個名稱一個函式：(網址參數, POST 內文) → 資料）。之後幾步一項一項補進來 ──
  const H = {
    meta: async () => Object.assign({}, window.LIFE_META, {has_tdx: !!(keys().tdxId && keys().tdxSecret), has_claude: false}),
    refresh: async () => { clearCache(); return {}; },
    weather: async q => {
      const city = ((q.q || "Taipei") + "").trim() || "Taipei", tid = CWA_TOWN[city];
      let cwaErr = null;
      if (tid) {   // 台灣城市：先氣象署，連不上才 wttr.in
        try {
          const raw = await cached("cwa:" + tid, 600, () => cwaRaw(tid));
          const d = cwaParse(raw, (window.LIFE_META.area_zh || {})[city] || city);
          d.advice = clothing(toInt(d.feel), d.rain, toInt(d.uv));
          if (raw.stale) d.stale = true;
          return d;
        } catch (e) { cwaErr = e; console.warn("氣象署天氣失敗，改用 wttr.in：", e.message); }
      }
      let j;
      try { j = await wxRaw(city); } catch (e) { throw cwaErr ? new PhoneError("天氣網站暫時連不上（氣象署和備用的都查不到），等一下再試") : e; }
      if (!j || !j.current_condition) throw new PhoneError("天氣網站這次沒給資料，等一下再試");
      const d = parseWeather(j);
      d.advice = clothing(toInt(d.feel), d.rain, toInt(d.uv));
      try { d.hours = wxHourly(j); } catch (e) { d.hours = []; }
      if (j.stale) d.stale = true;
      return d;
    },
    // 空氣品質：環境部各測站（設定有自己的金鑰就用自己的，沒有用環境部公開的示範金鑰）；抓不到前端會改問 aqi_om
    aqi: async () => {
      const data = await cached("aqi", 600, async () => {
        const r = await http(`${AQI_URL}?api_key=${encodeURIComponent(keys().moenv || MOENV_PUBLIC_KEY)}&limit=1000&format=JSON`, {timeout: 30000});
        if (r.body.slice(0, 200).includes("呼叫API的次數"))
          throw new PhoneError("環境部 API 今天的呼叫次數用完了" + (keys().moenv ? "" : "（現在用的是大家共用的示範金鑰，可以到設定輸入自己的環境部金鑰）"));
        if (r.status >= 400) throw new PhoneError(`環境部網站暫時有問題（HTTP ${r.status}），等一下再試`);
        let j;
        try { j = JSON.parse(r.body); } catch (e) { throw new PhoneError("環境部回的內容看不懂，等一下再試"); }
        const out = ((j && j.records) || (Array.isArray(j) ? j : [])).map(x => ({
          site: x.sitename || "", county: x.county || "", aqi: num(x.aqi), status: x.status || "", pollutant: x.pollutant || "",
          pm25: num(x["pm2.5"]), pm10: num(x.pm10), o3: num(x.o3_8hr || x.o3), time: x.publishtime || "",
          lat: num(x.latitude), lon: num(x.longitude)})).filter(x => x.site);
        if (!out.length) throw new PhoneError("環境部 AQI 資料是空的，等一下再試");
        return out;
      });
      return {time: data[0].time, sites: data.map(x => Object.assign({}, x, {lv: aqiLv(x.aqi)}))};
    },
    // 環境部抓不到時的估計值（Open-Meteo，有 CORS）
    aqi_om: async q => {
      const county = q.county || "臺南市", xy = (window.LIFE_META.county_xy || {})[county];
      if (!xy) throw new PhoneError("沒有這個縣市");
      const j = await cached("aqi_om:" + county, 600, () => getJson("https://air-quality-api.open-meteo.com/v1/air-quality?latitude=" +
        `${xy[0]}&longitude=${xy[1]}&current=us_aqi,pm2_5,pm10,ozone&timezone=Asia%2FTaipei`));
      const c = j.current || {};
      const d = {aqi: num(c.us_aqi), pm25: num(c.pm2_5), pm10: num(c.pm10), time: c.time || ""};
      return Object.assign(d, {county, lv: aqiLv(d.aqi)});
    },
  };
  H.holidays = async () => {
    const y = twYear();
    return cached("holidays:" + y, 3600 * 12, async () => {
      let days = [];
      for (const yy of [y, y + 1]) {   // 明年還沒公告就只有今年
        try { days = days.concat(await calYear(yy)); } catch (e) { /* 這年抓不到就跳過 */ }
      }
      if (!days.length) throw new PhoneError("行事曆暫時取得失敗");
      const idx = {};
      for (const d of days) idx[d.date] = d;
      const hacks = leaveHacks(days).map(x => {
        const names = [];
        for (let i = 0; i < x.days; i++) { const d = idx[dAdd(x.start, i)]; if (d && d.desc) names.push(d.desc); }
        return Object.assign({}, x, {names: [...new Set(names)].join("、")});
      });
      return {days, lw: longWeekends(days), hacks};
    }, {persist: true});
  };
  // 地址、地標 → 座標（同電腦版 api_geo，OpenStreetMap Nominatim，有 CORS）
  H.geo = async q => {
    const s = String(q.q || "").trim().slice(0, 80);
    if (!s) throw new PhoneError("請輸入地址或地標");
    const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(s);
    if (m) return {places: [{lat: parseFloat(m[1]), lon: parseFloat(m[2]), name: s}]};
    const j = await cached("geo:" + s, 86400, () => getJson("https://nominatim.openstreetmap.org/search?format=json&countrycodes=tw&limit=1" +
      "&accept-language=zh-TW&q=" + encodeURIComponent(s)), {persist: true});
    return {places: Array.isArray(j) && j.length ? [{lat: parseFloat(j[0].lat), lon: parseFloat(j[0].lon), name: j[0].display_name || s}] : []};
  };
  // 中油牌價（同電腦版 core.fetch_oil：先讀歷史牌價表算漲跌，失敗再用即時 API；兩個都沒有 CORS → 外殼代查）
  // 12/11 中油改版：舊的 historyprice.aspx 變 404 → 新 JSON API（最近 7 週，有 CORS）；parseCpcHistory 兩種都看得懂（電腦版 core.py 同步改）
  const OIL_HISTORY_URL = "https://www-siteapi.cpc.com.tw/1/HistoryPrice/469?handler=PriceData";
  const OIL_API_URL = "https://vipmbr.cpc.com.tw/CPCSTN/ListPriceWebService.asmx/getCPCMainProdListPrice_Chinese";
  const unHtml = s => s.replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, "&");
  const tdText = s => unHtml(s.replace(/<[^>]*>/g, "")).replace(/\s+/g, "");   // 跟 BeautifulSoup get_text(strip=True) 差不多
  const oilPrice = s => { const t = String(s == null ? "" : s).replace(/,/g, "").trim(); const v = t === "" ? NaN : Number(t); return isFinite(v) && v >= 5 && v <= 200 ? v : null; };
  function parseCpcHistory(html) {
    const out = [];
    if (html.trimStart().startsWith("{")) {
      let rows = [];
      try { rows = JSON.parse(html).TableData || []; } catch (e) { return out; }
      for (const x of rows) {
        const prices = ["Price92", "Price95", "Price98", "PriceDiesel"].map(k => oilPrice(x[k]));
        if (x.Date && prices.every(p => p !== null)) out.push([String(x.Date), prices]);
      }
      return out;
    }
    for (const tr of html.split(/<tr[\s>]/i).slice(1)) {
      const tds = [...tr.split(/<\/tr>/i)[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(m => tdText(m[1]));
      if (tds.length >= 5 && tds[0].includes("/")) {
        const prices = tds.slice(1, 5).map(oilPrice);
        if (prices.every(p => p !== null)) out.push([tds[0], prices]);
      }
    }
    return out;
  }
  function parseCpcApi(text) {
    const m = /\[[\s\S]*\]/.exec(unHtml(text));
    if (!m) return null;
    let items;
    try { items = JSON.parse(m[0]); } catch (e) { return null; }
    const found = {};
    let stamp = "";
    for (const it of items) {
      const name = String(it["產品名稱"] || ""), price = oilPrice(it["參考牌價"]);
      stamp = stamp || String(it["更新時間"] || it["生效日期"] || "");
      if (price === null) continue;
      ["92", "95", "98", "柴油"].forEach((k, i) => { if (name.includes(k) && !(i in found)) found[i] = price; });
    }
    return Object.keys(found).length === 4 ? [stamp, [0, 1, 2, 3].map(i => found[i])] : null;
  }
  H.oil = async () => cached("oil", 1800, async () => {
    let err = null;
    try {
      const r = await http(OIL_HISTORY_URL);
      const rows = r.status < 400 ? parseCpcHistory(r.body) : [];
      if (rows.length) return {date: rows[0][0], prices: rows[0][1], prev: rows.length > 1 ? rows[1][1] : null, src: "中油歷史牌價"};
    } catch (e) { err = e; }
    try {
      const r = await http(OIL_API_URL);
      const res = r.status < 400 ? parseCpcApi(r.body) : null;
      if (res) return {date: res[0], prices: res[1], prev: null, src: "中油即時牌價"};
    } catch (e) { err = err || e; }
    throw new PhoneError(`讀不到中油牌價（${err ? err.message : "格式不符"}）`);
  }, {persist: true});
  // ── 第 3 步理財（12/11）：油價走勢（api_oil_hist，最多 26 週）、匯率（core.fetch_rates，以台幣為基準）──
  H.oil_hist = async () => {
    const rows = await cached("oil_hist", 1800, async () => {
      const r = await http(OIL_HISTORY_URL), rows = r.status < 400 ? parseCpcHistory(r.body) : [];
      if (!rows.length) throw new PhoneError("讀不到中油歷史牌價，等一下再試");
      return rows;
    }, {persist: true});
    return {rows: rows.slice(0, 26).map(([date, prices]) => ({date, prices}))};
  };
  H.rates = async () => cached("fx", 1800, async () => {
    const j = await getJson("https://api.exchangerate-api.com/v4/latest/TWD", {timeout: 10000});
    if (!j.rates || !Object.keys(j.rates).length) throw new PhoneError("匯率資料是空的，等一下再試");
    return {rates: j.rates, date: j.date || "", got: Date.now() / 1000};
  }, {persist: true});

  // ── 發票對獎號碼（core.parse_invoice_rss／claim_window，財政部 RSS，外殼代查，6 小時）──
  const INVOICE_RSS = "https://invoice.etax.nat.gov.tw/invoice.xml";
  const splitNums = (s, w) => String(s || "").split(/[^0-9]+/).filter(t => t.length === w);
  function claimWindow(roc, mEnd) {   // 領獎期間：開獎次月 6 日起，到第 3 個月 5 日
    let y = roc + 1911, m = mEnd + 2;
    y += Math.floor((m - 1) / 12); m = (m - 1) % 12 + 1;
    let y2 = y, m2 = m + 3;
    y2 += Math.floor((m2 - 1) / 12); m2 = (m2 - 1) % 12 + 1;
    const z = n => String(n).padStart(2, "0");
    return [`${y}-${z(m)}-06`, `${y2}-${z(m2)}-05`];
  }
  const rssText = (block, tag) => { const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(block); if (!m) return "";
    const c = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(m[1]); return (c ? c[1] : xmlUn(m[1])).trim(); };
  H.invoice = async () => cached("invoice", 6 * 3600, async () => {
    const r = await http(INVOICE_RSS, {timeout: 15000});
    if (r.status >= 400) throw new PhoneError(`財政部網站暫時有問題（HTTP ${r.status}），等一下再試`);
    const out = [];
    for (const item of r.body.match(/<item>[\s\S]*?<\/item>/g) || []) {
      const title = rssText(item, "title"), tm = /(\d{2,3})\s*年\s*(\d{1,2})\s*[~～\-－]\s*(\d{1,2})\s*月/.exec(title);
      const text = unHtml(rssText(item, "description")).replace(/<[^>]+>/g, " ");
      const sp = /特別獎[:：]\s*(\d{8})/.exec(text), gr = /(?<!別)特獎[:：]\s*(\d{8})/.exec(text);
      const fi = /頭獎[:：]\s*([\d、，,\s]+)/.exec(text), ex = /增開六獎[:：]\s*([\d、，,\s]+)/.exec(text);
      if (!(tm && sp && gr && fi)) continue;
      const roc = +tm[1], mEnd = +tm[3], [start, end] = claimWindow(roc, mEnd);
      out.push({title: `${roc}年 ${String(+tm[2]).padStart(2, "0")}~${String(mEnd).padStart(2, "0")}月`, roc, m_end: mEnd, special: [sp[1]], grand: [gr[1]],
        first: splitNums(fi[1], 8), extra: ex ? splitNums(ex[1], 3) : [], claim_start: start, claim_end: end});
    }
    if (!out.length) throw new PhoneError("讀取到財政部網站,但解析不到中獎號碼");
    return out;
  }, {persist: true});

  // ── 樂透開獎、對獎（core.fetch_lotto_history(kind, 1)／_parse_lotto_page＋api.api_lotto_latest／check／_lotto_prize）──
  // pilio 整理的開獎頁（big5，只需要數字所以編碼不影響；外殼代查，30 分鐘）
  const LOTTO_URL = {"大樂透": "https://www.pilio.idv.tw/ltobig/list.asp", "威力彩": "https://www.pilio.idv.tw/lto/list.asp", "今彩539": "https://www.pilio.idv.tw/lto539/list.asp"};
  const LOTTO_PICK = {"大樂透": [49, 6], "威力彩": [38, 6], "今彩539": [39, 5]};
  const LOTTO_FIXED = {"今彩539": {"頭獎": 8000000, "貳獎": 20000, "參獎": 300, "肆獎": 50}, "大樂透": {"伍獎": 2000, "陸獎": 1000, "柒獎": 400, "普獎": 400},
    "威力彩": {"參獎": 150000, "肆獎": 20000, "伍獎": 4000, "陸獎": 800, "柒獎": 400, "捌獎": 200, "玖獎": 100, "普獎": 100}};
  function parseLotto(text, kind) {
    const txt = text.replace(/<[^>]+>/g, " "), minN = kind === "今彩539" ? 5 : 7, ms = [];
    for (const m of txt.matchAll(/(\d{2}\/\d{2})\s+(\d{2})/g)) ms.push({d: `20${m[2]}/${m[1]}`, s: m.index + m[0].length});
    for (const m of txt.matchAll(/(\d{4}\/\d{2}\/\d{2})/g)) ms.push({d: m[1], s: m.index + m[0].length});
    ms.sort((a, b) => a.s - b.s);
    const out = [];
    ms.forEach((m, i) => {
      // Python 的 \b 把中文也當字元，JS 要用 Unicode 版才會一樣
      const nums = txt.slice(m.s, i < ms.length - 1 ? ms[i + 1].s : txt.length).match(/(?<![\p{L}\p{N}_])\d{2}(?![\p{L}\p{N}_])/gu) || [];
      if (nums.length >= minN) out.push(kind === "今彩539" ? {d: m.d, nums: nums.slice(0, 5), sp: null} : {d: m.d, nums: nums.slice(0, 6), sp: nums[6]});
    });
    return out;
  }
  const lottoKind = q => (LOTTO_URL[q.kind] ? q.kind : "大樂透");
  const lottoRows = kind => cached("lotto:" + kind, 1800, async () => {
    const r = await http(LOTTO_URL[kind] + "?indexpage=1", {timeout: 15000});
    return r.status < 400 ? parseLotto(r.body, kind) : [];
  });
  H.lotto_latest = async q => {
    const kind = lottoKind(q), rows = await lottoRows(kind);
    if (!rows.length) throw new PhoneError("讀不到開獎資料,等一下再試");
    return {kind, rows: rows.slice(0, 12).map(r => ({date: r.d, nums: r.nums.map(Number), sp: r.sp && /^\d+$/.test(r.sp) ? +r.sp : null}))};
  };
  function lottoPrize(kind, hits, sp) {
    if (kind === "今彩539") return {5: "頭獎", 4: "貳獎", 3: "參獎", 2: "肆獎"}[hits] || "";
    const k = `${hits},${sp ? 1 : 0}`;
    if (kind === "大樂透") return {"6,0": "頭獎", "6,1": "頭獎", "5,1": "貳獎", "5,0": "參獎", "4,1": "肆獎", "4,0": "伍獎", "3,1": "陸獎", "2,1": "柒獎", "3,0": "普獎"}[k] || "";
    return {"6,1": "頭獎", "6,0": "貳獎", "5,1": "參獎", "5,0": "肆獎", "4,1": "伍獎", "4,0": "陸獎", "3,1": "柒獎", "2,1": "捌獎", "3,0": "玖獎", "1,1": "普獎"}[k] || "";
  }
  H.lotto_check = async q => {
    const kind = lottoKind(q), [maxN, pick] = LOTTO_PICK[kind];
    const mine = [...new Set(String(q.nums || "").split(",").filter(x => /^\d+$/.test(x)).map(Number).filter(n => n >= 1 && n <= maxN))].sort((a, b) => a - b);
    if (mine.length !== pick) throw new PhoneError(`${kind}要選 ${pick} 個號碼`);
    const second = Math.trunc(pf(q.second, 0)), rows = [];
    for (const d of (await H.lotto_latest({kind})).rows) {
      const hit = d.nums.filter(n => mine.includes(n)).sort((a, b) => a - b);
      const sp = kind === "威力彩" ? second === d.sp : kind === "大樂透" ? mine.includes(d.sp) : false;
      const name = lottoPrize(kind, hit.length, sp), amt = name ? (LOTTO_FIXED[kind] || {})[name] : null;
      rows.push(Object.assign({}, d, {hit, sp_hit: sp, prize: name, amount: amt ? amt : (name ? "浮動" : 0)}));
    }
    return {kind, mine, second, rows};
  };

  // ── 樂透機率、選號（core.lotto_odds／lotto_wheel／generate_tickets／crowd_penalty／hot_second_zone 照搬，不用上網）──
  const LOTTO_PRICE = {"大樂透": 50, "威力彩": 100, "今彩539": 50};
  const LOTTO_RULE = {"大樂透": {sum: [115, 185], ac: 7, odds: [2, 3, 4]}, "威力彩": {sum: [85, 145], ac: 7, odds: [2, 3, 4]}, "今彩539": {sum: [75, 125], ac: 4, odds: [2, 3]}};
  const comb = (n, k) => { if (k < 0 || k > n) return 0; let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return Math.round(r); };
  function lottoOdds(kind) {
    const rows = [];
    if (kind === "大樂透") {   // 49 取 6＋1 個特別號
      const n = 49, pk = 6, tot = comb(n, pk), rest = n - pk;
      const p = (k, s) => s ? comb(pk, k) * (pk - k) * comb(rest, pk - k) / (tot * rest) : comb(pk, k) * comb(rest, pk - k) * (rest - (pk - k)) / (tot * rest);
      for (const [name, cond, k, s] of [["頭獎", "中6", 6, false], ["貳獎", "中5 + 特別號", 5, true], ["參獎", "中5", 5, false], ["肆獎", "中4 + 特別號", 4, true],
        ["伍獎", "中4", 4, false], ["陸獎", "中3 + 特別號", 3, true], ["柒獎", "中2 + 特別號", 2, true], ["普獎", "中3", 3, false]]) rows.push([name, cond, p(k, s)]);
    } else if (kind === "威力彩") {   // 第一區 38 取 6、第二區 8 取 1
      const p1 = k => comb(6, k) * comb(32, 6 - k) / comb(38, 6);
      for (const [name, cond, k, m] of [["頭獎", "6 + 第二區", 6, 1], ["貳獎", "中6", 6, 0], ["參獎", "5 + 第二區", 5, 1], ["肆獎", "中5", 5, 0], ["伍獎", "4 + 第二區", 4, 1],
        ["陸獎", "中4", 4, 0], ["柒獎", "3 + 第二區", 3, 1], ["捌獎", "2 + 第二區", 2, 1], ["玖獎", "中3", 3, 0], ["普獎", "1 + 第二區", 1, 1]]) rows.push([name, cond, p1(k) * (m ? 1 / 8 : 7 / 8)]);
    } else {   // 今彩539：39 取 5
      for (const [name, cond, k] of [["頭獎", "中5", 5], ["貳獎", "中4", 4], ["參獎", "中3", 3], ["肆獎", "中2", 2]]) rows.push([name, cond, comb(5, k) * comb(34, 5 - k) / comb(39, 5)]);
    }
    return {rows, any: rows.reduce((a, r) => a + r[2], 0), price: LOTTO_PRICE[kind]};
  }
  H.lotto_odds = async q => {
    const kind = lottoKind(q), [maxN, pk] = LOTTO_PICK[kind];
    const k = Math.max(pk, Math.min(pk + 8, Math.trunc(pf(q.k, pk + 2)))), o = lottoOdds(kind);
    const combos = comb(k, pk), space = comb(maxN, pk) * (kind === "威力彩" ? 8 : 1);
    return {kind, price: o.price, any: o.any, rows: o.rows.map(([name, cond, p]) => ({name, cond, p})), k,
      wheel: {combos, cost: combos * LOTTO_PRICE[kind], p: combos / space}, fixed: LOTTO_FIXED[kind] || {}};
  };
  const isPrime = n => { if (n < 2) return false; for (let i = 2; i <= Math.floor(Math.sqrt(n)); i++) if (n % i === 0) return false; return true; };
  const calcAc = c => { const d = new Set(); for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) d.add(Math.abs(c[i] - c[j])); return d.size - (c.length - 1); };
  function crowdPenalty(c) {   // 越「大眾化」（很多人會選同一組 → 中了要分獎）分數越高
    let pen = 0, run = 1, best = 1;
    if (c.every(n => n <= 31)) pen++;                     // 全是生日號碼
    if (c.filter(n => n <= 12).length >= 3) pen++;        // 月份號碼太多
    for (let i = 1; i < c.length; i++) { run = c[i] - c[i - 1] === 1 ? run + 1 : 1; best = Math.max(best, run); }
    if (best >= 3) pen++;                                 // 連續三碼以上
    const s = new Set(c);
    if (c.some(a => c.some(b => b > a && [0, 1, 2, 3].every(i => s.has(a + (b - a) * i))))) pen++;   // 等差數列（投注單上的直線）
    const tails = {};
    for (const n of c) tails[n % 10] = (tails[n % 10] || 0) + 1;
    if (Math.max(...Object.values(tails)) >= 3) pen++;    // 三個以上同尾數
    return pen;
  }
  function genTickets(kind, count, mode) {
    const [maxN, pick] = LOTTO_PICK[kind], rule = LOTTO_RULE[kind], out = [], seen = new Set();
    const primes = new Set([...Array(maxN).keys()].map(i => i + 1).filter(isPrime));
    for (let t = 0; out.length < count && t < 150000; t++) {
      const pool = [...Array(maxN).keys()].map(i => i + 1), combo = [];
      for (let i = 0; i < pick; i++) combo.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
      combo.sort((a, b) => a - b);
      const s = combo.reduce((a, b) => a + b, 0), ac = calcAc(combo);
      if (mode === "anti" && crowdPenalty(combo) > 0) continue;
      if (mode === "structure") {
        if (s < rule.sum[0] || s > rule.sum[1] || ac < rule.ac) continue;
        if (!rule.odds.includes(combo.filter(n => n % 2).length)) continue;
        if (combo.slice(1).filter((b, i) => b - combo[i] === 1).length > 1) continue;
        const np = combo.filter(n => primes.has(n)).length;
        if (np < 1 || np > 3 || new Set(combo.map(n => Math.floor(n / 10))).size < 3) continue;
      }
      const key = combo.join(",");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({nums: combo, ac, sum: s});
    }
    return out;
  }
  H.lotto_gen = async q => {
    const kind = lottoKind(q), n = Math.max(1, Math.min(10, Math.trunc(pf(q.n, 5))));
    const mode = ["anti", "random", "structure"].includes(q.mode) ? q.mode : "anti";
    let z = null;
    if (kind === "威力彩" && q.hot) {   // 第二區用近 20 期最常開的（查不到就隨機）
      try {
        const cnt = new Map();
        for (const r of (await lottoRows(kind)).slice(0, 20)) { const v = /^\d+$/.test(r.sp || "") ? +r.sp : 0; if (v >= 1 && v <= 8) cnt.set(v, (cnt.get(v) || 0) + 1); }
        for (const [v, c] of cnt) if (z === null || c > cnt.get(z)) z = v;
      } catch (e) { z = null; }
    }
    return {kind, price: LOTTO_PRICE[kind], rows: genTickets(kind, n, mode).map(t => ({nums: t.nums, sum: t.sum, ac: t.ac,
      odd: t.nums.filter(x => x % 2).length, second: kind === "威力彩" ? (z || 1 + Math.floor(Math.random() * 8)) : null}))};
  };
  // ── 賓果（0.20，12/12）：core.parse_bingo／bingo_freq／bingo_omission／bingo_pick／bingo_backtest／bingo_odds／bingo_uniformity 照搬。
  //    pilio 開獎頁沒有 CORS → 外殼代查，5 分鐘；樂透「建議號碼」lotto_sug（plan_stats dp=False＋advisor_tickets）也在這裡 ──
  const BINGO_URL = "https://www.pilio.idv.tw/bingo/list.asp";
  const BINGO_PRICE = 25, BINGO_MULTS = [1, 2, 3, 4, 5, 10, 20, 50];
  const BINGO_PAYOUT = {1: {1: 50}, 2: {2: 75, 1: 25}, 3: {3: 500, 2: 50}, 4: {4: 1000, 3: 100, 2: 25}, 5: {5: 7500, 4: 500, 3: 50},
    6: {6: 25000, 5: 1000, 4: 200, 3: 25}, 7: {7: 80000, 6: 3000, 5: 300, 4: 50, 3: 25}, 8: {8: 500000, 7: 20000, 6: 1000, 5: 200, 4: 25, 0: 25},
    9: {9: 1000000, 8: 100000, 7: 3000, 6: 500, 5: 100, 4: 25, 0: 25}, 10: {10: 5000000, 9: 250000, 8: 25000, 7: 2500, 6: 250, 5: 25, 0: 25}};
  const bingoCap = (s, h) => (s === 10 && h === 10 ? 100000000 : 10000000);
  function parseBingo(html) {   // 新到舊 [{id, nums(20 個)}]
    const data = [], seen = new Set();
    for (const tr of rowsOf(html)) {
      const text = textOf(tr, " "), m = /(?<!\d)(1[1-9]\d{7})(?!\d)/.exec(text);
      if (!m) continue;
      const id = +m[1];
      if (seen.has(id)) continue;
      let nums = [];
      for (const t of text.slice(m.index + m[0].length).match(/(?<![\d/:.])\d{1,2}(?![\d/:.])/g) || []) { const n = +t; if (n >= 1 && n <= 80 && !nums.includes(n)) nums.push(n); }
      if (nums.length < 20) {   // 退而求其次：舊版寬鬆解析
        nums = [];
        for (const t of text.match(/\d+/g) || []) { const n = +t; if (n >= 1 && n <= 80 && n !== id && !nums.includes(n)) nums.push(n); }
      }
      if (nums.length >= 20) { data.push({id, nums: nums.slice(0, 20)}); seen.add(id); }
    }
    return data.sort((a, b) => b.id - a.id);
  }
  const bingoDraws = () => cached("bingo", 300, async () => {
    const r = await http(BINGO_URL, {timeout: 12000});
    if (r.status >= 400) throw new PhoneError(`賓果開獎網站暫時有問題（HTTP ${r.status}），等一下再試`);
    return parseBingo(r.body);
  });
  function bingoFreq(draws, P) { const c = {}; for (const d of draws.slice(0, P)) for (const n of d.nums) c[n] = (c[n] || 0) + 1; return c; }
  function bingoOmit(draws) {
    const om = {};
    for (let n = 1; n <= 80; n++) om[n] = draws.length;
    draws.forEach((d, i) => { for (const n of d.nums) if (om[n] === draws.length) om[n] = i; });
    return om;
  }
  const R80 = [...Array(80).keys()].map(i => i + 1), asc = (a, b) => a - b;
  function sample(arr, k) { const p = [...arr], out = []; for (let i = 0; i < k; i++) out.push(p.splice(Math.floor(Math.random() * p.length), 1)[0]); return out; }
  function bingoPick(draws, mode, stars, P) {
    if (!draws.length) return [];
    const fr = bingoFreq(draws, P), f = n => fr[n] || 0;
    const hot = [...R80].sort((a, b) => f(b) - f(a) || a - b), cold = [...R80].sort((a, b) => f(a) - f(b) || a - b);
    if (mode === "hot") return hot.slice(0, stars).sort(asc);
    if (mode === "cold") return cold.slice(0, stars).sort(asc);
    if (mode === "mix") {
      const pick = hot.slice(0, Math.floor(stars / 2));
      for (const n of cold) { if (pick.length >= stars) break; if (!pick.includes(n)) pick.push(n); }
      return pick.sort(asc);
    }
    if (mode === "omit") { const om = bingoOmit(draws); return [...R80].sort((a, b) => om[b] - om[a] || a - b).slice(0, stars).sort(asc); }
    if (mode === "random") return sample(R80, stars).sort(asc);
    return [];
  }
  function bingoOdds(stars) {   // 80 取 20，選 stars 個恰好中 k 個（超幾何分佈）
    const pay = BINGO_PAYOUT[stars], total = comb(80, stars), rows = [];
    let ev = 0, win = 0;
    for (let k = 0; k <= stars; k++) {
      const p = comb(20, k) * comb(60, stars - k) / total, prize = pay[k] || 0;
      ev += p * prize; if (prize) win += p;
      rows.push({hits: k, p, prize, ev: p * prize});
    }
    return {stars, rows, ev, rtp: ev / BINGO_PRICE, win};
  }
  function erfc(x) {   // Numerical Recipes erfcc（誤差 < 1.2e-7，只用來算 p 值）
    const z = Math.abs(x), t = 1 / (1 + 0.5 * z);
    const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 +
      t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
    return x >= 0 ? r : 2 - r;
  }
  function bingoUni(draws) {   // 卡方適合度檢定（Wilson-Hilferty 近似）→ [卡方值, p 值, 球數]
    const n = draws.length;
    if (n < 10) return null;
    const cnt = bingoFreq(draws, n), e = n * 20 / 80, df = 79;
    let chi = 0;
    for (let i = 1; i <= 80; i++) chi += ((cnt[i] || 0) - e) ** 2 / e;
    const z = (Math.cbrt(chi / df) - (1 - 2 / (9 * df))) / Math.sqrt(2 / (9 * df));
    return [chi, 0.5 * erfc(z / Math.SQRT2), n * 20];
  }
  const intQ = (q, k, d) => Math.trunc(pf(q[k], d));
  H.bingo = async q => {
    const draws = await bingoDraws();
    if (!draws.length) throw new PhoneError("讀不到賓果開獎資料，等一下再試");
    const P = Math.max(5, Math.min(draws.length, intQ(q, "P", 50))), stars = Math.max(1, Math.min(10, intQ(q, "stars", 3)));
    const mode = q.mode || "hot", fr = bingoFreq(draws, P), f = n => fr[n] || 0;
    const rank = [...R80].sort((a, b) => f(b) - f(a) || a - b), om = bingoOmit(draws);
    return {n: draws.length, P, latest: draws.slice(0, 5).map(d => ({id: d.id, nums: [...d.nums].sort(asc)})),
      freq: R80.map(f), hot: rank.slice(0, 10), cold: rank.slice(-10).sort(asc),
      omit: [...R80].sort((a, b) => om[b] - om[a] || a - b).slice(0, 10).sort(asc),
      picks: ["hot", "cold", "mix", "omit", "random"].includes(mode) ? bingoPick(draws, mode, stars, P) : [], uni: bingoUni(draws)};
  };
  H.bingo_bt = async q => {
    const picks = [...new Set(String(q.picks || "").split(",").filter(x => /^\d+$/.test(x)).map(Number).filter(n => n >= 1 && n <= 80))].sort(asc).slice(0, 10);
    if (!picks.length) throw new PhoneError("請先選號");
    const draws = await bingoDraws(), N = Math.min(Math.max(10, intQ(q, "N", 20)), draws.length), need = picks.length / 2 + 0.5;
    let total = 0, wins = 0;
    const rows = draws.slice(0, N).map(d => {
      const hit = picks.filter(n => d.nums.includes(n)), win = hit.length >= need;
      total += hit.length; wins += win ? 1 : 0;
      return {id: d.id, hit, win};
    });
    const n = rows.length;
    return {n, avg: n ? total / n : 0, win_rate: n ? wins / n * 100 : 0, expect: picks.length * 20 / 80, rows};
  };
  H.bingo_odds = async q => {
    const s = Math.max(1, Math.min(10, intQ(q, "s", 9)));
    let m = intQ(q, "m", 1);
    if (!BINGO_MULTS.includes(m)) m = 1;
    const o = bingoOdds(s), prize = r => (r.prize ? Math.min(r.prize * m, bingoCap(s, r.hits)) : 0);
    const ev = o.rows.reduce((a, r) => a + (r.prize ? r.p * prize(r) : 0), 0);
    return {s, m, win: o.win, cost: 25 * m, rtp: ev / (25 * m), rows: o.rows.map(r => ({hits: r.hits, p: r.p, prize: prize(r)})),
      cmp: [...Array(10).keys()].map(i => { const x = bingoOdds(i + 1); return {s: i + 1, win: x.win, rtp: x.rtp}; })};
  };
  const PAYOUT_RATE = {"大樂透": 0.56, "威力彩": 0.55};
  function planStats1(game, stars) {   // core.plan_stats(game, stars, 1, dp=False) 會用到的幾個值
    if (game === "賓果") {
      const o = bingoOdds(stars);
      return {price: BINGO_PRICE, p_any1: o.win, p_top1: o.rows[o.rows.length - 1].p, ev_each: o.ev};
    }
    const rows = lottoOdds(game).rows, fixed = LOTTO_FIXED[game];
    const ev = game === "今彩539" ? rows.reduce((a, [name, , p]) => a + p * (fixed[name] || 0), 0) : PAYOUT_RATE[game] * LOTTO_PRICE[game];
    return {price: LOTTO_PRICE[game], p_any1: rows.reduce((a, r) => a + r[2], 0), p_top1: rows[0][2], ev_each: ev};
  }
  const argMax = f => { let b = 1; for (let s = 2; s <= 10; s++) if (f(s) > f(b)) b = s; return b; };
  H.lotto_sug = async () => {
    const sug = argMax(s => bingoOdds(s).rtp), freq = argMax(s => bingoOdds(s).win), rows = [];
    for (const [g, s] of [["賓果", sug], ["今彩539", 0], ["大樂透", 0], ["威力彩", 0]]) {
      const r = planStats1(g, s);
      const t = g === "賓果" ? {nums: sample(R80, s).sort(asc), second: null}
        : Object.assign(genTickets(g, 1, "anti")[0], {second: g === "威力彩" ? 1 + Math.floor(Math.random() * 8) : null});
      rows.push({game: g, stars: s, price: r.price, nums: t.nums, second: t.second, p_any: r.p_any1, p_top: r.p_top1, ev: r.ev_each});
    }
    return {rows, freq_stars: freq, freq_win: bingoOdds(freq).win};
  };

  // ── 停班停課、颱風、警特報、地震（同電腦版 api_alerts／life.py；四個網站都沒有 CORS → 外殼代查；哪個抓不到那一項就是 null）──
  const CWA = "https://www.cwa.gov.tw";
  const WARN_JS = CWA + "/Data/js/warn/Warning_Content.js", EQ_LIST = CWA + "/V8/C/E/MOD/EQ_ROW.html";
  const TY_JS = CWA + "/Data/js/typhoon/TY_NEWS-Data.js", DGPA_URL = "https://www.dgpa.gov.tw/typh/daily/nds.html";
  const JS_STR = "'((?:[^'\\\\]|\\\\.)*)'";
  const jsUnescape = s => s.replace(/\\n/g, "\n").replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  // 跟 BeautifulSoup get_text(分隔, strip=True) 一樣：每段文字去頭尾空白、空的不要、用分隔接起來（註解、script 不算）
  const textOf = (html, sep = " ") => html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "")
    .split(/<[^>]*>/).map(s => unHtml(s).trim()).filter(s => s).join(sep);
  const cells = tr => [...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m => textOf(m[1]));
  const rowsOf = html => html.replace(/<!--[\s\S]*?-->/g, "").split(/<tr\b/i).slice(1).map(s => s.split(/<\/tr>/i)[0]);
  const getText = async url => { const r = await http(url); if (r.status >= 400) throw new PhoneError(`HTTP ${r.status}`); return r.body; };
  function parseCwaWarnings(js) {
    const pat = new RegExp("'(\\w+)'\\s*:\\s*\\{\\s*'C'\\s*:\\s*\\{\\s*'title'\\s*:\\s*" + JS_STR + "\\s*,\\s*'issued'\\s*:\\s*" + JS_STR +
      "\\s*,\\s*'validto'\\s*:\\s*" + JS_STR + "\\s*,\\s*'content'\\s*:\\s*" + JS_STR, "g");
    return [...js.matchAll(pat)].map(([, id, title, issued, validto, content]) => ({id, title: jsUnescape(title), issued, validto,
      content: jsUnescape(content).trim().replace(/^發布時間[:：]\s*\S+\s+\S+\s*/, "").trim()}));
  }
  function parseEarthquakes(html) {
    const out = [];
    for (const tr of rowsOf(html)) {
      const tds = cells(tr), txt = tds.join(" ");
      const mT = /(\d{2}\/\d{2} \d{2}:\d{2})/.exec(txt), mM = /規模\s*([\d.]+)/.exec(txt);
      if (!(mT && mM)) continue;
      const mP = /地點\s*(.+?)\s*深度/.exec(txt), mD = /深度\s*([\d.]+)\s*km/.exec(txt), mI = /(\d)\s*級/.exec(txt);
      const place = mP ? mP[1] : "", short = /\(位於(.+?)\)/.exec(place), a = /<a\b[^>]*\bhref="([^"]*)"/i.exec(tr);
      const dep = mD ? parseFloat(mD[1]) : NaN;
      out.push({no: tds.length && tds[0] !== "小區域" ? tds[0] : "", local: !!(tds.length && tds[0] === "小區域"),
        time: mT[1], intensity: mI ? +mI[1] : null, mag: parseFloat(mM[1]), depth: isFinite(dep) ? dep : null, place,
        where: short ? short[1] : place, url: a && a[1].startsWith("/") ? CWA + unHtml(a[1]) : ""});
    }
    return out;
  }
  const haversine = (la1, lo1, la2, lo2) => { const p = Math.PI / 180;
    const a = Math.sin((la2 - la1) * p / 2) ** 2 + Math.cos(la1 * p) * Math.cos(la2 * p) * Math.sin((lo2 - lo1) * p / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(a)); };
  async function earthquakes() {
    try { const eq = parseEarthquakes(await getText(EQ_LIST)); if (eq.length) return eq; } catch (e) { /* 改用 USGS */ }
    // 備援：USGS（只有規模 4 以上，沒有震度）
    const j = await getJson("https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&minlatitude=21&maxlatitude=26.5" +
      "&minlongitude=119&maxlongitude=123&minmagnitude=4&limit=15&orderby=time");
    const XY = window.LIFE_META.county_xy || {};
    return (j.features || []).map(f => {
      const p = f.properties, [lon, lat, dep] = f.geometry.coordinates;
      const t = new Date(p.time + 8 * 3600000), z = n => String(n).padStart(2, "0");
      const near = Object.keys(XY).reduce((b, c) => (b === null || haversine(lat, lon, ...XY[c]) < haversine(lat, lon, ...XY[b]) ? c : b), null);
      return {no: "", local: false, time: `${z(t.getUTCMonth() + 1)}/${z(t.getUTCDate())} ${z(t.getUTCHours())}:${z(t.getUTCMinutes())}`,
        intensity: null, mag: p.mag == null ? null : p.mag, depth: dep, place: `${near}附近(USGS)`, where: `${near}附近`, url: p.url || ""};
    });
  }
  function parseTyphoons(js) {
    const m = /TY_LIST_1\['C'\]\s*=\s*([\s\S]+?);\s*\n/.exec(js);
    if (!m) return [];
    const html = [...m[1].matchAll(new RegExp(JS_STR, "g"))].map(x => jsUnescape(x[1])).join("");
    // div.panel：class 裡有「panel」這個字（panel-heading、panel-body 不算）
    const PANEL = /^<div\b[^>]*\bclass="(?:[^"]*\s)?panel(?:\s[^"]*)?"/i;
    return html.split(/(?=<div\b[^>]*\bclass="(?:[^"]*\s)?panel(?:\s[^"]*)?")/i).filter(s => PANEL.test(s)).map(panel => {
      const a = /<a\b[^>]*>([\s\S]*?)<\/a>/i.exec(panel), ah = a ? a[1] : "";
      const span = cls => { const s = new RegExp(`<span\\b[^>]*class="(?:[^"]*\\s)?${cls}(?:\\s[^"]*)?"[^>]*>([\\s\\S]*?)</span>`, "i").exec(ah); return s ? textOf(s[1], "") : ""; };
      const head = a ? textOf(ah) : "", en = /國際命名\s*(\S+)/.exec(head), no = /編號第\s*(\d+)\s*號/.exec(head);
      const bi = panel.search(/<[a-z]+\b[^>]*class="(?:[^"]*\s)?panel-body(?:\s[^"]*)?"/i);
      return {name: span("fa-blue"), strength: span("fa-red"), en: en ? en[1] : "", no: no ? no[1] : "", desc: bi >= 0 ? textOf(panel.slice(bi), "") : ""};
    });
  }
  async function closures() {
    const html = await getText(DGPA_URL), rows = [];
    for (const tr of rowsOf(html)) {
      const tds = cells(tr);
      if (tds.length === 2 && tds[0] && !tds[0].includes("縣市名稱") && tds[0].length <= 12) rows.push([tds[0], tds[1]]);
    }
    const m = /更新時間[:：]?\s*([\d/]+\s*[\d:]+)/.exec(textOf(html));
    return {rows, upd: m ? m[1] : ""};
  }
  const within = (p, ms) => Promise.race([p.catch(() => null), new Promise(r => setTimeout(() => r(null), ms))]);
  H.alerts = async q => {
    const o = {force: !!q.refresh, noStale: true};
    const [cl, ty, wn, eq] = await Promise.all([
      within(cached("al_cl", 300, closures, o), 12000),
      within(cached("al_ty", 600, async () => parseTyphoons(await getText(TY_JS)), o), 12000),
      within(cached("al_wn", 300, async () => parseCwaWarnings(await getText(WARN_JS)), o), 12000),
      within(cached("al_eq", 300, earthquakes, o), 12000)]);
    const t = new Date(Date.now() + 8 * 3600000), z = n => String(n).padStart(2, "0");
    return {cl, ty, wn, eq, now: `${t.getUTCFullYear()}/${z(t.getUTCMonth() + 1)}/${z(t.getUTCDate())} ${z(t.getUTCHours())}:${z(t.getUTCMinutes())}`};
  };

  // ── 停水停電（第 2 步，12/05）：daily.parse_power_zip／parse_water／power_for／water_for＋api.api_outage 照搬 ──
  // 台電停電是 zip（每個區處一個 CSV）→ 外殼 1.1 起 X-Want: base64 代查，手機自己解壓（DecompressionStream deflate-raw）
  const POWER_URL = "https://service.taipower.com.tw/data/opendata/apply/file/d077004/001.zip";
  const WATER_URL = "https://web.water.gov.tw/wateroffapi/openData/export/json";
  const WDN = "一二三四五六日";
  const twS = s => String(s || "").replace(/臺/g, "台").trim();
  function twClock() {
    const t = new Date(Date.now() + 8 * 3600000), z = n => String(n).padStart(2, "0");
    return {day: `${t.getUTCFullYear()}-${z(t.getUTCMonth() + 1)}-${z(t.getUTCDate())}`, hm: `${z(t.getUTCHours())}:${z(t.getUTCMinutes())}`};
  }
  async function unzip(bytes) {
    // 只讀中央目錄：{檔名: Uint8Array}（存檔方式 0 不壓縮、8 deflate）
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let e = bytes.length - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new PhoneError("停電資料檔壞了，等一下再試");
    const out = {}, dec = new TextDecoder();
    for (let i = 0, p = v.getUint32(e + 16, true), n = v.getUint16(e + 10, true); i < n; i++) {
      const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true);
      const name = dec.decode(bytes.subarray(p + 46, p + 46 + nl)), lh = v.getUint32(p + 42, true);
      p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
      const st = lh + 30 + v.getUint16(lh + 26, true) + v.getUint16(lh + 28, true), raw = bytes.subarray(st, st + size);
      out[name] = method === 0 ? raw : new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
    }
    return out;
  }
  function csvRows(text) {
    // 跟 Python csv.reader 一樣：雙引號包起來的欄位可以有逗號、換行，"" 是一個引號
    const rows = []; let row = [], f = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
      else if (c === '"') q = true;
      else if (c === ",") { row.push(f); f = ""; }
      else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
      else f += c;
    }
    if (f || row.length) { row.push(f); rows.push(row); }
    return rows;
  }
  const SPAN = /(\d{4})\/(\d{1,2})\/(\d{1,2})\s*(\d{1,2}:\d{2})\s*~\s*(\d{1,2}:\d{2})/;
  async function fetchPower(today) {
    const r = await http(POWER_URL, {headers: {"X-Want": "base64"}, timeout: 60000});
    if (!r.b64) throw new PhoneError("停電要把生活助手 App 更新到 1.1 以上才查得到");
    if (r.status >= 400) throw new PhoneError(`台電資料暫時有問題（HTTP ${r.status}）`);
    const bin = atob(r.body), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const files = await unzip(bytes), groups = new Map(), z = n => String(n).padStart(2, "0");
    for (const [n, data] of Object.entries(files)) {
      if (!/^\d+\.csv$/.test(n)) continue;
      for (const row of csvRows(new TextDecoder().decode(data).replace(/^\uFEFF/, ""))) {
        if (row.length < 6 || row[0] === "營業區處") continue;
        for (const span of [row[3], row[4]]) {
          const m = SPAN.exec(span || "");
          if (!m) continue;
          const d = `${m[1]}-${z(+m[2])}-${z(+m[3])}`;
          if (d < today) continue;
          const k = [row[1], d, m[4], m[5]].join("|");
          if (!groups.has(k)) groups.set(k, {office: row[0], id: row[1], work: row[2], date: d, start: m[4], end: m[5], areas: []});
          const g = groups.get(k);
          if (row[5] && !g.areas.includes(row[5])) g.areas.push(row[5]);
        }
      }
    }
    return [...groups.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  }
  async function fetchWater() {
    const nn = v => (v === null || v === undefined || v === "null" || v === "[]" ? "" : String(v).replace(/^\[+|\]+$/g, ""));
    const dt = s => (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(s || "") ? s : null);
    const rows = (await getJson(WATER_URL)).map(x => ({id: x["案件編號"] || "", start: dt(x["案件日期時間"]), end: dt(x["恢復日期時間"]),
      type: x["案件類型"] || "", county: x["影響縣市"] || "", district: x["影響行政區"] || "", area: nn(x["停水地區"]),
      reason: nn(x["停水原因"]), low: nn(x["降壓地區"]), homes: x["影響戶數"] || "", tel: x["連絡電話"] || "", office: x["場所"] || ""}));
    return rows.sort((a, b) => ((a.start || "9") < (b.start || "9") ? -1 : (a.start || "9") > (b.start || "9") ? 1 : 0));
  }
  const matchPlace = (text, county, district, kw) => {
    const t = twS(text);
    return (!county || t.includes(twS(county)) || t.slice(0, 4).includes(twS(county).slice(0, 2))) &&
      (!district || t.includes(twS(district))) && (!kw || t.includes(twS(kw)));
  };
  function powerFor(rows, county, district, kw, now) {
    const out = [];
    for (const g of rows) {
      if (now && g.date === now.day && g.end < now.hm) continue;   // 今天已經結束的
      const areas = g.areas.filter(a => matchPlace(a, county, district, kw));
      if (areas.length) out.push(Object.assign({}, g, {areas}));
    }
    return out;
  }
  function waterFor(rows, county, district, kw, today) {
    const now = today + " 00:00:00";
    return rows.filter(w => !(w.end && w.end < now) && twS(county) === twS(w.county) &&
      (!district || (twS(w.district) + twS(w.area)).includes(twS(district))) &&
      (!kw || twS(`${w.county}${w.district}${w.area}${w.low}`).includes(twS(kw))));
  }
  const dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
  function whenText(d, today) {
    const n = dayDiff(d, today), dd = new Date(Date.parse(d));
    return n === 0 ? "今天" : n === 1 ? "明天" : n === 2 ? "後天" : `${dd.getUTCMonth() + 1}/${dd.getUTCDate()}(${WDN[(dd.getUTCDay() + 6) % 7]})`;
  }
  H.outage = async q => {
    const county = q.county || "臺南市", district = q.district || "", kw = String(q.kw || "").trim();
    const now = twClock(), o = {force: !!q.refresh};
    const [pw, wt] = await Promise.all([
      within(cached("out_pw", 3600, () => fetchPower(now.day), o), 25000),
      within(cached("out_wt", 600, fetchWater, o), 25000)]);
    const p = pw === null ? null : powerFor(pw, county, district, kw, now).map(g => Object.assign(g, {when: whenText(g.date, now.day), soon: dayDiff(g.date, now.day) <= 1})).slice(0, 80);
    const w = wt === null ? null : waterFor(wt, county, district, kw, now.day).map(x => Object.assign({}, x,
      {span: x.start && x.end ? `${x.start.slice(5, 10).replace("-", "/")} ${x.start.slice(11, 16)}~${x.end.slice(5, 10).replace("-", "/")} ${x.end.slice(11, 16)}` : "—"}));
    return {power: p, water: w, taipei: twS(county) === "台北市", time: now.hm};
  };

  // ── 今天要注意（第 2 步，12/05）：api.api_mine 照搬。畫面只送垃圾車常用點、停水停電地區、繳費、訂閱（公車、漫畫電腦版也沒送） ──
  const addDays = (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
  const wdOf = d => (new Date(Date.parse(d)).getUTCDay() + 6) % 7;   // 跟 Python weekday() 一樣：一＝0
  function outageAlerts(pw, wt, now, county, district, kw, days = 2) {
    const today = now.day, end = addDays(today, days);
    const p = powerFor(pw || [], county, district, kw, now).filter(g => g.date <= end);
    const w = waterFor(wt || [], county, district, kw, today).filter(x => x.start && x.start.slice(0, 10) <= end);
    const out = [], byday = new Map();
    for (const g of p) { if (!byday.has(g.date)) byday.set(g.date, []); byday.get(g.date).push(g); }
    for (const d of [...byday.keys()].sort()) {
      const gs = byday.get(d), n = dayDiff(d, today), dd = new Date(Date.parse(d));
      const when = n === 0 ? "今天" : n === 1 ? "明天" : `${dd.getUTCMonth() + 1}/${dd.getUTCDate()}`;
      const span = `${gs.map(g => g.start).sort()[0]}~${gs.map(g => g.end).sort().pop()}`;
      out.push({icon: "⚡", text: `${when} ${span} 你這區有 ${gs.length} 處計畫停電`});
    }
    for (const x of w.slice(0, 3)) out.push({icon: "💧", text: `${x.start.slice(5, 10).replace("-", "/")} ${x.start.slice(11, 16)} 起停水:${x.area.slice(0, 60)}`});
    return out;
  }
  function nextVisit(p, now, skip) {
    if (!p.time) return null;
    const days = new Set(p.garbage && p.garbage.length ? p.garbage : [0, 1, 2, 3, 4, 5, 6]);
    for (let off = 0; off < 8; off++) {
      const d = addDays(now.day, off);
      if (days.has(wdOf(d)) && !skip.has(d) && (off || p.time >= now.hm)) return [d, p.time];
    }
    return null;
  }
  const garbageNext = async (p, now, city) => nextText(p, now, await stopDays(city, now.day));

  // ── 垃圾車（第 2 步，12/11）：api.api_garbage／api_garbage_route＋daily.near_points／days_text／parse_trucks 照搬 ──
  // 清運點：台南原始資料是 27.8 MB 的網頁 → GitHub Actions 每週一整理成精簡檔放 Pages（tools/garbage.py），手機直接 fetch（Pages 有 CORS）
  // 路上的垃圾車（新北、台中）：即時資料，外殼代查，60 秒
  const GDATA = "https://tyu55tw1.github.io/life/data/garbage/";
  const GFILE = {"臺南市": "tainan", "臺北市": "taipei", "新北市": "ntpc"};
  const TRUCK_URL = {"新北市": "https://data.ntpc.gov.tw/api/datasets/28AB4122-60E1-4065-98E5-ABCCB69AACA6/json?size=1000",
    "臺中市": "https://newdatacenter.taichung.gov.tw/api/v1/no-auth/resource.download?rid=c923ad20-2ec6-43b9-b3ab-54527e99f7bc"};
  const dayList = s => s == null ? null : String(s).split("").map(Number);
  async function garbagePts(city) {
    return cached("gpts:" + city, 86400, async () => {
      let r;
      try { r = await fetch(GDATA + GFILE[city] + ".json"); } catch (e) { throw new PhoneError("垃圾車資料連不上（手機有沒有網路？）"); }
      if (!r.ok) throw new PhoneError(`垃圾車資料暫時抓不到（HTTP ${r.status}），等一下再試`);
      const j = await r.json(), F = j.fields || [];
      return (j.rows || []).map(x => {
        const o = {};
        F.forEach((k, i) => { o[k] = x[i]; });
        return {area: o.area || "", village: o.village || "", route: o.route || "", order: o.order || 0, name: o.name || "", time: o.time || "",
          lat: o.lat, lon: o.lon, garbage: dayList(o.g) || [], recycle: dayList(o.r) || [], food: dayList(o.f), memo: o.memo || ""};
      });
    });
  }
  const daysText = d => { d = [...(d || [])].sort(); return d.length === 7 ? "每天" : d.length ? d.map(i => WDN[i]).join("、") : "—"; };
  async function stopDays(city, today) {   // daily.garbage_stop_days：宣布「停止上班」那天垃圾車停收（只停課不算）
    const stop = new Set();
    const cl = city ? await within(cached("al_cl", 300, closures), 8000) : null;
    for (const [name, text] of (cl && cl.rows) || []) {
      if (name.replace(/台/g, "臺") !== city.replace(/台/g, "臺")) continue;
      if (text.includes("今天停止上班")) stop.add(today);
      if (text.includes("明天停止上班")) stop.add(addDays(today, 1));
    }
    return stop;
  }
  function nextText(p, now, stop) {   // api.garbage_next（停收日先算好傳進來）
    const today = now.day, nv = nextVisit(p, now, stop), n = nv ? dayDiff(nv[0], today) : null, gdays = new Set(p.garbage && p.garbage.length ? p.garbage : [0, 1, 2, 3, 4, 5, 6]);
    const dd = nv && new Date(Date.parse(nv[0]));
    const when = !nv ? "—" : `${n === 0 ? "今天" : n === 1 ? "明天" : n === 2 ? "後天" : `${dd.getUTCMonth() + 1}/${dd.getUTCDate()}(${WDN[wdOf(nv[0])]})`} ${nv[1]}`;
    const gToday = gdays.has(wdOf(today)), tomorrow = addDays(today, 1);
    return {name: p.name || "", when, today: stop.has(today) && gToday ? "stop" : gToday ? "yes" : "no", recycle: (p.recycle || []).includes(wdOf(today)),
      tomorrow_stop: stop.has(tomorrow) && gdays.has(wdOf(tomorrow))};
  }
  function parseTrucks(city, rows) {
    const out = [];
    for (const x of Array.isArray(rows) ? rows : []) {
      let lat, lon, m;
      if (city === "臺中市") { lat = parseFloat(x.Y); lon = parseFloat(x.X); m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)$/.exec(x.time || ""); }
      else { lat = parseFloat(x.latitude); lon = parseFloat(x.longitude); m = /^(\d{4})\/(\d\d)\/(\d\d) (\d\d):(\d\d):(\d\d)$/.exec(x.time || ""); }
      if (!isFinite(lat) || !isFinite(lon) || !m) continue;
      out.push({car: x.car || "", line: x.lineid || "", where: x.location || "", lat, lon, t: Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6])});
    }
    return out;
  }
  H.garbage = async q => {
    const city = q.city || "臺南市", lat = parseFloat(q.lat), lon = parseFloat(q.lon);
    if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new PhoneError("沒有位置:請按「用我的位置」或到設定把「家」設好");
    const radius = Math.max(100, Math.min(2000, parseInt(parseFloat(q.r || 500), 10) || 500)), now = twClock();
    const out = {city, points: null, trucks: null, stop_today: false, stop_tomorrow: false};
    const stop = await stopDays(city, now.day);
    out.stop_today = stop.has(now.day); out.stop_tomorrow = stop.has(addDays(now.day, 1));
    if (GFILE[city]) {
      const near = [];
      for (const p of await garbagePts(city)) {
        if (Math.abs(p.lat - lat) > 0.05 || Math.abs(p.lon - lon) > 0.05) continue;
        const d = haversine(lat, lon, p.lat, p.lon);
        if (d <= radius / 1000) near.push(Object.assign({}, p, {dist: d}));
      }
      near.sort((a, b) => a.dist - b.dist);
      out.points = near.slice(0, 40).map(p => Object.assign(p, {next: nextText(p, now, stop), days_g: daysText(p.garbage),
        days_r: daysText(p.recycle), days_f: p.food && p.food.length ? daysText(p.food) : ""}));
    }
    if (TRUCK_URL[city]) {
      const rows = await within(cached("truck:" + city, 60, async () => parseTrucks(city, await getJson(TRUCK_URL[city], {timeout: 30000}))), 30000);
      const tw = Date.now() + 8 * 3600000, z = n => String(n).padStart(2, "0");
      out.trucks = rows === null ? [] : rows.filter(t => tw - t.t <= 30 * 60000).map(t => Object.assign({}, t, {dist: haversine(lat, lon, t.lat, t.lon)}))
        .sort((a, b) => a.dist - b.dist).filter(t => t.dist <= 3).slice(0, 15)
        .map(t => { const d = new Date(t.t); return {car: t.car, line: t.line, where: t.where, lat: t.lat, lon: t.lon, time: `${z(d.getUTCHours())}:${z(d.getUTCMinutes())}`, dist: t.dist}; });
    }
    return out;
  };
  H.garbage_route = async q => {
    const city = q.city || "臺南市", route = q.route || "";
    if (!GFILE[city] || !route) throw new PhoneError("沒有這條路線");
    const now = twClock();
    const rows = (await garbagePts(city)).filter(p => p.route === route)
      .sort((a, b) => ((a.time || "99") < (b.time || "99") ? -1 : (a.time || "99") > (b.time || "99") ? 1 : (a.order || 0) - (b.order || 0)));
    return {route, city, now: now.hm, points: rows.slice(0, 200).map(p => ({name: p.name, time: p.time, area: p.area, village: p.village, lat: p.lat, lon: p.lon})),
      days_g: rows.length ? daysText(rows[0].garbage) : "", days_r: rows.length ? daysText(rows[0].recycle) : ""};
  };

  // ── 國道（第 2 步，12/11）：daily.parse_sections／parse_live／parse_events／route_sections／trip／speed_color＋api.api_fw_roads／api_fw 照搬 ──
  // 高公局 1968 公開檔（免金鑰、沒有 CORS → 外殼代查）。路段清單一天（存手機）、即時 60 秒。XML 用正規式拆（測試環境沒有 DOMParser）
  const FREEWAY = "https://tisvcloud.freeway.gov.tw/history/motc20/";
  const FW_DIR = {N: "北向", S: "南向", E: "東向", W: "西向"};
  const CN_NUM = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10};
  const xmlUn = s => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  function xt(block, path, dflt = "") {   // ElementTree 的 find(path).text.strip()
    let cur = block;
    for (const tag of path.split("/")) {
      const m = new RegExp(`<${tag}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${tag}>)`).exec(cur || "");
      if (!m) return dflt;
      cur = m[1] || "";
    }
    return xmlUn(cur).trim() || dflt;
  }
  const xblocks = (xml, tag) => xml.match(new RegExp(`<${tag}>[\\s\\S]*?</${tag}>`, "g")) || [];
  const fwKm = s => { const m = /^\s*(\d+)K\+?(\d+)?/.exec(String(s || "")); return m ? +m[1] + (+(m[2] || 0)) / 1000 : 0; };
  function roadKey(name) {   // 「國道一號」→ 國道1號
    const s = String(name || "").trim(), m = /^國道([一二三四五六七八九十]+)(.*)$/.exec(s);
    if (!m) return s;
    const n = m[1], v = n.startsWith("十") && n.length > 1 ? 10 + (CN_NUM[n.slice(1)] || 0) : (CN_NUM[n] || 0);
    return `國道${v}${m[2]}`;
  }
  async function fwText(f) {
    const r = await http(FREEWAY + f, {timeout: 30000});
    if (r.status >= 400) throw new PhoneError(`高公局路況網站暫時有問題（HTTP ${r.status}），等一下再試`);
    return r.body;
  }
  const fwStatic = () => cached("fw_sec", 86400, async () => {
    const out = {};
    for (const s of xblocks(await fwText("Section.xml"), "Section")) {
      const id = xt(s, "SectionID");
      if (!id) continue;
      out[id] = {id, name: xt(s, "SectionName"), road: roadKey(xt(s, "RoadName")), dir: xt(s, "RoadDirection"), start: xt(s, "RoadSection/Start"),
        end: xt(s, "RoadSection/End"), km0: fwKm(xt(s, "SectionMile/StartKM")), km1: fwKm(xt(s, "SectionMile/EndKM")),
        length: parseFloat(xt(s, "SectionLength", "0")) || 0, limit: parseInt(xt(s, "SpeedLimit", "0"), 10) || 0};
    }
    if (!Object.keys(out).length) throw new PhoneError("高公局路段資料是空的，等一下再試");
    return out;
  }, {persist: true});
  const fwLive = force => cached("fw_live", 60, async () => {
    const [lt, ev] = await Promise.all([fwText("LiveTraffic.xml"), fwText("LiveEvents.xml")]);
    const live = {};
    for (const x of xblocks(lt, "LiveTraffic")) {
      const sp = parseInt(xt(x, "TravelSpeed", "-1"), 10), tm = parseInt(xt(x, "TravelTime", "-1"), 10);
      if (isNaN(sp) || isNaN(tm)) continue;
      live[xt(x, "SectionID")] = {speed: sp, time: tm, level: xt(x, "CongestionLevel")};
    }
    const events = xblocks(ev, "LiveEvent").map(e => {
      const fe = (/<FreeExpressHighway>[\s\S]*?<\/FreeExpressHighway>/.exec(xt(e, "Location") ? e : "") || [null])[0];
      return {title: xt(e, "EventTitle"), desc: xt(e, "Description"), type: xt(e, "EventType"), road: fe ? roadKey(xt(fe, "Road")) : "",
        dir: fe ? xt(fe, "Direction") : "", km0: fe ? fwKm(xt(fe, "StartKM")) : 0, km1: fe ? fwKm(xt(fe, "EndKM")) : 0,
        impact: xt(e, "Impact/Description"), lanes: xt(e, "Impact/BlockedLanes"), time: xt(e, "PublishTime").slice(0, 16).replace("T", " ")};
    });
    return {live, events};
  }, {force});
  const routeSections = (sec, road, d) => Object.values(sec).filter(s => s.road === road && s.dir === d)
    .sort((a, b) => (d === "N" || d === "W" ? b.km0 - a.km0 : a.km0 - b.km0));
  const speedColor = (v, limit = 100) => v == null || v < 0 ? "#888888" : v >= Math.min(80, limit * 0.8) ? "#1f9d55" : v >= 60 ? "#d6a400" : v >= 40 ? "#ee7d1a" : "#d63a3a";
  function fwTrip(segs, live) {   // 有即時用即時、沒有用速限估
    let ts = 0, km = 0, slow = 0;
    for (const s of segs) {
      const lv = live[s.id] || {};
      let t = lv.time ?? -1;
      if (t <= 0) t = s.length / Math.max(s.limit || 90, 1) * 3600;
      ts += t; km += s.length;
      const sp = lv.speed ?? -1;
      if (sp >= 0 && sp < 60) slow++;
    }
    return {min: ts / 60, km, speed: ts ? km / (ts / 3600) : 0, slow};
  }
  const roadOrder = r => { const m = /\d+/.exec(r); return [r.startsWith("國道") ? 0 : 1, m ? +m[0] : 99, r]; };
  const cmpArr = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return 0; };
  H.fw_roads = async () => {
    const sec = await fwStatic(), all = Object.values(sec), out = {};
    for (const road of [...new Set(all.map(s => s.road))].sort((a, b) => cmpArr(roadOrder(a), roadOrder(b)))) {
      const dirs = {};
      for (const d of [...new Set(all.filter(s => s.road === road).map(s => s.dir))].sort((a, b) => "SNEW".indexOf(a) - "SNEW".indexOf(b))) {
        const segs = routeSections(sec, road, d);
        if (segs.length) dirs[d] = [segs[0].start, ...segs.map(s => s.end)];
      }
      if (Object.keys(dirs).length) out[road] = dirs;
    }
    return {roads: out, dir_name: FW_DIR};
  };
  H.fw = async q => {
    const road = q.road || "", d = q.dir || "", a = q.from || "", b = q.to || "";
    const segs = routeSections(await fwStatic(), road, d);
    const names = segs.length ? [segs[0].start, ...segs.map(s => s.end)] : [];
    if (!names.includes(a) || !names.includes(b) || names.indexOf(a) >= names.indexOf(b)) throw new PhoneError("這個路段找不到,請重新設定起訖");
    const lv = await within(fwLive(!!q.refresh), 30000), live = (lv && lv.live) || {}, events = (lv && lv.events) || [];
    const part = segs.slice(names.indexOf(a), names.indexOf(b)), tr = fwTrip(part, live);
    const lo = Math.min(...part.map(s => Math.min(s.km0, s.km1))), hi = Math.max(...part.map(s => Math.max(s.km0, s.km1)));
    const dname = FW_DIR[d] || "", hot = x => x.type === "1" || x.title.includes("事故");
    const evs = events.filter(x => x.road === road && (!x.dir || x.dir.includes(dname) || x.dir.includes("雙向")) && lo - 0.5 <= x.km0 && x.km0 <= hi + 0.5)
      .sort((x, y) => (hot(x) === hot(y) ? x.km0 - y.km0 : hot(x) ? -1 : 1));
    const rows = part.map(s => { const v = (live[s.id] || {}).speed ?? -1; return {a: s.start, b: s.end, speed: v, limit: s.limit, col: speedColor(v, s.limit)}; });
    return {min: tr.min, km: tr.km, speed: tr.speed, slow: tr.slow, rows, live: Object.keys(live).length > 0,
      events: evs.slice(0, 12).map(x => Object.assign({}, x, {hot: hot(x)})), time: twClock().hm};
  };

  // ── 停車（第 2 步，12/11）：api.api_parking／_parking_tdx／tdx_parks／tdx_park_spaces／tdx_park_avail＋life.parse_parking_desc／avail 照搬 ──
  // 台北市：台北市政府交通局公開檔（沒有 CORS → 外殼代查；清單一天、剩餘 60 秒）。其他縣市：TDX（清單、格數一天存手機，剩餘 90 秒）
  const PARK_DESC_URL = "https://tcgbusfs.blob.core.windows.net/blobtcmsv/TCMSV_alldesc.json";
  const PARK_AVAIL_URL = "https://tcgbusfs.blob.core.windows.net/blobtcmsv/TCMSV_allavailable.json";
  const TDX_CITY = {"臺北市": "Taipei", "新北市": "NewTaipei", "桃園市": "Taoyuan", "臺中市": "Taichung", "臺南市": "Tainan", "高雄市": "Kaohsiung",
    "基隆市": "Keelung", "新竹市": "Hsinchu", "新竹縣": "HsinchuCounty", "苗栗縣": "MiaoliCounty", "彰化縣": "ChanghuaCounty", "南投縣": "NantouCounty",
    "雲林縣": "YunlinCounty", "嘉義市": "Chiayi", "嘉義縣": "ChiayiCounty", "屏東縣": "PingtungCounty", "宜蘭縣": "YilanCounty",
    "花蓮縣": "HualienCounty", "臺東縣": "TaitungCounty", "金門縣": "KinmenCounty", "澎湖縣": "PenghuCounty", "連江縣": "LienchiangCounty"};
  const PARK_MOTOR = new Set([2, 3]), PARK_SKIP = new Set([4, 5, 6]);   // TDX SpaceType：2 機車、3 重機；4～6 腳踏車、大客車、大貨車不算汽車格
  const pf = (v, d = null) => { const x = parseFloat(String(v ?? "").replace(/,/g, "").trim()); return isFinite(x) ? x : d; };   // life._f
  const tdxZh = x => x && typeof x === "object" ? String(x.Zh_tw || "").replace(/臺/g, "台") : String(x || "");
  async function bodyJson(url, opt) {
    const r = await http(url, opt);
    if (r.status >= 400) throw new PhoneError(`停車資料網站暫時有問題（HTTP ${r.status}），等一下再試`);
    try { return JSON.parse(r.body.replace(/^﻿/, "")); } catch (e) { throw new PhoneError("停車資料看不懂，等一下再試"); }
  }
  const tpeParks = () => cached("park_tpe", 86400, async () => (((await bodyJson(PARK_DESC_URL, {timeout: 40000})).data || {}).park || []).map(p => {
    let lat = null, lon = null;
    for (const e of ((p.EntranceCoord || {}).EntrancecoordInfo || [])) { lat = pf(e.Xcod); lon = pf(e.Ycod); if (lat && lon) break; }   // X＝緯度、Y＝經度
    if (!(lat && lat > 21 && lat < 27 && lon && lon > 118 && lon < 123)) lat = lon = null;
    return {id: p.id || "", area: p.area || "", name: p.name || "", address: p.address || "", tel: p.tel || "", pay: p.payex || "", hours: p.serviceTime || "",
      type: p.type2 || "", total_car: Math.trunc(pf(p.totalcar, 0)), total_motor: Math.trunc(pf(p.totalmotor, 0)), ev: Math.trunc(pf(p.ChargingStation, 0)), lat, lon};
  }));
  const tpeAvail = force => cached("park_tpe_av", 60, async () => {
    const d = (await bodyJson(PARK_AVAIL_URL, {timeout: 20000})).data || {}, av = {};
    for (const p of d.park || []) { const c = pf(p.availablecar, -9), m = pf(p.availablemotor, -9); av[p.id || ""] = [c >= 0 ? Math.trunc(c) : null, m >= 0 ? Math.trunc(m) : null]; }
    const upd = d.UPDATETIME || "", m = /(\d{2}:\d{2}):\d{2}/.exec(upd);
    return {av, upd: m ? m[1] : upd};
  }, {force});
  const tdxList = async (path, key) => { const d = await tdx(path + "?$format=JSON"); return (d && !Array.isArray(d) ? d[key] : d) || []; };
  const tdxParks = city => cached("park_tdx:" + city, 86400, async () => (await tdxList(`v1/Parking/OffStreet/CarPark/City/${city}`, "CarParks")).map(x => {
    const pos = x.CarParkPosition || {};
    const addr = x.Address && typeof x.Address === "object" ? tdxZh(x.Address) : String(x.Address || "").replace(/臺/g, "台");
    return {id: x.CarParkID, name: tdxZh(x.CarParkName), address: addr, area: "", pay: String(x.FareDescription || ""), desc: String(x.Description || ""),
      lat: pos.PositionLat ?? null, lon: pos.PositionLon ?? null, ev: !!x.EVRechargingAvailable, live: !!x.LiveOccuppancyAvailable, tel: "", hours: ""};
  }), {persist: true});
  const spaceSum = ss => ss.reduce((a, s) => a + (parseInt(s.NumberOfSpaces, 10) || 0), 0);
  const tdxSpaces = city => cached("park_sp:" + city, 86400, async () => {
    const out = {};
    for (const x of await tdxList(`v1/Parking/OffStreet/ParkingSpace/City/${city}`, "ParkingSpaces")) {
      const ss = x.Spaces || [];
      out[x.CarParkID] = [spaceSum(ss.filter(s => !PARK_MOTOR.has(s.SpaceType) && !PARK_SKIP.has(s.SpaceType))), spaceSum(ss.filter(s => PARK_MOTOR.has(s.SpaceType)))];
    }
    return out;
  }, {persist: true});
  const tdxAvail = (city, force) => cached("park_av:" + city, 90, async () => {
    const av = {};
    let upd = "";
    for (const x of await tdxList(`v1/Parking/OffStreet/ParkingAvailability/City/${city}`, "ParkingAvailabilities")) {
      const al = x.Availabilities || [];
      if (x.ServiceStatus != null && x.ServiceStatus !== 1) continue;
      if (al.length) {
        const car = al.filter(s => !PARK_MOTOR.has(s.SpaceType) && !PARK_SKIP.has(s.SpaceType)), mot = al.filter(s => PARK_MOTOR.has(s.SpaceType));
        const f = (ss, k) => ss.length ? ss.reduce((a, s) => a + Math.max(0, parseInt(s[k], 10) || 0), 0) : null;
        av[x.CarParkID] = [f(car, "AvailableSpaces"), f(mot, "AvailableSpaces"), f(car, "NumberOfSpaces"), f(mot, "NumberOfSpaces")];
      } else if (x.AvailableSpaces != null && parseInt(x.AvailableSpaces, 10) >= 0) av[x.CarParkID] = [parseInt(x.AvailableSpaces, 10), null, parseInt(x.TotalSpaces, 10) || 0, null];
      const t = String(x.DataCollectTime || "");
      if (t > upd) upd = t;
    }
    return {av, upd: upd.slice(11, 16)};
  }, {force});
  function descTotal(desc, motor) {   // 沒有格數資料時，從說明文字找「小型車28格」「機車 120 格」
    const m = (motor ? /(機車)\D{0,4}(\d+)\s*格/ : /(機車|小型車|汽車)\D{0,4}(\d+)\s*格/).exec(desc);
    return m && (motor || m[1] !== "機車") ? +m[2] : 0;
  }
  const PARK_KEYS = ["name", "area", "address", "tel", "pay", "hours", "ev", "lat", "lon"];
  const pick = (p, ks) => { const o = {}; for (const k of ks) o[k] = p[k]; return o; };
  function parkSort(rows, lat) {   // 有選位置就照距離（far：5 公里內都沒有，還是照距離、畫面說最近的多遠）；沒選位置照空位多到少
    // 12/13 改：之前 5 公里內沒有就改照空位排，選安定（最近的停車場 6.6 公里）看起來像沒反應
    const withD = lat != null ? rows.filter(r => r.dist != null) : [];
    if (!withD.length) return {near: false, far: false, rows: rows.sort((a, b) => (b.avail ?? -1) - (a.avail ?? -1))};
    const near = withD.some(r => r.dist <= 5);
    return {near, far: !near, rows: withD.sort((a, b) => a.dist - b.dist)};
  }
  // 台南市政府停車資訊（12/13）：272 處（公有、民營、路邊智慧停車格），TDX 只有 109 處；沒有 CORS → 外殼代查；不用 TDX 金鑰
  // 查不到（網站掛了）就照舊用 TDX
  const TN_PARK = "https://parkweb.tainan.gov.tw/api/parking.php";
  const tnParks = force => cached("park_tn", 90, () => getJson(TN_PARK, {timeout: 25000}), {force});
  const nn = v => { const x = parseInt(v, 10); return isFinite(x) && x >= 0 ? x : 0; };
  async function tainanParking(lat, lon, kw, ki, area, force) {
    let tn = null;
    try { tn = await tnParks(force); } catch (e) { return null; }
    if (!Array.isArray(tn) || !tn.length) return null;
    const kwt = kw.replace(/臺/g, "台"), rows = [];
    let upd = "";
    for (const x of tn) {
      const [la, lo] = String(x.lnglat || "").split(",").map(Number), okPos = isFinite(la) && isFinite(lo) && la > 20 && lo > 118;
      let name = String(x.name || "").trim();
      if (x.typeName === "智慧停車" && !/路邊/.test(name)) name += "（路邊停車格）";
      const p = {name, area: String(x.zone || ""), address: String(x.address || "").replace(/臺/g, "台"), tel: "",
        pay: String(x.chargeFee || "").trim() || (x.typeName ? x.typeName : ""), hours: String(x.chargeTime || "").trim(), ev: false, lat: okPos ? la : null, lon: okPos ? lo : null};
      if ((area && p.area !== area) || (kwt && !p.name.includes(kwt) && !p.address.includes(kwt))) continue;
      const total = ki ? nn(x.moto_total) + nn(x.motoDis_total) : nn(x.car_total) + nn(x.carDis_total) + nn(x.carWoman_total) + nn(x.carGreen_total);
      const left = ki ? nn(x.moto) + nn(x.motoDis) : nn(x.car) + nn(x.carDis) + nn(x.carWoman) + nn(x.carGreen);
      if (total <= 0) continue;
      const dist = lat != null && p.lat != null ? haversine(lat, lon, p.lat, p.lon) : null;
      rows.push(Object.assign(p, {avail: Math.min(left, total), total, dist}));
      const t = String(x.update_time || "");
      if (t > upd) upd = t;
    }
    const s = parkSort(rows, lat);
    return {rows: s.rows.slice(0, 40), count: s.rows.length, upd: upd.slice(11, 16), near: s.near, far: s.far,
      areas: [...new Set(tn.map(x => String(x.zone || "")).filter(Boolean))].sort(), county: "臺南市", live: true, src: "臺南市政府交通局停車資訊"};
  }
  H.parking = async q => {
    const county = (q.county || "臺北市").replace(/台/g, "臺");
    if (!TDX_CITY[county]) throw new PhoneError("沒有這個縣市");
    const lat = pf(q.lat), lon = pf(q.lon), kw = String(q.q || "").trim(), ki = q.kind === "motor" ? 1 : 0, area = q.area || "", force = !!q.refresh;
    if (county === "臺南市") { const t = await tainanParking(lat, lon, kw, ki, area, force); if (t) return t; }
    const rows = [];
    if (county !== "臺北市") {
      const k = keys();
      if (!k.tdxId || !k.tdxSecret) throw new PhoneError("沒有 TDX 金鑰,只能查台北市");
      const city = TDX_CITY[county];
      const [parks, sp, avr] = await Promise.all([tdxParks(city), within(tdxSpaces(city), 40000), within(tdxAvail(city, force), 40000)]);
      const kwt = kw.replace(/臺/g, "台"), towns = ((window.LIFE_META.towns || {})[county] || []).filter(t => t.length >= 2);
      for (const p of parks) {   // 行政區：地址裡有這個縣市的哪一區（地址常省略「區」字，例如「前鎮」）
        if (p.area_ok) continue;
        const a = p.address.replace(/台/g, "臺");
        p.area = towns.find(t => a.includes(t)) || towns.find(t => a.includes(t.slice(0, -1)) && t.length >= 3) || "";
        p.area_ok = true;
      }
      const spaces = sp || {}, avail = (avr && avr.av) || {};
      for (const p of parks) {
        if ((area && p.area !== area) || (kwt && !p.name.includes(kwt) && !p.address.includes(kwt))) continue;
        const a = avail[p.id];
        const total = (a && a[2 + ki] ? a[2 + ki] : 0) || (spaces[p.id] || [0, 0])[ki] || descTotal(p.desc, ki);
        const left = a ? a[ki] : null;
        if (total <= 0 && left == null) continue;
        const dist = lat != null && p.lat ? haversine(lat, lon, p.lat, p.lon) : null;
        rows.push(Object.assign(pick(p, PARK_KEYS), {avail: left, total: Math.max(total, left || 0), dist}));
      }
      const s = parkSort(rows, lat);
      return {rows: s.rows.slice(0, 40), count: s.rows.length, upd: avr ? avr.upd : "", near: s.near, far: s.far, areas: [...new Set(parks.map(p => p.area).filter(Boolean))].sort(),
        county, live: !!(avr && Object.keys(avr.av).length), src: "交通部 TDX 運輸資料流通服務"};
    }
    const [desc, avr] = await Promise.all([tpeParks(), within(tpeAvail(force), 25000)]);
    const avail = (avr && avr.av) || {};
    for (const p of desc) {
      const total = ki === 0 ? p.total_car : p.total_motor;
      if (total <= 0 || (area && p.area !== area) || (kw && !p.name.includes(kw) && !p.address.includes(kw))) continue;
      const dist = lat != null && p.lat ? haversine(lat, lon, p.lat, p.lon) : null;
      rows.push(Object.assign(pick(p, PARK_KEYS), {avail: (avail[p.id] || [null, null])[ki], total, dist}));
    }
    const s = parkSort(rows, lat);
    return {rows: s.rows.slice(0, 40), count: s.rows.length, upd: avr ? avr.upd : "", near: s.near, far: s.far, areas: [...new Set(desc.map(p => p.area).filter(Boolean))].sort(),
      county, live: Object.keys(avail).length > 0, src: "臺北市政府交通局"};
  };

  // ── 加油、充電（第 2 步，12/11）：api.api_fuel＋daily.parse_cpc／pois（_photon → _overpass → _nominatim）照搬 ──
  // 中油站點（外殼代查，存手機一天）；其他品牌加油站、充電站用 OpenStreetMap（同一個位置一天內共用）。pois 之後附近美食也能用
  const CPC_STN_URL = "https://vipmbr.cpc.com.tw/opendata/getstationinfo";
  const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter"];
  const PHRASE = {restaurant: "restaurant", fast_food: "fast food", cafe: "cafe", food_court: "food court", ice_cream: "ice cream", bar: "bar",
    fuel: "fuel", charging_station: "charging station"};
  const r3 = x => Math.round(x * 1000) / 1000;
  const cpcStations = () => cached("cpc_stn", 86400, async () => {
    const j = await getJson(CPC_STN_URL, {timeout: 60000}), out = [];
    for (const x of Array.isArray(j) ? j : []) {
      const lat = parseFloat(x["緯度"]), lon = parseFloat(x["經度"]);
      if (!isFinite(lat) || !isFinite(lon)) continue;
      out.push({name: "中油 " + String(x["站名"] ?? ""), brand: "中油", lat, lon, addr: `${x["縣市"] ?? ""}${x["鄉鎮區"] ?? ""}${x["地址"] ?? ""}`,
        tel: x["電話"] ?? "", hours: x["營業時間"] ?? "", fuels: [["無鉛92", "92"], ["無鉛95", "95"], ["無鉛98", "98"], ["超柴", "柴油"]].filter(([k]) => x[k] === 1).map(([, n]) => n),
        self: !!(x["刷卡自助"] || x["自助柴油站"]), open: String(x["營業中"] ?? "1") === "1", kind: x["類別"] ?? ""});
    }
    if (!out.length) throw new PhoneError("中油加油站資料是空的，等一下再試");
    return out;
  }, {persist: true});
  async function photon(lat, lon, radius, kinds) {
    const out = {};
    for (const k of kinds) {
      const qs = new URLSearchParams({lat: lat.toFixed(5), lon: lon.toFixed(5), radius: String(Math.max(radius / 1000, 0.1)), limit: "50", osm_tag: `amenity:${k}`, lang: "default"});
      const r = await http("https://photon.komoot.io/reverse?" + qs, {timeout: 15000});
      if (r.status !== 200) return null;
      for (const f of JSON.parse(r.body).features || []) {
        const pr = f.properties || {}, [lo, la] = f.geometry.coordinates, addr = `${pr.street || ""}${pr.housenumber || ""}`, id = `${pr.osm_type}${pr.osm_id}`;
        out[id] = {id, name: pr.name || "", lat: la, lon: lo, tags: Object.assign({amenity: pr.osm_value || k}, addr ? {"addr:street": addr} : {})};
      }
    }
    return Object.values(out);
  }
  async function overpass(lat, lon, radius, kinds) {
    const q = `[out:json][timeout:10];(nwr["amenity"~"^(${kinds.join("|")})$"](around:${radius},${lat.toFixed(5)},${lon.toFixed(5)}););out center 300;`;
    for (const url of OVERPASS) {
      let r;
      try { r = await http(url, {method: "POST", headers: {"Content-Type": "application/x-www-form-urlencoded"}, body: "data=" + encodeURIComponent(q), timeout: 12000}); }
      catch (e) { continue; }
      if (r.status !== 200 || !r.body.trimStart().startsWith("{")) continue;
      const out = [];
      for (const e of JSON.parse(r.body).elements || []) {
        const tg = e.tags || {}, la = e.lat || (e.center || {}).lat, lo = e.lon || (e.center || {}).lon;
        if (la != null) out.push({id: `${e.type}${e.id}`, name: tg["name:zh"] || tg.name || "", tags: tg, lat: la, lon: lo});
      }
      return out;
    }
    return null;
  }
  async function nominatimPois(lat, lon, radius, kinds) {   // Overpass 滿載時的備案：每次最多 50 筆，滿了切四塊再查（每秒最多 1 次）
    const dlat = radius / 111000, dlon = radius / (111000 * Math.max(Math.cos(lat * Math.PI / 180), 0.2)), out = {};
    let last = 0;
    async function ask(kind, la0, lo0, la1, lo1, depth) {
      const wait = 1050 - (Date.now() - last);
      if (wait > 0) await new Promise(r => setTimeout(r, wait));
      last = Date.now();
      const qs = new URLSearchParams({q: `[${PHRASE[kind]}]`, format: "jsonv2", viewbox: `${lo0},${la1},${lo1},${la0}`, bounded: "1", limit: "50", extratags: "1", "accept-language": "zh-TW"});
      const j = await getJson("https://nominatim.openstreetmap.org/search?" + qs, {timeout: 20000});
      for (const x of j) {
        const id = `${x.osm_type}${x.osm_id}`;
        out[id] = {id, name: x.name || "", tags: Object.assign({amenity: x.type || kind}, x.extratags || {}), lat: parseFloat(x.lat), lon: parseFloat(x.lon)};
      }
      if (j.length >= 50 && !depth) {
        const mla = (la0 + la1) / 2, mlo = (lo0 + lo1) / 2;
        for (const [a, b, c, d] of [[la0, lo0, mla, mlo], [la0, mlo, mla, lo1], [mla, lo0, la1, mlo], [mla, mlo, la1, lo1]]) await ask(kind, a, b, c, d, 1);
      }
    }
    for (const k of kinds) await ask(k, lat + dlat, lon - dlon, lat - dlat, lon + dlon, 0);
    return Object.values(out);
  }
  async function pois(lat, lon, radius, kinds) {   // daily.pois：哪個能用就用哪個，依距離排序
    let rows = null;
    for (const fn of [photon, overpass, nominatimPois]) {
      try { rows = await fn(lat, lon, radius, kinds); } catch (e) { rows = null; }
      if (rows) break;
    }
    if (!rows) throw new PhoneError("店家資料的伺服器現在都太忙,等一兩分鐘再重新整理");
    return rows.map(r => Object.assign(r, {dist: haversine(lat, lon, r.lat, r.lon)})).filter(r => r.dist <= radius / 1000 * 1.05).sort((a, b) => a.dist - b.dist);
  }
  const fuelOsm = (lat, lon, radius) => cached(`fosm:${lat},${lon},${radius}`, 86400, () => pois(lat, lon, radius, ["fuel", "charging_station"]));
  H.fuel = async q => {
    const lat = pf(q.lat), lon = pf(q.lon);
    if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new PhoneError("沒有位置:請按「用我的位置」或到設定把「家」設好");
    const radius = Math.max(500, Math.min(10000, Math.trunc(pf(q.r, 3000))));
    if ((q.mode || "fuel") === "fuel") {
      const rows = [];
      for (const s of await cpcStations()) {
        if (Math.abs(s.lat - lat) < 0.1 && Math.abs(s.lon - lon) < 0.1) {
          const dist = haversine(lat, lon, s.lat, s.lon);
          if (dist <= radius / 1000) rows.push(Object.assign({}, s, {dist}));
        }
      }
      if (q.osm) {
        for (const x of (await within(fuelOsm(r3(lat), r3(lon), radius), 30000)) || []) {
          const tg = x.tags, brand = tg.brand || tg.operator || "";
          if (tg.amenity !== "fuel" || brand.includes("中油") || brand.toUpperCase().includes("CPC")) continue;
          rows.push({name: x.name || brand || "加油站", brand, lat: x.lat, lon: x.lon, addr: tg["addr:full"] || tg["addr:street"] || "", tel: tg.phone || "",
            hours: tg.opening_hours || "", fuels: [], self: tg.self_service === "yes", open: true, kind: "", dist: x.dist});
        }
      }
      rows.sort((a, b) => a.dist - b.dist);
      return {rows: rows.slice(0, 30), count: rows.length};
    }
    const out = (await fuelOsm(r3(lat), r3(lon), radius)).filter(x => x.tags.amenity === "charging_station").map(r => {
      const tg = r.tags, swap = (r.name + String(tg.brand || "") + String(tg.operator || "")).toLowerCase().includes("gogoro");
      const sockets = Object.keys(tg).filter(k => k.startsWith("socket:") && k.split(":").length === 2).map(k => k.split(":")[1].toUpperCase()).join("、");
      return {name: r.name || tg.operator || tg.brand || "充電站", lat: r.lat, lon: r.lon, dist: r.dist, swap, sockets, op: tg.operator || tg.brand || "",
        hours: tg.opening_hours || "", addr: tg["addr:street"] || ""};
    });
    return {rows: out.slice(0, 40), count: out.length};
  };

  function clampDay(y, m, d) {
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate(), z = n => String(n).padStart(2, "0");
    return `${y}-${z(m)}-${z(Math.min(Math.max(parseInt(d || 1, 10) || 1, 1), last))}`;
  }
  function nextDue(it, today) {   // daily.next_due：每月(day)、每年(month, day)、單次(date)
    const y = +today.slice(0, 4), m = +today.slice(5, 7);
    if (it.kind === "每月" && it.day !== undefined) { const d = clampDay(y, m, it.day); return d >= today ? d : clampDay(m === 12 ? y + 1 : y, m % 12 + 1, it.day); }
    if (it.kind === "每年" && it.day !== undefined && it.month !== undefined) { const d = clampDay(y, +it.month, it.day); return d >= today ? d : clampDay(y + 1, +it.month, it.day); }
    if (it.kind === "單次" && /^\d{4}-\d\d-\d\d$/.test(it.date || "")) return it.date;
    return null;
  }
  function dueItems(dues, subs, today) {
    const out = [];
    for (const it of dues || []) {
      let d = nextDue(it, today);
      if (d && it.paid === d) {
        if (it.kind === "單次") continue;
        d = nextDue(it, addDays(d, 1));
      }
      if (d) out.push(Object.assign({}, it, {due: d}));
    }
    for (const s of subs || []) {
      const it = {name: `🔁 ${s.name} 扣款 ${Math.round(parseFloat(s.amt) || 0).toLocaleString("en-US")} 元`, kind: s.cycle || "每月",
        day: s.day || 1, month: s.month || 1, before: 2};
      const d = nextDue(it, today);
      if (d) out.push(Object.assign({}, it, {due: d}));
    }
    return out.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0)).map(x => {
      const n = dayDiff(x.due, today), before = parseInt(x.before, 10) || 3;
      return {name: x.name, left: n, md: `${+x.due.slice(5, 7)}/${+x.due.slice(8, 10)}`,
        color: n < 0 || n <= Math.min(before, 3) ? "red" : n <= before ? "amber" : "",
        text: n < 0 ? `已過期 ${-n} 天` : n === 0 ? "就是今天" : `還剩 ${n} 天`};
    });
  }
  H.mine = async (q, b) => {
    b = b || {};
    const now = twClock(), jobs = {};
    const gf = b.garbage_fav;
    if (gf && typeof gf === "object" && !Array.isArray(gf)) jobs.garbage = () => garbageNext(gf, now, gf.city || b.garbage_city || "臺南市");
    if (b.out_county) jobs.outage = async () => {
      const [pw, wt] = await Promise.all([within(cached("out_pw", 3600, () => fetchPower(now.day)), 25000), within(cached("out_wt", 600, fetchWater), 25000)]);
      return outageAlerts(pw, wt, now, b.out_county, b.out_district || "", b.out_kw || "");
    };
    const got = {};
    await Promise.all(Object.entries(jobs).map(([k, fn]) => within(fn(), 8000).then(v => { got[k] = v; })));
    const subs = b.subs || [];
    let dues = [], cost = 0;
    try { dues = dueItems(b.dues, subs, now.day); } catch (e) { dues = []; }
    for (const s of subs) cost += (parseFloat(s.amt) || 0) / (s.cycle === "每年" ? 12 : 1);
    return {bus: null, garbage: got.garbage ?? null, outage: got.outage ?? null, comics: null, dues, sub_cost: cost, time: now.hm};
  };
  // ── 分帳（第 3 步，12/11）：api.api_split＋life.split_bill／settle 照搬（不用上網）──
  const pyRound = x => { const f = Math.floor(x), d = x - f; return d > 0.5 ? f + 1 : d < 0.5 ? f : (f % 2 === 0 ? f : f + 1); };   // Python round：剛好 .5 取偶數
  function settle(paid, owe) {   // 最少轉帳次數的近似解 [[誰, 給誰, 金額]]
    const bal = {};
    for (const p of new Set([...Object.keys(paid), ...Object.keys(owe)])) bal[p] = pyRound((paid[p] || 0) - (owe[p] || 0));
    const cred = Object.entries(bal).filter(([, v]) => v > 0).map(([p, v]) => [p, v]).sort((a, b) => b[1] - a[1]);
    const debt = Object.entries(bal).filter(([, v]) => v < 0).map(([p, v]) => [p, -v]).sort((a, b) => b[1] - a[1]);
    const out = [];
    let i = 0, j = 0;
    while (i < debt.length && j < cred.length) {
      const amt = Math.min(debt[i][1], cred[j][1]);
      if (amt > 0) out.push([debt[i][0], cred[j][0], Math.trunc(amt)]);
      debt[i][1] -= amt; cred[j][1] -= amt;
      if (debt[i][1] <= 0) i++;
      if (cred[j][1] <= 0) j++;
    }
    return out;
  }
  H.split = async (q, b) => {
    b = b || {};
    const members = (b.members || []).filter(m => String(m).trim()).map(m => String(m).slice(0, 12)).slice(0, 20);
    if (members.length < 2) throw new PhoneError("至少要兩個人");
    const items = (b.items || []).filter(it => it && typeof it === "object" && !Array.isArray(it)).slice(0, 60).map(it => ({name: String(it.name || "").slice(0, 20),
      payer: it.payer, amount: parseFloat(it.amount || 0) || 0, share: (it.share || []).filter(m => members.includes(m))}));
    const svc = b.svc ? 0.1 : 0, paid = {}, owe = {};
    for (const m of members) { paid[m] = 0; owe[m] = 0; }
    let total = 0;
    for (const it of items) {
      const amt = (parseFloat(it.amount || 0) || 0) * (1 + svc);
      if (amt <= 0 || !(it.payer in paid)) continue;
      let share = (it.share && it.share.length ? it.share : members).filter(m => m in owe);
      if (!share.length) share = members;
      total += amt; paid[it.payer] += amt;
      for (const m of share) owe[m] += amt / share.length;
    }
    return {total, paid, owe, transfers: settle(paid, owe)};
  };

  // ── 銀行牌告（life.fetch_bank_rates：第一銀行，抓不到改永豐）、除權息預告（life.fetch_dividends：證交所＋櫃買）。都沒有 CORS → 外殼代查 ──
  const FIRSTBANK_URL = "https://ibank.firstbank.com.tw/NetBank/7/0201.html?sh=none";
  const SINOPAC_URL = "https://mma.sinopac.com/ws/share/rate/ws_exchange.ashx";
  const twMdHm = () => { const t = new Date(Date.now() + 8 * 3600000), z = n => String(n).padStart(2, "0"); return `${z(t.getUTCMonth() + 1)}/${z(t.getUTCDate())} ${z(t.getUTCHours())}:${z(t.getUTCMinutes())}`; };
  H.bank = async () => cached("bank", 600, async () => {
    let err = null;
    try {
      // 沒帶中文語言標頭，第一銀行會給英文版（「即期／現鈔」變英文就解析不到）
      const r = await http(FIRSTBANK_URL, {timeout: 15000, headers: {"Accept-Language": "zh-TW,zh;q=0.9,en;q=0.6"}}), rates = {};
      for (const tr of rowsOf(r.body)) {
        const tds = cells(tr);
        if (tds.length < 4) continue;
        const m = /\(([A-Z]{3})\)/.exec(tds[0]), kind = {"即期": "spot", "現鈔": "cash"}[tds[1].trim()];
        if (!(m && kind)) continue;
        const buy = pf(tds[2]), sell = pf(tds[3]);
        if (buy && sell) (rates[m[1]] = rates[m[1]] || {})[kind] = [buy, sell];
      }
      if (Object.keys(rates).length >= 5) return {bank: "第一銀行", rates, time: twMdHm()};
    } catch (e) { err = e; }
    const rates = {};
    for (const [typ, kind] of [["CASH", "cash"], ["REMIT", "spot"]]) {
      const j = await getJson(`${SINOPAC_URL}?exchangeType=${typ}`, {timeout: 15000});
      for (const blk of Array.isArray(j) ? j : [j]) for (const x of (blk && blk.SubInfo) || []) {
        const code = x.DataValue4 || "", buy = pf(x.DataValue2), sell = pf(x.DataValue3);
        if (/^[A-Z]{3}$/.test(code) && buy && sell) (rates[code] = rates[code] || {})[kind] = [buy, sell];
      }
    }
    if (!Object.keys(rates).length) throw new PhoneError(`銀行牌告都抓不到（${err ? err.message : "無資料"}）`);
    return {bank: "永豐銀行", rates, time: twMdHm()};
  });
  function rocDate(s) {   // life.roc_to_date：「115年10月15日」「1151015」「115/10/15」→ "YYYY-MM-DD"
    s = String(s ?? "").trim();
    let y, mo, d;
    if (/^\d+$/.test(s)) { if (s.length !== 6 && s.length !== 7) return null; const t = s.padStart(7, "0"); y = +t.slice(0, 3); mo = +t.slice(3, 5); d = +t.slice(5, 7); }
    else { const m = /(\d{2,3})\D+(\d{1,2})\D+(\d{1,2})/.exec(s); if (!m) return null; [y, mo, d] = [+m[1], +m[2], +m[3]]; }
    const dt = new Date(Date.UTC(y + 1911, mo - 1, d));
    return dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? dt.toISOString().slice(0, 10) : null;
  }
  H.dividends = async () => {
    const rows = await cached("divs", 3600, async () => {
      const out = [], errs = [];
      try {
        const j = await getJson("https://www.twse.com.tw/rwd/zh/exRight/TWT48U?response=json", {timeout: 15000}), f = j.fields || [];
        for (const row of j.data || []) {
          const r = {};
          f.forEach((k, i) => { r[k] = row[i]; });
          const d = rocDate(r["除權除息日期"] || "");
          if (d) out.push({date: d, code: String(r["股票代號"] ?? "").trim(), name: String(r["名稱"] ?? "").trim(), kind: r["除權息"] ?? "",
            cash: pf(r["現金股利"], 0), stock: pf(r["無償配股率"], 0), market: "上市"});
        }
      } catch (e) { errs.push(e); }
      try {
        for (const r of (await getJson("https://www.tpex.org.tw/openapi/v1/tpex_exright_prepost", {timeout: 15000})) || []) {
          const d = rocDate(r.ExRrightsExDividendDate || "");
          if (d) out.push({date: d, code: String(r.SecuritiesCompanyCode ?? "").trim(), name: String(r.CompanyName ?? "").trim(),
            kind: String(r.ExRrightsExDividend || "").replace(/除/g, ""), cash: pf(r.CashDividend, 0), stock: pf(r.StockDividendRatio, 0), market: "上櫃"});
        }
      } catch (e) { errs.push(e); }
      if (!out.length && errs.length) throw errs[0];
      return out;
    });
    const today = twClock().day, from = addDays(today, -3);
    return {rows: rows.filter(x => x.date >= from).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.code < b.code ? -1 : a.code > b.code ? 1 : 0)), today};
  };

  // ── 股票（0.19，12/12）：core.fetch_stock／build_stock、life.fetch_quotes 照搬。證交所即時（mis，沒有 CORS → 外殼代查，不用先拿 cookie）、
  //    證交所日成交（有 CORS，直接查）、Yahoo（外殼代查，僅備援＋走勢圖）。即時報價記憶體 20 秒（跟電腦版一樣），日成交盤中 10 分鐘 ──
  const MIS_API = "https://mis.twse.com.tw/stock/api/getStockInfo.jsp";
  const TWSE_DAY_API = "https://www.twse.com.tw/exchangeReport/STOCK_DAY";
  const STOCK_ZH = (window.LIFE_META || {}).stock_zh || {};
  const STOCK_RNG = Object.values((window.LIFE_META || {}).stock_ranges || {"3個月": "3mo"});
  const twNow = () => { const t = new Date(Date.now() + 8 * 3600000), z = n => String(n).padStart(2, "0");
    return {t, ymd: `${t.getUTCFullYear()}/${z(t.getUTCMonth() + 1)}/${z(t.getUTCDate())}`, hms: `${z(t.getUTCHours())}:${z(t.getUTCMinutes())}:${z(t.getUTCSeconds())}`}; };
  function marketOpen() {   // core.market_open：週一～五 09:00～13:30（國定假日看資料日期）
    const {t} = twNow(), d = t.getUTCDay(), hm = t.getUTCHours() * 60 + t.getUTCMinutes();
    return d >= 1 && d <= 5 && hm >= 540 && hm < 810;
  }
  const d8 = s => { s = String(s || ""); return /^\d{8}$/.test(s) ? `${s.slice(0, 4)}/${s.slice(4, 6)}/${s.slice(6, 8)}` : ""; };
  const misUrl = codes => `${MIS_API}?ex_ch=${encodeURIComponent(codes.map(c => `tse_${c}.tw|otc_${c}.tw`).join("|"))}&json=1&delay=0&_=${Date.now()}`;
  async function misArr(codes) {   // 一次請求太多檔會回空 → 呼叫的人每 20 檔分一批；空的再試一次
    let arr = [];
    for (let i = 0; i < 2 && !arr.length; i++) {
      try { arr = ((await getJson(misUrl(codes), {timeout: 12000, headers: {Referer: "https://mis.twse.com.tw/stock/index"}})) || {}).msgArray || []; }
      catch (e) { if (i) throw new PhoneError("證交所即時報價暫時連不上，等一下再試"); }
    }
    return arr;
  }
  function parseMis(arr, code) {
    for (const it of arr) {
      if (it.c !== code || !it.n) continue;
      return {name: it.n, ex: it.ex, price: pf(it.z), prev: pf(it.y), open: pf(it.o), high: pf(it.h), low: pf(it.l),
        volume: pf(it.v), date: it.d || "", time: it.t || ""};
    }
    return null;
  }
  function parseTwseDay(j) {
    if (!j || j.stat !== "OK") return [];
    const out = [];
    for (const row of j.data || []) {
      try {
        const [y, mo, d] = row[0].split("/"), close = pf(row[6]);
        if (close === null || d === undefined) continue;
        out.push({date: `${+y + 1911}/${String(+mo).padStart(2, "0")}/${String(+d).padStart(2, "0")}`, open: pf(row[3]),
          high: pf(row[4]), low: pf(row[5]), close, vol: pf(row[1])});
      } catch (e) { /* 跳過這列 */ }
    }
    return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }
  const twseNames = {}, twseHit = {};
  async function twseRecent(code, months = 2) {   // 近兩個月日成交；盤中 10 分鐘內共用（避免被證交所限流）
    const hit = twseHit[code];
    if (hit && marketOpen() && Date.now() - hit.at < 600000) return hit.v;
    let {t} = twNow(), y = t.getUTCFullYear(), m = t.getUTCMonth() + 1, rows = [];
    for (let i = 0; i < months; i++) {
      const jj = await getJson(`${TWSE_DAY_API}?response=json&date=${y}${String(m).padStart(2, "0")}01&stockNo=${code}`, {timeout: 10000});
      rows = rows.concat(parseTwseDay(jj));
      const nm = /\d+月\s+\S+\s+(.+?)\s+各日成交資訊/.exec((jj && jj.title) || "");
      if (nm) twseNames[code] = nm[1].trim();
      if (--m === 0) { y--; m = 12; }
    }
    const seen = new Set(), out = [];
    for (const r of rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) if (!seen.has(r.date)) { seen.add(r.date); out.push(r); }
    twseHit[code] = {at: Date.now(), v: out};
    return out;
  }
  function parseYahoo(j) {
    const res = ((j && j.chart) || {}).result;
    const r0 = res && res[0];
    if (!r0) return null;
    const meta = r0.meta || {}, ts = r0.timestamp || [];
    const closes = ((((r0.indicators || {}).quote) || [{}])[0] || {}).close || [];
    const off = meta.gmtoffset ?? 28800, labels = [], values = [];
    ts.forEach((t, i) => {
      const c = closes[i];
      if (c === null || c === undefined) return;
      const d = new Date((t + off) * 1000), z = n => String(n).padStart(2, "0");
      labels.push(`${d.getUTCFullYear()}/${z(d.getUTCMonth() + 1)}/${z(d.getUTCDate())}`);
      values.push(+c);
    });
    let price = meta.regularMarketPrice;
    if ((price === null || price === undefined) && values.length) price = values[values.length - 1];
    if (price === null || price === undefined) return null;
    const prev = (values.length >= 2 ? values[values.length - 2] : meta.previousClose || meta.chartPreviousClose) || price;
    return {name: meta.longName || meta.shortName || "", symbol: meta.symbol || "", price: +price, prev: +prev,
      high: meta.regularMarketDayHigh ?? null, low: meta.regularMarketDayLow ?? null, volume: meta.regularMarketVolume ?? null,
      hi52: meta.fiftyTwoWeekHigh ?? null, lo52: meta.fiftyTwoWeekLow ?? null, labels, values};
  }
  async function yahoo(code, rng) {
    let last = null;
    for (const suf of [".TW", ".TWO"]) {   // 上市／上櫃
      try {
        const r = await http(`https://query1.finance.yahoo.com/v8/finance/chart/${code}${suf}?range=${rng}&interval=1d`, {timeout: 12000});
        if (r.status === 404) continue;
        if (r.status >= 400) throw new PhoneError(`Yahoo 暫時有問題（HTTP ${r.status}）`);
        const d = parseYahoo(JSON.parse(r.body));
        if (d) return d;
      } catch (e) { last = e; }
    }
    if (last) throw last;
    return null;
  }
  function buildStock(code, mis, official, yh, zhName) {   // 合併：證交所即時 → 證交所日成交（收盤後以此為準）→ Yahoo（僅備援）
    const today = twNow().ymd;
    const oLast = official.length ? official[official.length - 1] : null, oPrev = official.length >= 2 ? official[official.length - 2] : null;
    const mDate = mis ? d8(mis.date) : "";
    let price = null, prev = null, hi = null, lo = null, vol = null, dateS = "", clock = "", src = "";
    if (mis && mis.price !== null) {
      price = mis.price; prev = mis.prev; dateS = mDate; clock = mis.time || "";
      hi = mis.high; lo = mis.low; vol = mis.volume;
      const live = marketOpen() && mDate === today;
      src = live ? "證交所即時成交" : "證交所收盤價";
      if (!live && oLast && oLast.date === mDate) {
        price = oLast.close;
        prev = oPrev ? oPrev.close : prev;
        hi = oLast.high || hi; lo = oLast.low || lo;
        vol = oLast.vol ? oLast.vol / 1000 : vol;
      }
    } else if (oLast) {
      price = oLast.close; prev = oPrev ? oPrev.close : null;
      dateS = oLast.date; hi = oLast.high; lo = oLast.low;
      vol = oLast.vol ? oLast.vol / 1000 : null;
      src = "證交所收盤價";
    } else if (yh) {
      price = yh.price; prev = yh.prev;
      dateS = yh.labels.length ? yh.labels[yh.labels.length - 1] : "";
      hi = yh.high; lo = yh.low;
      vol = yh.volume ? yh.volume / 1000 : null;
      src = "Yahoo(可能延遲,僅供參考)";
    } else throw new PhoneError(`查無代號 ${code}`);
    if (prev === null || prev === undefined) prev = (oPrev ? oPrev.close : null) || (yh ? yh.prev : null) || price;
    let labels = yh ? [...yh.labels] : [], values = yh ? [...yh.values] : [];
    if (!values.length && official.length) { labels = official.map(r => r.date); values = official.map(r => r.close); }
    const pos = {};
    labels.forEach((d, i) => { pos[d] = i; });
    for (const r of official) if (r.date in pos) values[pos[r.date]] = r.close;   // 用官方收盤價校正 Yahoo
    if (dateS && values.length) {
      if (labels[labels.length - 1] === dateS) values[values.length - 1] = price;
      else if (dateS > labels[labels.length - 1]) { labels.push(dateS); values.push(price); }
    }
    return {code, symbol: code, name: (mis || {}).name || zhName || STOCK_ZH[code] || (yh || {}).name || "",
      price, prev, high: hi, low: lo, volume: vol, hi52: (yh || {}).hi52 ?? null, lo52: (yh || {}).lo52 ?? null,
      labels, values, src, asof: `${dateS} ${clock}`.trim()};
  }
  H.stock = async q => {
    const code = String(q.code || "0050").trim().toUpperCase();
    const rng = STOCK_RNG.includes(q.rng) ? q.rng : "3mo";
    if (!/^[0-9A-Z]{4,8}$/.test(code)) throw new PhoneError("股票代號格式不正確");
    const d = await cached(`stock:${code}:${rng}`, 20, async () => {
      const errs = [], safe = p => p.catch(e => { errs.push(e); return null; });
      const [mArr, official, yh] = await Promise.all([safe(misArr([code])), safe(twseRecent(code)), safe(yahoo(code, rng))]);
      const mis = mArr ? parseMis(mArr, code) : null;
      if (!(mis || (official && official.length) || yh)) throw new PhoneError(`查無代號 ${code}` + (errs.length ? `（${errs[0].message}）` : ""));
      return buildStock(code, mis, official || [], yh, twseNames[code] || "");
    }, {force: !!q.refresh, noStale: true});
    return Object.assign({}, d, {asked: twNow().hms});
  };
  H.quotes = async q => {
    const codes = [...new Set(String(q.codes || "").split(",").map(c => c.trim().toUpperCase()).filter(c => /^[0-9A-Z]{4,8}$/.test(c)))].slice(0, 80);
    const out = {};
    if (codes.length) {
      Object.assign(out, await cached("quotes:" + codes.join(","), 20, async () => {
        const o = {};
        for (let i = 0; i < codes.length; i += 20) {
          const part = codes.slice(i, i + 20);
          for (const it of await misArr(part)) {
            const c = it.c;
            if (!part.includes(c) || !it.n) continue;
            let price = pf(it.z);
            const prev = pf(it.y);
            if (price === null) price = pf(String(it.b || "").split("_")[0]) || prev;   // 盤中還沒成交 → 最佳買價／昨收
            o[c] = {code: c, name: it.n, price, prev, high: pf(it.h), low: pf(it.l), volume: pf(it.v), time: it.t || "", market: it.ex === "tse" ? "上市" : "上櫃"};
          }
        }
        return o;
      }, {noStale: true}));
    }
    return {quotes: out, asked: twNow().hms};
  };

  // ── 附近美食（0.21，12/12）：daily.fetch_food／cuisine_zh／hours_zh＋api.api_food 照搬，用加油站那個 pois()（Photon → Overpass → Nominatim）。
  //    同一位置（小數 3 位）＋範圍一天內共用；太少（< 8 家）自動放大到 2、5、8 公里 ──
  const FOOD_KIND = {restaurant: "🍽️ 餐廳", fast_food: "🍔 速食小吃", cafe: "☕ 咖啡早午餐", food_court: "🏬 美食街", ice_cream: "🍦 冰品", bar: "🍺 酒吧"};
  const CUISINE_ZH = {chinese: "中式", taiwanese: "台式", regional: "在地小吃", noodle: "麵食", breakfast: "早餐", bubble_tea: "手搖飲", tea: "茶飲",
    coffee_shop: "咖啡", coffee: "咖啡", japanese: "日式", ramen: "拉麵", sushi: "壽司", korean: "韓式", thai: "泰式", vietnamese: "越南", malay: "馬來",
    indian: "印度", italian: "義式", pizza: "披薩", burger: "漢堡", american: "美式", western: "西式", steak_house: "牛排", chicken: "雞肉",
    fried_chicken: "炸雞", hot_pot: "火鍋", barbecue: "燒烤", dumpling: "水餃", seafood: "海鮮", vegetarian: "素食", vegan: "全素", dessert: "甜點",
    ice_cream: "冰品", bakery: "麵包", sandwich: "三明治", rice: "飯類", beef_noodle: "牛肉麵", lunch_box: "便當", bento: "便當", fast_food: "速食",
    cafe: "咖啡", soup: "湯品", porridge: "粥", curry: "咖哩", brunch: "早午餐"};
  function cuisineZh(text) {   // OpenStreetMap 料理種類（英文、分號分隔）→ 中文；看不懂的英文不顯示
    const out = [];
    for (let c of String(text || "").split(/[;,]/)) {
      c = c.trim();
      const z = (Object.prototype.hasOwnProperty.call(CUISINE_ZH, c.toLowerCase()) && CUISINE_ZH[c.toLowerCase()]) || (c && !/^[A-Za-z_ -]+$/.test(c) ? c : "");
      if (z && !out.includes(z)) out.push(z);
    }
    return out.join("、");
  }
  function hoursZh(text) {   // 「Mo-Fr 11:00-20:00; Sa off」→「一-五 11:00-20:00;六 休」
    let t = String(text || "");
    for (const [en, zh] of [["Mo", "一"], ["Tu", "二"], ["We", "三"], ["Th", "四"], ["Fr", "五"], ["Sa", "六"], ["Su", "日"],
      ["PH", "國定假日"], ["off", "休"], ["closed", "休"], ["24/7", "24 小時"]]) t = t.split(en).join(zh);
    return t.split("; ").join(";").split(", ").join("、");
  }
  const foodRows = (lat, lon, radius) => cached(`food:${lat},${lon},${radius}`, 86400, async () =>
    (await pois(lat, lon, radius, Object.keys(FOOD_KIND))).filter(r => r.name).map(r => Object.assign({}, r,
      {kind: r.tags.amenity || "", cuisine: r.tags.cuisine || "", hours: r.tags.opening_hours || ""})));
  H.food = async q => {
    const lat = pf(q.lat), lon = pf(q.lon);
    if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new PhoneError("沒有位置:請按「用我的位置」或到設定把「家」設好");
    const radius = Math.max(300, Math.min(8000, Math.trunc(pf(q.r, 800))));
    let kinds = String(q.kinds || "").split(",").filter(k => k in FOOD_KIND);
    if (!kinds.length) kinds = Object.keys(FOOD_KIND);
    const nearby = async r_ => {
      const seen = new Set();
      return (await foodRows(pyRound(lat * 1000) / 1000, pyRound(lon * 1000) / 1000, r_)).filter(x => kinds.includes(x.kind))
        .filter(x => !seen.has(x.name) && seen.add(x.name));
    };
    let used = radius, rows = await nearby(radius);
    for (const bigger of [2000, 5000, 8000]) {
      if (rows.length >= 8 || bigger <= used) continue;
      used = bigger; rows = await nearby(bigger);
    }
    return {used, radius, rows: rows.slice(0, 150).map(x => ({name: x.name, kind: x.kind, kind_zh: FOOD_KIND[x.kind] || "", dist: x.dist,
      lat: x.lat, lon: x.lon, cuisine: cuisineZh(x.cuisine), hours: hoursZh(x.hours)}))};
  };

  // ── 圖片（0.22，12/12）：商品圖、電影海報、漫畫封面有防盜連（webtoons 的圖沒帶它的 Referer 會 403）。電腦版是 /img 代理，
  //    手機版 fun.js 的 img() 改呼叫這裡：先給透明圖（#lp編號），畫面放上去後外殼帶 Referer 代抓（base64）換成 data 網址，記憶體留 200 張 ──
  const IMG_HOSTS = ["pchome.com.tw", "momoshop.com.tw", "yimg.com", "rimg.com.tw", "ruten.com.tw", "shopee.tw", "susercontent.com",
    "atmovies.com.tw", "pstatic.net", "webtoons.com"];
  const BLANK = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
  const IMGS = new Map(), imgWant = {};
  let imgSeq = 0, imgBusy = 0;
  const imgQ = [];
  function img(u) {
    if (IMGS.has(u)) return IMGS.get(u);
    let host = "";
    try { host = new URL(u).hostname.toLowerCase(); } catch (e) { return ""; }
    if (!(B() && B().http) || !IMG_HOSTS.some(h => host === h || host.endsWith("." + h))) return u;   // 瀏覽器測試、其他網站：直接連
    imgWant[++imgSeq] = u;
    return `${BLANK}#lp${imgSeq}`;
  }
  async function imgLoad(u) {
    const host = new URL(u).hostname;
    const ref = host.endsWith("atmovies.com.tw") ? "https://www.atmovies.com.tw/" : /pstatic|webtoons/.test(host) ? "https://www.webtoons.com/" : "https://www.google.com/";
    const r = await http(u, {timeout: 15000, headers: {Referer: ref, "X-Want": "base64"}});
    if (r.status >= 400 || !r.b64 || !r.body) throw new PhoneError("圖片抓不到");
    const b = r.body, mime = b.startsWith("/9j/") ? "image/jpeg" : b.startsWith("iVBOR") ? "image/png" : b.startsWith("R0lG") ? "image/gif" : b.startsWith("UklGR") ? "image/webp" : "image/jpeg";
    const d = `data:${mime};base64,${b}`;
    IMGS.set(u, d);
    if (IMGS.size > 200) IMGS.delete(IMGS.keys().next().value);
    return d;
  }
  function imgPump() {
    while (imgBusy < 4 && imgQ.length) {
      const el = imgQ.shift(), m = /#lp(\d+)$/.exec(el.getAttribute("src") || ""), u = m && imgWant[m[1]];
      if (!u) continue;
      imgBusy++;
      (IMGS.has(u) ? Promise.resolve(IMGS.get(u)) : imgLoad(u))
        .then(d => { if (el.getAttribute("src").endsWith("#lp" + m[1])) el.src = d; })
        .catch(() => { el.style.visibility = "hidden"; })
        .finally(() => { imgBusy--; imgPump(); });
    }
  }
  if (typeof MutationObserver !== "undefined") new MutationObserver(() => {
    for (const el of document.querySelectorAll('img[src*="#lp"]:not([data-lp])')) { el.dataset.lp = 1; imgQ.push(el); }
    imgPump();
  }).observe(document, {childList: true, subtree: true});

  // ── 漫畫追更（0.22）：daily.feed_url／fetch_feed＋api.api_comic_add／comic_feeds／comic_search 照搬。WEBTOON 沒有 CORS → 外殼代查；
  //    每部 RSS 30 分鐘、搜尋 1 小時 ──
  function feedUrl(link) {   // WEBTOON 作品頁／某一話的網址 → 這部作品的 RSS；其他網址原樣當 RSS
    let u;
    try { u = new URL(link.trim()); } catch (e) { return link.trim(); }
    if (!u.host.includes("webtoons.com")) return link.trim();
    const tn = u.searchParams.get("title_no") || "", parts = u.pathname.split("/").filter(p => p);
    if (!tn || parts.length < 3) throw new PhoneError("看不懂這個 WEBTOON 網址,請貼作品的目錄頁(網址裡有 title_no=)");
    return `https://www.webtoons.com/${parts[0]}/${parts[1]}/${parts[2]}/rss?title_no=${tn}`;
  }
  function rssDate(s) {   // 「Wed, 29 Jul 2026 13:00:21 GMT」或「週三, 29 7月 2026 13:00:21 GMT」→ 台灣時間「YYYY-MM-DD HH:MM」
    let t = /^[A-Za-z]{3},/.test(s || "") || /^\d{1,2} [A-Za-z]{3} \d{4}/.test(s || "") ? Date.parse(s) : NaN;
    if (isNaN(t)) {
      const m = /(\d{1,2})\s+(\d{1,2})月\s+(\d{4})\s+(\d{1,2}):(\d{2})/.exec(s || "");
      if (!m) return "";
      t = Date.UTC(+m[3], m[2] - 1, +m[1], +m[4], +m[5]);
    }
    const d = new Date(t + 8 * 3600000), z = n => String(n).padStart(2, "0");
    return `${d.getUTCFullYear()}-${z(d.getUTCMonth() + 1)}-${z(d.getUTCDate())} ${z(d.getUTCHours())}:${z(d.getUTCMinutes())}`;
  }
  const feed = (url, force) => cached("feed:" + url, 1800, async () => {
    const r = await http(url, {timeout: 20000, headers: {"User-Agent": "Mozilla/5.0"}});
    if (r.status >= 400) throw new PhoneError(`漫畫網站暫時有問題（HTTP ${r.status}），等一下再試`);
    const ch = (/<channel\b[^>]*>([\s\S]*)<\/channel>/.exec(r.body) || [])[1];
    if (ch === undefined) throw new PhoneError("這個網址不是漫畫的更新資料(RSS)");
    const items = ch.match(/<item\b[^>]*>[\s\S]*?<\/item>/g) || [], head = ch.replace(/<item\b[^>]*>[\s\S]*?<\/item>/g, "");
    const imgBlk = (/<image\b[^>]*>([\s\S]*?)<\/image>/.exec(head) || ["", ""])[1];
    return {title: rssText(head, "title"), link: rssText(head, "link"), cover: rssText(imgBlk, "url"),
      items: items.slice(0, 8).map(it => ({title: rssText(it, "title"), link: rssText(it, "link"), date: rssDate(rssText(it, "pubDate"))}))};
  }, {force});
  H.comic_add = async q => {
    const link = String(q.link || "").trim();
    if (!/^https?:\/\//.test(link)) throw new PhoneError("請貼作品的網址(https:// 開頭)");
    // CANVAS(投稿)作品的目錄是 /canvas/…,但 RSS 要用 /challenge/…(canvas 的 RSS 網址會回 500)
    const rss = feedUrl(link).replace(/(webtoons\.com\/[^/]+)\/canvas\//, "$1/challenge/");
    const f = await feed(rss);
    return {rss, title: f.title, link: f.link, cover: f.cover, items: f.items};
  };
  H.comic_feeds = async (q, b) => {
    b = b || {};
    const rss = (b.rss || []).filter(r => typeof r === "string" && r.startsWith("http")).slice(0, 40);
    const got = await Promise.all(rss.map(u => Promise.race([feed(u, !!b.refresh).then(f => ({title: f.title, link: f.link, cover: f.cover, items: f.items})),
      new Promise(res => setTimeout(() => res(null), 20000))]).catch(() => null)));
    const feeds = {};
    rss.forEach((u, i) => { feeds[u] = got[i]; });
    return {feeds, time: twClock().hm};
  };
  H.comic_search = async q => {
    const kw = String(q.q || "").trim().slice(0, 40);
    if (!kw) throw new PhoneError("請輸入作品名稱");
    const rows = await cached("wts:" + kw, 3600, async () => {
      const r = await http(`https://www.webtoons.com/zh-hant/search?keyword=${encodeURIComponent(kw)}`, {timeout: 20000,
        headers: {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130 Safari/537.36", "Accept-Language": "zh-TW"}});
      if (r.status >= 400) throw new PhoneError(`漫畫網站暫時有問題（HTTP ${r.status}），等一下再試`);
      const out = [], seen = new Set();
      for (const [, link, inner] of r.body.matchAll(/<li>\s*<a href="(https:\/\/www\.webtoons\.com\/zh-hant\/[^"]+\/list\?title_no=\d+)"([\s\S]*?)<\/a>/g)) {
        if (seen.has(link)) continue;
        seen.add(link);
        const im = /<img src="([^"]+)"/.exec(inner), tt = /<strong class="title">([\s\S]*?)<\/strong>/.exec(inner), au = /<div class="author">([\s\S]*?)<\/div>/.exec(inner);
        out.push({link: unHtml(link), title: tt ? unHtml(tt[1].replace(/<[^>]+>/g, "").trim()) : "", author: au ? unHtml(au[1].replace(/<[^>]+>/g, "").trim()) : "",
          cover: im ? unHtml(im[1]) : "", canvas: link.includes("/canvas/")});
      }
      return out.slice(0, 30);
    });
    return {rows};
  };

  // ── 電影時刻（0.23，12/12）：core.parse_cinemas／parse_schedule／build_index／is_past＋api.api_mv_* 照搬。開眼電影網沒有 CORS → 外殼代查。
  //    電腦版用 BeautifulSoup 走整棵樹，手機版用瀏覽器的 DOMParser 走一樣的順序（node 測試用 linkedom）。網頁 5 分鐘、整區掃描 5 分鐘 ──
  const MV_BASE = "https://www.atmovies.com.tw";
  const MV_REGIONS = Object.values((window.LIFE_META || {}).mv_regions || {});
  const MV_RATINGS = (window.LIFE_META || {}).ratings || {};
  const CINEMA_HREF = /\/showtime\/(t[0-9a-z]+)\/(a\d+)\/?(?:\?.*)?$/i, FILM_HREF = /\/movie\/(f[a-z]{3}\d{5,})\/?/i, RATING_IMG = /cer_([A-Za-z0-9]+)\.gif/;
  const MV_DATE = /^(\d{4})\/(\d{1,2})\/(\d{1,2})\s*[(（]\s*([一二三四五六日])\s*[)）]/, MV_TIME = /^\d{1,2}:\d{2}$/, MV_DUR = /片長[:：]\s*(\d+)\s*分/;
  const MV_UPD = /更新時間[:：]\s*(\d{4}\/\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2})/;
  function mvDoc(html) {   // core._clean_soup
    const d = new window.DOMParser().parseFromString(html, "text/html");
    d.querySelectorAll("script,style,noscript,select,option").forEach(e => e.remove());
    return d;
  }
  function walk(n, fn) { fn(n); for (const c of n.childNodes) walk(c, fn); }   // soup.descendants 的順序
  function strs(n) { const out = []; walk(n, x => { if (x.nodeType === 3) { const s = x.data.trim(); if (s) out.push(s); } }); return out; }   // stripped_strings
  const gtext = (n, sep = "") => strs(n).join(sep);
  const urljoin = (u, base = MV_BASE) => { try { return new URL(u, base).href; } catch (e) { return u; } };
  function parseCinemas(html) {
    const doc = mvDoc(html), out = [], seen = new Set();
    let arrow = null;
    walk(doc, a => {
      if (a.nodeType === 3) { if (a.data.includes("▼")) arrow = a.data; return; }
      if (a.nodeType !== 1 || a.localName !== "a") return;
      const hm = CINEMA_HREF.exec(a.getAttribute("href") || "");
      if (!hm) return;
      const name = gtext(a);
      if (!name || seen.has(hm[1])) return;
      seen.add(hm[1]);
      let group = "";
      if (arrow !== null) { const g = arrow.trim().replace(/▼/g, "").trim(); if (g.length > 0 && g.length <= 12) group = g; }
      let address = "", phone = "", site = "", ticket = "";
      const li = a.parentElement && a.parentElement.closest("li");
      if (li && [...li.querySelectorAll("a[href]")].filter(x => CINEMA_HREF.test(x.getAttribute("href"))).length === 1) {
        for (const x of li.querySelectorAll("a[href]")) {
          const lt = gtext(x);
          if (lt === "網站") site = urljoin(x.getAttribute("href"));
          else if (lt.includes("訂票")) ticket = urljoin(x.getAttribute("href"));
        }
        const rest = strs(li).filter(s => !["網站", "地圖", "網路訂票", name].includes(s));
        if (rest.length) address = rest[0];
        if (rest.length > 1) phone = rest[1];
      }
      out.push({cid: hm[1], area: hm[2], name, group, address, phone, site, ticket});
    });
    return out;
  }
  function parseSchedule(html) {   // → {days: [{key, short, shows: [{film_id, title, rating, duration, poster, sessions: [{label, times}]}]}], updated}
    const doc = mvDoc(html), um = MV_UPD.exec(gtext(doc, " ")), days = [];
    let day = null, cur = null;
    const startDay = (key, short) => { if (day && day.key === key) return; day = {key, short, blocks: []}; days.push(day); cur = null; };
    walk(doc, tag => {
      if (tag.nodeType === 3) {   // 場次時間：不論包在哪種標籤都抓
        if (cur) { const norm = tag.data.trim().replace(/：/g, ":"); if (MV_TIME.test(norm)) { const [h, m] = norm.split(":"); cur.times.push(`${String(+h).padStart(2, "0")}:${m}`); } }
        return;
      }
      if (tag.nodeType !== 1) return;
      const name = tag.localName;
      if (name === "img") {
        if (cur) for (const k of ["src", "data-src", "data-original", "data-lazy-src", "data-lazy"]) {
          const src = tag.getAttribute(k) || "", rm = RATING_IMG.exec(src);
          if (rm && !cur.rating && rm[1] in MV_RATINGS) cur.rating = rm[1];
          if (!cur.poster && !rm && /\/photo\d*\//.test(src)) cur.poster = urljoin(src);
        }
        return;
      }
      let text = gtext(tag, " ");
      const href = tag.getAttribute("href") || "";
      if (!text && name === "a" && FILM_HREF.test(href)) { const im = tag.querySelector("img"); text = (tag.getAttribute("title") || (im ? im.getAttribute("alt") : "") || "").trim(); }
      if (!text) return;
      if (text.length <= 30 && !["a", "html", "body"].includes(name)) {
        const dm = MV_DATE.exec(text);
        if (dm) { startDay(`${dm[1]}/${String(+dm[2]).padStart(2, "0")}/${String(+dm[3]).padStart(2, "0")}`, `${+dm[2]}/${+dm[3]} (${dm[4]})`); return; }
      }
      if (name === "a") {
        const fm = FILM_HREF.exec(href);
        if (fm) {
          if (/^(\/|http|movie\/)/.test(text) || text.includes("其他戲院")) return;
          if (cur && cur.film_id === fm[1] && !cur.times.length) return;
          if (!day) { const t = new Date(Date.now() + 8 * 3600000); startDay(twNow().ymd, `${t.getUTCMonth() + 1}/${t.getUTCDate()} (${"日一二三四五六"[t.getUTCDay()]})`); }
          cur = {film_id: fm[1], title: text, rating: "", duration: 0, poster: "", labels: [], times: []};
          day.blocks.push(cur);
          return;
        }
      }
      if (!cur || MV_TIME.test(text.replace(/：/g, ":"))) return;
      if (name === "li" && !tag.querySelector("li,ul")) {
        if ([...tag.querySelectorAll("a[href]")].some(x => FILM_HREF.test(x.getAttribute("href")))) return;
        const dm = MV_DUR.exec(text);
        if (dm) { cur.duration = +dm[1]; return; }
        if (text.includes("其他戲院")) return;
        if (!cur.times.length && text.length <= 30) cur.labels.push(text);
      }
    });
    const out = [];
    for (const d of days) {
      const shows = new Map();
      for (const b of d.blocks) {
        if (!b.times.length) continue;
        let s = shows.get(b.film_id);
        if (!s) shows.set(b.film_id, s = {film_id: b.film_id, title: b.title, rating: "", duration: 0, poster: "", sessions: []});
        s.rating = s.rating || b.rating; s.duration = s.duration || b.duration; s.poster = s.poster || b.poster;
        s.sessions.push({label: b.labels.join(" · "), times: b.times});
      }
      if (shows.size) out.push({key: d.key, short: d.short, shows: [...shows.values()]});
    }
    return {days: out, updated: um ? um[1] : ""};
  }
  const mvHtml = (url, force) => cached("mvh:" + url, 300, async () => {
    const r = await http(url, {timeout: 20000, headers: Object.assign({Referer: MV_BASE + "/"}, force ? {"Cache-Control": "no-cache", Pragma: "no-cache"} : {})});
    if (r.status >= 400) throw new PhoneError(`開眼電影網暫時有問題（HTTP ${r.status}），等一下再試`);
    return r.body;
  }, {force});
  const mvCinemas = async code => parseCinemas(await mvHtml(`${MV_BASE}/showtime/${code}/`));
  const mvSchedule = async (cid, area, force) => parseSchedule(await mvHtml(`${MV_BASE}/showtime/${cid}/${area}/`, force));
  // 營業日：凌晨 0～5 點還算前一天（網站也把午夜場列在前一天）
  const bizNow = () => { const t = new Date(Date.now() + 2 * 3600000), z = n => String(n).padStart(2, "0"), h = new Date(Date.now() + 8 * 3600000);
    return {day: `${t.getUTCFullYear()}/${z(t.getUTCMonth() + 1)}/${z(t.getUTCDate())}`, mins: h.getUTCHours() * 60 + h.getUTCMinutes() + (h.getUTCHours() < 6 ? 1440 : 0)}; };
  const mvMins = t => { const [h, m] = t.split(":").map(Number); return h * 60 + m + (h < 6 ? 1440 : 0); };
  const isPast = (dayKey, hhmm, bz) => (dayKey !== bz.day ? dayKey < bz.day : mvMins(hhmm) < bz.mins);
  const nextStart = (sessions, day, bz) => { let b = 1e6; for (const s of sessions) for (const t of s.times) if (!isPast(day, t, bz)) b = Math.min(b, mvMins(t)); return b; };
  function sessJson(sessions, day, bz) {
    const nxt = day === bz.day ? nextStart(sessions, day, bz) : null;
    return sessions.map(s => ({label: s.label, times: s.times.map(t => [t, isPast(day, t, bz) ? "past" : mvMins(t) === nxt ? "next" : ""])}));
  }
  const cinemaJson = c => ({cid: c.cid, area: c.area, name: c.name, address: c.address || "", phone: c.phone || "", site: c.site || "", ticket: c.ticket || "",
    url: `${MV_BASE}/showtime/${c.cid}/${c.area}/`});
  const poster = (fid, u) => (u && u.startsWith("//") ? "https:" + u : (u || "").replace("http://", "https://")) || `${MV_BASE}/photo101/${fid}/pl_${fid}.jpg`;
  const filmUrl = fid => `${MV_BASE}/movie/${fid}/`;
  const strCmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  H.mv_cinemas = async q => {
    const code = q.region || "a02";
    if (!MV_REGIONS.includes(code)) throw new PhoneError("沒有這個地區");
    return {rows: (await mvCinemas(code)).map(cinemaJson)};
  };
  H.mv_sched = async q => {
    const cid = q.cid || "", area = q.area || "", name = q.name || "";
    if (!/^t[0-9a-z]+$/i.test(cid) || !/^a\d+$/.test(area)) throw new PhoneError("沒有這間戲院");
    const sch = await mvSchedule(cid, area, !!q.refresh), bz = bizNow();
    return {cinema: cinemaJson({cid, area, name}), updated: sch.updated, days: sch.days.map(d => ({key: d.key, short: d.short,
      shows: d.shows.map(s => [nextStart(s.sessions, d.key, bz), s]).sort((a, b) => a[0] - b[0] || strCmp(a[1].title, b[1].title)).map(([ns, s]) => ({
        fid: s.film_id, title: s.title, rating: s.rating, dur: s.duration, poster: poster(s.film_id, s.poster), url: filmUrl(s.film_id),
        done: ns >= 1e6, sessions: sessJson(s.sessions, d.key, bz)}))})), ratings: MV_RATINGS};
  };
  const mvScan = code => cached("mvscan:" + code, 300, async () => {   // 整區每間戲院的場次（同時最多 4 間，太多會被網站限流）
    const cs = await mvCinemas(code), res = new Array(cs.length).fill(null);
    let i = 0;
    await Promise.all([0, 1, 2, 3].map(async () => { while (i < cs.length) { const k = i++; try { res[k] = await mvSchedule(cs[k].cid, cs[k].area); } catch (e) { res[k] = null; } } }));
    const ok = {};
    cs.forEach((c, k) => { if (res[k]) ok[c.cid] = res[k]; });
    return {res: ok, failed: cs.filter((c, k) => !res[k]).map(c => c.name), cs};
  });
  function buildIndex(res) {
    const idx = new Map();
    for (const [cid, sch] of Object.entries(res)) for (const day of sch.days) for (const sh of day.shows) {
      let f = idx.get(sh.film_id);
      if (!f) idx.set(sh.film_id, f = {film_id: sh.film_id, title: sh.title, rating: "", duration: 0, poster: "", by: {}});
      f.rating = f.rating || sh.rating; f.duration = f.duration || sh.duration; f.poster = f.poster || sh.poster;
      (f.by[cid] = f.by[cid] || {})[day.key] = sh.sessions;
    }
    return idx;
  }
  H.mv_films = async q => {
    const {res, failed} = await mvScan(q.region || "a02");
    const films = [...buildIndex(res).values()].sort((a, b) => Object.keys(b.by).length - Object.keys(a.by).length || strCmp(a.title, b.title));
    return {rows: films.map(f => ({fid: f.film_id, title: f.title, rating: f.rating, dur: f.duration, poster: poster(f.film_id, f.poster), url: filmUrl(f.film_id),
      n: Object.keys(f.by).length})), failed};
  };
  H.mv_film = async q => {
    const code = q.region || "a02", fid = q.fid || "", {res, cs} = await mvScan(code), f = buildIndex(res).get(fid);
    if (!f) throw new PhoneError("這部電影現在沒有場次");
    const cmap = {};
    for (const c of cs) cmap[c.cid] = c;
    const bz = bizNow(), shorts = {};
    for (const s of Object.values(res)) for (const d of s.days) shorts[d.key] = d.short;
    const days = [...new Set(Object.values(f.by).flatMap(m => Object.keys(m)))].sort();
    return {film: {fid: f.film_id, title: f.title, rating: f.rating, dur: f.duration, poster: poster(f.film_id, f.poster), url: filmUrl(f.film_id)},
      days: days.map(day => ({key: day, short: shorts[day] || day,
        rows: Object.entries(f.by).filter(([cid, m]) => day in m && cid in cmap).map(([cid, m]) => [nextStart(m[day], day, bz), cid])
          .sort((a, b) => a[0] - b[0] || strCmp(a[1], b[1]))
          .map(([ns, cid]) => ({cinema: cinemaJson(cmap[cid]), done: ns >= 1e6, sessions: sessJson(f.by[cid][day], day, bz)}))})), ratings: MV_RATINGS};
  };
  H.mv_now = async q => {
    const code = q.region || "a02", hrs = Math.max(1, Math.min(6, Math.trunc(pf(q.hrs, 2))));
    const only = new Set(String(q.cids || "").split(",").filter(c => c)), kw = String(q.q || "").trim().toLowerCase();
    const {res, failed, cs} = await mvScan(code), cmap = {};
    for (const c of cs) cmap[c.cid] = c;
    const bz = bizNow(), items = [];
    for (const [cid, sch] of Object.entries(res)) {
      const c = cmap[cid];
      if (!c || (only.size && !only.has(cid))) continue;
      for (const d of sch.days) {
        if (d.key !== bz.day) continue;
        for (const sh of d.shows) {
          if (kw && !sh.title.toLowerCase().includes(kw) && !c.name.toLowerCase().includes(kw)) continue;
          for (const s of sh.sessions) for (const t of s.times) {
            const m = mvMins(t);
            if (!isPast(bz.day, t, bz) && m - bz.mins <= hrs * 60) items.push([m, t, sh, s.label, c]);
          }
        }
      }
    }
    items.sort((a, b) => a[0] - b[0] || strCmp(a[2].title, b[2].title) || strCmp(a[4].name, b[4].name));
    const z = n => String(n).padStart(2, "0");
    return {failed, count: items.length, rows: items.slice(0, 300).map(([m, t, sh, lab, c]) => ({t, wait: m - bz.mins, title: sh.title, url: filmUrl(sh.film_id),
      label: lab, cinema: c.name, cid: c.cid, ticket: c.ticket, rating: sh.rating,
      end: sh.duration ? `${z(Math.floor((m + sh.duration) / 60) % 24)}:${z((m + sh.duration) % 60)}` : ""}))};
  };

  // ── 比價（0.24，12/12）：shop.py（compare／analyze／summary／same_product_groups／search_links）＋api.api_shop 照搬。
  //    四個平台都沒有 CORS → 外殼代查（User-Agent 跟電腦版一樣）；同一組關鍵字＋平台 10 分鐘內共用。蝦皮會擋，電腦版也只給搜尋連結 ──
  const SHOP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
  const SHOP_H = {"User-Agent": SHOP_UA, Accept: "application/json, text/plain, */*", "Accept-Language": "zh-TW,zh;q=0.9"};
  const PLATFORMS = ["PChome 24h", "momo 購物網", "Yahoo購物中心", "露天拍賣"];
  const qs = o => new URLSearchParams(o).toString();
  const toPrice = v => { const m = /\d[\d,]*(?:\.\d+)?/.exec(String(v ?? "").split("(")[0]); return m ? parseFloat(m[0].replace(/,/g, "")) : null; };
  const num2 = v => { const s = String(v ?? "").replace(/,/g, "").replace(/^[() ]+|[() ]+$/g, "").trim(); if (!s) return null; const x = Number(s); return isNaN(x) ? null : x; };   // shop._num
  const comma0 = n => Math.round(n).toLocaleString("en-US");
  const shopItem = (platform, title, price, url, img = "", credit = "", o = {}) => ({platform, title, price, url, img: img || "", credit, sold: o.sold ?? null,
    sold_text: o.sold_text || (o.sold ? `已售 ${comma0(o.sold)}` : ""), rating: o.rating ?? null, reviews: o.reviews ?? null,
    orig: o.orig && o.orig > price ? o.orig : null, ship: o.ship ?? null});
  function rawJson(s, i) {   // json.JSONDecoder().raw_decode：從 i 開始讀一個完整的 JSON 值
    const open = s[i], close = open === "[" ? "]" : open === "{" ? "}" : null;
    if (!close) throw new Error("不是 JSON");
    let depth = 0, inStr = false;
    for (let k = i; k < s.length; k++) {
      const c = s[k];
      if (inStr) { if (c === "\\") k++; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === "[" || c === "{") depth++;
      else if (c === "]" || c === "}") { if (--depth === 0) return JSON.parse(s.slice(i, k + 1)); }
    }
    throw new Error("JSON 沒有結尾");
  }
  async function shopGet(url, headers) {
    const r = await http(url, {timeout: 12000, headers});
    if (r.status >= 400) throw new PhoneError(`HTTP ${r.status}`);
    return r.body;
  }
  async function searchPchome(kw, limit = 40) {
    let last = null;
    for (const base of ["https://ecshweb.pchome.com.tw/search/v4.3/all/results", "https://ecshweb.pchome.com.tw/search/v3.3/all/results"]) {
      try {   // 新舊兩版欄位大小寫不同，都支援
        const j = JSON.parse(await shopGet(`${base}?${qs({q: kw, page: 1, sort: "rnk/dc"})}`, SHOP_H)), out = [];
        for (const p of (j.Prods || j.prods || []).slice(0, limit)) {
          const g = k => (p[k] != null ? p[k] : p[k[0].toLowerCase() + k.slice(1)]);
          const name = g("Name"), pid = g("Id"), price = toPrice(g("Price"));
          if (name && pid && price) {
            const pic = g("PicS") || g("PicB") || "";
            out.push(shopItem("PChome 24h", name, price, `https://24h.pchome.com.tw/prod/${pid}`, pic.startsWith("/") ? "https://img.pchome.com.tw/cs" + pic : pic,
              "✅ 官方直營", {rating: num2(g("ratingValue")), reviews: num2(g("reviewCount")), orig: toPrice(g("OriginPrice"))}));
          }
        }
        if (out.length) return out;
      } catch (e) { last = e; }
    }
    if (last) throw last;
    return [];
  }
  async function searchMomo(kw, limit = 40) {   // momo 的搜尋 API 會擋，讀搜尋頁裡內嵌的商品資料
    const t = (await shopGet(`https://www.momoshop.com.tw/search/searchShop.jsp?${qs({keyword: kw})}`,
      {"User-Agent": SHOP_UA, "Accept-Language": "zh-TW,zh;q=0.9", Referer: "https://www.momoshop.com.tw/"})).split('\\"').join('"');
    const i = t.indexOf('"goodsInfoList":[');
    if (i < 0) throw new PhoneError("momo 頁面沒有商品資料(可能被擋)");
    const out = [];
    for (const g of rawJson(t, i + '"goodsInfoList":'.length).slice(0, limit)) {
      const name = g.goodsName, code = g.goodsCode, price = toPrice(g.SALE_PRICE) || toPrice(String(g.goodsPrice ?? "").replace(/\$/g, ""));
      if (!(name && code && price)) continue;
      const orig = toPrice((((g.marketPriceModel || {}).basePrice) || {}).price);
      const sales = g.totalSalesInfo && typeof g.totalSalesInfo === "object" && !Array.isArray(g.totalSalesInfo) ? (g.totalSalesInfo.text || "") : "";
      const img = g.imgUrl || "";
      out.push(shopItem("momo 購物網", name, price, `https://www.momoshop.com.tw/goods/GoodsDetail.jsp?i_code=${code}`, img.startsWith("http") ? img : "",
        "✅ momo 平台", {rating: num2(g.rating), reviews: num2(g.ratingTimes), orig, sold_text: sales.split("總銷量").join("已售 ")}));
    }
    return out;
  }
  async function searchYahoo(kw, limit = 40) {   // Yahoo購物中心：讀搜尋頁裡內嵌的商品 JSON
    const t = await shopGet(`https://tw.buy.yahoo.com/search/product?${qs({p: kw})}`, {"User-Agent": SHOP_UA, "Accept-Language": "zh-TW"});
    const seen = new Set(), out = [];
    for (const m of t.matchAll(/\{"ec_property"/g)) {
      let o;
      try { o = rawJson(t, m.index); } catch (e) { continue; }
      const pid = o.ec_productid, title = o.ec_title, price = num2(o.ec_price);
      if (!(pid && title && price) || seen.has(pid)) continue;
      seen.add(pid);
      const store = o.ec_storename || "";
      out.push(shopItem("Yahoo購物中心", title, price, o.ec_item_url || `https://tw.buy.yahoo.com/gdsale/gdinfo.asp?gdid=${pid}`, o.ec_image,
        store === "自營" ? "✅ Yahoo 自營" : `🏬 ${store || "商店"}`, {sold: num2(o.ec_total_sales_count) || null, rating: num2(o.ec_quality_rating),
          reviews: num2(o.ec_rating_count), orig: num2(o.ec_listprice)}));
      if (out.length >= limit) break;
    }
    if (!out.length) throw new PhoneError("Yahoo 頁面沒有商品資料");
    return out;
  }
  async function searchRuten(kw, limit = 30) {   // 露天：先搜商品編號，再一次取回明細；信用良好＝有 10 筆以上成交
    const j = JSON.parse(await shopGet(`https://rtapi.ruten.com.tw/api/search/v3/index.php/core/prod?${qs({q: kw, type: "direct", sort: "rnk/dc", offset: 1, limit: 60})}`, SHOP_H));
    const ids = (j.Rows || []).filter(x => x.Id).map(x => x.Id);
    if (!ids.length) return [];
    const out = [];
    for (const p of JSON.parse(await shopGet(`https://rtapi.ruten.com.tw/api/prod/v2/index.php/prod?${qs({id: ids.slice(0, 60).join(",")})}`, SHOP_H)) || []) {
      const rng = p.PriceRange || [], price = rng.length ? num2(rng[0]) : null, sold = num2(p.SoldQty) || 0;
      if (!(p.ProdName && price) || p.StockStatus === 0 || sold < 10) continue;
      const img = p.Image || "";
      out.push(shopItem("露天拍賣", p.ProdName, price, `https://www.ruten.com.tw/item/show?${p.ProdId}`, img.startsWith("/") ? "https://gcs.rimg.com.tw" + img : img,
        `🛍️ 露天賣家・已售 ${comma0(sold)}`, {sold: sold || null, ship: num2(p.ShippingCost)}));
      if (out.length >= limit) break;
    }
    return out;
  }
  const SHOP_FN = {"PChome 24h": searchPchome, "momo 購物網": searchMomo, "Yahoo購物中心": searchYahoo, "露天拍賣": searchRuten};
  const ACCESSORY_WORDS = ["保護殼", "手機殼", "保護套", "皮套", "殼", "保護貼", "玻璃貼", "鋼化", "膜", "充電線", "傳輸線", "轉接頭", "充電器",
    "支架", "腳架", "滑鼠墊", "鼠墊", "收納", "包", "替換", "配件", "適用", "相容", "副廠", "貼紙", "掛繩", "清潔",
    "耗材", "濾網", "刷頭", "墨水", "碳粉", "腕托", "按鍵帽", "鍵帽", "專用", "內鍋", "內膽", "鍋蓋", "上蓋", "零件", "濾芯", "電池", "吸頭", "集塵", "延長管", "替芯", "補充"];
  const ALIAS = {};
  for (const g of [["羅技", "logitech"], ["蘋果", "apple"], ["任天堂", "nintendo"], ["三星", "samsung"], ["索尼", "sony"], ["小米", "xiaomi", "mi"],
    ["華碩", "asus"], ["宏碁", "acer"], ["微軟", "microsoft"], ["戴森", "dyson"], ["飛利浦", "philips"], ["松下", "panasonic", "國際牌"],
    ["日立", "hitachi"], ["象印", "zojirushi"], ["虎牌", "tiger"], ["膳魔師", "thermos"], ["聲寶", "sampo"], ["大同", "tatung"],
    ["惠普", "hp"], ["聯想", "lenovo"], ["技嘉", "gigabyte"], ["微星", "msi"], ["雷蛇", "razer"], ["海盜船", "corsair"]]) for (const w of g) ALIAS[w] = g;
  const shopToks = s => s.trim().toLowerCase().split(/\s+/).filter(t => t);
  const shopHas = (tok, title) => (ALIAS[tok] || [tok]).some(a => title.includes(a));
  function relevance(item, kw) {
    const title = item.title.toLowerCase(), toks = shopToks(kw);
    const hit = toks.filter(t => shopHas(t, title)).length / Math.max(toks.length, 1);
    const acc = ACCESSORY_WORDS.filter(w => title.includes(w) && !kw.includes(w));
    return [Math.max(0, Math.min(100, hit * 80 + (acc.length ? 0 : 20) - 10 * acc.length)), acc];
  }
  const median = a => { const s = [...a].sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
  function shopAnalyze(items, kw, hideAcc, sort) {   // must_all＝True、沒有排除字、沒有價格區間（api_shop 的用法）
    const toks = shopToks(kw), out = [];
    let dropped = 0;
    for (const i of items) {
      const it = Object.assign({}, i);
      [it.score, it.acc] = relevance(it, kw);
      const t = it.title.toLowerCase();
      if (toks.every(x => shopHas(x, t)) && it.price >= 0 && !(hideAcc && it.acc.length)) out.push(it); else dropped++;
    }
    if (out.length >= 4) { const med = median(out.map(x => x.price)); for (const it of out) it.odd = it.price < med * 0.35; }
    const total = x => x.price + (x.ship || 0);
    const keys = {price: (a, b) => (a.odd ? 1 : 0) - (b.odd ? 1 : 0) || total(a) - total(b), price_desc: (a, b) => total(b) - total(a),
      score: (a, b) => b.score - a.score || total(a) - total(b), sold: (a, b) => (b.sold || 0) - (a.sold || 0) || total(a) - total(b),
      rating: (a, b) => {
        const r = x => (x.rating || 0) * Math.min(1, (x.reviews || 0) / 20);
        return r(b) - r(a) || total(a) - total(b);
      }};
    out.sort(keys[sort] || keys.price);
    return [out, dropped];
  }
  function shopSummary(items) {
    let good = items.filter(i => !i.odd);
    if (!good.length) good = items;
    if (!good.length) return null;
    const prices = good.map(i => i.price);
    let best = good[0];
    for (const i of good) if (i.price + (i.ship || 0) < best.price + (best.ship || 0)) best = i;
    return {min: best.price, best, avg: prices.reduce((a, b) => a + b, 0) / prices.length, median: median(prices), max: Math.max(...prices),
      n: items.length, odd: items.filter(i => i.odd).length};
  }
  const VARIANT = new Set(["pro", "max", "plus", "mini", "ultra", "lite", "air", "se", "fe", "oled", "slim", "neo", "edge", "fold", "flip"]);
  const CONDS = ["福利品", "福利機", "二手", "整新", "展示機", "中古", "九成新", "近新"];
  const NOISE = /^(\p{Nd}{1,2}(入|件|個|組|色|款|天|期|年|月|h|小時)|24h|\p{Nd}{4}|\p{Nd}+%|\p{Nd}+折|\p{Nd}+元|\p{Nd}+送\p{Nd}+)$/u;
  const UNIT = /^\p{Nd}+(\.\p{Nd}+)?(g|gb|tb|ml|l|kg|w|mah|吋|寸|cm|mm|hz|人份|公升|入|件|組|片|包|罐|瓶|盒)$/u;
  const CODE = /^(?=.*[a-z])(?=.*\p{Nd})[a-z0-9][a-z0-9\-+.]{3,}$/u;
  const stripChars = (s, cs) => { let a = 0, b = s.length; while (a < b && cs.includes(s[a])) a++; while (b > a && cs.includes(s[b - 1])) b--; return s.slice(a, b); };
  function modelKey(title) {   // 商品「身分證」：有型號用型號，沒有就用規格數字；加上 Pro/Max 版本字、福利品/二手狀態
    const low = title.toLowerCase();
    const t = low.replace(/【[^】]*】/g, " ").replace(/[^\p{L}\p{N}\p{M}_+\-.]/gu, " ");
    const words = t.split(/\s+/).filter(x => x).map(x => stripChars(x, ".-+"));
    const nums = new Set(words.filter(x => /\p{Nd}/u.test(x) && [...x].length >= 2 && !NOISE.test(x)));
    const codes = new Set([...nums].filter(x => CODE.test(x) && !UNIT.test(x)));
    let toks = codes.size ? codes : nums;
    if (!toks.size) return null;
    toks = new Set([...toks, ...words.filter(x => VARIANT.has(x))]);
    for (const c of CONDS) if (title.includes(c)) toks.add("(" + c + ")");
    return [...toks].sort(strCmp).join(" ");
  }
  function samePrGroups(items, minPlat = 2, limit = 8) {
    const groups = new Map();
    for (const it of items) {
      if (it.odd || (it.acc && it.acc.length)) continue;
      const k = modelKey(it.title);
      if (k) { if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it); }
    }
    const out = [];
    for (const [k, its] of groups) {
      const per = new Map();
      for (const it of its) if (!per.has(it.platform) || it.price < per.get(it.platform).price) per.set(it.platform, it);
      if (per.size < minPlat) continue;
      const lst = [...per.values()].sort((a, b) => a.price + (a.ship || 0) - (b.price + (b.ship || 0)));
      let title = lst[0].title;
      for (const x of lst) if ([...x.title].length < [...title].length) title = x.title;
      out.push({key: k.toUpperCase(), items: lst, best: lst[0], save: lst[lst.length - 1].price - lst[0].price, title});
    }
    out.sort((a, b) => b.items.length - a.items.length || b.save - a.save);
    return out.slice(0, limit);
  }
  function searchLinks(kw) {
    const q = encodeURIComponent(kw);
    return {PChome: `https://24h.pchome.com.tw/search/?q=${q}`, momo: `https://www.momoshop.com.tw/search/searchShop.jsp?keyword=${q}`,
      "蝦皮": `https://shopee.tw/search?keyword=${q}&sortBy=price&order=asc`, "蝦皮商城": `https://shopee.tw/mall/search?keyword=${q}`,
      "Yahoo購物": `https://tw.buy.yahoo.com/search/product?p=${q}`, "露天": `https://www.ruten.com.tw/find/?q=${q}`};
  }
  H.shop = async q => {
    const kw = String(q.q || "").trim().slice(0, 60);
    if (!kw) throw new PhoneError("請輸入要比價的商品");
    let plats = String(q.plats || "").split(",").filter(p => PLATFORMS.includes(p));
    if (!plats.length) plats = [...PLATFORMS];
    const sort = ["price", "score", "sold", "rating", "price_desc"].includes(q.sort) ? q.sort : "price";
    const {items, status} = await cached(`shop:${kw}|${plats.join(",")}`, 600, async () => {
      const res = await Promise.all(plats.map(p => SHOP_FN[p](kw).then(r => [r, null], e => [[], String(e && e.message || e)])));
      const st = {};
      plats.forEach((p, i) => { st[p] = [res[i][0].length, res[i][1]]; });
      return {items: res.flatMap(r => r[0]), status: st};
    }, {noStale: true});
    const [res, dropped] = shopAnalyze(items, kw, q.acc !== "show", sort);
    let groups = [];
    try { groups = samePrGroups(res); } catch (e) { groups = []; }
    const st = {};
    for (const [p, [n, err]] of Object.entries(status)) st[p] = {n, err: !!err};
    return {kw, items: res.slice(0, 60), count: res.length, dropped, raw: items.length, status: st, summary: shopSummary(res),
      groups: groups.slice(0, 6), links: searchLinks(kw), time: twClock().hm};
  };

  // ── AI 下注顧問（0.25，12/12）：core.ticket_outcomes／ev_per_ticket／profit_probability／plan_stats／advisor_plan／advisor_tickets／
  //    fmt_prob／advisor_reasons＋api.api_advisor 照搬，全部手機自己算（不用上網、不用 AI 服務）──
  const TOP_PRIZE = {"今彩539": 8000000, "大樂透": 100000000, "威力彩": 200000000};
  const GAME_PRICE = Object.assign({"賓果": BINGO_PRICE}, LOTTO_PRICE);
  const pad2 = n => String(n).padStart(2, "0");
  const GOAL_LABELS = {ev: "回收最多、虧最少", win: "最有機會賺到錢", freq: "常常中小獎", dream: "搏大獎"};
  const BINGO_MAX_PERIODS = 12, BINGO_MAX_DRAWS = 400;
  const fixF = (x, d) => {   // Python 的 f"{x:.{d}f}"（剛好一半取偶數）
    const v = x * 10 ** d, f = Math.floor(v);
    if (v - f === 0.5) return ((f % 2 === 0 ? f : f + 1) / 10 ** d).toFixed(d);
    return x.toFixed(d);
  };
  const commaF = (x, d = 0) => { const [i, f] = fixF(x, d).split("."); return i.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (f ? "." + f : ""); };
  const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
  function ticketOutcomes(game, stars = 0, mult = 1) {   // [[機率, 獎金]]；獎金 null＝浮動、0＝沒中
    let out;
    if (game === "賓果") out = bingoOdds(stars).rows.map(r => [r.p, r.prize ? Math.min(r.prize * mult, bingoCap(stars, r.hits)) : 0]);
    else { const fx = LOTTO_FIXED[game]; out = lottoOdds(game).rows.map(([name, , p]) => [p, name in fx ? fx[name] : null]); }
    const rest = 1 - out.reduce((a, [p]) => a + p, 0);
    if (rest > 1e-12) out.push([rest, 0]);
    return out;
  }
  function evPerTicket(game, stars = 0, mult = 1) {
    if (game === "賓果") return ticketOutcomes(game, stars, mult).reduce((a, [p, pay]) => a + p * (pay || 0), 0);
    if (game === "今彩539") return ticketOutcomes(game).reduce((a, [p, pay]) => a + p * (pay || 0), 0);
    return PAYOUT_RATE[game] * LOTTO_PRICE[game];
  }
  function profitProb(outs, price, n) {   // 買 n 注後總獎金「大於花費」「大於等於花費」的精確機率（動態規劃；浮動獎金當作遠大於花費）
    let unit = price;
    for (const [, pay] of outs) if (pay) unit = gcd(unit, Math.trunc(pay));
    const costU = Math.floor(n * price / unit), top = costU + 1;
    const single = outs.filter(([p]) => p > 0).map(([p, pay]) => [p, pay === null ? top : Math.min(Math.floor(Math.trunc(pay) / unit), top)]);
    let dp = new Float64Array(top + 1);
    dp[0] = 1;
    for (let i = 0; i < n; i++) {
      const nw = new Float64Array(top + 1);
      for (let s = 0; s <= top; s++) {
        const ps = dp[s];
        if (ps < 1e-18) continue;
        for (const [p, u] of single) nw[Math.min(s + u, top)] += ps * p;
      }
      dp = nw;
    }
    return [dp[top], dp[top] + dp[costU]];
  }
  function planStats(game, stars, n, dp = true, mult = 1) {
    mult = game === "賓果" ? mult : 1;
    const price = GAME_PRICE[game] * mult, outs = ticketOutcomes(game, stars, mult);
    const pAny1 = outs.reduce((a, [p, pay]) => a + (pay === null || pay > 0 ? p : 0), 0);
    const pGain1 = outs.reduce((a, [p, pay]) => a + (pay === null || pay > price ? p : 0), 0);
    let topP, topPrize;
    if (game === "賓果") { const rows = bingoOdds(stars).rows; topP = rows[rows.length - 1].p; topPrize = Math.min(BINGO_PAYOUT[stars][stars] * mult, bingoCap(stars, stars)); }
    else { topP = lottoOdds(game).rows[0][2]; topPrize = TOP_PRIZE[game]; }
    const ev = evPerTicket(game, stars, mult);
    const name = game === "賓果" ? `賓果 ${stars} 星` + (mult > 1 ? ` ×${mult} 倍` : "") : game;
    const res = {game, stars, n, mult, price, cost: n * price, slips: game === "賓果" ? Math.ceil(n / BINGO_MAX_PERIODS) : 0,
      p_any1: pAny1, p_any: 1 - (1 - pAny1) ** n, p_gain1: pGain1, p_gain: null, p_even: null, ev_each: ev, ev_total: ev * n, rtp: ev / price,
      loss: n * (price - ev), p_top1: topP, p_top: 1 - (1 - topP) ** n, top_prize: topPrize, name, mult_rows: []};
    if (dp) [res.p_gain, res.p_even] = profitProb(outs, price, n);
    return res;
  }
  const r6 = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
  function maxBy(arr, key) {   // Python max(key=tuple)：一樣大取第一個
    let best = arr[0], bk = key(best);
    for (const x of arr.slice(1)) {
      const k = key(x);
      for (let i = 0; i < k.length; i++) { if (k[i] > bk[i]) { best = x; bk = k; break; } if (k[i] < bk[i]) break; }
    }
    return best;
  }
  function advisorCands(budget) {
    const c = [], nb = Math.min(Math.floor(budget / BINGO_PRICE), BINGO_MAX_DRAWS);
    if (nb >= 1) for (let s = 1; s <= 10; s++) c.push(["賓果", s, nb]);
    for (const g of ["今彩539", "大樂透", "威力彩"]) { const n = Math.min(Math.floor(budget / LOTTO_PRICE[g]), 200); if (n >= 1) c.push([g, 0, n]); }
    return c;
  }
  function advisorPlan(budget, goal, game = "AI", mult = "AI") {
    let cands = advisorCands(budget);
    if (game !== "AI") cands = cands.filter(c => c[0] === game);
    else if (goal === "dream") cands = cands.filter(c => c[0] !== "賓果");   // 搏大獎不考慮賓果（最高才 500 萬）
    if (mult !== "AI" && BINGO_PRICE * mult > budget) {
      if (game === "賓果") throw new PhoneError(`預算 ${commaF(budget)} 元不夠加到 ${mult} 倍(賓果加到 ${mult} 倍,每期要 ${commaF(BINGO_PRICE * mult)} 元)`);
      cands = cands.filter(c => c[0] !== "賓果");
    }
    if (!cands.length) return null;
    const options = () => (mult !== "AI" ? [mult] : BINGO_MULTS.filter(m => BINGO_PRICE * m <= budget)).map(m => [m, Math.min(Math.floor(budget / (BINGO_PRICE * m)), BINGO_MAX_DRAWS)]);
    const pickMult = stars => {
      const opts = options();
      if (opts.length === 1 || goal === "freq") return opts[0];
      if (goal === "dream") return opts[opts.length - 1];
      const sc = maxBy(opts.map(([m, n]) => [r6(planStats("賓果", stars, n, true, m).p_gain, 5), -m, m, n]), x => x);
      return [sc[2], sc[3]];
    };
    let best;
    if (goal === "win") {   // 淨賺機率最高：全部精確計算
      const full = [];
      for (const [g, s, n] of cands) {
        if (g === "賓果") for (const [m, nn] of options()) full.push(planStats(g, s, nn, true, m));
        else full.push(planStats(g, s, n));
      }
      best = maxBy(full, st => [r6(st.p_gain, 6), st.rtp]);
    } else {
      const stats = cands.map(([g, s, n]) => planStats(g, s, n, false));
      const key = goal === "ev" ? st => [r6(st.rtp, 9), st.p_any] : goal === "freq" ? st => [r6(st.p_any, 9), st.rtp]
        : game === "賓果" ? st => [st.top_prize, st.rtp] : st => [st.p_top1 * st.top_prize / st.price, st.rtp];
      const b0 = maxBy(stats, key);
      if (b0.game === "賓果") { const [m, n] = pickMult(b0.stars); best = planStats("賓果", b0.stars, n, true, m); }
      else best = planStats(b0.game, b0.stars, b0.n);
    }
    // 比較表：最佳方案、賓果「回收最高／最常中」（不加倍）、三種樂透
    const keys = [[best.game, best.stars, best.n, best.mult]], has = k => keys.some(x => x.join("|") === k.join("|"));
    const bingo = cands.filter(c => c[0] === "賓果");
    if (bingo.length) {
      const bs = bingo.map(([g, s, n]) => planStats(g, s, n, false));
      for (const st of [maxBy(bs, x => [x.rtp]), maxBy(bs, x => [x.p_any])]) {
        const k = [st.game, st.stars, st.n, 1];
        if (!has(k) && (mult === "AI" || mult === 1)) keys.push(k);
      }
    }
    for (const [g, s, n] of cands) if (g !== "賓果" && !has([g, s, n, 1])) keys.push([g, s, n, 1]);
    const rows = [best, ...keys.slice(1).map(([g, s, n, m]) => planStats(g, s, n, true, m))];
    if (best.game === "賓果") {
      const mine = Object.assign({}, best);
      delete mine.mult_rows;
      best.mult_rows = options().map(([m, n]) => (m === best.mult ? mine : planStats("賓果", best.stars, n, true, m)));
    }
    return [best, rows];
  }
  function advisorTickets(game, stars, n) {
    if (game === "賓果") return [{nums: sample(R80, stars).sort(asc), second: null}];
    return genTickets(game, n, "anti").map(t => Object.assign(t, {second: game === "威力彩" ? 1 + Math.floor(Math.random() * 8) : null}));
  }
  function fmtProb(p) {
    if (p <= 0) return "0";
    if (p >= 0.01) return `${fixF(p * 100, 1)}%(約 1/${fixF(1 / p, 1)})`;
    if (p >= 1e-4) return `${fixF(p * 100, 3)}%(約 1/${commaF(1 / p)})`;
    return `1/${commaF(1 / p)}`;
  }
  function advisorReasons(best, goal, game, rows) {
    const out = [], bingo = best.game === "賓果", pct = (x, d) => fixF(x * 100, d);
    if (goal === "ev") {
      out.push(`我用「長期回收率」選玩法:${best.name.split(" ×")[0]} 每投注 100 元,長期平均拿回約 ${pct(best.rtp, 0)} 元,是你這個預算買得起的所有玩法中最高的。`);
      const cmp = rows.filter(r => r.name !== best.name).map(r => `${r.name} ${pct(r.rtp, 0)}%`);
      if (cmp.length) out.push("其他玩法的回收率:" + cmp.join("、") + "。");
    } else if (goal === "win") {
      out.push(`我把賓果 1~10 星 × 各種加倍,加上三種樂透全部精確算過,「整份方案淨賺」機率最高的是 ${best.name}:${pct(best.p_gain, 1)}%。`);
      out.push(`要注意:淨賺機率高不代表比較划算——它的平均回收率只有 ${pct(best.rtp, 0)}%,而且通常是「集中下注、贏了翻倍、輸了全輸」。`);
    } else if (goal === "freq") {
      out.push(`我用「整份方案至少中一次獎的機率」選玩法:${best.name} 買 ${best.n} ${bingo ? "期" : "注"},至少中一次的機率是 ${pct(best.p_any, 1)}%。`);
      out.push("但「中獎」不等於「賺錢」:" + (bingo ? "賓果 2 星中 1 個只退還本金(25 元 × 倍數)。" : "小獎金額往往只有幾十到幾百元,不一定超過成本。") +
        `以這份方案來說,真正「拿回超過花費」的機率只有 ${pct(best.p_gain || 0, 1)}%。`);
    } else {
      if (game === "賓果") {
        const r10 = bingoOdds(10).rows;
        out.push(`賓果最高獎是 10 星全中(機率約 1/${commaF(1 / r10[r10.length - 1].p)}),所以選 10 星並盡量加倍;單期總獎金上限 1 億元,所以加到上限就不必再加。`);
      } else {
        const [l539, lbig, lpow] = ["今彩539", "大樂透", "威力彩"].map(g => lottoOdds(g).rows[0][2]);
        out.push(`我用「每投入 1 元,頭獎的期望值」排序:今彩539 頭獎 800 萬、機率 1/${commaF(1 / l539)},是三種樂透中「每一塊錢最有機會拿到大獎」的。`);
        out.push(`若你想追億元級大獎:威力彩頭獎保底 2 億(機率 1/${commaF(1 / lpow)})、大樂透保底 1 億(機率 1/${commaF(1 / lbig)}),但機率低得多。`);
      }
      out.push(`以這份預算,整份方案中頭獎的機率約 ${fmtProb(best.p_top)}。`);
    }
    if (bingo) {
      const m = best.mult, n = best.n;
      if (best.mult_rows.length > 1) {
        const rr = best.mult_rows, top = maxBy(rr, r => [r.p_gain]), low = maxBy(rr, r => [-r.p_gain]);
        out.push(`關於「加倍」:加倍不會改變平均拿回(各倍數的平均拿回幾乎一樣),只改變結果的集中程度——贏的時候獎金乘以倍數,輸的時候也一次輸掉倍數。我把 ${rr.length} 種倍數都精確算過,` +
          `淨賺機率最高的是 ×${top.mult}(${pct(top.p_gain, 1)}%),最低的是 ×${low.mult}(${pct(Math.min(...rr.map(r => r.p_gain)), 1)}%)。`);
      }
      if (m > 1) out.push(`我建議加 ${m} 倍:每期 ${best.price} 元,共 ${n} 期。`);
      else out.push("我建議不加倍:" + (n > 1 ? "分散成多期,每一期都能重新決定要不要繼續,隨時可以停手。" : "只買一期。"));
      if (n > BINGO_MAX_PERIODS) {
        const full = Math.floor(n / BINGO_MAX_PERIODS), rest = n % BINGO_MAX_PERIODS;
        const split = [...Array(full).fill(String(BINGO_MAX_PERIODS)), ...(rest ? [String(rest)] : [])].join(" + ");
        out.push(`投注單規定每張最多連買 ${BINGO_MAX_PERIODS} 期(含當期),所以 ${n} 期要分 ${best.slips} 張:${split} 期。`);
      }
    } else out.push("樂透號碼採「避開大眾選號」:不會提高中獎機率,只是避開生日號、連號、等差直線,萬一中浮動獎金,較不容易和別人平分。");
    if (best.p_gain !== null && (!bingo || best.mult === 1)) {   // 注數與淨賺機率
      const cap = bingo ? BINGO_MAX_DRAWS : 200;
      const sizes = [...new Set([Math.max(Math.floor(best.n / 4), 1), best.n, Math.min(best.n * 5, cap)])].sort(asc);
      if (sizes.length > 1) {
        const parts = sizes.map(k => { const st = k === best.n ? best : planStats(best.game, best.stars, k, true, best.mult);
          return `買 ${k} ${bingo ? "期" : "注"}(${commaF(st.cost)} 元)→ ${pct(st.p_gain, 1)}%`; });
        out.push("同樣玩法,不同注數的「淨賺」機率:" + parts.join("、") + "。注數少時純看運氣、起伏很大;但買得越多,結果越貼近「長期平均」——也就是虧損,淨賺機率最終會趨近 0。");
      }
    }
    return out;
  }
  H.advisor = async q => {
    let bud = Math.trunc(pf(q.bud, 500));
    if (![100, 200, 300, 500, 1000, 2000, 5000, 10000].includes(bud)) bud = 500;
    const goal = q.goal in GOAL_LABELS ? q.goal : "ev";
    const game = ["AI", "賓果", "今彩539", "大樂透", "威力彩"].includes(q.game) ? q.game : "AI";
    let mult = String(q.mult || "AI");
    mult = mult !== "AI" && /^\d+$/.test(mult) && BINGO_MULTS.includes(+mult) ? +mult : "AI";
    let r;
    try { r = advisorPlan(bud, goal, game, mult); } catch (e) { return {err: e.message}; }
    if (!r) return {err: "預算不夠買這個玩法(賓果 25、今彩539/大樂透 50、威力彩 100 元)"};
    const [b, rows] = r, bingo = b.game === "賓果", ts = advisorTickets(b.game, b.stars, b.n);
    const tiers = bingo ? bingoOdds(b.stars).rows.filter(x => x.prize).map(x => ({name: `中 ${x.hits} 個`, p: x.p,
      prize: commaF(Math.min(x.prize * b.mult, bingoCap(b.stars, x.hits))), any: 1 - (1 - x.p) ** b.n}))
      : lottoOdds(b.game).rows.map(([n, c, p]) => ({name: `${n} ${c}`, p, prize: n in LOTTO_FIXED[b.game] ? commaF(LOTTO_FIXED[b.game][n]) : "浮動", any: 1 - (1 - p) ** b.n}));
    const lines = [`【AI 下注方案】${b.name} ${b.n}${bingo ? "期" : "注"} = ${b.cost} 元`];
    if (bingo) lines.push("號碼:" + ts[0].nums.map(pad2).join(" "));
    else ts.forEach((t, i) => lines.push(`第${i + 1}注: ` + t.nums.map(pad2).join(" ") + (t.second ? ` + ${pad2(t.second)}` : "")));
    return {bud, goal, goal_label: GOAL_LABELS[goal], b, rows, tickets: ts.slice(0, 20).map(t => ({nums: t.nums, second: t.second})), more: Math.max(0, ts.length - 20),
      lines: lines.join("\n"), tiers, reasons: advisorReasons(b, goal, game, rows), max_periods: BINGO_MAX_PERIODS};
  };

  // ── 連線診斷（0.25）：電腦版測「電腦連不連得到各資料來源」，手機版測這支手機自己（同時測、最多等 40 秒；一律重問、不用快取）──
  H.diag = async () => {
    forceUntil = Date.now() + 3000;
    const cnt = (a, u) => `${(a || []).length} ${u}`;
    const al = H.alerts({});   // 防災四項一次查
    const fromAl = (k, u) => async () => { const d = await al; if (!d[k]) throw new PhoneError("抓不到"); return cnt(k === "cl" ? d.cl.rows : d[k], u); };
    const tests = {
      "天氣(氣象署)": async () => { const d = await H.weather({q: "Taipei"}); return `${d.desc} ${d.temp}°` + (d.src === "中央氣象署" || !d.src ? "" : `（備用 ${d.src}）`); },
      "空氣品質(環境部)": async () => cnt((await H.aqi()).sites, "站"),
      "油價(中油)": async () => { const d = await H.oil(); return `92 無鉛 ${(d.prices || [])[0]}`; },
      "電影(開眼)": async () => cnt(await mvCinemas("a02"), "間戲院"),
      "發票(財政部)": async () => (await H.invoice())[0].title,
      "賓果(pilio)": async () => cnt(await bingoDraws(), "期"),
      "樂透(pilio)": async () => `大樂透 ${cnt(await lottoRows("大樂透"), "期")}`,
      "警特報(氣象署)": fromAl("wn", "則"), "地震(氣象署)": fromAl("eq", "筆"), "颱風(氣象署)": fromAl("ty", "個"), "停班停課(人事總處)": fromAl("cl", "則"),
      "行事曆": async () => cnt((await H.holidays()).days, "天"),
      "銀行牌告": async () => (await H.bank()).bank,
      "自選股報價(證交所)": async () => `${Object.keys((await H.quotes({codes: "0050,2330"})).quotes).length} 檔`,
      "除權息預告": async () => cnt((await H.dividends()).rows, "筆"),
      "停車(TDX 台南)": async () => cnt(await tdxParks("Tainan"), "個停車場"),
      "App 外殼": async () => { const v = B() && B().ver ? B().ver() : ""; if (!v) throw new PhoneError("沒有（瀏覽器打開的，很多網站查不到）"); return v; },
    };
    const res = await Promise.all(Object.entries(tests).map(([name, fn]) => Promise.race([
      fn().then(m => ({name, ok: true, msg: String(m).slice(0, 80)}), e => ({name, ok: false, msg: String(e && e.message || e).slice(0, 120)})),
      new Promise(r => setTimeout(() => r({name, ok: false, msg: "逾時(超過 40 秒)"}), 40000))])));
    return {rows: res, time: twNow().hms, version: `手機版 ${PV}`};
  };

  // ── ☀️ 早上今日摘要（第 4 步，0.26，12/12）：電腦版 summary.py 的 build／todos／weather_line 照搬，但不用電腦——
  //    設定存手機 localStorage「lifephone.sum」（app.js 的 syncSummary 照舊呼叫 summary_sync），外殼 1.2 的 SummaryService
  //    到時間（不精確鬧鐘）開一個看不見的 WebView 載入 summary.html → PHONE.runSummary() 組內容 → LifeBridge.summaryDone 跳通知 ──
  const SUMK = "lifephone.sum", SUM_TIMES = ["06:30", "07:00", "07:30", "08:00"], SUM_MINE = ["garbage_fav", "garbage_city", "out_county", "out_district", "out_kw", "dues", "subs"];
  const sumState = () => { try { return B() && B().sumState ? JSON.parse(B().sumState()) : null; } catch (e) { return null; } };
  function sumOut() {
    const d = store.get(SUMK, {}) || {}, cfg = d.cfg || {};
    return {on: cfg.on !== false, time: cfg.time || "07:00", times: SUM_TIMES, synced: cfg.synced || null, sent: d.sent || null, last: d.last || null,
      subs: 1, dry: false, ck: cfg.ck || null, shell: sumState()};
  }
  H.summary_get = async () => sumOut();
  H.summary_sync = async (q, b) => {
    b = b || {};
    const d = store.get(SUMK, {}) || {}, cfg = d.cfg || {};
    if ("on" in b) cfg.on = !!b.on;
    if (SUM_TIMES.includes(b.time)) cfg.time = b.time;
    if (b.wx && typeof b.wx === "object") cfg.wx = {zh: String(b.wx.zh || "").slice(0, 20), en: String(b.wx.en || "").slice(0, 40)};
    for (const k of ["place", "county"]) if (b[k]) cfg[k] = String(b[k]).slice(0, 30);
    if (b.mine && typeof b.mine === "object") { cfg.mine = {}; for (const k of SUM_MINE) if (k in b.mine) cfg.mine[k] = b.mine[k]; }
    if (b.ck) cfg.ck = String(b.ck).slice(0, 40);
    const {ymd, hms} = twNow();
    cfg.synced = `${ymd.replace(/\//g, "-")} ${hms.slice(0, 5)}`;
    d.cfg = cfg;
    store.set(SUMK, d);
    // 告訴外殼幾點叫醒（summary.html 跟現在這頁同一個資料夾：正式版 app/、測試版 beta/）
    if (B() && B().setSummary) B().setSummary(JSON.stringify({on: cfg.on !== false, time: cfg.time || "07:00", page: new URL("summary.html", location.href).href}));
    return sumOut();
  };
  function sumWeatherLine(cfg) {
    const wx = cfg.wx || {}, place = cfg.place || wx.zh || "台南";
    return H.weather({q: wx.en || "Tainan"}).then(w => {
      const d0 = (w.days || [{}])[0] || {};
      const rain = ![null, undefined, "", "-"].includes(d0.rain) ? toInt(d0.rain) : toInt(w.rain);
      return `${place} ${w.icon || ""}${w.desc || ""}，${"lo" in d0 ? d0.lo : "—"}～${"hi" in d0 ? d0.hi : "—"}°，降雨機率 ${rain}%` + ((rain || 0) >= 50 ? "，記得帶傘" : "");
    }, () => `${place} 天氣暫時抓不到`);
  }
  async function sumTodos(cfg, now) {   // 今天要注意：[急迫程度, 文字]，小的在前；哪一項抓不到就略過
    const short = twS(cfg.county || "臺南市").replace(/[市縣]$/, ""), hit = t => !!short && twS(t).includes(short), out = [];
    const quiet = p => p.catch(() => ({}));
    const [al, mine] = await Promise.all([quiet(H.alerts({})), quiet(H.mine({}, cfg.mine || {}))]);
    for (const row of ((al.cl || {}).rows || [])) if (row.length >= 2 && hit(row[0])) out.push([0, `${twS(row[0])}：${row[1]}`]);
    for (const w of al.wn || []) {
      const title = w.title || "", h = hit(title + (w.content || "")), ty = title.includes("颱風警報");
      if (h || ty) out.push([/颱風|豪雨|大雨/.test(title) ? 1 : 3, title + (h ? "（你那區在範圍內）" : "")]);
    }
    for (const e of (al.eq || []).slice(0, 3)) {
      const m = /^(\d+)\/(\d+) (\d+):(\d+)/.exec(e.time || "");
      if (m && (e.intensity || 0) >= 3) {
        const diff = now.getTime() - Date.UTC(now.getUTCFullYear(), m[1] - 1, +m[2], +m[3], +m[4]);
        if (diff >= 0 && diff <= 12 * 3600000) out.push([2, `地震 規模 ${e.mag}・最大 ${e.intensity} 級（${e.where || ""}）`]);
      }
    }
    const mo = now.getUTCMonth() + 1, dd = now.getUTCDate(), todayMd = [`${mo}/${dd}`, `${String(mo).padStart(2, "0")}/${String(dd).padStart(2, "0")}`];
    for (const x of mine.outage || []) {
      const txt = x.text || "", when = (/^(今天|明天|\d+\/\d+)/.exec(txt) || [""])[0], isToday = when === "今天" || todayMd.includes(when);
      if (isToday || when === "明天") out.push([isToday ? 1.5 : 4, (isToday && when !== "今天" ? "今天" : "") + txt.split("停水:").join("停水：")]);
    }
    for (const x of mine.dues || []) {
      if (!x.color) continue;
      const left = x.left || 0, when = left < 0 ? `過期 ${-left} 天` : left === 0 ? "今天到期" : `${x.md} 到期，剩 ${left} 天`;
      out.push([left <= 0 ? 1 : x.color === "red" ? 3 : 5, `繳費：${String(x.name || "").replace(/^🔁 /, "")}（${when}）`]);
    }
    const g = mine.garbage, gf = (cfg.mine || {}).garbage_fav;
    if (g && gf && typeof gf === "object" && !Array.isArray(gf)) {
      const m = /^今天 (\d+:\d+)/.exec(g.when || ""), name = [...String(gf.name || "")].slice(0, 16).join("");
      if (g.today === "stop") out.push([2.5, `垃圾車今天停收（${name}）`]);
      else if (m) out.push([2.5, `垃圾車今天 ${m[1]} 到 ${name}` + (g.recycle ? "，有收資源回收" : "")]);
    }
    if (mo % 2 === 1 && dd === 25) {   // 統一發票每逢單數月 25 日開獎
      const em = mo > 1 ? mo - 1 : 12, ey = mo > 1 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
      out.push([2, `今天發票開獎（${ey - 1911} 年 ${em - 1}-${em} 月）`]);
    }
    return out.sort((a, b) => a[0] - b[0]);
  }
  async function sumBuild(cfg) {
    const now = twNow().t, title = `☀️ 今日摘要 ${now.getUTCMonth() + 1}/${now.getUTCDate()}（${"日一二三四五六"[now.getUTCDay()]}）`;
    const [wl, items] = await Promise.all([sumWeatherLine(cfg), sumTodos(cfg, now)]);
    const lines = [wl];
    if (items.length) {
      lines.push("今天要注意：");
      items.slice(0, 3).forEach(([, t], i) => lines.push(`${i + 1}. ${t}`));
      if (items.length > 3) lines.push(`還有 ${items.length - 3} 項，打開生活助手看`);
    } else lines.push("今天沒有要特別注意的事");
    return {title, body: lines.join("\n")};
  }
  H.summary_preview = async () => {
    const cfg = (store.get(SUMK, {}) || {}).cfg || {};
    if (!cfg.synced) throw new PhoneError("手機上還沒有你的設定，回今天頁等一下再試");
    return sumBuild(cfg);
  };
  // summary.html 叫的：組內容、記下來、交給外殼跳通知（關掉或沒設定就回空的，外殼不跳）
  async function runSummary() {
    const done = (t, b) => { if (B() && B().summaryDone) B().summaryDone(t, b); };
    try {
      const d = store.get(SUMK, {}) || {}, cfg = d.cfg || {};
      if (cfg.on === false || !cfg.synced) return done("", "");
      forceUntil = Date.now() + 60000;   // 早上一定重問，不用昨天的快取
      const {title, body} = await sumBuild(cfg), {ymd, hms} = twNow();
      d.sent = ymd.replace(/\//g, "-");
      d.last = {time: `${d.sent} ${hms.slice(0, 5)}`, title, body};
      store.set(SUMK, d);
      done(title, body);
    } catch (e) {
      done("☀️ 今日摘要", "資料暫時抓不到，打開生活助手看今天要注意的事");
    }
  }
  // 設定頁「早上推播」下面那行說明（外殼太舊、通知沒開、電池限制都白話提醒）
  function sumCapHtml(sc, info) {
    if (!sc.on) return `<div class="cap" style="text-align:left">關掉了，早上不會跳通知。</div>`;
    const st = sumState(), warn = [];
    if (!st) warn.push(B() ? "要把生活助手 App 更新到 1.2 才會跳通知（我的助手「📱 主畫面小工具」有下載鈕）。" : "要在生活助手 App 裡打開才會跳通知。");
    else {
      if (!st.notify) warn.push("通知還沒開：再按一次上面的開關，或到手機設定 → 應用程式 → 生活助手手機版 → 通知 打開。");
      if (!st.battery) warn.push("電池要設「不受限制」才準時：手機設定 → 應用程式 → 生活助手手機版 → 電池 → 不受限制。");
    }
    const last = info && info.last ? `<br>上次：${esc2(info.last.time)} ${esc2(info.last.title)}` : "";
    return `<div class="cap" style="text-align:left">到時間 App 會自己查天氣、防災、停水停電、繳費、垃圾車，組好跳通知（不用電腦，資料只在這支手機）。手機關機或沒網路那天就不會有。${last}` +
      (warn.length ? `<br><b>${warn.join("<br>")}</b>` : "") + `</div>`;
  }
  const esc2 = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
  const askNotify = () => { if (B() && B().askNotify) B().askNotify(); };

  // 還沒搬的：電腦版才有的功能（比價拍照、大頭照要用電腦上的程式）跟一般的分開說
  const PC_ONLY = {shop_photo: 1, photo: 1, inv_scan: 1};
  async function api(name, params = null, body = undefined) {
    const f = H[name];
    if (!f) {
      if (name === "state" || name.startsWith("summary_")) throw new PhoneError("手機版沒有電腦，這項不用");
      throw new PhoneError(PC_ONLY[name] ? "這項要用電腦上的程式，手機版還沒有（之後會改成手機自己做）" :
        "手機版還在做這一項，之後的版本就有（現在可以先用電腦版）");
    }
    try { return await f(params || {}, body); }
    catch (e) { throw e instanceof PhoneError ? e : new PhoneError(String(e && e.message || e)); }
  }
  UI.api = api;

  // 電腦版的「資料也存一份在電腦」：手機版沒有電腦 → 換成什麼都不做（資料只在手機）
  UI.cloud = () => ({ready: Promise.resolve(false), touch() {}, at: () => 0});

  // ── 設定頁上鎖（同公車手機版 1.6：外殼有 auth 才鎖，驗過 5 分鐘內再進不用再驗）──
  let authAt = 0, authCb = null;
  window.onAuth = ok => { const cb = authCb; authCb = null; if (ok) authAt = Date.now(); if (cb) cb(!!ok); };
  function unlock(title, cb) {
    if (!(B() && B().auth) || Date.now() - authAt < 5 * 60000) return cb(true);
    authCb = cb;
    B().auth(title || "打開設定");
  }

  // ── 從電腦版搬過來：外殼拿電腦版 /api/state（{data, rev, at}），交給 onImport ──
  let importCb = null;
  window.onImport = (text, err) => {
    const cb = importCb; importCb = null;
    if (!cb) return;
    if (err) return cb(null, err);
    try { const j = JSON.parse(text); cb(j && j.data ? j : null, j && j.data ? null : "電腦版還沒有資料（先在電腦版生活助手打開一次）"); }
    catch (e) { cb(null, "電腦版回的資料看不懂"); }
  };
  function importOld(cb) {
    if (!(B() && B().importOld)) return cb(null, "要在生活助手 App 裡才能搬");
    importCb = cb;
    B().importOld();
  }
  // 公車格子：打開公車手機版 App
  function openBus() {
    if (B() && B().openApp && B().openApp("tw.tyu55.bus.phone")) return;
    UI.toast(B() ? "手機上還沒裝「公車手機版」" : "要在生活助手 App 裡才能打開公車 App");
  }

  window.PHONE = {PV, IS_BETA, keys, setKeys, http, getJson, tdx, cached, img, runSummary, sumCapHtml, askNotify, clearCache, api, unlock, importOld, openBus, PhoneError,
    shellVer: () => (B() && B().ver ? B().ver() : "")};
})();
