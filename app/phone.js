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
  const PV = "0.1";   // 手機版版本（改版要跟 sw.js 的 VER 一起加）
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

  // ── 各 API 的手機版（一個名稱一個函式：(網址參數, POST 內文) → 資料）。之後幾步一項一項補進來 ──
  const H = {
    meta: async () => Object.assign({}, window.LIFE_META, {has_tdx: !!(keys().tdxId && keys().tdxSecret), has_claude: false}),
    refresh: async () => { clearCache(); return {}; },
  };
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

  window.PHONE = {PV, IS_BETA, keys, setKeys, http, getJson, tdx, cached, clearCache, api, unlock, importOld, openBus, PhoneError,
    shellVer: () => (B() && B().ver ? B().ver() : "")};
})();
