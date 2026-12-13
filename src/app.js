/* 🧰 生活助手 App（一般網頁版，2026-11-12 第 2 批改成手機 App 風格，照 App設計樣品.html）
   分頁：今天／生活／理財／娛樂／工具。生活類 8 頁、理財類 7 頁（money.js，第 3 批）、娛樂＋工具 11 頁（fun.js，第 4 批）都是新版（推進頁），公車開新版公車 App。
   設定：新版改過的（城市、家、垃圾車常用點、停水停電地區、常走國道、常用功能…）存在新網址的 localStorage「life.v1」；
   理財資料（記帳、繳費、訂閱、自選股、持股、比價追蹤）第一次打開從舊版匯入 life.v1，之後以新版為主（見 importMoney）；
   還沒改到新版的（漫畫追蹤…）每次打開從舊網址的 /_move/ 讀舊版 lifeapp.prefs.v1。
   設定頁「從舊版重新匯入」會丟掉新版改過的，全部改回舊版的。共用外殼元件在 ui.js（UI.xxx）。
   第 5 批（2026-11-13）：每天早上今日摘要推播（設定 → 早上推播；摘要要用的設定同步一份到電腦 summary.py）。
   2026-11-13：life.v1 整份也存一份在電腦（UI.cloud → /api/state）。iPhone 會清掉我的助手 iframe 的 localStorage，
   清掉了就從電腦拿回來；有電腦這份就不再「第一次從舊版匯入」（電腦和手機都沒有資料才匯入）。
   ── 手機版（2026-12-04，生活助手手機版）：這份從電腦版整份複製，只改標「手機版」的地方（PH＝window.PHONE，見 phone.js）：
   資料只存手機（沒有電腦、沒有舊版）、設定頁加金鑰和「從電腦版搬過來」、公車開公車手機版 App。 */
"use strict";
(() => {
  const {$, $$, esc, icon, store, api} = UI;
  const PH = window.PHONE;   // 手機版
  const APP_VER = "5.2";
  const HTTPS = location.protocol === "https:";
  const HOST = location.hostname || "localhost";
  // 舊版（Streamlit）：https（我的助手、Tailscale）用 :10000，本機 http 用 :8511；公車新版 https :8445、本機 :8513
  const OLD = HTTPS ? `https://${HOST}:10000` : `http://${HOST}:8511`;
  const oldUrl = p => `${OLD}/${p || ""}`;
  const BUS = HTTPS ? `https://${HOST}:8445/` : `http://${HOST}:8513/`;
  const OLDKEY = "lifeapp.prefs.v1", KEY = "life.v1", LAST = "life.last";
  const WD = "一二三四五六日";

  const asObj = v => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  let S = Object.assign({p: {}, quick: null, fw: null, wxRecent: [], places: [], parkRecent: [], imported: null}, asObj(store.get(KEY, {})));
  S.p = asObj(S.p);
  let OLDP = asObj(store.get(OLDKEY, {}));
  let CLOUD = null;
  const save = () => { store.set(KEY, S); if (CLOUD) CLOUD.touch(); };   // 存手機，1 秒後也送一份到電腦
  // 設定值：新版改過的優先，不然用舊版的
  const pref = (k, d) => { const v = k in S.p ? S.p[k] : OLDP[k]; return v === undefined || v === null ? d : v; };
  const setPref = (k, v) => { S.p[k] = v; save(); };
  // 電腦那份比較新（或手機的被清掉了）：整份換掉（S 不換物件，money.js、fun.js 拿的 LIFE.S 才會跟著變）
  function putState(d) {
    for (const k of Object.keys(S)) delete S[k];
    Object.assign(S, {p: {}, quick: null, fw: null, wxRecent: [], places: [], parkRecent: [], imported: null}, asObj(d));
    S.p = asObj(S.p);
    store.set(KEY, S);
    T = {};
    if (tabs.current === "today" && UI.topScreen().classList.contains("base")) { renderToday(); loadToday(false); }
  }
  CLOUD = UI.cloud({key: KEY, get: () => S, put: putState});
  let M = PH ? Object.assign({}, window.LIFE_META) : asObj(store.get("life.meta", null));   // 手機版：固定清單在 meta.js，不用等
  M.cities = M.cities || {"台南": "Tainan"};

  // ── 小工具 ──
  function twNow() {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23"}).formatToParts(new Date()).map(x => [x.type, x.value]));
    return {y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, iso: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}`,
      date: new Date(Date.UTC(+p.year, +p.month - 1, +p.day)), ms: Date.now()};
  }
  const dayOf = iso => new Date(String(iso).slice(0, 10) + "T00:00:00Z");
  const diffDays = (a, b) => Math.round((a - b) / 86400000);
  const wdOf = dt => WD[(dt.getUTCDay() + 6) % 7];
  const md = dt => `${dt.getUTCMonth() + 1}/${dt.getUTCDate()}`;
  const hmMin = hm => { const [h, m] = String(hm || "").split(":").map(Number); return h * 60 + m; };
  const dist = km => (km === null || km === undefined ? "" : km < 1 ? `${Math.round(km * 1000)} 公尺` : `${km.toFixed(1)} 公里`);
  const navUrl = (lat, lon) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`;
  const tw = s => String(s || "").replace(/臺/g, "台");
  const stripEmoji = s => String(s || "").replace(/^[^一-鿿A-Za-z0-9]+/u, "").trim();
  const skel = (n = 2) => `<div class="list">${'<div class="skel"></div>'.repeat(n)}</div>`;
  const fromLabel = () => ({today: "今天", life: "生活", money: "理財", fun: "娛樂", tools: "工具"}[tabs ? tabs.current : "today"] || "返回");
  // 推進頁的外框：標題列（返回＋標題＋右邊按鈕）＋可捲動內容
  const pageHtml = (title, from, right = "") => `<header class="top"><button class="back">${icon("back")}${esc(from || fromLabel())}</button>
    <span class="ttl">${esc(title)}</span>${right || '<span class="sp"></span>'}</header><div class="scroll"><div data-body></div></div>`;

  // ── 功能清單：id → [名稱, 圖示字, 顏色]；PAGES 有的是新版頁，公車開新版公車 App，其他開舊版那一頁 ──
  const F = {
    weather: ["天氣・空氣", "天", "c1"], alerts: ["防災資訊", "災", "c4"], outage: ["停水停電", "水", "c7"], garbage: ["垃圾車", "垃", "c3"],
    holidays: ["假日行事曆", "假", "c8"], bus: ["公車", "車", "c2"], freeway: ["國道路況", "路", "c5"], parking: ["停車", "停", "c7"],
    fuel: ["加油・充電", "加", "c6"],
    ledger: ["記帳", "帳", "c2"], dues: ["繳費提醒", "費", "c4"], stock: ["股票", "股", "c4"], fx: ["匯率", "匯", "c7"], oil: ["油價", "油", "c6"],
    invoice: ["發票對獎", "獎", "c6"], shop: ["比價", "比", "c5"],
    comics: ["漫畫", "漫", "c8"], food: ["今天吃什麼", "吃", "c8"], movies: ["電影時刻", "影", "c5"], wheel: ["幸運轉盤", "轉", "c6"],
    bingo: ["賓果", "賓", "c3"], lotto: ["樂透", "樂", "c4"], advisor: ["AI 下注顧問", "AI", "c5"],
    split: ["聚餐分帳", "分", "c2"], tools: ["換算・BMI・計時", "算", "c1"], photo: ["大頭照", "照", "c8"], settings: ["設定與診斷", "診", "c7"],
  };
  const GROUPS = {
    life: ["weather", "alerts", "outage", "garbage", "holidays", "bus", "freeway", "parking", "fuel"],
    money: ["ledger", "dues", "stock", "fx", "oil", "invoice", "shop"],
    fun: ["comics", "food", "movies", "wheel", "bingo", "lotto", "advisor"],
    tools: ["split", "tools", "photo", "settings"],
  };
  const QUICK_DEF = ["weather", "ledger", "garbage", "oil", "stock", "fx", "movies", "food"];
  const quickList = () => (Array.isArray(S.quick) ? S.quick : QUICK_DEF).filter(k => F[k]);
  let PAGES = {};
  function openFeature(id, from) {
    if (id === "bus" && PH) PH.openBus();   // 手機版：打開公車手機版 App
    else if (id === "bus") location.href = BUS;
    else if (PAGES[id]) PAGES[id](from);
    else location.href = oldUrl(id);
  }
  const featHtml = id => `<button class="app-ic press" data-f="${id}"><span class="ic ${F[id][2]}">${esc(F[id][1])}</span>${esc(F[id][0])}</button>`;
  function bindFeat(el, from) { $$("[data-f]", el).forEach(b => b.onclick = () => openFeature(b.dataset.f, from)); }

  // ── 位置：家、縣市、區 ──
  function haversine(a1, o1, a2, o2) {
    const r = x => x * Math.PI / 180;
    const a = Math.sin(r(a2 - a1) / 2) ** 2 + Math.cos(r(a1)) * Math.cos(r(a2)) * Math.sin(r(o2 - o1) / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(a));
  }
  function home() {
    const h = pref("home_loc");
    return Array.isArray(h) && h.length >= 2 && isFinite(h[0]) && isFinite(h[1]) ? {lat: +h[0], lon: +h[1], name: String(h[2] || "家")} : null;
  }
  const nearestCounty = (lat, lon) => (M.county_xy ? Object.keys(M.county_xy).reduce((b, c) =>
    (haversine(lat, lon, ...M.county_xy[c]) < haversine(lat, lon, ...M.county_xy[b]) ? c : b)) : "臺南市");
  function myCounty() { const h = home(); return h && M.county_xy ? nearestCounty(h.lat, h.lon) : "臺南市"; }
  function homeDistrict(county) {   // 從「家」的說明文字找出在哪一區（永康區…）
    const h = home(), towns = (M.towns || {})[county || myCounty()] || [];
    if (!h) return "";
    const t = tw(h.name);
    return towns.find(x => t.includes(tw(x))) || "";
  }
  const cityZh = en => { for (const cs of Object.values(M.world || {})) { const f = cs.find(c => c[1] === en); if (f) return f[0]; } return en; };
  function wxCity() {   // 天氣城市 {zh, en, auto}
    const w = S.p.wx;
    if (w && w.en) return w;
    const c0 = pref("city");
    if (pref("city_set") && M.cities[c0]) return {zh: c0, en: M.cities[c0]};
    if (pref("city_set") && c0 === "其他城市" && pref("city_q")) return {zh: cityZh(pref("city_q")), en: pref("city_q")};
    const c = tw(myCounty()).replace(/[市縣]+$/, "");
    return M.cities[c] ? {zh: c, en: M.cities[c], auto: true} : {zh: "台南", en: "Tainan", auto: true};
  }
  const aqiCounty = () => (S.p.aqi_county || (pref("aqi_set") && pref("aqi_county")) || myCounty());
  function aqiLevel(v) {   // 跟 life.py 的 aqi_level 一樣：[名稱, 顏色, 建議]
    const L = M.aqi_levels || [[50, "良好", "#2e9e5b", ""], [100, "普通", "#d6a400", ""], [150, "對敏感族群不健康", "#ec7a1c", ""], [1e9, "不健康", "#d63a3a", ""]];
    if (v === null || v === undefined) return ["設備維護", "#888", "測站暫時沒有資料。"];
    const lv = L.find(x => v <= x[0]) || L[L.length - 1];
    return [lv[1], lv[2], lv[3]];
  }
  const uvText = v => { v = +v || 0; return v <= 2 ? "低量" : v <= 5 ? "中量" : v <= 7 ? "高量" : v <= 10 ? "過量" : "危險"; };

  // 定位（GPS 8 秒拿不到改網路定位，跟公車一樣）
  function locate() {
    return new Promise((res, rej) => {
      if (!navigator.geolocation) return rej({code: 0});
      const ok = p => res({lat: p.coords.latitude, lon: p.coords.longitude});
      navigator.geolocation.getCurrentPosition(ok, e => {
        if (e.code === 1) return rej(e);
        navigator.geolocation.getCurrentPosition(ok, rej, {enableHighAccuracy: false, timeout: 10000, maximumAge: 300000});
      }, {enableHighAccuracy: true, timeout: 8000, maximumAge: 30000});
    });
  }
  function locErrHtml(e) {
    if (e && e.code === 1) return `<div class="note bad"><b>沒有定位權限</b><br>iPhone：設定 → 隱私權與安全性 → 定位服務 → 打開，再到「Safari 網站」選「使用 App 期間」。
      ${home() ? "也可以改用「家」。" : "也可以到設定把「家」設好。"}</div>`;
    if (e && e.code === 0) return `<div class="note bad">這個瀏覽器不能定位。${home() ? "可以改用「家」。" : ""}</div>`;
    return `<div class="note">定位逾時，拿不到位置（室內常這樣）。到窗邊再試一次${home() ? "，或改用「家」" : ""}。</div>`;
  }

  // 地點抽屜：📍 我的位置、🏠 家、最近用過、打字搜尋（設定家、各頁換地點共用）
  function pickPlace(title, onPick, opt = {}) {
    const recent = (S.places || []).slice(0, 4), h = home();
    const sh = UI.sheet(title, `<div class="chips" style="margin-bottom:12px">
        <button class="chip press" data-q="gps">📍 我的位置</button>
        ${!opt.noHome && h ? `<button class="chip press" data-q="home">🏠 家</button>` : ""}
        ${recent.map((p, i) => `<button class="chip press" data-q="r${i}">🕘 ${esc(String(p.q || p.name).slice(0, 10))}</button>`).join("")}</div>
      <form class="field" data-f>${icon("search")}<input type="search" enterkeyhint="search" placeholder="打地址或地標，例如：台南火車站" aria-label="搜尋地點"><button class="textbtn" type="submit">搜尋</button></form>
      <div data-res style="margin-top:10px"></div>`);
    const res = $("[data-res]", sh), inp = $("input", sh);
    $$("[data-q]", sh).forEach(b => b.onclick = async () => {
      const q = b.dataset.q;
      if (q === "home") { UI.closeSheet(); onPick({...h, q: "家", home: true}); }
      else if (q === "gps") {
        res.innerHTML = `<div class="cap"><span class="spin"></span>定位中…</div>`;
        try { const p = await locate(); UI.closeSheet(); onPick({q: "我的位置", name: "我的位置", lat: p.lat, lon: p.lon, gps: true}); }
        catch (e) { res.innerHTML = locErrHtml(e); }
      } else { UI.closeSheet(); onPick(recent[+q.slice(1)]); }
    });
    $("[data-f]", sh).onsubmit = async e => {
      e.preventDefault();
      const q = inp.value.trim(); if (!q) return;
      res.innerHTML = `<div class="cap"><span class="spin"></span>搜尋中…</div>`;
      try {
        const d = await api("geo", {q});
        if (!d.places.length) { res.innerHTML = `<div class="note">找不到「${esc(q)}」，換個說法試試（例如加上縣市、改用路名或地標）。</div>`; return; }
        res.innerHTML = `<div class="cardlist">${d.places.map((p, i) => `<button class="rowlink press" data-p="${i}"><span class="w"><b>${esc(String(p.name).slice(0, 60))}</b></span><span class="chev">${icon("chev")}</span></button>`).join("")}</div>`;
        $$("[data-p]", res).forEach(b => b.onclick = () => {
          const p = d.places[+b.dataset.p], pl = {q, name: String(p.name), lat: p.lat, lon: p.lon};
          S.places = [pl, ...(S.places || []).filter(x => x.q !== q)].slice(0, 4); save();
          UI.closeSheet(); onPick(pl);
        });
      } catch (err) { res.innerHTML = UI.errHtml(err); }
    };
  }
  function setHome(after) {
    pickPlace("設定「家」", p => {
      setPref("home_loc", [p.lat, p.lon, "🏠 我家(" + (p.gps ? "定位" : String(p.name).slice(0, 40)) + ")"]);
      UI.toast("已存成家"); after && after();
    }, {noHome: true});
  }
  // 各頁上方的「查哪裡」：預設家，沒有家就請使用者定位
  function whereHtml(loc) {
    return `<div class="locbar"><button class="chip press" data-loc>${icon("pin").replace("<svg", '<svg style="width:15px;height:15px;vertical-align:-2px"')} ${esc(loc ? (loc.home ? "家附近" : loc.gps ? "我的位置附近" : String(loc.q || loc.name).slice(0, 12) + " 附近") : "選位置")}</button>
      ${loc && !loc.gps ? `<button class="chip press" data-gps>📍 用我的位置</button>` : ""}</div>`;
  }
  function bindWhere(el, onPick) {
    const a = $("[data-loc]", el), g = $("[data-gps]", el);
    if (a) a.onclick = () => pickPlace("查哪裡附近", onPick);
    if (g) g.onclick = async () => {
      g.innerHTML = `<span class="spin"></span>定位中`;
      try { const p = await locate(); onPick({q: "我的位置", name: "我的位置", lat: p.lat, lon: p.lon, gps: true}); }
      catch (e) { g.remove(); el.insertAdjacentHTML("beforeend", locErrHtml(e)); }
    };
  }
  const defaultLoc = () => { const h = home(); return h ? {...h, q: "家", home: true} : null; };
  const needLocHtml = () => `<div class="empty"><div class="big">📍</div><b>要查哪裡附近？</b><p>按「選位置」用定位或打地址；到設定把「家」設好，之後打開就直接查家附近。</p>
    <div class="btns"><button class="btn press" data-gps2>📍 用我的位置</button><button class="btn ghost press" data-sethome>設定家</button></div></div>`;
  function bindNeedLoc(el, onPick) {
    const g = $("[data-gps2]", el), h = $("[data-sethome]", el);
    if (g) g.onclick = async () => {
      g.disabled = true;
      try { const p = await locate(); onPick({q: "我的位置", name: "我的位置", lat: p.lat, lon: p.lon, gps: true}); }
      catch (e) { g.disabled = false; $(".empty", el).insertAdjacentHTML("beforeend", locErrHtml(e)); }
    };
    if (h) h.onclick = () => setHome(() => onPick(defaultLoc()));
  }

  // ════════════════════════════════════════════════════════════════════
  //  今天（首頁）
  // ════════════════════════════════════════════════════════════════════
  let T = asObj(store.get(LAST, {}));   // 上次抓到的資料：先畫這份，再悄悄更新
  let todayAt = 0;
  function mineBody() {
    const keys = ["garbage_fav", "garbage_city", "out_county", "out_district", "out_kw", "dues", "subs"];
    const b = Object.fromEntries(keys.map(k => [k, pref(k)]).filter(([, v]) => v !== undefined && v !== null));
    // 沒選過停水停電地區：有家就用家那一區；沒有家就不提醒（整個縣市太多條）
    if (!b.out_county && home()) { b.out_county = myCounty(); b.out_district = homeDistrict(b.out_county); }
    if (b.out_county && !b.out_district && !pref("out_county")) delete b.out_county;
    return b;
  }
  function loadToday(force) {
    todayAt = Date.now();
    const c = wxCity(), county = aqiCounty();
    const jobs = {
      w: () => api("weather", {q: c.en}),
      aq: () => api("aqi").then(d => {
        const s = d.sites.filter(x => x.county === county && x.aqi !== null && x.aqi !== undefined);
        if (!s.length) throw new Error("沒有測站");
        return {county, avg: s.reduce((a, x) => a + x.aqi, 0) / s.length, n: s.length};
      }).catch(() => api("aqi_om", {county}).then(d => ({county, avg: d.aqi, om: true}))),
      al: () => api("alerts", force ? {refresh: 1} : null),
      cal: () => api("holidays"),
      mine: () => api("mine", null, mineBody()),
    };
    const all = Object.entries(jobs).map(([k, fn]) => fn().then(v => { T[k] = v; }, () => { if (T[k] === undefined) T[k] = null; })
      .finally(() => { renderToday(); saveLast(); }));
    renderToday();
    return Promise.all(all).then(() => { T.at = Date.now(); saveLast(); renderToday(); syncSummary(); });
  }
  // ── ☀️ 每天早上今日摘要（第 5 批）：開關和時間存手機（S.sum），連同摘要要用的設定同步一份到電腦（summary.py 的 summary.json），
  //    電腦到時間推播（從「我的助手」跳出來）。內容一樣時 6 小時才再同步一次；關掉時只告訴電腦「關了」，不再送資料。
  const SUM_DEF = {on: true, time: "07:00"};
  const sumCfg = () => Object.assign({}, SUM_DEF, asObj(S.sum));
  let SUM_INFO = null;
  function sumBody() {
    const {on, time} = sumCfg();
    if (!on) return {on, time};
    const c = wxCity(), county = myCounty();
    return {on, time, place: c.auto ? `${tw(county)}${homeDistrict(county)}` : c.zh, wx: {zh: c.zh, en: c.en}, county, mine: mineBody()};
  }
  // 內容指紋：手機沒改設定時，問電腦這份的指紋一不一樣（電腦那份不見、被換掉就重送）
  const hashStr = t => { let h = 5381; for (let i = 0; i < t.length; i++) h = (h * 33 + t.charCodeAt(i)) >>> 0; return h.toString(16) + "-" + t.length; };
  async function syncSummary(force) {
    if (!M.county_xy) return SUM_INFO;   // 縣市資料（meta）還沒到，算不出「你那區」，等下一次
    const b = sumBody(), key = JSON.stringify(b), ck = hashStr(key), last = asObj(store.get("life.sumSync", {}));
    if (!force && last.key === key && Date.now() - (last.at || 0) < 6 * 3600 * 1000) {
      try { const g = await api("summary_get"); if (g.ck === ck) { SUM_INFO = g; return SUM_INFO; } } catch (e) { return SUM_INFO; }
    }
    try { SUM_INFO = await api("summary_sync", null, Object.assign({ck}, b)); store.set("life.sumSync", {key, at: Date.now()}); }
    catch (e) { /* 電腦沒開或連不上：下次打開再同步 */ }
    return SUM_INFO;
  }

  let lastT;
  function saveLast() { clearTimeout(lastT); lastT = setTimeout(() => { const {cal, ...rest} = T; store.set(LAST, rest); }, 400); }

  function nextInvoiceDraw(n) {   // 統一發票每逢單數月 25 日開出前兩個月的號碼
    let y = n.y, m = n.m;
    if (m % 2 === 0 || n.d > 25) { m += m % 2 === 0 ? 1 : 2; if (m > 12) { y += 1; m -= 12; } }
    const [ey, em] = m > 1 ? [y, m - 1] : [y - 1, 12];
    return {date: new Date(Date.UTC(y, m - 1, 25)), period: `${ey - 1911} 年 ${em - 1}-${em} 月`};
  }
  function eqRecent(e, n) {   // 12 小時內的地震
    const m = /^(\d+)\/(\d+) (\d+):(\d+)/.exec(e.time || "");
    if (!m) return false;
    const age = n.ms - Date.UTC(n.y, +m[1] - 1, +m[2], +m[3] - 8, +m[4]);
    return age >= 0 && age <= 12 * 3600 * 1000;
  }
  const countyShort = c => tw(c).replace(/[市縣]$/, "");
  const mentions = (text, county) => { const s = countyShort(county); return !!s && tw(text).includes(s); };

  // 今天要注意：有才顯示，依急迫程度排（pri 小的在前）
  function todos() {
    const n = twNow(), out = [], county = myCounty(), al = T.al || {}, mine = T.mine || {};
    ((al.cl && al.cl.rows) || []).forEach(([c, s]) => {
      if (mentions(c, county)) out.push({pri: 0, cls: "red", ic: "停", col: "c4", t: `${c}：${s}`, s: "人事行政總處公告", r: "", go: "alerts"});
    });
    (al.wn || []).forEach(w => {
      const hit = mentions(w.title + w.content, county), ty = /颱風警報/.test(w.title);
      if (!hit && !ty) return;
      const big = /颱風|豪雨|大雨/.test(w.title);
      out.push({pri: big ? 1 : 3, cls: big ? "red" : "amber", ic: warnChar(w.title), col: big ? "c4" : "c6", t: w.title,
        s: (hit ? `${countyShort(county)}在範圍內・` : "") + `到 ${String(w.validto || "—").slice(5, 16)}`, r: hit ? "你那區" : "", rc: "warn", go: "alerts"});
    });
    (al.eq || []).slice(0, 3).forEach(e => {
      if ((e.intensity || 0) >= 3 && eqRecent(e, n)) out.push({pri: 2, cls: "amber", ic: "震", col: "c3", t: `地震 規模 ${e.mag}・最大 ${e.intensity} 級`, s: `${e.time} ${e.where}`, r: "", go: "alerts"});
    });
    const todayMd = [`${n.m}/${n.d}`, `${String(n.m).padStart(2, "0")}/${String(n.d).padStart(2, "0")}`];
    (mine.outage || []).forEach(x => {
      let when = (x.text.match(/^(今天|明天|\d+\/\d+)/) || [""])[0];
      if (todayMd.includes(when)) when = "今天";
      const today = when === "今天";
      out.push({pri: today ? 1.5 : 4, cls: "amber", ic: x.icon === "⚡" ? "電" : "水", col: "c7", t: x.text.replace(/^(今天|明天|\d+\/\d+) /, ""),
        s: x.icon === "⚡" ? "計畫停電" : "停水", r: when, rc: today ? "warn" : "soon", go: "outage"});
    });
    (mine.dues || []).forEach(x => {
      if (!x.color) return;
      out.push({pri: x.left <= 0 ? 1 : x.color === "red" ? 3 : 5, cls: x.color === "red" ? "red" : "amber", ic: "費", col: "c4", t: x.name,
        s: `${x.md} 到期`, r: x.left < 0 ? `過期 ${-x.left} 天` : x.left === 0 ? "今天" : `剩 ${x.left} 天`, rc: x.color === "red" ? "warn" : "soon", go: "dues"});
    });
    const g = mine.garbage, gf = pref("garbage_fav");
    if (g && gf) {
      const m = /^今天 (\d+:\d+)/.exec(g.when || ""), left = m ? hmMin(m[1]) - (n.h * 60 + n.mi) : null;
      // 右邊：今天停收／今天（收回收）／下一次是哪天（今天的已經過了就直接寫下一次）
      const day = String(g.when || "").split(" ")[0];
      const r = g.today === "stop" ? "今天停收" : m ? (g.recycle ? "今天\n收資源回收" : "今天") : day || "—";
      out.push({pri: left !== null && left <= 120 ? 2.5 : 6, cls: g.today === "stop" || g.tomorrow_stop ? "red" : "", ic: "垃", col: "c3",
        t: `垃圾車 ${String(g.when || "").split(" ")[1] || "—"}`, s: String(gf.name || "").slice(0, 16) + (left !== null && left >= 0 ? `・還有 ${left >= 60 ? Math.floor(left / 60) + " 小時 " : ""}${left % 60} 分` : "")
          + (g.tomorrow_stop ? "・明天停收" : ""), r, rc: g.today === "stop" ? "warn" : m ? "soon" : "", go: "garbage"});
    }
    const inv = nextInvoiceDraw(n), dd = diffDays(inv.date, n.date);
    if (dd <= 14) out.push({pri: dd === 0 ? 2 : 7, cls: "", ic: "獎", col: "c6", t: `發票 ${md(inv.date)} 開獎`, s: `${inv.period}的發票`, r: dd === 0 ? "今天" : `${dd} 天後`, go: "invoice"});
    const lw = T.cal ? T.cal.lw.filter(x => dayOf(x.end) >= n.date) : [];
    if (lw.length) {
      const d = diffDays(dayOf(lw[0].start), n.date);
      if (d <= 10) out.push({pri: 8, cls: "", ic: "假", col: "c8", t: d <= 0 ? `正在放「${lw[0].name}」連假` : `「${lw[0].name}」連假`,
        s: `${md(dayOf(lw[0].start))}～${md(dayOf(lw[0].end))}・連休 ${lw[0].days} 天`, r: d <= 0 ? "放假中" : `${d} 天後`, go: "holidays"});
    }
    return out.sort((a, b) => a.pri - b.pri);
  }
  const WARN = [["颱風", "颱"], ["豪雨", "雨"], ["大雨", "雨"], ["雷雨", "雷"], ["強風", "風"], ["低溫", "冷"], ["高溫", "熱"], ["濃霧", "霧"], ["長浪", "浪"], ["海上", "海"]];
  const warnChar = t => (WARN.find(([k]) => t.includes(k)) || [0, "警"])[1];

  function wxCardHtml(w, aq, c, opt = {}) {
    if (w === undefined) return `<div class="wx sk"></div>`;
    if (!w) return `<div class="note bad">天氣暫時抓不到，往下拉再試一次。</div>`;
    const d0 = (w.days || [])[0] || {};
    const county = myCounty(), dist_ = c.auto ? homeDistrict(county) : "";
    const place = c.auto ? `${county}${dist_}` : c.zh;
    const inTw = Object.values(M.cities || {}).includes(c.en);   // 國外城市不顯示台灣的空氣品質
    if (!inTw) aq = null;
    const lv = aq && aq.avg !== null && aq.avg !== undefined ? aqiLevel(aq.avg) : null;
    const adv = String(w.advice || "").split("\n").map(stripEmoji).filter(Boolean);
    return `<button class="wx press" ${opt.tap ? 'data-f="weather"' : ""}><div><div class="place">${esc(place)}</div><div class="t num">${esc(w.temp)}<sup>°</sup></div></div>
      <div class="d"><b>${esc(w.icon)} ${esc(w.desc)}</b><br>最高 ${esc(d0.hi ?? "—")}°・最低 ${esc(d0.lo ?? "—")}°<br>降雨機率 ${esc(w.rain)}%</div>
      <div class="row">${lv ? `<span>空氣 ${esc(lv[0])} ${Math.round(aq.avg)}</span>` : aq === undefined ? "<span>空氣…</span>" : ""}<span>紫外線 ${uvText(w.uv)}</span><span>體感 ${esc(w.feel)}°</span>
      ${adv.length ? `<span class="adv">${esc(adv.join(" "))}</span>` : ""}</div></button>`;
  }

  function renderToday() {
    const n = twNow();
    $("#today-date").textContent = `${n.m} 月 ${n.d} 日 星期${wdOf(n.date)}`;
    const body = $("#today-body");
    const list = todos();
    const loading = T.al === undefined && T.mine === undefined;
    const todoHtml = list.length ? `<div class="list">${list.map((x, i) => `<button class="card todo press ${x.cls}" data-todo="${i}">
        <span class="ic ${x.col}">${esc(x.ic)}</span><span class="w"><b>${esc(x.t)}</b><span>${esc(x.s)}</span></span>
        <span class="r ${x.rc || ""}">${esc(x.r).replace(/\n/g, "<br>")}</span></button>`).join("")}</div>`
      : loading ? skel(2) : `<div class="card allok">✅ 今天沒有要特別注意的事（停班停課、警特報、停水停電、繳費都沒有）</div>`;
    body.innerHTML = wxCardHtml(T.w, T.aq, wxCity(), {tap: true}) +
      `<div class="label"><span>今天要注意</span></div>${todoHtml}
      <div class="label"><span>常用功能</span><button data-editq>編輯</button></div>
      <div class="card grid">${quickList().map(featHtml).join("")}</div>
      <div class="cap">往下拉可以重新整理${T.at ? "・" + UI.ago(T.at) : ""}</div>`;
    bindFeat(body, "今天");
    $$("[data-todo]", body).forEach(b => b.onclick = () => openFeature(list[+b.dataset.todo].go, "今天"));
    $("[data-editq]", body).onclick = openQuickEdit;
  }

  // ── 常用功能編輯（推進頁）：上下移、拿掉、從全部功能加進來 ──
  function openQuickEdit() {
    const s = UI.push(pageHtml("常用功能", "今天", `<button class="textbtn press" data-done>完成</button>`), {onPop: renderToday});
    const body = $("[data-body]", s);
    $("[data-done]", s).onclick = () => UI.pop();
    function draw() {
      const q = quickList(), rest = Object.keys(F).filter(k => !q.includes(k));
      body.innerHTML = `<div class="label"><span>今天頁顯示的（${q.length}）</span><span>建議 4 或 8 個</span></div>
        <div class="cardlist">${q.map((k, i) => `<div class="erow"><span class="ic ${F[k][2]}">${esc(F[k][1])}</span><b>${esc(F[k][0])}</b>
          <span class="acts"><button data-mv="${i}|-1" aria-label="往上移"${i ? "" : " disabled"}>${icon("up")}</button>
          <button data-mv="${i}|1" aria-label="往下移"${i < q.length - 1 ? "" : " disabled"}>${icon("down")}</button>
          <button class="del" data-del="${i}" aria-label="拿掉">${icon("x")}</button></span></div>`).join("") || '<div class="cap">還沒有，從下面加</div>'}</div>
        <div class="label"><span>可以加的</span></div>
        <div class="cardlist">${rest.map(k => `<div class="erow"><span class="ic ${F[k][2]}">${esc(F[k][1])}</span><b>${esc(F[k][0])}</b>
          <span class="acts"><button class="add" data-add="${k}" aria-label="加入">${icon("plus")}</button></span></div>`).join("")}</div>`;
      $$("[data-mv]", body).forEach(b => b.onclick = () => {
        const [i, d] = b.dataset.mv.split("|").map(Number), q2 = [...quickList()];
        [q2[i], q2[i + d]] = [q2[i + d], q2[i]]; S.quick = q2; save(); draw();
      });
      $$("[data-del]", body).forEach(b => b.onclick = () => { const q2 = [...quickList()]; q2.splice(+b.dataset.del, 1); S.quick = q2; save(); draw(); });
      $$("[data-add]", body).forEach(b => b.onclick = () => { S.quick = [...quickList(), b.dataset.add]; save(); draw(); UI.toast(`已加入：${F[b.dataset.add][0]}`); });
    }
    draw();
  }

  // ── 分類頁（生活／理財／娛樂／工具） ──
  function renderGroup(g) {
    const el = $(`#${g}-body`);
    const cap = {life: "公車會開公車 App", money: "記帳、繳費、自選股的資料存在這支手機（設定裡可以匯出記帳）",
      fun: "漫畫追蹤、我的店家、轉盤、常去戲院都存在這支手機", tools: "分帳成員、BMI 資料存在這支手機；大頭照只在電腦處理、不會存檔"}[g] || "";
    el.innerHTML = `<div class="card grid">${GROUPS[g].map(featHtml).join("")}</div><div class="cap">${cap}</div>`;
    bindFeat(el, {life: "生活", money: "理財", fun: "娛樂", tools: "工具"}[g]);
  }

  // ════════════════════════════════════════════════════════════════════
  //  天氣・空氣
  // ════════════════════════════════════════════════════════════════════
  function openWeather(from) {
    let c = wxCity(), w, aqd, err;
    const s = UI.push(pageHtml("天氣・空氣", from));
    const body = $("[data-body]", s);
    async function load() {
      w = undefined; err = null; draw();
      const county = aqiCounty();
      const [a, b] = await Promise.allSettled([api("weather", {q: c.en}), api("aqi")]);
      if (a.status === "fulfilled") w = a.value; else { w = null; err = a.reason; }
      if (b.status === "fulfilled") aqd = {county, sites: b.value.sites.filter(x => x.county === county), time: b.value.time};
      else aqd = await api("aqi_om", {county}).then(d => ({county, om: d}), () => null);
      draw();
    }
    function draw() {
      const recent = [c, ...(S.wxRecent || []).filter(x => x.en !== c.en)].slice(0, 5);
      let h = `<div class="chips scrollx" style="margin-bottom:12px">${recent.map((x, i) => `<button class="chip press" aria-pressed="${i === 0}" data-c="${i}">${esc(x.zh)}</button>`).join("")}
        <button class="chip press" data-more>＋ 其他城市</button></div>`;
      if (w === undefined) h += `<div class="wx sk"></div>${skel(2)}`;
      else if (!w) h += UI.errHtml(err, load);
      else {
        const aqAvg = aqd && aqd.sites ? (() => { const v = aqd.sites.filter(x => x.aqi !== null); return v.length ? {avg: v.reduce((a, x) => a + x.aqi, 0) / v.length} : null; })()
          : aqd && aqd.om ? {avg: aqd.om.aqi} : null;
        h += wxCardHtml(w, aqAvg, c) + `<div class="kv" style="margin-top:10px"><div><span>體感</span><b>${esc(w.feel)}°</b></div><div><span>濕度</span><b>${esc(w.humid)}%</b></div>
          <div><span>風速</span><b>${esc(w.wind)}</b><span>km/h</span></div><div><span>紫外線</span><b>${esc(w.uv)}</b><span>${uvText(w.uv)}</span></div>
          ${w.vis === "-" && w.sunset ? `<div><span>日出・日落</span><b>${esc(w.sunset)}</b><span>日出 ${esc(w.sunrise)}</span></div>` : `<div><span>能見度</span><b>${esc(w.vis)}</b><span>公里</span></div>`}<div><span>降雨機率</span><b>${esc(w.rain)}%</b></div></div>`;
        if ((w.hours || []).length) h += `<div class="label"><span>接下來 24 小時</span><span>每 3 小時</span></div><div class="hours">${w.hours.map(x =>
          `<div class="hr${x.day ? " nd" : ""}">${esc(x.t)}<span class="e">${esc(x.icon)}</span><b>${esc(x.temp)}°</b><span class="rn">☔ ${esc(x.rain)}%</span></div>`).join("")}</div>`;
        h += `<div class="label"><span>未來三天</span></div><div class="cardlist">${(w.days || []).map(d => `<div class="dayrow"><b>${esc(d.label)}</b><span class="e">${esc(d.icon)}</span>
          <span class="ds">${esc(d.desc)}・☔ ${esc(d.rain)}%</span><span class="tp">${esc(d.lo)}°<small> / </small>${esc(d.hi)}°</span></div>`).join("")}</div>`;
      }
      // 空氣品質
      h += `<div class="label"><span>空氣品質・${esc(aqiCounty())}</span><button data-aqc>換縣市</button></div>`;
      if (aqd === undefined) h += skel(1);
      else if (!aqd) h += `<div class="note">空氣品質暫時抓不到。</div>`;
      else if (aqd.om) {
        const lv = aqiLevel(aqd.om.aqi);
        h += `<div class="card big-aq"><span class="aqdot" style="background:${lv[1]}">${aqd.om.aqi === null ? "—" : Math.round(aqd.om.aqi)}</span><div><b>${esc(lv[0])}</b><p>${esc(lv[2])}<br>環境部連不上，這是 Open-Meteo 估計值</p></div></div>`;
      } else {
        const v = aqd.sites.filter(x => x.aqi !== null);
        const avg = v.length ? v.reduce((a, x) => a + x.aqi, 0) / v.length : null, lv = aqiLevel(avg);
        h += `<div class="card big-aq"><span class="aqdot" style="background:${lv[1]}">${avg === null ? "—" : Math.round(avg)}</span><div><b>${esc(lv[0])}</b><p>${esc(lv[2])}<br>${v.length} 個測站平均</p></div></div>
          <div class="cardlist" style="margin-top:10px">${[...aqd.sites].sort((a, b) => (b.aqi || 0) - (a.aqi || 0)).map(x => { const l = aqiLevel(x.aqi);
            return `<div class="aqrow"><span class="aqdot" style="background:${l[1]}">${x.aqi === null ? "—" : Math.round(x.aqi)}</span><span class="w"><b>${esc(x.site)}</b>
              <span>${esc(l[0])}${x.pm25 !== null && x.pm25 !== undefined ? `・PM2.5 ${Math.round(x.pm25)}` : ""}${x.pollutant ? "・主要 " + esc(x.pollutant) : ""}</span></span><span></span></div>`; }).join("")}</div>
          <div class="cap">發布時間 ${esc(aqd.time || "")}</div>`;
      }
      h += `<div class="src">天氣：wttr.in・空氣：環境部</div>`;
      body.innerHTML = h;
      $$("[data-c]", body).forEach(b => b.onclick = () => { pick(recent[+b.dataset.c]); });
      $("[data-more]", body).onclick = () => pickCity(pick);
      $("[data-aqc]", body).onclick = () => pickCounty("空氣品質看哪個縣市", aqiCounty(), k => { S.p.aqi_county = k; save(); aqd = undefined; draw(); load(); });
      UI.bindRetry(body, load);
    }
    function pick(x) {
      if (!x) return;
      const prev = {zh: c.zh, en: c.en};
      c = {zh: x.zh, en: x.en};
      S.p.wx = c; S.wxRecent = [c, prev, ...(S.wxRecent || [])].filter((y, i, a) => a.findIndex(z => z.en === y.en) === i).slice(0, 6); save();
      T.w = undefined; load();
    }
    UI.ptr($(".scroll", s), load);
    load();
  }
  // 城市抽屜：台灣城市、最近用過、世界城市（分區）、打字找（中英都可以，找不到就用打的英文名）
  function pickCity(onPick) {
    const tws = Object.entries(M.cities || {}).filter(([, en]) => en).map(([zh, en]) => ({zh, en}));
    const groups = [["🇹🇼 台灣", tws], ...Object.entries(M.world || {}).map(([g, cs]) => [g, cs.map(([zh, en]) => ({zh, en}))])];
    const recent = S.wxRecent || [];
    const sh = UI.sheet("選城市", `<form class="field" data-f>${icon("search")}<input type="search" placeholder="找城市（中文或英文）" aria-label="找城市" enterkeyhint="search"></form><div data-list></div>`);
    const list = $("[data-list]", sh), inp = $("input", sh);
    function draw(q) {
      q = (q || "").trim().toLowerCase();
      const hit = x => !q || x.zh.toLowerCase().includes(q) || x.en.toLowerCase().includes(q);
      let h = !q && recent.length ? `<div class="grouph">最近用過</div><div class="tiles">${recent.map(x => tileC(x)).join("")}</div>` : "";
      groups.forEach(([g, cs]) => { const f = cs.filter(hit); if (f.length) h += `<div class="grouph">${esc(g)}</div><div class="tiles">${f.map(tileC).join("")}</div>`; });
      if (q) h += `<div class="grouph">找不到的話</div><button class="btn ghost block press" data-en>用英文名「${esc(inp.value.trim())}」查</button>`;
      list.innerHTML = h;
      $$("[data-zh]", list).forEach(b => b.onclick = () => { UI.closeSheet(); onPick({zh: b.dataset.zh, en: b.dataset.en}); });
      const en = $("[data-en]", list);
      if (en) en.onclick = () => { const v = inp.value.trim(); if (v) { UI.closeSheet(); onPick({zh: cityZh(v), en: v}); } };
    }
    const tileC = x => `<button class="tile press" data-zh="${esc(x.zh)}" data-en="${esc(x.en)}" aria-pressed="${wxCity().en === x.en}">${esc(x.zh)}</button>`;
    inp.oninput = () => draw(inp.value);
    $("[data-f]", sh).onsubmit = e => { e.preventDefault(); inp.blur(); };
    draw("");
  }
  function pickCounty(title, cur, onPick) {
    const cs = M.counties || Object.keys(M.county_xy || {});
    const sh = UI.sheet(title, `<div class="tiles">${cs.map(k => `<button class="tile press" data-k="${esc(k)}" aria-pressed="${k === cur}">${esc(k)}</button>`).join("")}</div>`);
    $$("[data-k]", sh).forEach(b => b.onclick = () => { UI.closeSheet(); onPick(b.dataset.k); });
  }

  // ════════════════════════════════════════════════════════════════════
  //  防災資訊
  // ════════════════════════════════════════════════════════════════════
  const IMPACT = [["颱風", "準備手電筒、行動電源和飲水，陽台盆栽收進來，隨時看停班停課公告。"], ["豪雨", "低窪地區注意積水，少去山區、河邊，騎車開車放慢。"],
    ["大雨", "出門帶傘，低窪地區注意積水，騎車開車放慢。"], ["雷雨", "避免在空曠處、山區、水邊活動，打雷時待在室內。"], ["強風", "騎機車小心側風，固定陽台和招牌等會被吹走的東西。"],
    ["低溫", "注意保暖，家裡長輩小孩多穿一件，洗澡注意溫差。"], ["高溫", "少在中午外出，多喝水，注意中暑。"], ["濃霧", "開車開霧燈、放慢、拉長車距。"],
    ["長浪", "不要到海邊、堤防，海上活動先暫停。"], ["海上", "不要到海邊、堤防，海上活動先暫停。"]];
  const impactTip = t => (IMPACT.find(([k]) => t.includes(k)) || [0, "留意最新消息。"])[1];
  const eqColor = i => (i === null || i === undefined ? "#888" : i <= 2 ? "#5b8def" : i === 3 ? "#d6a400" : i === 4 ? "#ec7a1c" : "#d63a3a");
  function openAlerts(from) {
    let d, err;
    const s = UI.push(pageHtml("防災資訊", from));
    const body = $("[data-body]", s);
    async function load(force) {
      try { d = await api("alerts", force ? {refresh: 1} : null); err = null; T.al = d; saveLast(); } catch (e) { err = e; }
      draw();
    }
    function draw() {
      if (!d) { body.innerHTML = err ? UI.errHtml(err, () => load(true)) : skel(3); UI.bindRetry(body, () => load(true)); return; }
      const county = myCounty(), short = countyShort(county);
      let h = `<div class="cap" style="margin:0 0 8px">你那區：${esc(county)}${esc(homeDistrict(county))}（依「家」的位置）・${esc(d.now)} 更新</div>`;
      // 停班停課
      h += `<div class="label"><span>停班停課</span><a href="${esc(M.dgpa_url || "https://www.dgpa.gov.tw/typh/daily/nds.html")}" target="_blank" rel="noopener">人事總處公告 ↗</a></div>`;
      if (!d.cl) h += `<div class="note">暫時連不上人事行政總處。</div>`;
      else if (!d.cl.rows.length) h += `<div class="alert ok"><b>目前全台沒有停班停課</b></div>`;
      else {
        const rows = [...d.cl.rows].sort((a, b) => mentions(b[0], county) - mentions(a[0], county));
        h += `<div class="list">${rows.map(([c, st]) => `<div class="alert ${/停止(上班|上課)/.test(st) ? "red" : "amber"}"><b>${esc(c)}</b><div class="s">${esc(st)}</div>
          ${mentions(c, county) ? `<div class="you hit">📍 就是你那區</div>` : ""}</div>`).join("")}</div>`;
      }
      // 警特報
      h += `<div class="label"><span>天氣警特報</span></div>`;
      if (!d.wn) h += `<div class="note">暫時連不上中央氣象署。</div>`;
      else if (!d.wn.length) h += `<div class="alert ok"><b>目前沒有生效中的天氣警特報</b></div>`;
      else h += `<div class="list">${d.wn.map(w => {
        const hit = mentions(w.title + w.content, county), red = /颱風警報|豪雨|海上陸上/.test(w.title);
        return `<div class="alert ${red ? "red" : "amber"}"><b>${esc(w.title)}</b><div class="s">發布 ${esc(w.issued)}・有效到 ${esc(w.validto || "—")}</div>
          <div class="you${hit ? " hit" : ""}">${hit ? `📍 ${esc(short)}在這次範圍內。${esc(impactTip(w.title))}` : `你那區（${esc(short)}）沒有在這次的範圍內。`}</div>
          <details><summary>看全文</summary>${esc(w.content).replace(/\n/g, "<br>")}</details></div>`;
      }).join("")}</div>`;
      // 颱風
      h += `<div class="label"><span>颱風</span><a href="https://www.cwa.gov.tw/V8/C/P/Typhoon/TY_NEWS.html" target="_blank" rel="noopener">氣象署 ↗</a></div>`;
      if (!d.ty) h += `<div class="note">暫時無法取得颱風資料。</div>`;
      else if (!d.ty.length) h += `<div class="alert ok"><b>目前西北太平洋沒有颱風</b></div>`;
      else {
        const warned = (d.wn || []).some(w => /颱風警報/.test(w.title)), hitTy = (d.wn || []).some(w => /颱風警報/.test(w.title) && mentions(w.content, county));
        h += `<div class="list">${d.ty.map(t => `<div class="alert ${warned ? "red" : ""}"><b>🌀 ${esc(t.strength)} ${esc(t.name)}</b><div class="s">${esc(t.en)}・第 ${esc(t.no)} 號</div>
          <div class="you${hitTy ? " hit" : ""}">${hitTy ? `📍 已發布颱風警報，${esc(short)}在警戒範圍內。${esc(impactTip("颱風"))}` : warned ? "已發布颱風警報，你那區目前不在警戒範圍。" : "還沒有對台灣發布警報，對你那區目前沒有影響。"}</div>
          <details><summary>位置和強度</summary>${esc(t.desc)}</details></div>`).join("")}</div>`;
      }
      // 地震
      h += `<div class="label"><span>最近地震</span><span>震度是全台最大</span></div>`;
      if (!d.eq || !d.eq.length) h += `<div class="note">暫時無法取得地震資料。</div>`;
      else h += `<div class="cardlist">${d.eq.slice(0, 10).map(e => `<div class="eqrow"><span class="eqdot" style="background:${eqColor(e.intensity)}">${e.intensity === null || e.intensity === undefined ? "—" : e.intensity + "級"}</span>
        <span class="w"><b>${esc(e.where)}・規模 ${esc(e.mag)}</b><span>${esc(e.time)}・深度 ${esc(e.depth ?? "—")} 公里${e.no ? "・第 " + esc(e.no) + " 號" : e.local ? "・小區域" : ""}</span>
        ${mentions(e.place, county) ? `<span style="color:var(--hot);font-weight:700">📍 震央在${esc(short)}</span>` : ""}</span></div>`).join("")}</div>`;
      h += `<div class="src">資料來源：中央氣象署、行政院人事行政總處</div>`;
      body.innerHTML = h;
    }
    UI.ptr($(".scroll", s), () => load(true));
    if (T.al) { d = T.al; draw(); }
    load(false);
  }

  // ════════════════════════════════════════════════════════════════════
  //  停水停電
  // ════════════════════════════════════════════════════════════════════
  function openOutage(from) {
    let county = pref("out_county") || myCounty(), district = pref("out_county") ? pref("out_district", "") : homeDistrict(county), d, err, tab = "power";
    const kw = pref("out_kw", "");
    const s = UI.push(pageHtml("停水停電", from));
    const body = $("[data-body]", s);
    async function load() {
      d = undefined; draw();
      try { d = await api("outage", {county, district, kw}); err = null; } catch (e) { d = null; err = e; }
      draw();
    }
    function draw() {
      const np = d && d.power ? d.power.length : 0, nw = d && d.water ? d.water.length : 0;
      let h = `<div class="chips" style="margin-bottom:10px"><button class="chip press" aria-pressed="true" data-cty>${esc(county)}</button>
        <button class="chip press" aria-pressed="${!!district}" data-dst>${esc(district || "全部區")}</button>${kw ? `<span class="chip">路名：${esc(kw)}</span>` : ""}</div>
        <div class="seg" style="margin-bottom:12px"><button aria-pressed="${tab === "power"}" data-t="power">停電${d ? ` ${np}` : ""}</button><button aria-pressed="${tab === "water"}" data-t="water">停水${d ? ` ${nw}` : ""}</button></div>`;
      if (d === undefined) h += skel(3);
      else if (!d) h += UI.errHtml(err, load);
      else if (tab === "power") {
        if (d.power === null) h += `<div class="note">台電停電公告暫時抓不到。</div>`;
        else if (!np) h += `<div class="alert ok"><b>✅ ${esc(county)}${esc(district)}目前沒有計畫性停電</b></div>`;
        else h += `<div class="list">${d.power.map(g => `<div class="alert ${g.soon ? "amber" : ""}"><b>⚡ ${esc(g.when)} ${esc(g.start)}～${esc(g.end)}</b><div class="s">${esc(g.work)}</div>
          <div class="you">${esc(g.areas.join("、").slice(0, 300))}</div><div class="s">${esc(g.office)}・查詢電話 1911</div></div>`).join("")}</div>`;
      } else {
        if (d.taipei) h += `<div class="note">臺北市（和新北市部分地區）是臺北自來水事業處供水，停水請看 <a href="https://webs.water.gov.taipei/wateroff/" target="_blank" rel="noopener">北水處公告 ↗</a></div>`;
        if (d.water === null) h += `<div class="note">台水停水公告暫時抓不到。</div>`;
        else if (!nw) h += `<div class="alert ok"><b>✅ ${esc(county)}${esc(district)}目前沒有台水停水公告</b></div>`;
        else h += `<div class="list">${d.water.map(w => `<div class="alert amber"><b>💧 ${esc(w.span)}</b><div class="s">${esc(w.type)}・影響 ${esc(w.homes)} 戶</div>
          <div class="you">${esc(w.area)}${w.low ? `<br>降壓：${esc(w.low)}` : ""}</div><div class="s">原因：${esc(w.reason)}・${esc(w.office)} ☎ ${esc(w.tel)}</div></div>`).join("")}</div>`;
      }
      h += `<div class="cap">今天、明天有你這區的停水停電，「今天」頁會提醒你。</div><div class="src">資料來源：台灣電力公司、台灣自來水公司開放資料</div>`;
      body.innerHTML = h;
      $$("[data-t]", body).forEach(b => b.onclick = () => { tab = b.dataset.t; draw(); });
      $("[data-cty]", body).onclick = () => pickCounty("選縣市", county, k => { county = k; district = ""; remember(); load(); pickDistrict(); });
      $("[data-dst]", body).onclick = pickDistrict;
      UI.bindRetry(body, load);
    }
    function pickDistrict() {
      const ts = (M.towns || {})[county] || [];
      const sh = UI.sheet(`選${county}的區`, `<div class="tiles"><button class="tile press" data-t="" aria-pressed="${!district}">全部</button>
        ${ts.map(t => `<button class="tile press" data-t="${esc(t)}" aria-pressed="${t === district}">${esc(t)}</button>`).join("")}</div>`);
      $$("[data-t]", sh).forEach(b => b.onclick = () => { UI.closeSheet(); district = b.dataset.t; remember(); load(); });
    }
    const remember = () => { setPref("out_county", county); setPref("out_district", district); };
    UI.ptr($(".scroll", s), load);
    load();
  }

  // ════════════════════════════════════════════════════════════════════
  //  垃圾車
  // ════════════════════════════════════════════════════════════════════
  function openGarbage(from) {
    const cities = M.garbage_cities || ["臺南市", "臺北市", "新北市", "臺中市"];
    let city = pref("garbage_city", "") || (cities.includes(myCounty()) ? myCounty() : "臺南市");
    let loc = defaultLoc(), r = 500, d, err;
    const s = UI.push(pageHtml("垃圾車", from));
    const body = $("[data-body]", s);
    async function load() {
      if (!loc) { d = null; draw(); return; }
      d = undefined; draw();
      try { d = await api("garbage", {city, lat: loc.lat, lon: loc.lon, r}); err = null; } catch (e) { d = null; err = e; }
      draw();
    }
    const fav = () => pref("garbage_fav");
    const isFav = p => { const f = fav(); return !!f && f.name === p.name && f.route === p.route && f.time === p.time; };
    function draw() {
      const n = twNow(), f = fav();
      let h = `<div class="seg sm" style="margin-bottom:10px">${cities.map(c => `<button aria-pressed="${c === city}" data-city="${esc(c)}">${esc(tw(c).replace(/市$/, ""))}</button>`).join("")}</div>`;
      if (d && d.stop_today) h += `<div class="note bad">⛔ ${esc(city)}今天停止上班，垃圾車通常停收（以環保局公告為準）。</div>`;
      else if (d && d.stop_tomorrow) h += `<div class="note bad">⛔ ${esc(city)}明天停止上班，垃圾車明天通常停收。</div>`;
      if (f && (f.city || "臺南市") === city) {
        const nx = d && d.points ? (d.points.find(isFav) || {}).next : null;
        h += `<div class="label"><span>我的清運點</span></div><button class="hint press" data-favroute><div class="big">${esc(f.time || "—")}</div>
          <p><b>${esc(f.name)}</b><br>${nx ? esc(nx.when) + "・" : ""}路線 ${esc(f.route)}・垃圾 ${esc(daysText(f.garbage))}・回收 ${esc(daysText(f.recycle))}<br>點一下看整條路線幾點到哪</p></button>`;
      }
      h += `<div class="label"><span>附近清運點</span></div>${whereHtml(loc)}`;
      if (loc) h += `<div class="chips scrollx" style="margin:10px 0">${[300, 500, 800, 1200].map(m => `<button class="chip press" aria-pressed="${m === r}" data-r="${m}">${m} 公尺內</button>`).join("")}</div>`;
      if (!loc) h += needLocHtml();
      else if (d === undefined) h += `<div class="cap"><span class="spin"></span>讀清運點（每天第一次約 10 秒）…</div>${skel(3)}`;
      else if (!d) h += UI.errHtml(err, load);
      else {
        if (d.points === null) h += `<div class="note">${esc(city)}沒有公開清運點時刻表，只能看垃圾車現在在哪。</div>`;
        else if (!d.points.length) h += `<div class="note">${r} 公尺內沒有${esc(city)}的清運點。確認縣市選對了，或把距離放大。</div>`;
        else {
          const nowM = n.h * 60 + n.mi;
          const soon = d.points.filter(p => /^今天/.test(p.next.when)).sort((a, b) => hmMin(a.time) - hmMin(b.time))[0];
          if (soon && !f) {
            const left = hmMin(soon.time) - nowM;
            h += `<button class="hint press" style="margin-bottom:10px" data-route="${esc(soon.route)}" data-pt="${esc(soon.name)}"><div class="big">${esc(soon.time)}</div>
              <p><b>下一班：${esc(soon.name)}</b><br>${dist(soon.dist)}・還有 ${left >= 60 ? Math.floor(left / 60) + " 小時 " : ""}${left % 60} 分${soon.next.recycle ? "・今天收資源回收" : ""}</p></button>`;
          }
          h += `<div class="cardlist">${d.points.map((p, i) => `<div class="rowi" style="grid-template-columns:1fr auto"><button class="w press" style="text-align:left" data-i="${i}"><b>${esc(p.time || "—")}　${esc(p.name)}</b>
            <span>${dist(p.dist)}・路線 ${esc(p.route)}・下一次 ${esc(p.next.when)}${p.next.today === "stop" ? "・今天停收" : /^今天/.test(p.next.when) && p.next.recycle ? "・今天收回收" : ""}</span>
            <span>垃圾 ${esc(p.days_g)}・回收 ${esc(p.days_r)}${p.days_f ? "・廚餘 " + esc(p.days_f) : ""}${p.memo ? "・" + esc(p.memo) : ""}</span></button>
            <span class="acts"><button data-star="${i}" aria-label="${isFav(p) ? "取消我的清運點" : "設成我的清運點"}" style="color:${isFav(p) ? "var(--led)" : "var(--muted)"}">${icon(isFav(p) ? "star" : "starO")}</button></span></div>`).join("")}</div>
            <div class="cap">點一個清運點看整條路線；☆ 設成「我的清運點」，今天頁會提醒幾點來。</div>`;
        }
        if (d.trucks !== null) {
          h += `<div class="label"><span>現在在路上的垃圾車（3 公里內）</span></div>`;
          h += !d.trucks.length ? `<div class="note">附近目前沒有出勤中的垃圾車（收運時間外就不會有）。</div>` :
            `<div class="cardlist">${d.trucks.map(t => `<div class="rowi"><span class="ic c3">車</span><span class="w"><b>${esc(t.car)}</b><span>${dist(t.dist)}・${esc(t.where)}・${esc(t.time)} 回報</span></span>
              <span class="acts"><a href="${navUrl(t.lat, t.lon)}" target="_blank" rel="noopener" aria-label="地圖">${icon("nav")}</a></span></div>`).join("")}</div>`;
        }
      }
      h += `<div class="src">資料來源：臺南市、臺北市、新北市、臺中市政府資料開放平台。時刻是表定時間，實際以現場為準。</div>`;
      body.innerHTML = h;
      $$("[data-city]", body).forEach(b => b.onclick = () => { city = b.dataset.city; setPref("garbage_city", city); load(); });
      $$("[data-r]", body).forEach(b => b.onclick = () => { r = +b.dataset.r; load(); });
      bindWhere(body, p => { loc = p; load(); });
      bindNeedLoc(body, p => { loc = p; load(); });
      $$("[data-i]", body).forEach(b => b.onclick = () => { const p = d.points[+b.dataset.i]; openGarbageRoute(city, p.route, p.name); });
      $$("[data-route]", body).forEach(b => b.onclick = () => openGarbageRoute(city, b.dataset.route, b.dataset.pt));
      const fr = $("[data-favroute]", body); if (fr) fr.onclick = () => openGarbageRoute(f.city || "臺南市", f.route, f.name);
      $$("[data-star]", body).forEach(b => b.onclick = () => {
        const p = d.points[+b.dataset.star];
        if (isFav(p)) { setPref("garbage_fav", null); UI.toast("已取消我的清運點"); }
        else {
          const keep = ["name", "area", "village", "route", "time", "garbage", "recycle", "food", "memo", "lat", "lon"];
          setPref("garbage_fav", {...Object.fromEntries(keep.map(k => [k, p[k]])), city});
          UI.toast("已設成我的清運點，今天頁會提醒");
        }
        T.mine = undefined; draw();
      });
      UI.bindRetry(body, load);
    }
    UI.ptr($(".scroll", s), load);
    load();
  }
  // 只捲動內容區（scrollIntoView 會連 .app 外框一起捲，露出下面的抽屜）
  function scrollToEl(sc, el, center = true) {
    if (!sc || !el) return;
    const d = el.getBoundingClientRect().top - sc.getBoundingClientRect().top - (center ? sc.clientHeight / 2 - el.offsetHeight / 2 : 8);
    sc.scrollTo({top: sc.scrollTop + d, behavior: "smooth"});
  }
  const daysText = ds => { ds = [...(ds || [])].sort(); return ds.length === 7 ? "每天" : ds.length ? ds.map(i => WD[i]).join("、") : "—"; };
  function openGarbageRoute(city, route, mineName) {
    let d, err;
    const s = UI.push(pageHtml(`路線 ${route}`, "垃圾車"));
    const body = $("[data-body]", s);
    async function load() {
      try { d = await api("garbage_route", {city, route}); err = null; } catch (e) { d = null; err = e; }
      draw();
    }
    function draw() {
      if (d === undefined) { body.innerHTML = skel(3); return; }
      if (!d) { body.innerHTML = UI.errHtml(err, load); UI.bindRetry(body, load); return; }
      const n = twNow(), nowM = n.h * 60 + n.mi;
      const nextI = d.points.findIndex(p => p.time && hmMin(p.time) >= nowM);
      body.innerHTML = `<div class="cap" style="margin:0 0 10px">${esc(tw(city))}・垃圾 ${esc(d.days_g)}・回收 ${esc(d.days_r)}・共 ${d.points.length} 個點<br>
        <span class="pill led">琥珀色</span> 是現在之後最近的一站，灰色是今天已經過了</div>
        <div class="card"><div class="line">${d.points.map((p, i) => `<div class="stop${p.name === mineName ? " mine" : ""}${i === nextI ? " next" : ""}${p.time && hmMin(p.time) < nowM ? " past" : ""}"${p.name === mineName ? " data-mine" : ""}>
          <span>${esc(p.name)}${p.name === mineName ? "（你選的）" : ""}<br><small class="muted">${esc(p.village || p.area)}</small></span><span class="e">${esc(p.time || "—")}</span></div>`).join("")}</div></div>
        <div class="src">時刻是表定時間，實際以現場為準</div>`;
      const m = $("[data-mine]", body);
      if (m) setTimeout(() => scrollToEl($(".scroll", s), m), 380);
    }
    draw();
    load();
  }

  // ════════════════════════════════════════════════════════════════════
  //  假日行事曆
  // ════════════════════════════════════════════════════════════════════
  function openHolidays(from) {
    let d = T.cal, err, ym = null;
    const s = UI.push(pageHtml("假日行事曆", from));
    const body = $("[data-body]", s);
    async function load() {
      try { d = await api("holidays"); T.cal = d; err = null; } catch (e) { if (!d) d = null; err = e; }
      draw();
    }
    function draw() {
      if (d === undefined) { body.innerHTML = skel(3); return; }
      if (!d) { body.innerHTML = UI.errHtml(err, load); UI.bindRetry(body, load); return; }
      const n = twNow(), today = n.date;
      const months = [...new Set(d.days.map(x => x.date.slice(0, 7)))].sort();
      if (!ym) ym = months.includes(n.iso.slice(0, 7)) ? n.iso.slice(0, 7) : months[0];
      const lw = d.lw.filter(x => dayOf(x.end) >= today);
      const named = d.days.filter(x => x.off && x.desc && dayOf(x.date) >= today);
      const makeups = d.days.filter(x => x.makeup && dayOf(x.date) >= today);
      let h = "";
      if (lw.length) {
        const x = lw[0], nd = diffDays(dayOf(x.start), today);
        h += `<div class="hint"><div class="big">${nd <= 0 ? "放假中" : nd + "<small>天</small>"}</div><p><b>${nd <= 0 ? "🎉 正在放" : "下一個連假："}「${esc(x.name)}」</b><br>${md(dayOf(x.start))}（${wdOf(dayOf(x.start))}）～${md(dayOf(x.end))}（${wdOf(dayOf(x.end))}）・連休 ${x.days} 天</p></div>`;
      }
      // 月曆
      const [yy, mm] = ym.split("-").map(Number), first = new Date(Date.UTC(yy, mm - 1, 1)), nxt = new Date(Date.UTC(yy, mm, 1));
      const idx = Object.fromEntries(d.days.map(x => [x.date.slice(0, 10), x]));
      let cal = WD.split("").map(w => `<div class="h">${w}</div>`).join("") + '<div></div>'.repeat((first.getUTCDay() + 6) % 7);
      for (let t = first; t < nxt; t = new Date(t.getTime() + 86400000)) {
        const iso = t.toISOString().slice(0, 10), x = idx[iso];
        const cls = [x && x.off ? "off" : "", x && x.makeup ? "mk" : "", iso === n.iso ? "today" : ""].join(" ");
        cal += `<div class="d ${cls}"><b>${t.getUTCDate()}</b>${esc(x ? (x.makeup ? x.desc || "補班" : x.desc) : "").slice(0, 6)}</div>`;
      }
      const mi = months.indexOf(ym);
      h += `<div class="label"><span>月曆</span><span>紅＝放假・藍＝補班・框＝今天</span></div><div class="card"><div class="calnav">
        <button class="press" data-m="-1" aria-label="上個月"${mi > 0 ? "" : " disabled"}>${icon("back")}</button><b>${yy} 年 ${mm} 月</b>
        <button class="press" data-m="1" aria-label="下個月"${mi < months.length - 1 ? "" : " disabled"}>${icon("chev")}</button></div><div class="cal">${cal}</div></div>`;
      h += `<div class="label"><span>接下來的連假</span><span>連放 3 天以上</span></div>`;
      h += lw.length ? `<div class="cardlist">${lw.map(x => { const nd = diffDays(dayOf(x.start), today);
        return `<div class="rowi"><span class="ic c8">${x.days}</span><span class="w"><b>${esc(x.name)}</b><span>${md(dayOf(x.start))}（${wdOf(dayOf(x.start))}）～${md(dayOf(x.end))}（${wdOf(dayOf(x.end))}）・連休 ${x.days} 天</span></span>
          <span class="m">${nd <= 0 ? "<small>放假中</small>" : `${nd}<small>天後</small>`}</span></div>`; }).join("")}</div>` : `<div class="note">今年已經沒有連假了。</div>`;
      if (named.length) h += `<div class="label"><span>國定假日</span></div><div class="cardlist">${named.slice(0, 8).map(x => { const dt = dayOf(x.date), nd = diffDays(dt, today);
        return `<div class="rowi"><span class="ic c4">假</span><span class="w"><b>${esc(x.desc)}</b><span>${md(dt)}（${wdOf(dt)}）</span></span><span class="m">${nd === 0 ? "<small>今天</small>" : `${nd}<small>天後</small>`}</span></div>`; }).join("")}</div>`;
      h += `<div class="label"><span>補班日</span></div>` + (makeups.length ? `<div class="cardlist">${makeups.map(x => { const dt = dayOf(x.date);
        return `<div class="rowi"><span class="ic c1">班</span><span class="w"><b>${md(dt)}（${wdOf(dt)}）要上班</b><span>${esc(x.desc || "補班")}</span></span><span class="m">${diffDays(dt, today)}<small>天後</small></span></div>`; }).join("")}</div>`
        : `<div class="note">接下來沒有補班日 🎉</div>`);
      const hacks = (d.hacks || []).filter(x => dayOf(x.leave[0]) > today);
      if (hacks.length) h += `<div class="label"><span>請假攻略</span><span>請少少幾天換長假</span></div><div class="cardlist">${hacks.slice(0, 6).map(x =>
        `<div class="rowi"><span class="ic c5">${x.cost}</span><span class="w"><b>請 ${x.cost} 天 → 連休 ${x.days} 天</b><span>請假：${x.leave.map(v => md(dayOf(v))).join("、")}・${esc(x.names || "")}</span></span><span></span></div>`).join("")}</div>`;
      h += `<div class="src">資料來源：行政院人事行政總處辦公日曆表</div>`;
      body.innerHTML = h;
      $$("[data-m]", body).forEach(b => b.onclick = () => { const i = months.indexOf(ym) + +b.dataset.m; if (months[i]) { ym = months[i]; draw(); } });
    }
    UI.ptr($(".scroll", s), load);
    draw();
    load();
  }

  // ════════════════════════════════════════════════════════════════════
  //  國道路況：常走的路段（可以設好幾段）
  // ════════════════════════════════════════════════════════════════════
  let FWR = null;   // 國道清單（每條、每個方向依行車順序的交流道）
  function fwRoutes() {
    if (!Array.isArray(S.fw)) {   // 第一次：用舊版國道頁記住的那一段
      const r = pref("fw_road"), d = pref("fw_dir"), a = pref("fw_from"), b = pref("fw_to");
      S.fw = r && d && a && b ? [{road: r, dir: d, from: a, to: b}] : [];
      save();
    }
    return S.fw;
  }
  const dirName = d => ({N: "北上", S: "南下", E: "東向", W: "西向"}[d] || d);
  const fwName = x => `${x.road.replace("國道", "國")} ${dirName(x.dir)}`;
  const fmtMin = m => (m < 90 ? `${Math.round(m)}<small>分</small>` : `${(m / 60).toFixed(1)}<small>小時</small>`);
  function openFreeway(from) {
    const res = {};
    const s = UI.push(pageHtml("國道路況", from, `<button class="iconbtn press" data-add aria-label="加常走路段">${icon("plus")}</button>`));
    const body = $("[data-body]", s);
    $("[data-add]", s).onclick = () => addFwRoute(x => { fwRoutes().push(x); save(); draw(); loadAll(); });
    async function loadOne(x, i, refresh) {
      try { res[i] = await api("fw", {road: x.road, dir: x.dir, from: x.from, to: x.to, refresh: refresh ? 1 : ""}); }
      catch (e) { res[i] = {err: e}; }
      draw();
    }
    const loadAll = refresh => Promise.all(fwRoutes().map((x, i) => loadOne(x, i, refresh && i === 0)));
    function draw() {
      const rs = fwRoutes();
      if (!rs.length) {
        body.innerHTML = `<div class="empty"><div class="big">🚗</div><b>還沒有常走的路段</b><p>加一段常走的國道（例如：國道 1 號 南下 永康→仁德），打開就看到現在開多久、哪裡塞。</p>
          <div class="btns"><button class="btn press" data-add2>${icon("plus")}加常走路段</button></div></div>`;
        $("[data-add2]", body).onclick = () => $("[data-add]", s).click();
        return;
      }
      body.innerHTML = `<div class="list">${rs.map((x, i) => { const r = res[i];
        const right = !r ? `<span class="spin"></span>` : r.err ? `<span class="muted small">抓不到</span>` : `<span class="mn num">${fmtMin(r.min)}</span>`;
        return `<button class="card fwcard press" data-i="${i}"><div class="h"><span class="w"><b>${esc(x.from)} → ${esc(x.to)}</b><span>${esc(fwName(x))}${r && !r.err ?
          `・${Math.round(r.km)} 公里・均速 ${Math.round(r.speed)}${r.slow ? `・<span style="color:var(--hot);font-weight:700">${r.slow} 段慢</span>` : ""}${r.events.length ? `・事故施工 ${r.events.length}` : ""}` : ""}</span></span>${right}</div>
          ${r && !r.err ? `<div class="strip">${r.rows.map(z => `<i style="background:${z.col}"></i>`).join("")}</div>` : ""}</button>`; }).join("")}</div>
        <div class="legend"><span><i style="background:#1f9d55"></i>順暢</span><span><i style="background:#d6a400"></i>車多</span><span><i style="background:#ee7d1a"></i>壅塞</span><span><i style="background:#d63a3a"></i>嚴重壅塞</span><span><i style="background:#888"></i>沒資料</span></div>
        <div class="cap">點一段看各路段車速和事故施工・右上 ＋ 加路段・往下拉更新</div><div class="src">資料來源：交通部高速公路局（1968），每分鐘更新</div>`;
      $$("[data-i]", body).forEach(b => b.onclick = () => openFwDetail(+b.dataset.i, () => { Object.keys(res).forEach(k => delete res[k]); draw(); loadAll(); }));
    }
    UI.ptr($(".scroll", s), () => loadAll(true));
    draw();
    loadAll();
  }
  function openFwDetail(i, onChange) {
    const x = fwRoutes()[i];
    let r, err;
    const s = UI.push(pageHtml(`${x.from} → ${x.to}`, "國道路況"));
    const body = $("[data-body]", s);
    async function load(refresh) {
      try { r = await api("fw", {road: x.road, dir: x.dir, from: x.from, to: x.to, refresh: refresh ? 1 : ""}); err = null; } catch (e) { r = null; err = e; }
      draw();
    }
    function draw() {
      let h = "";
      if (r === undefined) h = skel(3);
      else if (!r) h = UI.errHtml(err, () => load(true));
      else {
        h = `<div class="hint${r.slow ? " warn" : ""}"><div class="big">${fmtMin(r.min)}</div><p><b>${esc(fwName(x))}・現在開過去</b><br>${Math.round(r.km)} 公里・平均時速 ${Math.round(r.speed)}・${r.slow ? `${r.slow} 段車速低於 60` : "一路順暢"}<br>${esc(r.time)} 更新${r.live ? "" : "（即時資料抓不到，用速限估）"}</p></div>`;
        if (r.events.length) h += `<div class="label"><span>這段路的事故、施工</span></div><div class="list">${r.events.map(e => `<div class="alert ${e.hot ? "red" : "amber"}"><b>${e.hot ? "🚨" : "🚧"} ${esc(e.desc || e.title)}</b><div class="s">${esc(e.impact)}・${esc(String(e.time).slice(5))}</div></div>`).join("")}</div>`;
        else h += `<div class="cap" style="margin:10px 0 0">✅ 這段路目前沒有事故、施工通報</div>`;
        h += `<div class="label"><span>各路段車速</span><span>km/h</span></div><div class="card">${r.rows.map(z => { const w = z.speed >= 0 ? Math.max(4, Math.min(100, z.speed / Math.max(z.limit, 1) * 100)) : 100;
          return `<div class="fwbar"><span class="n">${esc(z.a)} → ${esc(z.b)}</span><span class="b"><i style="width:${w}%;background:${z.col}"></i></span><span class="v" style="color:${z.col}">${z.speed >= 0 ? z.speed : "—"}</span></div>`; }).join("")}</div>`;
      }
      h += `<button class="btn danger block press" style="margin-top:18px" data-del>${icon("trash")}不再顯示這段路</button>`;
      body.innerHTML = h;
      $("[data-del]", body).onclick = () => { fwRoutes().splice(i, 1); save(); UI.toast("已拿掉這段路"); UI.pop(); onChange(); };
      UI.bindRetry(body, () => load(true));
    }
    UI.ptr($(".scroll", s), () => load(true));
    draw();
    load();
  }
  // 加路段：選國道 → 方向 → 從哪個交流道 → 到哪個交流道（都是方塊）
  async function addFwRoute(onAdd) {
    const sh = UI.sheet("加常走路段", `<div data-w>${skel(1)}</div>`);
    const w = $("[data-w]", sh);
    if (!FWR) {
      try { FWR = (await api("fw_roads")).roads; } catch (e) { w.innerHTML = UI.errHtml(e); return; }
    }
    const st = {road: null, dir: null, from: null};
    function draw() {
      let h = `<div class="grouph">1. 哪條國道</div><div class="tiles">${Object.keys(FWR).map(k => `<button class="tile press" data-road="${esc(k)}" aria-pressed="${k === st.road}">${esc(k.replace("國道", "國道 "))}</button>`).join("")}</div>`;
      if (st.road) {
        const dirs = Object.keys(FWR[st.road]);
        h += `<div class="grouph">2. 方向</div><div class="seg">${dirs.map(d => `<button aria-pressed="${d === st.dir}" data-dir="${d}">${dirName(d)}</button>`).join("")}</div>`;
      }
      if (st.road && st.dir) {
        const names = FWR[st.road][st.dir];
        h += `<div class="grouph">3. 從哪裡上（依行車順序）</div><div class="tiles">${names.slice(0, -1).map((k, i) => `<button class="tile press" data-from="${i}" aria-pressed="${st.from === i}">${esc(k)}</button>`).join("")}</div>`;
        if (st.from !== null) h += `<div class="grouph" data-to-h>4. 到哪裡下</div><div class="tiles">${names.slice(st.from + 1).map((k, j) => `<button class="tile press" data-to="${st.from + 1 + j}">${esc(k)}</button>`).join("")}</div>`;
      }
      w.innerHTML = h;
      $$("[data-road]", w).forEach(b => b.onclick = () => { st.road = b.dataset.road; const ds = Object.keys(FWR[st.road]); st.dir = ds.length === 1 ? ds[0] : null; st.from = null; draw(); });
      $$("[data-dir]", w).forEach(b => b.onclick = () => { st.dir = b.dataset.dir; st.from = null; draw(); });
      $$("[data-from]", w).forEach(b => b.onclick = () => { st.from = +b.dataset.from; draw(); scrollToEl($(".sh-body", sh), $("[data-to-h]", w), false); });
      $$("[data-to]", w).forEach(b => b.onclick = () => {
        const names = FWR[st.road][st.dir];
        UI.closeSheet(); onAdd({road: st.road, dir: st.dir, from: names[st.from], to: names[+b.dataset.to]}); UI.toast("已加入常走路段");
      });
    }
    draw();
  }

  // ════════════════════════════════════════════════════════════════════
  //  停車（全台：台北市用台北市政府資料，其他縣市用 TDX 路外停車場；第 4 批）
  // ════════════════════════════════════════════════════════════════════
  const PARK_COUNTIES = ["臺北市", "新北市", "桃園市", "臺中市", "臺南市", "高雄市", "基隆市", "新竹市", "新竹縣", "苗栗縣", "彰化縣",
    "南投縣", "雲林縣", "嘉義市", "嘉義縣", "屏東縣", "宜蘭縣", "花蓮縣", "臺東縣", "金門縣", "澎湖縣", "連江縣"];
  function openParking(from) {
    let loc = defaultLoc(), q = "", kind = "car", area = "", d, err, geoFrom = "";
    // 縣市：自己選過的 → 定位或家所在的縣市
    let county = S.p.park_county || (loc ? nearestCounty(loc.lat, loc.lon) : myCounty());
    const s = UI.push(pageHtml("停車", from));
    const body = $("[data-body]", s);
    const ask = () => api("parking", {county, lat: loc ? loc.lat : "", lon: loc ? loc.lon : "", q, kind: kind === "motor" ? "motor" : "", area}, undefined, 60000);
    // 12/13：搜尋框打地點（例如「台糖長榮酒店」「台南車站」）→ 名稱找不到停車場，就查那個地點的座標，改列它附近、由近到遠
    async function geoQ(t) {
      const tries = [...new Set([tw(county) + t, t, t.replace(/第?[一二三四五六七八九十\d]*(停車場|停車)$/, "")])].filter(x => x.length >= 2);
      for (let i = 0; i < tries.length; i++) {
        if (i) await new Promise(ok => setTimeout(ok, 1100));   // OpenStreetMap 查地名每秒最多 1 次
        try { const g = await api("geo", {q: tries[i]}); if (g.places && g.places.length) return g.places[0]; } catch (e) { /* 換下一種寫法 */ }
      }
      return null;
    }
    async function load() {
      d = undefined; draw();
      try {
        d = await ask(); err = null;
        if (q && !d.rows.length && !area) {
          // 自己加過的停車場名稱對到 → 直接用它的位置（不用再查地名）
          const p = mine().find(m => m.name.includes(q) || q.includes(m.name)) || await geoQ(q);
          if (p) {
            geoFrom = q; loc = {q, name: q, lat: p.lat, lon: p.lon}; q = "";
            if (!S.p.park_county) county = nearestCounty(p.lat, p.lon);
            d = await ask();
          }
        }
      }
      catch (e) { d = null; err = e; }
      if (d) addMine();
      draw();
    }
    // 12/13：自己加的停車場（飯店、百貨自己的，政府資料沒有）：存手機，跟其他停車場一起照距離排，沒有即時空位
    const mine = () => Array.isArray(S.p.park_mine) ? S.p.park_mine : [];
    function addMine() {
      const kw = q.replace(/臺/g, "台");
      const add = mine().filter(m => tw(m.county) === tw(county) && (!kw || m.name.includes(kw) || (m.address || "").includes(kw)) && (!area || m.area === area))
        .map(m => ({...m, mine: true, avail: null, total: 0, pay: "", hours: "", dist: loc ? haversine(loc.lat, loc.lon, m.lat, m.lon) : null}));
      if (!add.length) return;
      let rows = [...add, ...d.rows];
      if (loc) {
        const w = rows.filter(x => x.dist != null).sort((a, b) => a.dist - b.dist);
        if (w.length) { d.near = w.some(x => x.dist <= 5); d.far = !d.near; rows = w; }
      }
      d.rows = rows; d.count += add.length;
    }
    function addMineSheet() {
      const sh = UI.sheet("自己加停車場", `<p class="cap" style="text-align:left;margin:0 0 10px">政府資料沒有的停車場（例如飯店、百貨自己的）可以加在這裡，只存在這支手機。沒有即時空位，但會跟其他停車場一起照距離排、可以導航。</p>
        <form data-f><label class="field" style="margin-bottom:8px"><input name="n" placeholder="名稱，例如：台糖長榮酒店第二停車場" aria-label="停車場名稱"></label>
        <label class="field" style="margin-bottom:10px"><input name="a" placeholder="地址或地標，例如：台南市東區中華東路三段401號" aria-label="地址"></label>
        <div class="btns"><button class="btn press" type="submit">用地址找位置加入</button><button class="btn ghost press" type="button" data-here>📍 我現在就在這裡</button></div></form>
        <div data-res style="margin-top:10px"></div>
        ${mine().length ? `<div class="label" style="margin-top:14px"><span>我加的停車場</span></div><div class="cardlist">${mine().map((m, i) => `<div class="rowi" style="grid-template-columns:1fr auto"><span class="w"><b>${esc(m.name)}</b><span>${esc(tw(m.county))}・${esc(m.address || "")}${m.rough ? "・大概位置" : ""}</span></span><button class="textbtn" data-del="${i}">刪除</button></div>`).join("")}</div>` : ""}`);
      const res = $("[data-res]", sh), f = $("[data-f]", sh);
      const put = (name, address, p, rough) => {
        const c = nearestCounty(p.lat, p.lon);
        const ar = (/([^市縣]{1,3}[區鄉鎮市])/.exec(address.replace(/^(台|臺)?[^市縣]{1,2}[市縣]/, "")) || [])[1] || "";
        S.p.park_mine = [...mine().filter(m => m.name !== name), {name, address, lat: p.lat, lon: p.lon, county: c, area: ar, rough: !!rough}];
        save(); UI.closeSheet(); UI.toast("已加入「" + name + "」"); load();
      };
      f.onsubmit = async e => {
        e.preventDefault();
        const name = f.n.value.trim(), address = f.a.value.trim();
        if (!name) { res.innerHTML = `<div class="note">先打名稱。</div>`; return; }
        res.innerHTML = `<div class="cap"><span class="spin"></span>找位置中…</div>`;
        // 門牌號碼 OpenStreetMap 常常查不到：先試完整地址、名稱，再試去掉門牌（只到路段，標「大概位置」）
        const road = address.replace(/\d+(之\d+)?號.*$/, "").replace(/\d+(巷|弄).*$/, "");
        const tries = [[address, 0], [name.replace(/第?[一二三四五六七八九十\d]*(停車場|停車)$/, ""), 0], [road, 1]].filter(([t]) => t && t.length >= 2);
        for (let i = 0; i < tries.length; i++) {
          if (i) await new Promise(ok => setTimeout(ok, 1100));   // OpenStreetMap 查地名每秒最多 1 次
          try { const g = await api("geo", {q: tries[i][0]}); if (g.places && g.places.length) return put(name, address, g.places[0], tries[i][1] && road !== address); } catch (e2) { /* 換下一種 */ }
        }
        res.innerHTML = `<div class="note">找不到這個地址的位置。可以到了停車場再按「📍 我現在就在這裡」加入。</div>`;
      };
      $("[data-here]", sh).onclick = async () => {
        const name = f.n.value.trim();
        if (!name) { res.innerHTML = `<div class="note">先打名稱。</div>`; return; }
        res.innerHTML = `<div class="cap"><span class="spin"></span>定位中…</div>`;
        try { const p = await locate(); put(name, f.a.value.trim(), p, 0); } catch (e) { res.innerHTML = locErrHtml(e); }
      };
      $$("[data-del]", sh).forEach(b => b.onclick = () => {
        const i0 = +b.dataset.del, m = mine()[i0];
        S.p.park_mine = mine().filter((x, i) => i !== i0); save(); UI.closeSheet(); UI.toast("已刪除「" + m.name + "」"); load();
      });
    }
    function pickCounty() {
      const sh = UI.sheet("選縣市", `<div class="tiles">${PARK_COUNTIES.map(c => `<button class="tile press" data-c="${esc(c)}" aria-pressed="${c === county}">${esc(tw(c))}</button>`).join("")}</div>`);
      $$("[data-c]", sh).forEach(b => b.onclick = () => { UI.closeSheet(); county = b.dataset.c; S.p.park_county = county; save(); area = ""; load(); });
    }
    function draw() {
      const recent = S.parkRecent || [];
      let h = `<div class="chips"><button class="chip press" aria-pressed="true" data-cty>🅿️ ${esc(tw(county))} ▾</button>
          ${S.p.park_county ? `<button class="chip press" data-ctyauto>跟著位置</button>` : ""}</div>
        <div class="seg sm" style="margin:10px 0"><button aria-pressed="${kind === "car"}" data-k="car">汽車</button><button aria-pressed="${kind === "motor"}" data-k="motor">機車</button></div>
        ${whereHtml(loc)}
        <form class="field" data-f style="margin-top:10px">${icon("search")}<input type="search" enterkeyhint="search" placeholder="打停車場名稱或地點，例如：台南車站" aria-label="搜尋停車場" value="${esc(q)}">${q ? `<button class="textbtn" type="button" data-clr>清除</button>` : ""}</form>
        <div class="chips" style="margin-top:8px"><button class="chip press" data-mine>＋ 自己加</button><button class="chip press" aria-pressed="${!!area}" data-area>${esc(area || "全部行政區")}</button>${recent.map((x, i) => `<button class="chip press" data-rq="${i}">🕘 ${esc(x)}</button>`).join("")}</div>`;
      if (d === undefined) h += `<div style="margin-top:12px">${skel(3)}</div>`;
      else if (!d) h += UI.errHtml(err, load);
      else {
        h += `<div class="label"><span>${d.near || d.far ? "離你最近" : d.live ? "空位最多" : "停車場"}・共 ${d.count} 個</span><span>${esc(d.upd ? d.upd + " 更新" : "")}</span></div>`;
        if (!d.live && d.count) h += `<div class="note" style="margin:0 0 8px">這個縣市沒有即時車位資料，只顯示總格數。</div>`;
        if (geoFrom && loc && loc.q === geoFrom && !q && !d.rows.some(r => r.mine && r.name === geoFrom)) h += `<div class="cap" style="margin:0 0 8px">沒有叫「${esc(geoFrom)}」的停車場，改列它附近的，由近到遠。</div>`;
        if (loc && d.far && d.rows.length) h += `<div class="cap" style="margin:0 0 8px">你選的位置附近 5 公里內沒有${esc(tw(county))}的停車場，最近的在 ${dist(d.rows[0].dist)}。</div>`;
        else if (loc && !d.near && !d.far && !q && !area && d.count) h += `<div class="cap" style="margin:0 0 8px">${esc(tw(county))}的停車場沒有座標，改依空位多少排。</div>`;
        // 12/13：飯店、百貨的私人停車場（例如台糖長榮酒店）不在交通部資料裡 → 搜不到時給 Google 地圖搜尋
        h += !d.rows.length ? (q ? `<div class="note">停車場資料裡沒有「${esc(q)}」。飯店、百貨、醫院自己的停車場常常沒登記，可以按上面「＋ 自己加」，或<a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(tw(county) + " " + q)}" target="_blank" rel="noopener">用 Google 地圖找「${esc(q)}」</a>。</div>`
          : area ? `<div class="note">沒有符合的停車場，換個關鍵字或行政區。</div>`
          : `<div class="note">交通部 TDX 目前沒有${esc(tw(county))}的停車場資料（例如新北市就沒有提供），可以換別的縣市，或用 Google 地圖搜「停車場」。</div>`) : `<div class="cardlist">${d.rows.map(p => {
          const pct = p.avail === null ? 0 : Math.min(100, p.avail / p.total * 100);
          const col = p.avail === null ? "#888" : pct >= 20 || p.avail >= 30 ? "#1f9d55" : p.avail > 0 ? "#d6a400" : "#d63a3a";
          return `<div class="rowi" style="grid-template-columns:1fr auto${p.lat ? " auto" : ""}"><span class="w"><b>${esc(p.name)}</b><span>${[esc(p.area), p.dist !== null && (d.near || d.far) ? dist(p.dist) : "", p.ev ? "⚡ 充電樁" : "", esc(p.address)].filter(Boolean).join("・")}</span>
            <span class="bar"><i style="width:${pct}%;background:${col}"></i></span>
            ${p.mine ? `<span class="small">⭐ 自己加的${p.rough ? "（大概位置）" : ""}・沒有即時空位</span>` : `<details><summary class="small" style="color:var(--accent)">收費、營業時間</summary><span>${esc(p.pay || "—")}<br>🕒 ${esc(p.hours || "—")}${p.tel ? "・☎ " + esc(p.tel) : ""}</span></details>`}</span>
            <span class="m" style="color:${col}">${p.mine ? "<small>⭐</small>" : p.avail === null ? (p.total ? `<small>共 </small>${p.total}<small> 格</small>` : "<small>無即時</small>") : `${p.avail}<small>/ ${p.total}</small>`}</span>
            ${p.lat ? `<span class="acts"><a href="${navUrl(p.lat, p.lon)}" target="_blank" rel="noopener" aria-label="導航">${icon("nav")}</a></span>` : ""}</div>`; }).join("")}</div>`;
      }
      h += `<div class="src">資料來源：${esc(d && d.src || (county === "臺北市" ? "臺北市政府交通局" : "交通部 TDX 運輸資料流通服務"))}</div>`;
      body.innerHTML = h;
      $("[data-cty]", body).onclick = pickCounty;
      const ca = $("[data-ctyauto]", body);
      if (ca) ca.onclick = () => { delete S.p.park_county; save(); county = loc ? nearestCounty(loc.lat, loc.lon) : myCounty(); area = ""; load(); };
      $$("[data-k]", body).forEach(b => b.onclick = () => { kind = b.dataset.k; load(); });
      // 換位置：沒自己選過縣市就跟著換到那個縣市
      bindWhere(body, p => { loc = p; if (!S.p.park_county) { const c = nearestCounty(p.lat, p.lon); if (c !== county) { county = c; area = ""; } } load(); });
      $("[data-f]", body).onsubmit = e => {
        e.preventDefault(); q = $("input", body).value.trim();
        if (q) { S.parkRecent = [q, ...(S.parkRecent || []).filter(x => x !== q)].slice(0, 6); save(); }
        load();
      };
      const clr = $("[data-clr]", body); if (clr) clr.onclick = () => { q = ""; load(); };
      $$("[data-rq]", body).forEach(b => b.onclick = () => { q = recent[+b.dataset.rq]; load(); });
      $("[data-mine]", body).onclick = addMineSheet;
      $("[data-area]", body).onclick = () => {
        const areas = d && d.areas ? d.areas : [];
        const sh = UI.sheet("選行政區", `<div class="tiles"><button class="tile press" data-a="" aria-pressed="${!area}">全部</button>${areas.map(a => `<button class="tile press" data-a="${esc(a)}" aria-pressed="${a === area}">${esc(a)}</button>`).join("")}</div>`);
        $$("[data-a]", sh).forEach(b => b.onclick = () => { UI.closeSheet(); area = b.dataset.a; load(); });
      };
      UI.bindRetry(body, load);
    }
    UI.ptr($(".scroll", s), load);
    load();
  }

  // ════════════════════════════════════════════════════════════════════
  //  加油・充電
  // ════════════════════════════════════════════════════════════════════
  function openFuel(from) {
    let loc = defaultLoc(), mode = "fuel", r = 3000, osm = false, ev = "car", d, err, oil;
    const s = UI.push(pageHtml("加油・充電", from));
    const body = $("[data-body]", s);
    api("oil").then(o => { oil = o; draw(); }, () => {});
    async function load() {
      if (!loc) { d = null; draw(); return; }
      d = undefined; draw();
      try { d = await api("fuel", {lat: loc.lat, lon: loc.lon, r, mode, osm: osm ? 1 : ""}, undefined, 60000); err = null; } catch (e) { d = null; err = e; }
      draw();
    }
    function draw() {
      let h = "";
      if (oil) h += `<div class="label" style="margin-top:0"><span>今天中油油價</span><span>牌價 ${esc(oil.date)}</span></div><div class="oilchips">${(M.oil_names || ["92", "95", "98", "柴油"]).map((nm, i) => {
        const p = oil.prices[i], pv = (oil.prev || [])[i], ch = pv && Math.abs(p - pv) >= 0.05 ? `<span class="${p > pv ? "up" : "down"}">${p > pv ? "漲" : "跌"} ${Math.abs(p - pv).toFixed(1)}</span>` : "";
        return `<div><span>${esc(nm.replace(" 無鉛汽油", "").replace("超級", ""))}</span><b>${p.toFixed(1)}</b>${ch}</div>`; }).join("")}</div>`;
      h += `<div class="seg" style="margin:14px 0 10px"><button aria-pressed="${mode === "fuel"}" data-m="fuel">⛽ 加油站</button><button aria-pressed="${mode === "ev"}" data-m="ev">🔌 充電站</button></div>${whereHtml(loc)}`;
      if (loc) h += `<div class="chips scrollx" style="margin:10px 0">${[1000, 3000, 5000, 8000].map(m => `<button class="chip press" aria-pressed="${m === r}" data-r="${m}">${m / 1000} 公里</button>`).join("")}
        ${mode === "fuel" ? `<button class="chip press" aria-pressed="${osm}" data-osm>也找台塑、全國</button>` : `<button class="chip press" aria-pressed="${ev === "car"}" data-ev="car">汽車</button><button class="chip press" aria-pressed="${ev === "swap"}" data-ev="swap">機車換電</button>`}</div>`;
      if (!loc) h += needLocHtml();
      else if (d === undefined) h += `${mode === "ev" || osm ? `<div class="cap"><span class="spin"></span>查 OpenStreetMap，約 10～20 秒…</div>` : ""}${skel(3)}`;
      else if (!d) h += UI.errHtml(err, load);
      else if (mode === "fuel") {
        h += !d.rows.length ? `<div class="note">範圍內沒有找到加油站，把範圍放大試試。</div>` : `<div class="cardlist">${d.rows.map(x => {
          const tags = [x.fuels.join("/"), x.self ? "自助" : "", x.hours ? "🕒 " + x.hours : ""].filter(Boolean).join("・");
          return `<div class="rowi"><span class="ic ${x.brand === "中油" ? "c2" : "c6"}">油</span><span class="w"><b>${esc(x.name)}</b><span>${dist(x.dist)}${x.open ? "" : "・<b style='color:var(--hot);display:inline'>暫停營業</b>"}${tags ? "・" + esc(tags) : ""}</span><span>${esc(x.addr)}</span></span>
            <span class="acts"><a href="${navUrl(x.lat, x.lon)}" target="_blank" rel="noopener" aria-label="導航">${icon("nav")}</a></span></div>`; }).join("")}</div>`;
      } else {
        const rows = d.rows.filter(x => x.swap === (ev === "swap"));
        h += !rows.length ? `<div class="note">範圍內沒有找到${ev === "swap" ? "換電站" : "汽車充電站"}（OpenStreetMap 資料可能不齊，也可以用 Plugshare 或各家充電 App 查）。</div>` : `<div class="cardlist">${rows.map(x =>
          `<div class="rowi"><span class="ic c1">電</span><span class="w"><b>${esc(x.name)}</b><span>${dist(x.dist)}${x.op && x.op !== x.name ? "・" + esc(x.op) : ""}${x.sockets ? "・" + esc(x.sockets) : ""}${x.hours ? "・🕒 " + esc(x.hours) : ""}</span></span>
            <span class="acts"><a href="${navUrl(x.lat, x.lon)}" target="_blank" rel="noopener" aria-label="導航">${icon("nav")}</a></span></div>`).join("")}</div>`;
      }
      h += `<div class="src">中油加油站：台灣中油開放資料・其他品牌和充電站：© OpenStreetMap 貢獻者</div>`;
      body.innerHTML = h;
      $$("[data-m]", body).forEach(b => b.onclick = () => { mode = b.dataset.m; load(); });
      $$("[data-r]", body).forEach(b => b.onclick = () => { r = +b.dataset.r; load(); });
      const o = $("[data-osm]", body); if (o) o.onclick = () => { osm = !osm; load(); };
      $$("[data-ev]", body).forEach(b => b.onclick = () => { ev = b.dataset.ev; draw(); });
      bindWhere(body, p => { loc = p; load(); });
      bindNeedLoc(body, p => { loc = p; load(); });
      UI.bindRetry(body, load);
    }
    UI.ptr($(".scroll", s), load);
    load();
  }

  Object.assign(PAGES, {weather: openWeather, alerts: openAlerts, outage: openOutage, garbage: openGarbage, holidays: openHolidays,
    freeway: openFreeway, parking: openParking, fuel: openFuel});

  // ════════════════════════════════════════════════════════════════════
  //  理財資料（第 3 批）：記帳、繳費、訂閱、自選股、持股、比價追蹤…
  //  第一次打開從舊版 lifeapp.prefs.v1 匯入到 life.v1 的 p（之後新版自己存，不再讀舊版的這幾項）。
  //  匯入前先把記帳備份到 localStorage「ledger.backup.日期」（留最近 5 份）。舊版的資料不刪不改。
  // ════════════════════════════════════════════════════════════════════
  const MONEY_KEYS = {ledger: [], dues: [], subs: [], watch: ["0050", "2330", "00878"], holdings: [], fx_cur: "USD",
    shop_recent: [], shop_watch: {}, shop_plats: null};
  const clone = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const hasMoney = o => Object.keys(MONEY_KEYS).some(k => o[k] !== undefined && o[k] !== null);
  function backupLedger(why) {
    const n = twNow();   // 例：ledger.backup.2026-11-12_2130（同一天匯入兩次也不會蓋掉前一份）
    store.set(`ledger.backup.${n.iso}_${n.hm.replace(":", "")}`, {at: new Date().toISOString(), why, new: S.p.ledger ?? null, old: OLDP.ledger ?? null});
    try {
      const ks = Object.keys(localStorage).filter(k => k.startsWith("ledger.backup.")).sort();
      ks.slice(0, -5).forEach(k => localStorage.removeItem(k));
    } catch (e) { /* 讀不到 localStorage 就算了 */ }
  }
  // replace=false：第一次匯入，新版已經有的（例如還沒讀到舊版前先記的帳）跟舊版的合併；replace=true：整個換成舊版的
  function importMoney(replace) {
    backupLedger(replace ? "從舊版重新匯入前" : "第一次匯入前");
    for (const [k, def] of Object.entries(MONEY_KEYS)) {
      const old = clone(OLDP[k]), cur = S.p[k];
      if (replace || cur === undefined) S.p[k] = old === undefined || old === null ? clone(def) : old;
      else if (Array.isArray(cur) && Array.isArray(old)) {
        const seen = new Set(cur.map(x => JSON.stringify(x)));
        old.forEach(x => { if (!seen.has(JSON.stringify(x))) cur.push(x); });
      } else if (cur && typeof cur === "object" && old && typeof old === "object") {
        for (const kk in old) if (!(kk in cur)) cur[kk] = old[kk];
      }
    }
    if (Array.isArray(S.p.ledger)) S.p.ledger.sort((a, b) => String(a.d).localeCompare(String(b.d)));
    S.moneyAt = new Date().toISOString(); save();
  }
  let syncP = null;
  // 理財頁打開前：還沒匯入過就等舊版讀完（最多 5 秒）。回傳 true＝已經匯入
  async function ensureMoney() {
    if (S.moneyAt) return true;
    try { await (syncP || (syncP = syncOld(false))); } catch (e) { /* 讀不到就先用新版的 */ }
    return !!S.moneyAt;
  }

  // ── 娛樂、工具類的資料（第 4 批）：漫畫追蹤、我的店家、不想吃的店、轉盤、常去戲院、分帳成員、BMI…
  //    跟理財資料一樣：第一次打開從舊版匯入 life.v1 的 p（已有的合併不覆蓋），設 S.funAt，之後以新版為主 ──
  const FUN_KEYS = {comic_follow: [], food_mine: [], food_block: [], food_r: 800, wheels: null, fav_cinemas: [], movie_region: null,
    split_members: null, bmi: null, recent: {}};
  function importFun(replace) {
    for (const k of Object.keys(FUN_KEYS)) {
      const old = clone(OLDP[k]), cur = S.p[k];
      if (old === undefined || old === null) { if (replace) delete S.p[k]; continue; }
      if (replace || cur === undefined) S.p[k] = old;
      else if (Array.isArray(cur) && Array.isArray(old)) {
        const seen = new Set(cur.map(x => JSON.stringify(x)));
        old.forEach(x => { if (!seen.has(JSON.stringify(x))) cur.push(x); });
      } else if (cur && typeof cur === "object" && old && typeof old === "object" && !Array.isArray(cur)) {
        for (const kk in old) if (!(kk in cur)) cur[kk] = old[kk];
      }
    }
    S.funAt = new Date().toISOString(); save();
  }
  async function ensureFun() {
    if (S.funAt) return true;
    try { await (syncP || (syncP = syncOld(false))); } catch (e) { /* 讀不到就先用新版的 */ }
    if (!S.funAt && hasFun(OLDP)) importFun(false);   // 讀不到舊網址（本機測試）但手機上有上次讀到的那份
    return !!S.funAt;
  }
  const hasFun = o => Object.keys(FUN_KEYS).some(k => o[k] !== undefined && o[k] !== null);
  // 匯出記帳：每行一筆「日期,金額,類別,備註,發票」，可以貼到 Excel
  function ledgerText() {
    const q = s => (/[",\n]/.test(String(s)) ? `"${String(s).replace(/"/g, '""')}"` : String(s ?? ""));
    return ["日期,金額,類別,備註,發票", ...(pref("ledger", []) || []).map(x => [x.d, x.amt, x.cat, x.note || "", x.inv || ""].map(q).join(","))].join("\n");
  }
  async function copyText(t, ta) {
    try { await navigator.clipboard.writeText(t); return true; } catch (e) { /* http 或沒權限：改用選取 */ }
    if (ta) { ta.focus(); ta.select(); try { return document.execCommand("copy"); } catch (e) { return false; } }
    return false;
  }
  function openExport() {
    const t = ledgerText(), n = (pref("ledger", []) || []).length;
    const sh = UI.sheet("匯出記帳", `<div class="cap" style="margin:0 0 8px;text-align:left">共 ${n} 筆。按「複製」後可以貼到備忘錄、LINE 或 Excel（每行一筆，逗號分開）。</div>
      <textarea class="inl" readonly data-t style="font-family:var(--font-body);font-size:13px;min-height:180px">${esc(t)}</textarea>
      <button class="btn block press" data-copy>複製</button>`);
    $("[data-copy]", sh).onclick = async () => UI.toast(await copyText(t, $("[data-t]", sh)) ? "已複製" : "沒辦法自動複製，請長按上面的文字全選複製");
  }
  // 在畫面上確認（不能用 confirm()：會卡住我的助手裡的頁面）
  function askSheet(title, html, okText, onOk, danger) {
    const sh = UI.sheet(title, `${html}<div class="row" style="margin-top:14px"><button class="btn ghost press" style="flex:1" data-no>取消</button>
      <button class="btn press" style="flex:1${danger ? ";background:var(--hot);color:#fff" : ""}" data-ok>${esc(okText)}</button></div>`);
    $("[data-no]", sh).onclick = UI.closeSheet;
    $("[data-ok]", sh).onclick = () => { UI.closeSheet(); onOk(); };
  }

  // 給 money.js（理財類各頁）用的共用小工具
  window.LIFE = {S, save, pref, setPref, pageHtml, twNow, dayOf, diffDays, wdOf, md, skel, F, PAGES, openFeature, scrollToEl,
    ensureMoney, nextInvoiceDraw, askSheet, copyText, HTTPS, oldUrl, get M() { return M; }, get T() { return T; },
    // 第 4 批（fun.js）
    ensureFun, defaultLoc, whereHtml, bindWhere, needLocHtml, bindNeedLoc, dist, navUrl, haversine, openSettings: () => openSettings(), APP_VER};

  // ════════════════════════════════════════════════════════════════════
  //  設定
  // ════════════════════════════════════════════════════════════════════
  function openSettings(unlocked) {
    // 手機版：設定頁有金鑰和記帳，要指紋／螢幕鎖驗過才進（同公車手機版；按鈕的 onclick 會傳事件進來，所以比 === true）
    if (PH && unlocked !== true) return PH.unlock("打開生活助手設定", ok => { if (ok) openSettings(true); });
    const s = UI.push(pageHtml("設定", "今天"), {onPop: () => { renderToday(); loadToday(false); }});
    if (!SUM_INFO) api("summary_get").then(d => { SUM_INFO = d; if (s.isConnected) draw(); }, () => {});
    const body = $("[data-body]", s);
    function draw() {
      const th = store.get("ui.theme", "auto"), c = wxCity(), h = home(), sc = sumCfg();
      // 「🏠 我家(中山路, 某某里, 東區, 臺南市…)」→「東區 中山路」
      const hl = h ? (() => { const parts = h.name.replace(/^🏠\s*(我家)?\(?/, "").replace(/\)$/, "").split(/[,，]\s*/);
        const dist_ = parts.find(x => /[區鄉鎮市]$/.test(x) && x.length <= 4); return (dist_ ? dist_ + " " : "") + parts[0]; })() : "還沒設定";
      const v = t => `<span class="v"><span class="t">${t}</span>${icon("chev")}</span>`;
      body.innerHTML = `<div class="label"><span>我的</span></div><div class="cardlist">
        <button class="setrow press" data-k="city"><span class="w"><b>天氣城市</b><span>今天頁大卡片${c.auto ? "（跟著家）" : ""}</span></span>${v(esc(c.zh))}</button>
        ${c.auto ? "" : `<button class="setrow press" data-k="cityauto"><span class="w"><b>天氣改回跟著家</b><span>依家所在的縣市</span></span>${v("")}</button>`}
        <button class="setrow press" data-k="home"><span class="w"><b>家</b><span>天氣、垃圾車、停水停電、防災「你那區」都用這裡</span></span>${v(esc(hl))}</button>
        <button class="setrow press" data-k="quick"><span class="w"><b>常用功能</b><span>今天頁下面的格子、排順序</span></span>${v(quickList().length + " 個")}</button>
        </div>
        ${PH ? phoneKeysHtml(v) : ""}
        <div class="label"><span>早上推播</span></div><div class="cardlist">
        <div class="setrow"><span class="w"><b>每天早上今日摘要</b><span>天氣、降雨和今天要注意的前 3 件事，${PH ? "生活助手 App 自己跳通知" : "從「我的助手」跳通知"}</span></span>
          <button class="switch" role="switch" aria-checked="${sc.on}" data-sum aria-label="每天早上今日摘要"></button></div>
        ${sc.on ? `<div class="setrow sumtime"><span class="w"><b>幾點推</b></span>
          <div class="tiles four">${((SUM_INFO && SUM_INFO.times) || ["06:30", "07:00", "07:30", "08:00"]).map(t => `<button class="tile press" aria-pressed="${t === sc.time}" data-st="${t}">${t}</button>`).join("")}</div></div>
        <button class="setrow press" data-k="sumprev"><span class="w"><b>看看會收到什麼</b><span>用現在的資料組一次（不會發）</span></span>${v("")}</button>` : ""}
        </div>
        ${PH ? PH.sumCapHtml(sc, SUM_INFO) : `<div class="cap" style="text-align:left">${sc.on ? `為了早上推播，會把家、天氣城市、垃圾車清運點、停水停電地區、繳費和訂閱清單存一份在你的電腦（只存在這台電腦）。電腦要開著才會推。` :
          "關掉後不再把這些資料傳到電腦。"}${SUM_INFO && SUM_INFO.subs === 0 && sc.on ? `<br><b>電腦上還沒有手機訂閱通知：請從主畫面打開「我的助手」，按「🔔 開啟通知」。</b>` : ""}</div>`}
        <div class="label"><span>外觀</span></div>
        <div class="seg" data-theme-seg>${[["auto", "跟手機"], ["light", "淺色"], ["dark", "深色"]].map(([v, t]) => `<button aria-pressed="${th === v}" data-v="${v}">${t}</button>`).join("")}</div>
        <div class="label"><span>資料</span></div><div class="cardlist">
        ${PH ? phoneDataHtml(v) : ""}
        <button class="setrow press" data-k="export"><span class="w"><b>匯出記帳（複製文字）</b><span>每行一筆，可以貼到備忘錄或 Excel 留底</span></span>${v((pref("ledger", []) || []).length + " 筆")}</button>
        ${PH ? "" : `<button class="setrow press" data-k="import"><span class="w"><b>從舊版重新匯入</b><span>用舊版（Streamlit）的設定和記帳、繳費、自選股蓋掉新版的</span></span>${v(S.imported ? (d => `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")} 讀過`)(new Date(S.imported)) : "還沒匯入")}</button>`}
        <button class="setrow press" data-k="refresh"><span class="w"><b>全部重新抓</b><span>${PH ? "清掉手機上存的資料快取" : "清掉電腦上的資料快取"}</span></span>${v("")}</button>
        ${PH ? "" : `<a class="setrow press" href="${oldUrl("")}" target="_self"><span class="w"><b>開舊版</b><span>舊版還在；記帳、繳費、自選股、漫畫追蹤、轉盤等現在以新版為主，舊版改的不會再帶過來</span></span>${v("")}</a>`}
        </div>
        <div class="cap" style="text-align:left">${PH ? "資料（設定、記帳、繳費、自選股、持股…）只存在這支手機，不會送到電腦或網路上。換手機、移除 App 前先「匯出記帳」留一份。" :
          `資料（設定、記帳、繳費、自選股、持股…）也存一份在你的電腦${CLOUD.at() ? `（最後同步 ${(d => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`)(new Date(CLOUD.at()))}）` : "（還沒同步，連上電腦後會自動送）"}，手機上的不見了會自動拿回來。`}</div>
        <button class="setrow press" data-k="diag"><span class="w"><b>連線診斷</b><span>檢查各資料來源連不連得到</span></span>${v("")}</button>
        <div class="cap">${PH ? `版本 生活助手手機版 ${esc(PH.PV)}${PH.IS_BETA ? "（測試版）" : ""}${PH.shellVer() ? "・App " + esc(PH.shellVer()) : ""}・畫面照電腦版 ${esc(APP_VER)}` :
          `版本 ${esc(APP_VER)}・${esc(M.version || "")}`}</div>`;
      if (PH) bindPhoneSettings(body, draw);
      $("[data-k=diag]", body).onclick = () => PAGES.diag && PAGES.diag("設定");
      if ($("[data-sum]", body)) $("[data-sum]", body).onclick = async () => {
        S.sum = Object.assign(sumCfg(), {on: !sc.on}); save(); draw();
        if (PH && S.sum.on) PH.askNotify();   // 手機版：打開時順便問通知權限
        const d = await syncSummary(true);
        UI.toast(!d ? "電腦連不上，下次打開會再同步" : S.sum.on ? `好，每天 ${S.sum.time} 推今日摘要` : "已關閉早上推播");
        draw();
      };
      $$("[data-st]", body).forEach(b => b.onclick = async () => {
        S.sum = Object.assign(sumCfg(), {time: b.dataset.st}); save(); draw();
        const d = await syncSummary(true);
        UI.toast(d ? `改成每天 ${S.sum.time} 推` : "電腦連不上，下次打開會再同步");
      });
      const pv = $("[data-k=sumprev]", body); if (pv) pv.onclick = async () => {
        const sh = UI.sheet("早上會收到這樣的通知", `<div class="cap"><span class="spin"></span>組內容中…</div>`);
        try {
          await syncSummary(true);
          const d = await api("summary_preview", null, undefined, 60000);
          sh.innerHTML = `<div class="card sumprev"><b>${esc(d.title)}</b><p>${esc(d.body).replace(/\n/g, "<br>")}</p></div>
            <div class="cap">實際內容以早上 ${esc(sumCfg().time)} 的資料為準</div>`;
        } catch (e) { sh.innerHTML = UI.errHtml(e); }
      };
      $("[data-k=city]", body).onclick = () => pickCity(x => { S.p.wx = {zh: x.zh, en: x.en}; S.wxRecent = [S.p.wx, ...(S.wxRecent || []).filter(y => y.en !== x.en)].slice(0, 6); save(); T.w = undefined; draw(); });
      const ca = $("[data-k=cityauto]", body); if (ca) ca.onclick = () => { delete S.p.wx; S.p.city_set = false; save(); T.w = undefined; draw(); };
      $("[data-k=home]", body).onclick = () => setHome(() => { T.w = T.mine = undefined; draw(); });
      $("[data-k=quick]", body).onclick = openQuickEdit;
      $("[data-k=export]", body).onclick = openExport;
      if ($("[data-k=import]", body)) $("[data-k=import]", body).onclick = () => askSheet("從舊版重新匯入？", `<div class="note bad"><b>會蓋掉新版的資料</b><br>
          新版的記帳（${(pref("ledger", []) || []).length} 筆）、繳費提醒、自選股、比價追蹤、漫畫追蹤、我的店家、轉盤、常去戲院，和城市、家、垃圾車、常走國道等設定，
          都會換成舊版（Streamlit）那一份；在新版新增、修改的會不見。</div>
          <div class="cap" style="text-align:left">蓋掉前會先把新版的記帳備份在這支手機（ledger.backup.日期_時間，留最近 5 份）。建議先按「匯出記帳」複製一份。</div>`,
        "蓋掉，改用舊版的", async () => {
          UI.toast("讀取舊版設定…");
          const ok = await syncOld(true);
          if (!ok && HTTPS) { UI.toast("讀不到舊版，什麼都沒改"); return; }
          importMoney(true);   // 先備份新版的記帳，再把理財資料換成舊版的
          importFun(true);     // 漫畫追蹤、店家、轉盤…也換成舊版的
          S.p = Object.fromEntries([...Object.keys(MONEY_KEYS), ...Object.keys(FUN_KEYS)].filter(k => k in S.p).map(k => [k, S.p[k]]));   // 其他設定清掉＝改回跟舊版
          S.fw = null; save(); T = {}; draw();
          UI.toast(ok ? "已改回舊版的設定和記帳" : "本機測試讀不到舊版（要用 https 網址），用這台瀏覽器上次讀到的那份");
        }, true);
      $("[data-k=refresh]", body).onclick = async () => { try { await api("refresh"); } catch (e) { /* 沒關係 */ } T = {}; UI.toast("已清掉快取，回今天頁會重新抓"); };
      $$("[data-theme-seg] button", body).forEach(b => b.onclick = () => { UI.theme(b.dataset.v); draw(); });
    }
    draw();
  }

  // ── 手機版設定：金鑰（只存手機）、從電腦版搬過來 ──
  const KEY_DEF = [   // [代號, 名稱, 用在哪, 欄位…]
    ["tdx", "TDX 交通資料", "停車、國道路況、加油站要用", [["tdxId", "Client ID"], ["tdxSecret", "Client Secret"]],
      "到 tdx.transportdata.tw 會員中心「API 金鑰」複製（跟公車手機版同一組也可以）"],
    ["cwa", "中央氣象署", "天氣要用", [["cwa", "授權碼"]], "到 opendata.cwa.gov.tw 登入會員後「取得授權碼」複製"],
    ["moenv", "環境部", "空氣品質要用（沒有的話用估計值）", [["moenv", "API Key"]], "到 data.moenv.gov.tw 會員專區申請"],
    ["gemini", "Gemini", "AI 下注顧問要用", [["gemini", "API 金鑰"]], "到 aistudio.google.com 的「Get API key」建立（免費）"],
  ];
  function phoneKeysHtml(v) {
    const k = PH.keys();
    return `<div class="label"><span>金鑰（只存在這支手機）</span></div><div class="cardlist">
      ${KEY_DEF.map(([id, name, use, fields]) => `<button class="setrow press" data-key="${id}"><span class="w"><b>${esc(name)}</b><span>${esc(use)}</span></span>${v(fields.every(f => k[f[0]]) ? "已設定" : "還沒設定")}</button>`).join("")}
      </div>`;
  }
  function phoneDataHtml(v) {
    return `<button class="setrow press" data-k="frompc"><span class="w"><b>從電腦版搬過來</b><span>${window.LifeBridge ? "手機要開 Tailscale、電腦要開著；把設定、記帳、繳費、自選股、漫畫追蹤…複製到手機（電腦版不會動）" : "要在生活助手 App 裡才能搬"}</span></span>${v(S.fromPc ? (d => `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")} 搬過`)(new Date(S.fromPc)) : "還沒搬")}</button>`;
  }
  function bindPhoneSettings(body, draw) {
    $$("[data-key]", body).forEach(b => b.onclick = () => {
      const [, name, use, fields, how] = KEY_DEF.find(x => x[0] === b.dataset.key), k = PH.keys();
      const sh = UI.sheet(name + " 金鑰", `<div class="cap" style="margin:0 0 8px;text-align:left">${esc(use)}。${esc(how)}。只存在這支手機。</div>
        ${fields.map(([f, label]) => `<div class="grouph">${esc(label)}</div><input class="inl" data-f="${f}" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(k[f] || "")}" style="margin-bottom:8px">`).join("")}
        <div class="row" style="margin-top:8px"><button class="btn ghost press" style="flex:1" data-clear>清除</button><button class="btn press" style="flex:1" data-ok>存起來</button></div>`);
      const put = clear => { const o = {}; $$("[data-f]", sh).forEach(i => o[i.dataset.f] = clear ? "" : i.value.trim()); PH.setKeys(o); UI.closeSheet(); T = {}; draw(); UI.toast(clear ? "已清除" : "存好了"); };
      $("[data-ok]", sh).onclick = () => put(false);
      $("[data-clear]", sh).onclick = () => put(true);
    });
    $("[data-k=frompc]", body).onclick = () => {
      if (!window.LifeBridge) return UI.toast("要在生活助手 App 裡才能搬");
      const n = (pref("ledger", []) || []).length;
      askSheet("從電腦版搬過來？", `<div class="note"><b>會用電腦版的資料蓋掉手機上的</b><br>
          設定（家、城市、垃圾車常用點…）、記帳、繳費提醒、自選股、持股、比價追蹤、漫畫追蹤、我的店家、轉盤都換成電腦版那一份；電腦版不會動。</div>
          ${n ? `<div class="cap" style="text-align:left">手機上現在有 ${n} 筆記帳，蓋掉前會先備份在這支手機（ledger.backup.日期_時間）。</div>` : ""}`,
        "搬過來", () => {
          UI.toast("跟電腦拿資料中…");
          PH.importOld((d, err) => {
            if (err) return UI.toast(err);
            if (n) backupLedger("從電腦版搬過來前");
            putState(d.data);
            S.fromPc = new Date().toISOString(); save();
            draw();
            UI.toast(`搬好了：記帳 ${(pref("ledger", []) || []).length} 筆、自選股 ${(pref("watch", []) || []).length} 檔`);
          });
        });
    };
  }

  // ── 讀舊版設定：https 時用隱藏 iframe 開舊網址的 /_move/（同 origin 讀得到 localStorage），5 秒沒回應就算了 ──
  function fetchOld(key) {
    if (!HTTPS || PH) return Promise.resolve(null);   // 手機版沒有舊版可讀
    return new Promise(res => {
      const f = document.createElement("iframe");
      f.hidden = true; f.title = "讀取舊版設定";
      const done = v => { window.removeEventListener("message", on); clearTimeout(t); f.remove(); res(v); };
      const on = e => { if (e.origin !== OLD || !e.data || e.data.type !== "move" || e.data.key !== key) return; done(typeof e.data.value === "string" ? e.data.value : ""); };
      const t = setTimeout(() => done(null), 5000);
      window.addEventListener("message", on);
      f.src = `${OLD}/_move/?k=${encodeURIComponent(key)}&to=${encodeURIComponent(location.origin)}`;
      document.body.appendChild(f);
    });
  }
  async function syncOld(manual) {
    const raw = await fetchOld(OLDKEY);
    if (raw === null) {   // 讀不到舊網址（本機 http 測試、逾時）：還沒匯入過理財資料的話，用上次讀到的那份
      if (!S.moneyAt && !manual && hasMoney(OLDP)) importMoney(false);
      if (!S.funAt && !manual && hasFun(OLDP)) importFun(false);
      return false;
    }
    let v = {};
    try { v = asObj(JSON.parse(raw || "{}")); } catch (e) { v = {}; }
    const changed = JSON.stringify(v) !== JSON.stringify(OLDP);
    OLDP = v; store.set(OLDKEY, v);
    const first = !S.imported;
    S.imported = new Date().toISOString(); save();
    if (!S.moneyAt && !manual) importMoney(false);
    if (!S.funAt && !manual) importFun(false);
    if (first && !manual && Object.keys(v).length) UI.toast("已從舊版匯入設定");
    if (changed && !manual && tabs.current === "today") { T.mine = undefined; loadToday(false); }
    return true;
  }

  // ════════════ 啟動 ════════════
  if (window.top !== window.self) document.body.classList.add("inframe");   // 在我的助手裡
  UI.init($("#app"));
  $("#btn-set").innerHTML = icon("gear");
  $("#btn-set").onclick = openSettings;
  const first = new URLSearchParams(location.search).get("tab");
  const tabs = UI.tabs([{id: "today", label: "今天", icon: "home"}, {id: "life", label: "生活", icon: "cloud"}, {id: "money", label: "理財", icon: "wallet"},
    {id: "fun", label: "娛樂", icon: "play"}, {id: "tools", label: "工具", icon: "grid"}], (id, again) => {
    if (id === "today") { renderToday(); if (again || Date.now() - todayAt > 60000) loadToday(false); }
    else renderGroup(id);
  }, first || "today");
  UI.ptr($("#today-scroll"), () => loadToday(true));
  api("meta").then(m => {
    const had = !!M.county_xy;
    M = m; store.set("life.meta", m);
    if (!had) { T = {}; if (tabs.current === "today") loadToday(false); }
  }, () => {});
  syncP = CLOUD.ready.then(() => syncOld(false));   // 先問完電腦那份，再讀舊版（電腦有資料就不會再匯入一次）
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && tabs.current === "today" && Date.now() - todayAt > 60000) loadToday(false);
  });
  setInterval(() => { if (document.visibilityState === "visible" && tabs.current === "today" && UI.topScreen().classList.contains("base")) renderToday(); }, 30000);
  // 舊版首頁的網址 #/g/life 之類 → 對應的分頁
  const hg = (location.hash.match(/^#\/?g\/(\w+)/) || [])[1];
  if (hg && GROUPS[hg]) tabs.show(hg);
  UI.registerSW("sw.js");
})();
