/* 🧰 生活助手 App：娛樂＋工具 11 頁（2026-11-12 第 4 批 App 改版，照 App設計樣品.html）
   娛樂：漫畫、今天吃什麼、電影時刻、幸運轉盤、賓果、樂透、AI 下注顧問；工具：聚餐分帳、換算・BMI・計時、大頭照、設定與診斷。
   都是推進頁，由 app.js 的 openFeature 打開。計算和抓資料都在伺服器（api.py 用舊版同一批函式），這裡只負責畫面。
   資料（漫畫追蹤 comic_follow、我的店家 food_mine、不想吃 food_block、轉盤 wheels、常去戲院 fav_cinemas、分帳成員 split_members、bmi…）
   存在 life.v1 的 p，第一次打開由 app.js 從舊版匯入（LIFE.ensureFun）。共用外殼在 ui.js、共用小工具在 app.js 的 window.LIFE。 */
"use strict";
(() => {
  const {$, $$, esc, icon, store, api} = UI;
  const L = window.LIFE;
  const {pref, setPref, pageHtml, skel} = L;
  const M = () => L.M || {};
  const fmt = n => Math.round(+n || 0).toLocaleString("en-US");
  const pct = (p, d = 1) => `${(p * 100).toFixed(d)}%`;
  const fmtProb = p => (p <= 0 ? "0" : p >= 0.01 ? `${(p * 100).toFixed(1)}%（約 1/${(1 / p).toFixed(1)}）` : p >= 1e-4 ? `${(p * 100).toFixed(3)}%（約 1/${fmt(1 / p)}）` : `1/${fmt(1 / p)}`);
  const pad2 = n => String(n).padStart(2, "0");
  // 號碼球：hit＝對中的號碼（紅框），zhit＝特別號／第二區有對中
  const balls = (nums, z, hit, zhit) => `<span class="balls">${(nums || []).map(n => `<span class="ball${Array.isArray(hit) && hit.includes(n) ? " hit" : ""}">${pad2(n)}</span>`).join("")}${z ? `<b class="plus">＋</b><span class="ball z${zhit ? " hit" : ""}">${pad2(z)}</span>` : ""}</span>`;
  // 手機版：沒有電腦的 /img 代理 → PHONE.img（外殼帶 Referer 代抓、轉成 data 網址）
  const img = u => (u ? (window.PHONE ? PHONE.img(u) : `img?u=${encodeURIComponent(u)}`) : "");
  const rnd = () => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] / 4294967296; };
  async function ready(body) {   // 第一次打開：等舊版資料搬過來（最多 5 秒）
    if (L.S.funAt) return;
    body.innerHTML = `<div class="cap"><span class="spin"></span>第一次打開，從舊版搬資料過來…</div>${skel(2)}`;
    await L.ensureFun();
  }
  // 最近用過（舊版 U.recent 存在 pref("recent") 裡，一起搬過來）
  const recent = f => { const r = pref("recent", {}); return Array.isArray((r || {})[f]) ? r[f].filter(x => typeof x === "string" && x) : []; };
  const recentAdd = (f, v, n = 8) => { if (!v) return; const r = {...(pref("recent", {}) || {})}; r[f] = [v, ...recent(f).filter(x => x !== v)].slice(0, n); setPref("recent", r); };
  // 點兩下才刪（不能用 confirm()）
  function twoTap(btn, fn, label = "確定？") {
    if (!btn) return;
    btn.onclick = e => {
      e.stopPropagation();
      if (btn.dataset.armed) { fn(); return; }
      btn.dataset.armed = "1"; const t0 = btn.innerHTML; btn.textContent = label;
      setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.innerHTML = t0; } }, 3000);
    };
  }
  // 數字鍵盤（跟理財類同一個樣子）：st = {v, max, dot}
  const keysHtml = st => `<div class="keys">${["1", "2", "3", "4", "5", "6", "7", "8", "9", st.dot ? "." : "00", "0", "⌫"]
    .map(k => `<button type="button" data-k="${k}" aria-label="${k === "⌫" ? "刪除" : k}">${k}</button>`).join("")}</div>`;
  function bindKeys(root, st, onChange) {
    $(".keys", root).onclick = e => {
      const k = (e.target.closest("button") || {}).dataset?.k;
      if (!k) return;
      let v = st.v || "";
      if (k === "⌫") v = v.slice(0, -1);
      else if (k === ".") { if (!v.includes(".")) v = (v || "0") + "."; }
      else { const nv = v + k, [, dec = ""] = nv.split("."); if (nv.replace(".", "").length <= st.max && dec.length <= 2) v = nv.includes(".") ? nv : nv.replace(/^0+(?=\d)/, ""); }
      st.v = v; onChange(k);
    };
  }
  // 數字抽屜：標題、常用方塊、鍵盤、確定
  function numSheet(title, {value, unit = "", presets = [], max = 7, dot = false, hint = ""}, onOk) {
    const st = {v: value ? String(value) : "", max, dot};
    const sh = UI.sheet(title, `${hint ? `<div class="cap" style="margin:0 0 6px">${esc(hint)}</div>` : ""}<div class="amt"><b data-amt class="num">0</b><span>${esc(unit)}</span></div>
      ${presets.length ? `<div class="chips scrollx" style="margin-bottom:8px">${presets.map(p => `<button class="chip press" data-p="${p}">${esc(String(p))}</button>`).join("")}</div>` : ""}
      ${keysHtml(st)}<button class="btn block press" data-ok>確定</button>`);
    const draw = () => { $("[data-amt]", sh).textContent = st.v || "0"; };
    bindKeys(sh, st, draw);
    $$("[data-p]", sh).forEach(b => b.onclick = () => { st.v = b.dataset.p; draw(); });
    $("[data-ok]", sh).onclick = () => { UI.closeSheet(); onOk(+st.v || 0); };
    draw();
  }
  // 打字抽屜（名稱、網址…）
  function textSheet(title, {value = "", placeholder = "", hint = "", multi = false}, onOk) {
    const sh = UI.sheet(title, `${hint ? `<div class="cap" style="margin:0 0 8px;text-align:left">${hint}</div>` : ""}
      ${multi ? `<textarea class="inl" data-t rows="8" placeholder="${esc(placeholder)}">${esc(value)}</textarea>` : `<input class="inl" data-t placeholder="${esc(placeholder)}" value="${esc(value)}">`}
      <button class="btn block press" data-ok style="margin-top:10px">確定</button>`);
    const t = $("[data-t]", sh);
    if (!multi) t.onkeydown = e => { if (e.key === "Enter") $("[data-ok]", sh).click(); };
    $("[data-ok]", sh).onclick = () => { UI.closeSheet(); onOk(t.value); };
    setTimeout(() => t.focus(), 250);
  }

  // ════════════════════════════════════════════════════════════════════
  //  轉盤元件（今天吃什麼、幸運轉盤共用）：先用加密亂數依權重決定贏家，再轉到那一格（跟舊版 wheel.py 一樣，機率不受動畫影響）
  // ════════════════════════════════════════════════════════════════════
  function wheelWidget(host, items, onDone) {
    host.innerHTML = `<div class="wheelbox"><div class="ptr"></div><canvas aria-label="轉盤，點一下開始轉"></canvas></div>`;
    const cv = $("canvas", host), ctx = cv.getContext("2d");
    let list = items.map(([t, w]) => ({t: String(t), w: Math.max(+w || 1, 0.1)})), angle = 0, spinning = false, AC = null;
    const tot = () => list.reduce((a, x) => a + x.w, 0);
    const color = i => `hsl(${(i * 137.508) % 360} 72% 62%)`;
    function sliceAt(deg) { const T = tot(), th = ((360 - (((deg % 360) + 360) % 360)) % 360) / 360 * T; let acc = 0; for (let i = 0; i < list.length; i++) { acc += list[i].w; if (th < acc) return i; } return list.length - 1; }
    function fit() { const w = Math.min(host.clientWidth || 320, 420), d = devicePixelRatio || 1; cv.width = cv.height = w * d; cv.style.width = cv.style.height = w + "px"; draw(); }
    function draw() {
      const W = cv.width, c = W / 2, R = c - W * .02;
      ctx.clearRect(0, 0, W, W);
      if (!list.length) { ctx.fillStyle = "#888"; ctx.font = `700 ${W / 16}px sans-serif`; ctx.textAlign = "center"; ctx.fillText("請先加入選項", c, c); return; }
      const T = tot(); let a0 = -Math.PI / 2 + angle * Math.PI / 180;
      list.forEach((it, i) => {
        const sw = it.w / T * 2 * Math.PI;
        ctx.beginPath(); ctx.moveTo(c, c); ctx.arc(c, c, R, a0, a0 + sw); ctx.closePath(); ctx.fillStyle = color(i); ctx.fill();
        ctx.lineWidth = W / 170; ctx.strokeStyle = "#fff"; ctx.stroke();
        ctx.save(); ctx.translate(c, c); ctx.rotate(a0 + sw / 2); ctx.textAlign = "right"; ctx.textBaseline = "middle"; ctx.fillStyle = "#1b2030";
        const n = list.length, fs = Math.max(W / (n > 14 ? 38 : n > 9 ? 28 : n > 6 ? 22 : 18), 11);
        ctx.font = `700 ${fs}px system-ui,"Noto Sans TC","PingFang TC",sans-serif`;
        let t = it.t; const mx = R * .68; while (ctx.measureText(t).width > mx && t.length > 1) t = t.slice(0, -1); if (t !== it.t) t += "…";
        ctx.fillText(t, R - W / 32, 0); ctx.restore(); a0 += sw;
      });
      ctx.beginPath(); ctx.arc(c, c, W / 15, 0, 7); ctx.fillStyle = "#fff"; ctx.fill(); ctx.lineWidth = W / 90; ctx.strokeStyle = "#e5484d"; ctx.stroke();
    }
    function tick() { if (store.get("wheel.snd", true) === false) return; try { AC = AC || new (window.AudioContext || window.webkitAudioContext)(); const o = AC.createOscillator(), g = AC.createGain(); o.frequency.value = 900; g.gain.value = .05; o.connect(g); g.connect(AC.destination); o.start(); o.stop(AC.currentTime + .04); } catch (e) { /* 沒聲音就算了 */ } }
    function spin() {
      if (spinning) return;
      if (list.length < 2) { onDone && onDone(null); return; }
      spinning = true; host.classList.add("spinning");
      const T = tot(); let t = rnd() * T, win = list.length - 1, acc = 0;
      for (let i = 0; i < list.length; i++) { acc += list[i].w; if (t < acc) { win = i; break; } }
      let s = 0; for (let i = 0; i < win; i++) s += list[i].w;
      const lo = s / T * 360, hi = (s + list[win].w) / T * 360, off = lo + (0.12 + 0.76 * rnd()) * (hi - lo);
      const base = ((angle % 360) + 360) % 360, from = angle, to = angle + ((((360 - off) - base) % 360) + 360) % 360 + 360 * (5 + Math.floor(rnd() * 3));
      const dur = 4200 + rnd() * 1400, t0 = performance.now(); let last = sliceAt(from);
      (function step(now) {
        const p = Math.min((now - t0) / dur, 1), e = 1 - Math.pow(1 - p, 4);
        angle = from + (to - from) * e;
        const ix = sliceAt(angle); if (ix !== last) { last = ix; tick(); }
        draw();
        if (p < 1) requestAnimationFrame(step);
        else { angle = to % 360; spinning = false; host.classList.remove("spinning"); if (navigator.vibrate) navigator.vibrate(60); onDone && onDone(win, list[win].t); }
      })(t0);
    }
    cv.onclick = spin;
    fit();
    const ro = new ResizeObserver(() => fit()); ro.observe(host);
    return {spin, get spinning() { return spinning; },
      remove(i) { list.splice(i, 1); draw(); }, set(items2) { list = items2.map(([t, w]) => ({t: String(t), w: Math.max(+w || 1, 0.1)})); angle = 0; draw(); }};
  }

  // ════════════════════════════════════════════════════════════════════
  //  漫畫：追更清單（WEBTOON 等 RSS）、加追蹤（搜尋或貼網址）、手機書櫃、線上看正版
  // ════════════════════════════════════════════════════════════════════
  const SITES = [["LINE WEBTOON", "https://www.webtoons.com/zh-hant/", "中文條漫，也有咒術迴戰、鏈鋸人等日漫官方中文版", "c2"],
    ["MANGA Plus", "https://mangaplus.shueisha.co.jp/updates", "集英社官方，JUMP 作品最新話免費（英文等外文）", "c4"],
    ["少年 JUMP+", "https://shonenjumpplus.com/", "日文，很多免費連載", "c6"],
    ["台南市圖電子書", "https://tnml.ebook.hyread.com.tw/", "HyRead，用台南市圖借書證免費借中文漫畫", "c3"]];
  function openComics(from) {
    let tab = "follow", feeds = {}, loading = false, err = null, at = "";
    const s = UI.push(pageHtml("漫畫", from, `<button class="iconbtn press" data-add aria-label="加追蹤">${icon("plus")}</button>`));
    const body = $("[data-body]", s);
    const follows = () => (Array.isArray(pref("comic_follow", [])) ? pref("comic_follow", []) : []);
    $("[data-add]", s).onclick = addSheet;
    async function load(refresh) {
      const fs = follows();
      if (!fs.length) { draw(); return; }
      loading = true; draw();
      try { const d = await api("comic_feeds", null, {rss: fs.map(f => f.rss), refresh: refresh ? 1 : 0}, 40000); feeds = d.feeds; at = d.time; err = null; }
      catch (e) { err = e; }
      loading = false; draw();
    }
    function newCount(f, fd) {
      if (!fd || !fd.items.length) return 0;
      const i = fd.items.findIndex(it => it.link === f.seen);
      return i >= 0 ? i : f.seen ? fd.items.length : 0;
    }
    const ago = d => { if (!d) return ""; const n = Math.round((Date.now() - new Date(d.replace(" ", "T") + ":00+08:00")) / 86400000); return n <= 0 ? "今天" : n === 1 ? "昨天" : `${n} 天前`; };
    function draw() {
      let h = `<div class="seg" style="margin-bottom:12px">${[["follow", "追更清單"], ["shelf", "手機書櫃"], ["sites", "線上看"]].map(([k, t]) => `<button aria-pressed="${tab === k}" data-tab="${k}">${t}</button>`).join("")}</div>`;
      if (tab === "follow") {
        const fs = follows();
        if (!fs.length) h += `<div class="empty"><div class="big">📚</div><b>還沒有追任何作品</b><p>搜尋 WEBTOON 作品名稱，或貼上作品網址；出新話會在這裡標出來。</p><div class="btns"><button class="btn press" data-add2>${icon("plus")}加追蹤</button></div></div>`;
        else {
          h += `<div class="label"><span>追 ${fs.length} 部</span><span>${loading ? '<span class="spin"></span>檢查更新中' : at ? at + " 檢查" : ""}</span></div>`;
          if (err) h += UI.errHtml(err, () => load(false));
          h += `<div class="cardlist">${fs.map((f, k) => {
            const fd = feeds[f.rss], n = newCount(f, fd), top = fd && fd.items[0];
            return `<div class="rowi comic" style="grid-template-columns:auto 1fr auto">
              ${fd && fd.cover ? `<img class="cover" src="${img(fd.cover)}" alt="" loading="lazy">` : `<span class="ic c8">漫</span>`}
              <span class="w"><b>${esc(f.title || (fd && fd.title) || "作品")}${n ? ` <span class="pill bad">${n} 話新的</span>` : ""}</b>
                <span>${fd === undefined ? (loading ? "讀取中…" : "") : !fd ? "暫時讀不到更新" : top ? `最新：${esc(top.title)}・${ago(top.date)}` : "還沒有話數"}</span></span>
              <span class="acts">${top ? `<a href="${esc(top.link)}" target="_blank" rel="noopener" class="press" aria-label="看最新" data-read="${k}">看</a>` : ""}
                <button class="press" data-more="${k}" aria-label="更多">⋯</button></span></div>`;
          }).join("")}</div>
          <div class="cap">點「看」會在 WEBTOON 官方網頁或 App 打開最新一話，同時記成看過了。往下拉檢查更新（每 30 分鐘最多查一次）。</div>`;
        }
      } else if (tab === "shelf") {
        h += `<div class="note">選手機裡的 CBZ、ZIP、PDF 或一堆圖片加進書櫃，會記住看到哪一頁。漫畫只存在這支手機的瀏覽器裡，不會上傳。
          <br><small>新版網址跟舊版不同，舊版書櫃裡的書要重新加一次。</small></div>
          <iframe class="reader" src="comic.html" title="漫畫書櫃" allow="fullscreen"></iframe>`;
      } else {
        h += `<div class="card">${SITES.map(([n, u, t, c]) => `<a class="rowlink press" href="${u}" target="_blank" rel="noopener"><span class="w"><b><span class="ic ${c}" style="display:inline-grid;width:26px;height:26px;font-size:12px;border-radius:8px;vertical-align:-7px;margin-right:6px">${esc(n.slice(0, 1))}</span>${esc(n)}</b><span>${esc(t)}</span></span><span class="chev">${icon("chev")}</span></a>`).join("")}</div>
          <div class="cap">手機上有裝這些 App 的話，點了通常會直接用 App 打開。</div>`;
      }
      body.innerHTML = h;
      $$("[data-tab]", body).forEach(b => b.onclick = () => { tab = b.dataset.tab; draw(); });
      const a2 = $("[data-add2]", body); if (a2) a2.onclick = addSheet;
      $$("[data-read]", body).forEach(a => a.addEventListener("click", () => markSeen(+a.dataset.read, true)));
      $$("[data-more]", body).forEach(b => b.onclick = () => moreSheet(+b.dataset.more));
      UI.bindRetry(body, () => load(false));
    }
    function markSeen(k, quiet) {
      const fs = follows().slice(), f = fs[k], fd = f && feeds[f.rss];
      if (!fd || !fd.items.length) return;
      fs[k] = {...f, seen: fd.items[0].link}; setPref("comic_follow", fs);
      if (!quiet) UI.toast("已標成看過了");
      setTimeout(draw, quiet ? 600 : 0);
    }
    function moreSheet(k) {
      const f = follows()[k], fd = feeds[f.rss];
      const sh = UI.sheet(f.title || "作品", `<div class="cardlist">
        ${fd && fd.items.length ? fd.items.slice(0, 6).map(it => `<a class="rowlink press" href="${esc(it.link)}" target="_blank" rel="noopener"><span class="w"><b>${esc(it.title)}</b><span>${esc(it.date)}${it.link === f.seen ? "・上次看到這裡" : ""}</span></span><span class="chev">${icon("chev")}</span></a>`).join("") : ""}
        </div><div class="row" style="margin-top:12px"><button class="btn ghost press" style="flex:1" data-seen>✓ 全部看過了</button>
        <button class="btn danger press" style="flex:1" data-rm>${icon("trash")}不追了</button></div>
        ${f.link ? `<a class="btn ghost block press" style="margin-top:10px" href="${esc(f.link)}" target="_blank" rel="noopener">打開作品目錄</a>` : ""}`);
      $("[data-seen]", sh).onclick = () => { UI.closeSheet(); markSeen(k); };
      twoTap($("[data-rm]", sh), () => { const fs = follows().slice(); fs.splice(k, 1); setPref("comic_follow", fs); UI.closeSheet(); UI.toast("已取消追蹤"); draw(); });
    }
    function addSheet() {
      const rs = recent("comic_q");
      const sh = UI.sheet("加追蹤", `<form class="field" data-f>${icon("search")}<input type="search" enterkeyhint="search" placeholder="WEBTOON 作品名稱，或貼上作品網址" aria-label="搜尋作品"><button class="textbtn" type="submit">找</button></form>
        ${rs.length ? `<div class="chips scrollx" style="margin-top:8px">${rs.map((x, i) => `<button class="chip press" data-rq="${i}">🕘 ${esc(x)}</button>`).join("")}</div>` : ""}
        <div data-res style="margin-top:10px"><div class="cap" style="text-align:left">網址怎麼拿：WEBTOON App 打開作品 → 分享 → 複製連結。其他有 RSS 的漫畫網站也可以貼 RSS 網址。</div></div>`);
      const res = $("[data-res]", sh), inp = $("input", sh);
      async function add(link) {
        res.innerHTML = `<div class="cap"><span class="spin"></span>讀取作品…</div>`;
        try {
          const d = await api("comic_add", {link});
          const fs = follows().slice();
          if (fs.some(f => f.rss === d.rss)) { res.innerHTML = `<div class="note">「${esc(d.title)}」已經在追了。</div>`; return; }
          fs.push({rss: d.rss, title: d.title, link: d.link, seen: d.items.length ? d.items[0].link : ""});
          setPref("comic_follow", fs); feeds[d.rss] = d;
          UI.closeSheet(); UI.toast(`開始追「${d.title}」`); tab = "follow"; draw();
        } catch (e) { res.innerHTML = UI.errHtml(e); }
      }
      async function search(q) {
        recentAdd("comic_q", q, 6);
        res.innerHTML = `<div class="cap"><span class="spin"></span>搜尋 WEBTOON…</div>`;
        try {
          const d = await api("comic_search", {q});
          if (!d.rows.length) { res.innerHTML = `<div class="note">WEBTOON 找不到「${esc(q)}」，換個關鍵字，或直接貼作品網址。</div>`; return; }
          const have = new Set(follows().map(f => f.link));
          res.innerHTML = `<div class="cardlist">${d.rows.map((r, i) => `<button class="rowi press" data-r="${i}" style="grid-template-columns:auto 1fr auto">
            ${r.cover ? `<img class="cover" src="${img(r.cover)}" alt="" loading="lazy">` : `<span class="ic c8">漫</span>`}
            <span class="w"><b>${esc(r.title)}</b><span>${esc(r.author)}${r.canvas ? "・CANVAS 投稿" : "・正式連載"}</span></span>
            <span class="pill ${have.has(r.link) ? "ok" : ""}">${have.has(r.link) ? "已追" : "＋ 追"}</span></button>`).join("")}</div>`;
          $$("[data-r]", res).forEach(b => b.onclick = () => add(d.rows[+b.dataset.r].link));
        } catch (e) { res.innerHTML = UI.errHtml(e); }
      }
      $("[data-f]", sh).onsubmit = e => { e.preventDefault(); const q = inp.value.trim(); if (!q) return; /^https?:\/\//.test(q) ? add(q) : search(q); };
      $$("[data-rq]", sh).forEach(b => b.onclick = () => { inp.value = rs[+b.dataset.rq]; search(inp.value); });
    }
    UI.ptr($(".scroll", s), () => load(true));
    ready(body).then(() => { draw(); load(false); });
  }

  // ════════════════════════════════════════════════════════════════════
  //  今天吃什麼：附近的店（OpenStreetMap）＋我的店家清單 → 轉盤抽一個
  // ════════════════════════════════════════════════════════════════════
  function openFood(from) {
    let loc = L.defaultLoc(), d, err, picked = [], result = null, n = 10;
    let kinds = store.get("food.kinds", ["restaurant", "fast_food", "cafe", "food_court"]);
    const s = UI.push(pageHtml("今天吃什麼", from, `<button class="iconbtn press" data-mine aria-label="我的店家">${icon("edit")}</button>`));
    const body = $("[data-body]", s);
    $("[data-mine]", s).onclick = mineSheet;
    const mine = () => (pref("food_mine", []) || []).map(x => String(x).trim()).filter(Boolean);
    const block = () => new Set(pref("food_block", []) || []);
    async function load() {
      d = undefined; draw();
      if (!loc) { d = null; err = null; reshuffle(); draw(); return; }
      try { d = await api("food", {lat: loc.lat, lon: loc.lon, r: pref("food_r", 800), kinds: kinds.join(",")}, undefined, 100000); err = null; }
      catch (e) { d = null; err = e; }
      reshuffle(); draw();
    }
    function pool() {
      const bl = block(), my = mine().filter(m => !bl.has(m));
      const near = d && d.rows ? d.rows.filter(r => !bl.has(r.name) && !my.includes(r.name)) : [];
      return {my: my.map(name => ({name, mine: true})), near};
    }
    function reshuffle() {
      const {my, near} = pool(), others = near.slice();
      for (let i = others.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [others[i], others[j]] = [others[j], others[i]]; }
      picked = [...my, ...others].slice(0, Math.max(n, my.length));
      result = null;
    }
    let wh = null;
    function draw() {
      const r = pref("food_r", 800);
      let h = `${L.whereHtml(loc)}<div class="chips scrollx" style="margin:10px 0">${[300, 500, 800, 1200, 2000, 5000].map(m => `<button class="chip press" aria-pressed="${m === r}" data-r="${m}">${m < 1000 ? m + " 公尺" : m / 1000 + " 公里"}</button>`).join("")}</div>
        <div class="chips scrollx" style="margin-bottom:10px">${Object.entries(M().food_kind || {}).map(([k, t]) => `<button class="chip press" aria-pressed="${kinds.includes(k)}" data-kind="${k}">${esc(t)}</button>`).join("")}</div>`;
      if (d === undefined) h += `<div class="cap"><span class="spin"></span>找附近的店（OpenStreetMap，第一次約 10～30 秒）…</div>${skel(2)}`;
      else {
        if (err) h += UI.errHtml(err, load);
        if (!loc && !mine().length) { body.innerHTML = h + L.needLocHtml() + `<div class="cap">也可以按右上鉛筆加「我的店家」，不用定位也能抽。</div>`; bind(); return; }
        if (d && d.used > d.radius) h += `<div class="note">附近 ${d.radius} 公尺內登錄的店太少，已自動放大到 ${d.used / 1000} 公里。郊區的店常常不齊，可以按右上鉛筆加「我的店家」。</div>`;
        if (!picked.length) h += `<div class="note">這附近找不到店家資料。可以加「我的店家」，或用 Google 地圖找。</div>`;
        else {
          h += `<div class="card center"><div class="foodres ${result ? "on" : ""}" data-res>${result ? `🎉 ${esc(result)}` : "點轉盤或按下面的按鈕"}</div>
            <div data-wheel></div><button class="btn block press" data-spin>🎲 抽一個</button>
            <div class="row" style="margin-top:8px"><button class="btn ghost press" style="flex:1" data-again>🔄 換一批店</button>
            <button class="btn ghost press" style="flex:1" data-n>轉盤 ${picked.length} 家</button></div></div>`;
          h += `<div class="label"><span>轉盤上的店</span><span>🚫 = 不想吃，以後不放上轉盤</span></div><div class="cardlist">${picked.map((x, i) => {
            const q = encodeURIComponent(x.name), map = x.mine ? `https://www.google.com/maps/search/${q}${loc ? `/@${loc.lat},${loc.lon},15z` : ""}` : `https://www.google.com/maps/search/${q}/@${x.lat},${x.lon},18z`;
            return `<div class="rowi${result === x.name ? " new" : ""}" style="grid-template-columns:1fr auto"><span class="w"><b>${x.mine ? "⭐ " : ""}${esc(x.name)}</b><span>${x.mine ? "我的店家" : [x.kind_zh, L.dist(x.dist), x.cuisine, x.hours ? "🕒 " + x.hours : ""].filter(Boolean).map(esc).join("・")}</span></span>
              <span class="acts"><a href="${map}" target="_blank" rel="noopener" aria-label="地圖、評價">${icon("pin")}</a><button class="press" data-blk="${i}" aria-label="不想吃">🚫</button></span></div>`; }).join("")}</div>`;
        }
        const bl = [...block()];
        if (bl.length) h += `<button class="btn ghost block press" style="margin-top:12px" data-bl>不想吃的店（${bl.length}）</button>`;
        if (loc) h += `<a class="btn ghost block press" style="margin-top:10px" target="_blank" rel="noopener" href="https://www.google.com/maps/search/${encodeURIComponent("餐廳")}/@${loc.lat},${loc.lon},15z">用 Google 地圖找附近餐廳（店家比較齊）</a>`;
        h += `<div class="src">店家資料：© OpenStreetMap 貢獻者。營業時間不一定準，出發前可以點地圖確認。</div>`;
      }
      body.innerHTML = h;
      const wEl = $("[data-wheel]", body);
      if (wEl) wh = wheelWidget(wEl, picked.map(x => [x.name, 1]), (i, t) => {
        if (i === null) { UI.toast("至少要 2 家才能轉"); return; }
        result = t; const r_ = $("[data-res]", body); r_.textContent = "🎉 " + t; r_.classList.add("on");
        $$(".rowi", body).forEach(x => x.classList.remove("new")); const row = $$(".cardlist .rowi", body)[i]; if (row) row.classList.add("new");
      });
      bind();
    }
    function bind() {
      L.bindWhere(body, p => { loc = p; load(); });
      L.bindNeedLoc(body, p => { loc = p; load(); });
      $$("[data-r]", body).forEach(b => b.onclick = () => { setPref("food_r", +b.dataset.r); load(); });
      $$("[data-kind]", body).forEach(b => b.onclick = () => {
        const k = b.dataset.kind; kinds = kinds.includes(k) ? kinds.filter(x => x !== k) : [...kinds, k];
        if (!kinds.length) kinds = [k];
        store.set("food.kinds", kinds); load();
      });
      const sp = $("[data-spin]", body); if (sp) sp.onclick = () => { if (wh && !wh.spinning) { $("[data-res]", body).textContent = "🎲 抽抽抽…"; wh.spin(); } };
      const ag = $("[data-again]", body); if (ag) ag.onclick = () => { reshuffle(); draw(); };
      const nb = $("[data-n]", body); if (nb) nb.onclick = () => {
        const sh = UI.sheet("轉盤放幾家", `<div class="tiles">${[4, 6, 8, 10, 12, 16].map(k => `<button class="tile press" data-k="${k}" aria-pressed="${k === n}">${k} 家</button>`).join("")}</div>`);
        $$("[data-k]", sh).forEach(b => b.onclick = () => { n = +b.dataset.k; UI.closeSheet(); reshuffle(); draw(); });
      };
      $$("[data-blk]", body).forEach(b => b.onclick = () => {
        const x = picked[+b.dataset.blk]; setPref("food_block", [...block(), x.name].sort());
        picked.splice(+b.dataset.blk, 1); UI.toast(`以後不放「${x.name}」`); draw();
      });
      const bl = $("[data-bl]", body); if (bl) bl.onclick = () => {
        const sh = UI.sheet("不想吃的店", `<div class="cap" style="margin:0 0 8px">點一下放回轉盤</div><div class="chips">${[...block()].map((x, i) => `<button class="chip press" data-i="${i}">🚫 ${esc(x)}</button>`).join("")}</div>`);
        $$("[data-i]", sh).forEach(b => b.onclick = () => { const all = [...block()], x = all[+b.dataset.i]; setPref("food_block", all.filter(y => y !== x)); b.remove(); reshuffle(); draw(); UI.toast(`「${x}」放回轉盤了`); });
      };
      UI.bindRetry(body, load);
    }
    // 我的店家：方塊清單、點了刪掉、打字加一家
    function mineSheet() {
      const sh = UI.sheet("我的店家", `<div class="cap" style="margin:0 0 8px;text-align:left">自己加的店每次都會放上轉盤（不用定位也能抽）。點一家可以拿掉。</div>
        <div class="chips" data-list></div><form class="field" data-f style="margin-top:12px"><input placeholder="例如：巷口麵店" maxlength="30" aria-label="店名" enterkeyhint="done"><button class="textbtn" type="submit">加入</button></form>`);
      const list = $("[data-list]", sh), inp = $("input", sh);
      const drawL = () => {
        const m = mine();
        list.innerHTML = m.length ? m.map((x, i) => `<button class="chip press" data-i="${i}">⭐ ${esc(x)} ✕</button>`).join("") : `<span class="small muted">還沒有，下面打店名加入</span>`;
        $$("[data-i]", list).forEach(b => b.onclick = () => { const a = mine(); a.splice(+b.dataset.i, 1); setPref("food_mine", a); drawL(); reshuffle(); draw(); });
      };
      $("[data-f]", sh).onsubmit = e => {
        e.preventDefault(); const v = inp.value.trim().slice(0, 30); if (!v) return;
        const a = mine(); if (!a.includes(v)) a.push(v); setPref("food_mine", a.slice(0, 40)); inp.value = ""; drawL(); reshuffle(); draw();
      };
      drawL();
    }
    UI.ptr($(".scroll", s), load);
    ready(body).then(load);
  }

  // ════════════════════════════════════════════════════════════════════
  //  電影時刻（開眼電影網）：依戲院、依電影、現在能看什麼
  // ════════════════════════════════════════════════════════════════════
  const ratingHtml = r => { const x = (M().ratings || {})[r]; return x ? `<span class="rate" style="background:${x[1]}">${esc(x[0])}</span>` : ""; };
  const sessHtml = ss => ss.map(x => `${x.label ? `<div class="slab">${esc(x.label)}</div>` : ""}<div class="times">${x.times.map(([t, c]) => `<span class="tm ${c}">${t}</span>`).join("")}</div>`).join("");
  function filmCard(sh, extra = "") {
    return `<div class="fcard${sh.done ? " done" : ""}"><img src="${img(sh.poster)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
      <div class="fb"><a class="ft" href="${esc(sh.url)}" target="_blank" rel="noopener">${esc(sh.title)}</a><div class="fm">${ratingHtml(sh.rating)}${sh.dur ? ` ⏱ ${sh.dur} 分` : ""}</div>
      ${sh.sessions ? sessHtml(sh.sessions) : ""}${extra}</div></div>`;
  }
  function openMovies(from) {
    const regions = M().mv_regions || {"台南": "a06"};
    let region = pref("movie_region"); if (!regions[region]) region = Object.keys(regions).find(k => L.S && k.includes("台南")) || Object.keys(regions)[0];
    let mode = store.get("mv.mode", "cinema"), q = "", cs, films, now_, err, hrs = 2, onlyFav = true;
    const s = UI.push(pageHtml("電影時刻", from));
    const body = $("[data-body]", s);
    const favs = () => pref("fav_cinemas", []) || [];
    async function load(force) {
      err = null; draw();
      try {
        const code = regions[region];
        if (mode === "cinema") cs = await api("mv_cinemas", {region: code});
        else if (mode === "film") films = await api("mv_films", {region: code}, undefined, 60000);
        else {
          if (!cs) cs = await api("mv_cinemas", {region: code});
          const fav = cs.rows.filter(c => favs().includes(c.name)).map(c => c.cid);
          now_ = await api("mv_now", {region: code, hrs, q, cids: onlyFav && fav.length ? fav.join(",") : ""}, undefined, 60000);
        }
      } catch (e) { err = e; }
      draw();
    }
    function draw() {
      let h = `<div class="chips"><button class="chip press" aria-pressed="true" data-reg>🎬 ${esc(region)} ▾</button></div>
        <div class="seg" style="margin:10px 0">${[["cinema", "依戲院"], ["film", "依電影"], ["now", "⏰ 現在能看"]].map(([k, t]) => `<button aria-pressed="${mode === k}" data-m="${k}">${t}</button>`).join("")}</div>
        <form class="field" data-f>${icon("search")}<input type="search" enterkeyhint="search" placeholder="篩選電影或戲院名稱" aria-label="篩選" value="${esc(q)}">${q ? `<button class="textbtn" type="button" data-clr>清除</button>` : ""}</form>
        ${recent("mv_flt").length ? `<div class="chips scrollx" style="margin-top:8px">${recent("mv_flt").map((x, i) => `<button class="chip press" data-rq="${i}">🕘 ${esc(x)}</button>`).join("")}</div>` : ""}`;
      const qq = q.toLowerCase();
      if (err) h += UI.errHtml(err, load);
      else if (mode === "cinema") {
        if (!cs) h += `<div style="margin-top:12px">${skel(3)}</div>`;
        else {
          let rows = cs.rows.filter(c => !qq || c.name.toLowerCase().includes(qq));
          if (qq && !rows.length) rows = cs.rows;
          rows = rows.slice().sort((a, b) => favs().includes(b.name) - favs().includes(a.name));
          h += `<div class="label"><span>${rows.length} 間戲院</span><span>⭐ 常去的排前面</span></div><div class="tiles cin">${rows.map(c => `<button class="tile press" data-c="${esc(c.cid)}">${favs().includes(c.name) ? "⭐ " : ""}${esc(c.name)}</button>`).join("")}</div>`;
        }
      } else if (mode === "film") {
        if (!films) h += `<div class="cap"><span class="spin"></span>掃描這區每間戲院的場次（第一次約 5～20 秒）…</div>${skel(3)}`;
        else {
          let rows = films.rows.filter(f => !qq || f.title.toLowerCase().includes(qq));
          if (qq && !rows.length) { h += `<div class="cap">沒有片名含「${esc(q)}」的電影，顯示全部</div>`; rows = films.rows; }
          if (films.failed.length) h += `<div class="note">有 ${films.failed.length} 間戲院這次沒抓到（${esc(films.failed.slice(0, 4).join("、"))}…），往下拉可以重試。</div>`;
          h += `<div class="label"><span>${rows.length} 部電影</span><span>幾間戲院有上映</span></div><div class="cardlist">${rows.map(f => `<button class="rowi press film" data-fid="${esc(f.fid)}" style="grid-template-columns:auto 1fr auto">
            <img class="poster" src="${img(f.poster)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'"><span class="w"><b>${esc(f.title)}</b><span>${ratingHtml(f.rating)}${f.dur ? ` ${f.dur} 分` : ""}</span></span><span class="m">${f.n}<small>間</small></span></button>`).join("")}</div>`;
        }
      } else {
        h += `<div class="chips scrollx" style="margin:10px 0">${[1, 2, 3, 4, 6].map(k => `<button class="chip press" aria-pressed="${k === hrs}" data-h="${k}">${k} 小時內</button>`).join("")}
          ${favs().length ? `<button class="chip press" aria-pressed="${onlyFav}" data-fav>⭐ 只看常去</button>` : ""}</div>`;
        if (!now_) h += `<div class="cap"><span class="spin"></span>掃描場次…</div>${skel(3)}`;
        else if (!now_.rows.length) h += `<div class="note">接下來 ${hrs} 小時沒有符合的場次${onlyFav && favs().length ? "（只看常去的戲院，可以關掉試試）" : ""}。</div>`;
        else {
          let last = null;
          h += `<div class="label"><span>接下來 ${hrs} 小時共 ${now_.count} 場</span></div><div class="card">`;
          now_.rows.forEach(r => {
            if (r.t !== last) { h += `<div class="nowt"><b class="num">${r.t}</b><span>${r.wait <= 0 ? "即將開演" : r.wait + " 分鐘後"}</span></div>`; last = r.t; }
            h += `<div class="nowr"><a href="${esc(r.url)}" target="_blank" rel="noopener"><b>${esc(r.title)}</b></a>${r.label ? ` <span class="pill">${esc(r.label)}</span>` : ""}
              <span>${esc(r.cinema)}${r.end ? `・散場約 ${r.end}` : ""}${r.ticket ? `・<a href="${esc(r.ticket)}" target="_blank" rel="noopener">訂票</a>` : ""}</span></div>`;
          });
          h += `</div>`;
        }
      }
      h += `<div class="src">資料來源：開眼電影網。已開演的場次變淡、橘色是下一場。</div>`;
      body.innerHTML = h;
      $("[data-reg]", body).onclick = () => {
        const sh = UI.sheet("選地區", `<div class="tiles">${Object.keys(regions).map(r => `<button class="tile press" data-r="${esc(r)}" aria-pressed="${r === region}">${esc(r)}</button>`).join("")}</div>`);
        $$("[data-r]", sh).forEach(b => b.onclick = () => { UI.closeSheet(); region = b.dataset.r; setPref("movie_region", region); cs = films = now_ = undefined; load(); });
      };
      $$("[data-m]", body).forEach(b => b.onclick = () => { mode = b.dataset.m; store.set("mv.mode", mode); now_ = undefined; load(); });
      $("[data-f]", body).onsubmit = e => { e.preventDefault(); q = $("input", body).value.trim(); recentAdd("mv_flt", q); if (mode === "now") { now_ = undefined; load(); } else draw(); };
      const clr = $("[data-clr]", body); if (clr) clr.onclick = () => { q = ""; if (mode === "now") { now_ = undefined; load(); } else draw(); };
      $$("[data-rq]", body).forEach(b => b.onclick = () => { q = recent("mv_flt")[+b.dataset.rq]; if (mode === "now") { now_ = undefined; load(); } else draw(); });
      $$("[data-c]", body).forEach(b => b.onclick = () => openCinema(cs.rows.find(c => c.cid === b.dataset.c), q));
      $$("[data-fid]", body).forEach(b => b.onclick = () => openFilm(regions[region], b.dataset.fid));
      $$("[data-h]", body).forEach(b => b.onclick = () => { hrs = +b.dataset.h; now_ = undefined; load(); });
      const fv = $("[data-fav]", body); if (fv) fv.onclick = () => { onlyFav = !onlyFav; now_ = undefined; load(); };
      UI.bindRetry(body, load);
    }
    function openCinema(c, flt) {
      let d, e2, day = 0;
      const s2 = UI.push(pageHtml(c.name, "電影", `<button class="iconbtn press" data-star aria-label="常去">${icon(favs().includes(c.name) ? "star" : "starO")}</button>`), {onPop: draw});
      const b2 = $("[data-body]", s2);
      $("[data-star]", s2).onclick = () => {
        const on = favs().includes(c.name);
        setPref("fav_cinemas", on ? favs().filter(x => x !== c.name) : [...favs(), c.name]);
        $("[data-star]", s2).innerHTML = icon(on ? "starO" : "star"); UI.toast(on ? "已取消常去" : "已設為常去戲院（排最前面）");
      };
      async function ld(refresh) {
        try { d = await api("mv_sched", {cid: c.cid, area: c.area, name: c.name, refresh: refresh ? 1 : ""}); e2 = null; } catch (e) { e2 = e; }
        dr();
      }
      function dr() {
        let h = "";
        if (e2) h = UI.errHtml(e2, ld);
        else if (!d) h = skel(3);
        else if (!d.days.length) h = `<div class="note">這間戲院目前沒有場次資料（可能整修或網站還沒更新）。</div>`;
        else {
          const dd = d.days[day], f = (flt || "").toLowerCase();
          const shows = dd.shows.filter(x => !f || x.title.toLowerCase().includes(f) || c.name.toLowerCase().includes(f));
          h += `<div class="chips scrollx" style="margin-bottom:10px">${d.days.map((x, i) => `<button class="chip press" aria-pressed="${i === day}" data-d="${i}">${esc(x.short)}</button>`).join("")}</div>`;
          h += `<div class="label"><span>${shows.length} 部・依下一場排</span><span>網站更新 ${esc(d.updated || "—")}</span></div>`;
          h += shows.length ? shows.map(x => filmCard(x)).join("") : `<div class="note">這天沒有符合「${esc(flt)}」的電影。</div>`;
        }
        const cc = d ? d.cinema : c;
        h += `<div class="row" style="margin-top:12px;flex-wrap:wrap">${cc.ticket ? `<a class="btn press" href="${esc(cc.ticket)}" target="_blank" rel="noopener">線上訂票</a>` : ""}
          ${cc.site ? `<a class="btn ghost press" href="${esc(cc.site)}" target="_blank" rel="noopener">官方網站</a>` : ""}
          <a class="btn ghost press" href="${esc(cc.url)}" target="_blank" rel="noopener">開眼頁面</a></div>`;
        b2.innerHTML = h;
        $$("[data-d]", b2).forEach(b => b.onclick = () => { day = +b.dataset.d; dr(); });
        UI.bindRetry(b2, ld);
      }
      UI.ptr($(".scroll", s2), () => ld(true));
      dr(); ld();
    }
    function openFilm(code, fid) {
      let d, e2, day = 0;
      const s2 = UI.push(pageHtml("電影", "電影"));
      const b2 = $("[data-body]", s2);
      async function ld() { try { d = await api("mv_film", {region: code, fid}, undefined, 60000); e2 = null; } catch (e) { e2 = e; } dr(); }
      function dr() {
        if (e2) { b2.innerHTML = UI.errHtml(e2, ld); UI.bindRetry(b2, ld); return; }
        if (!d) { b2.innerHTML = skel(3); return; }
        $(".ttl", s2).textContent = d.film.title;
        const dd = d.days[day];
        let h = filmCard({...d.film, sessions: null}, `<a class="textbtn" style="padding:0" href="${esc(d.film.url)}" target="_blank" rel="noopener">電影介紹 →</a>`);
        h += `<div class="chips scrollx" style="margin:10px 0">${d.days.map((x, i) => `<button class="chip press" aria-pressed="${i === day}" data-d="${i}">${esc(x.short)}</button>`).join("")}</div>`;
        h += `<div class="label"><span>${dd ? dd.rows.length : 0} 間戲院・最快能看的排前面</span></div>`;
        h += dd ? dd.rows.map(r => `<div class="card cinrow${r.done ? " done" : ""}"><b>${favs().includes(r.cinema.name) ? "⭐ " : ""}${esc(r.cinema.name)}</b>${r.cinema.ticket ? ` <a class="pill led" href="${esc(r.cinema.ticket)}" target="_blank" rel="noopener">訂票</a>` : ""}${sessHtml(r.sessions)}</div>`).join("") : "";
        b2.innerHTML = h;
        $$("[data-d]", b2).forEach(b => b.onclick = () => { day = +b.dataset.d; dr(); });
      }
      dr(); ld();
    }
    UI.ptr($(".scroll", s), () => { cs = films = now_ = undefined; return load(true); });
    ready(body).then(() => { region = pref("movie_region") && regions[pref("movie_region")] ? pref("movie_region") : region; load(); });
  }

  // ════════════════════════════════════════════════════════════════════
  //  幸運轉盤：選轉盤、轉、抽中後移除（不重複抽）、抽籤紀錄；選項用抽屜編輯（可設權重）
  // ════════════════════════════════════════════════════════════════════
  const wheels = () => { const w = pref("wheels", null); return w && typeof w === "object" && Object.keys(w).length ? w : (M().wheel_presets || {"🍱 晚餐吃什麼": [["拉麵", 1], ["滷肉飯", 1]]}); };
  function openWheel(from) {
    let name, hist = [], rm = store.get("wheel.rm", false), wh, cur;
    const s = UI.push(pageHtml("幸運轉盤", from, `<button class="iconbtn press" data-edit aria-label="編輯選項">${icon("edit")}</button>`));
    const body = $("[data-body]", s);
    $("[data-edit]", s).onclick = () => editSheet(name);
    const histHtml = () => (hist.length ? `<ol class="hist">${hist.map((x, i) => `<li value="${hist.length - i}">${esc(x)}</li>`).join("")}</ol>` : `<div class="small muted">還沒抽過。點轉盤也可以轉。</div>`);
    function draw() {
      const W = wheels(); if (!W[name]) name = store.get("wheel.pick", "") in W ? store.get("wheel.pick") : Object.keys(W)[0];
      cur = W[name].map(x => (Array.isArray(x) ? [x[0], x[1]] : [x, 1]));
      body.innerHTML = `<div class="chips scrollx">${Object.keys(W).map(k => `<button class="chip press" aria-pressed="${k === name}" data-w="${esc(k)}">${esc(k)}</button>`).join("")}<button class="chip press" data-new>＋ 新轉盤</button></div>
        <div class="card center" style="margin-top:12px"><div class="foodres" data-res>準備好了嗎？</div><div data-wheel></div>
        <button class="btn block press" data-spin>🎰 開始旋轉</button>
        <div class="row" style="margin-top:10px;justify-content:space-between"><label class="small"><input type="checkbox" data-rm ${rm ? "checked" : ""}> 抽中後拿掉（不重複抽）</label>
        <label class="small"><input type="checkbox" data-snd ${store.get("wheel.snd", true) !== false ? "checked" : ""}> 🔊 音效</label></div></div>
        <div class="label"><span>抽籤紀錄</span>${hist.length ? `<button data-reset>重設轉盤與紀錄</button>` : ""}</div>
        <div class="card" data-hist>${histHtml()}</div>
        <div class="cap">右上鉛筆可以改選項、設權重（例如「拉麵*3」機率是別人的 3 倍）。</div>`;
      wh = wheelWidget($("[data-wheel]", body), cur, (i, t) => {
        if (i === null) { $("[data-res]", body).textContent = "至少需要 2 個選項"; return; }
        const r = $("[data-res]", body); r.textContent = "🎉 " + t; r.classList.add("on");
        hist.unshift(t); $("[data-hist]", body).innerHTML = histHtml();
        if (rm) setTimeout(() => wh.remove(i), 700);
      });
      $$("[data-w]", body).forEach(b => b.onclick = () => { name = b.dataset.w; store.set("wheel.pick", name); hist = []; draw(); });
      $("[data-new]", body).onclick = () => textSheet("新轉盤的名稱", {placeholder: "例如：週末去哪玩"}, v => { v = v.trim().slice(0, 20); if (!v) return; editSheet(v, true); });
      $("[data-spin]", body).onclick = () => { if (!wh.spinning) { $("[data-res]", body).textContent = "🎲 命運旋轉中…"; wh.spin(); } };
      $("[data-rm]", body).onchange = e => { rm = e.target.checked; store.set("wheel.rm", rm); };
      $("[data-snd]", body).onchange = e => store.set("wheel.snd", e.target.checked);
      const rs = $("[data-reset]", body); if (rs) rs.onclick = () => { hist = []; draw(); };
    }
    // 選項編輯：每個選項一列（名稱＋權重 −/＋＋刪除），下面加一個；可以刪掉整個轉盤
    function editSheet(nm, isNew) {
      let items = isNew ? [] : (wheels()[nm] || []).map(x => (Array.isArray(x) ? [String(x[0]), +x[1] || 1] : [String(x), 1]));
      const sh = UI.sheet(isNew ? `新轉盤：${nm}` : `編輯：${nm}`, `<div data-items></div>
        <form class="field" data-f style="margin-top:10px"><input placeholder="加一個選項" maxlength="30" enterkeyhint="done" aria-label="選項"><button class="textbtn" type="submit">加入</button></form>
        <button class="btn block press" data-save style="margin-top:12px">儲存</button>
        ${!isNew && Object.keys(wheels()).length > 1 ? `<button class="btn danger block press" data-del style="margin-top:10px">${icon("trash")}刪除這個轉盤</button>` : ""}`);
      const box = $("[data-items]", sh), inp = $("input", sh);
      const dr = () => {
        box.innerHTML = items.length ? `<div class="cardlist">${items.map(([t, w], i) => `<div class="wrow"><span class="w">${esc(t)}</span>
          <button class="press" data-dn="${i}" aria-label="機率小一點">−</button><b class="num">×${+w.toFixed(1)}</b><button class="press" data-up="${i}" aria-label="機率大一點">＋</button>
          <button class="press del" data-x="${i}" aria-label="刪除">${icon("x")}</button></div>`).join("")}</div>` : `<div class="small muted">還沒有選項，下面打字加入。</div>`;
        $$("[data-dn]", box).forEach(b => b.onclick = () => { const i = +b.dataset.dn; items[i][1] = Math.max(0.1, items[i][1] >= 2 ? items[i][1] - 1 : +(items[i][1] / 2).toFixed(2)); dr(); });
        $$("[data-up]", box).forEach(b => b.onclick = () => { const i = +b.dataset.up; items[i][1] = Math.min(100, items[i][1] < 1 ? items[i][1] * 2 : items[i][1] + 1); dr(); });
        $$("[data-x]", box).forEach(b => b.onclick = () => { items.splice(+b.dataset.x, 1); dr(); });
      };
      $("[data-f]", sh).onsubmit = e => {
        e.preventDefault();
        inp.value.split(/[\n,，、]/).map(x => x.trim()).filter(Boolean).forEach(x => {   // 可一次貼很多個；「拉麵*3」＝權重 3
          const m = /^(.*?)\s*[*×xX]\s*(\d+(?:\.\d+)?)$/.exec(x);
          items.push(m && m[1].trim() ? [m[1].trim().slice(0, 30), Math.min(100, Math.max(0.1, +m[2]))] : [x.slice(0, 30), 1]);
        });
        items = items.slice(0, 60); inp.value = ""; dr();
      };
      $("[data-save]", sh).onclick = () => {
        if (items.length < 2) { UI.toast("至少要 2 個選項"); return; }
        const W = {...wheels()}; W[nm] = items; setPref("wheels", W);
        name = nm; store.set("wheel.pick", nm); hist = []; UI.closeSheet(); UI.toast(`已儲存「${nm}」（${items.length} 個選項）`); draw();
      };
      twoTap($("[data-del]", sh), () => { const W = {...wheels()}; delete W[nm]; setPref("wheels", W); name = null; UI.closeSheet(); UI.toast("已刪除"); draw(); });
      dr();
    }
    ready(body).then(draw);
  }

  // ════════════════════════════════════════════════════════════════════
  //  賓果：統計與選號、回測、機率與期望值
  // ════════════════════════════════════════════════════════════════════
  const STRAT = [["hot", "🔥 追熱門"], ["cold", "❄️ 抄冷門"], ["mix", "⚖️ 冷熱平衡"], ["omit", "⏳ 遺漏最久"], ["random", "🎲 隨機"], ["manual", "✋ 自己選"]];
  function openBingo(from) {
    let tab = "stat", P = 50, stars = 3, mode = "hot", d, err, picks = store.get("bingo.picks", []), bt, N = 20, oS = 9, oM = 1, od;
    const s = UI.push(pageHtml("賓果", from));
    const body = $("[data-body]", s);
    async function load() {
      err = null;
      try {
        if (tab === "stat") { d = await api("bingo", {P, stars, mode}); if (mode !== "manual") { picks = d.picks; store.set("bingo.picks", picks); } }
        else if (tab === "bt") bt = picks.length ? await api("bingo_bt", {picks: picks.join(","), N}) : null;
        else od = await api("bingo_odds", {s: oS, m: oM});
      } catch (e) { err = e; }
      draw();
    }
    function draw() {
      let h = `<div class="seg" style="margin-bottom:12px">${[["stat", "統計選號"], ["bt", "回測"], ["odds", "機率"]].map(([k, t]) => `<button aria-pressed="${tab === k}" data-tab="${k}">${t}</button>`).join("")}</div>`;
      if (err) h += UI.errHtml(err, load);
      if (tab === "stat") {
        h += `<div class="grouph">星數（選幾個號碼）</div><div class="chips scrollx">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(k => `<button class="chip press" aria-pressed="${k === stars}" data-s="${k}">${k} 星</button>`).join("")}</div>
          <div class="grouph">統計最近幾期</div><div class="chips scrollx">${[10, 20, 50, 100, 150].map(k => `<button class="chip press" aria-pressed="${k === P}" data-p="${k}">${k} 期</button>`).join("")}</div>
          <div class="grouph">選號方式</div><div class="chips">${STRAT.map(([k, t]) => `<button class="chip press" aria-pressed="${k === mode}" data-mode="${k}">${t}</button>`).join("")}</div>`;
        if (!d) h += `<div style="margin-top:12px">${skel(2)}</div>`;
        else {
          h += `<div class="card" style="margin-top:12px"><div class="sub">你的號碼${mode === "manual" ? `（點下面的號碼盤，最多 ${stars} 個）` : ""}</div><div style="margin:8px 0">${picks.length ? balls(picks) : `<span class="muted">還沒選號</span>`}</div>
            ${picks.length ? `<button class="textbtn" style="padding:0" data-copy>複製號碼</button>` : ""}</div>`;
          if (mode === "manual") h += `<div class="numpad80">${Array.from({length: 80}, (_, i) => i + 1).map(n => `<button class="press" aria-pressed="${picks.includes(n)}" data-n="${n}">${pad2(n)}</button>`).join("")}</div>`;
          const mx = Math.max(...d.freq, 1);
          h += `<div class="label"><span>最近 ${d.P} 期各號碼開出次數</span><span>共 ${d.n} 期資料</span></div>
            <div class="card"><div class="freq">${d.freq.map((v, i) => `<i title="${pad2(i + 1)}：${v} 次" style="height:${v / mx * 100}%"></i>`).join("")}</div><div class="freqax"><span>01</span><span>20</span><span>40</span><span>60</span><span>80</span></div></div>
            <div class="label"><span>🔥 熱門前 10</span></div><div class="card">${balls(d.hot)}</div>
            <div class="label"><span>❄️ 冷門前 10</span></div><div class="card">${balls(d.cold)}</div>
            <div class="label"><span>⏳ 遺漏最久前 10</span></div><div class="card">${balls(d.omit)}</div>
            <div class="label"><span>最近 5 期開獎</span></div><div class="card">${d.latest.map(x => `<div class="drow"><span class="small muted">${x.id}</span>${balls(x.nums, null, picks)}</div>`).join("")}</div>`;
          if (d.uni) h += `<div class="cap" style="text-align:left">🔬 隨機性檢定（最近 ${d.n} 期）：χ²=${d.uni[0].toFixed(1)}，p≈${d.uni[1].toFixed(2)} —— ${d.uni[1] >= .05 ? "看不出任何號碼比較容易開出，熱門／冷門只是隨機波動。" : "p 值偏低，但同時檢驗 80 個號碼偶爾會這樣，對預測下一期沒有幫助。"}</div>`;
        }
      } else if (tab === "bt") {
        h += `<div class="card"><div class="sub">用這組號碼回測</div><div style="margin:8px 0">${picks.length ? balls(picks) : `<span class="muted">先到「統計選號」選好號碼</span>`}</div></div>
          <div class="chips scrollx" style="margin:10px 0">${[10, 20, 50, 100].map(k => `<button class="chip press" aria-pressed="${k === N}" data-bn="${k}">最近 ${k} 期</button>`).join("")}</div>`;
        if (bt) {
          h += `<div class="kv"><div><span>平均命中</span><b>${bt.avg.toFixed(2)}</b></div><div><span>亂選的理論平均</span><b>${bt.expect.toFixed(2)}</b></div><div><span>命中過半</span><b>${bt.win_rate.toFixed(0)}%</b></div></div>
            <div class="cap" style="text-align:left">平均命中和「亂選的理論平均」差不多，就代表這樣選號沒有比亂選好。</div>
            <div class="card" style="margin-top:10px">${bt.rows.map(r => `<div class="drow"><span class="small muted">${r.id}</span><span class="hitbar"><i style="width:${r.hit.length / picks.length * 100}%"></i></span><b class="num">${r.hit.length}</b>${r.win ? " 🎉" : ""}<span class="small muted">${r.hit.map(pad2).join(" ")}</span></div>`).join("")}</div>`;
        }
      } else {
        h += `<div class="grouph">星數</div><div class="chips scrollx">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(k => `<button class="chip press" aria-pressed="${k === oS}" data-os="${k}">${k} 星</button>`).join("")}</div>
          <div class="grouph">加倍</div><div class="chips scrollx">${(M().bingo_mults || [1, 2, 3, 4, 5, 10, 20, 50]).map(k => `<button class="chip press" aria-pressed="${k === oM}" data-om="${k}">${k === 1 ? "不加倍" : k + " 倍"}</button>`).join("")}</div>`;
        if (od) {
          h += `<div class="kv" style="margin-top:12px"><div><span>總中獎率</span><b>1/${(1 / od.win).toFixed(2)}</b></div><div><span>每期成本</span><b>${od.cost}</b></div><div><span>長期回收率</span><b>${(od.rtp * 100).toFixed(1)}%</b></div></div>
            <div class="label"><span>對中幾個</span><span>機率・獎金</span></div><div class="card">${od.rows.map(r => `<div class="kvrow"><span>中 ${r.hits} 個</span><span class="small muted">${esc(fmtProb(r.p))}</span><b class="num">${r.prize ? fmt(r.prize) : "—"}</b></div>`).join("")}</div>
            <div class="label"><span>各星數比較（不加倍）</span></div><div class="card">${od.cmp.map(r => `<div class="kvrow"><span>${r.s} 星</span><span class="small muted">中獎 1/${(1 / r.win).toFixed(2)}</span><b class="num">${(r.rtp * 100).toFixed(1)}%</b></div>`).join("")}</div>`;
        }
      }
      h += `<div class="note">每期開獎互相獨立，熱門、冷門、遺漏都沒辦法預測下一期，請理性遊玩。</div>`;
      body.innerHTML = h;
      $$("[data-tab]", body).forEach(b => b.onclick = () => { tab = b.dataset.tab; draw(); load(); });
      $$("[data-s]", body).forEach(b => b.onclick = () => { stars = +b.dataset.s; if (mode === "manual") picks = picks.slice(0, stars); load(); });
      $$("[data-p]", body).forEach(b => b.onclick = () => { P = +b.dataset.p; load(); });
      $$("[data-mode]", body).forEach(b => b.onclick = () => { mode = b.dataset.mode; if (mode === "manual") picks = []; load(); });
      $$("[data-n]", body).forEach(b => b.onclick = () => {
        const n = +b.dataset.n;
        if (picks.includes(n)) picks = picks.filter(x => x !== n); else if (picks.length < stars) picks = [...picks, n].sort((a, c) => a - c); else { UI.toast(`最多 ${stars} 個`); return; }
        store.set("bingo.picks", picks); draw();
      });
      $$("[data-bn]", body).forEach(b => b.onclick = () => { N = +b.dataset.bn; load(); });
      $$("[data-os]", body).forEach(b => b.onclick = () => { oS = +b.dataset.os; load(); });
      $$("[data-om]", body).forEach(b => b.onclick = () => { oM = +b.dataset.om; load(); });
      const cp = $("[data-copy]", body); if (cp) cp.onclick = async () => UI.toast(await L.copyText(`賓果 ${picks.length} 星：${picks.map(pad2).join(" ")}`) ? "已複製" : "沒辦法自動複製");
      UI.bindRetry(body, load);
    }
    UI.ptr($(".scroll", s), load);
    draw(); load();
  }

  // ════════════════════════════════════════════════════════════════════
  //  樂透：最新開獎、對獎（數字方塊）、建議號碼、產生號碼、機率與複式
  // ════════════════════════════════════════════════════════════════════
  const KINDS = ["大樂透", "威力彩", "今彩539"];
  function openLotto(from) {
    let tab = "latest", kind = store.get("lotto.kind", "大樂透"), d, err, mine = store.get(`lotto.mine.${kind}`, []), second = 0, chk, sug, gen, gn = 5, gm = "anti", hot = false, ok_, kk;
    const s = UI.push(pageHtml("樂透", from));
    const body = $("[data-body]", s);
    const rule = () => (M().lotto_rules || {})[kind] || {max_n: 49, pick: 6};
    async function load() {
      err = null;
      try {
        if (tab === "latest") d = await api("lotto_latest", {kind});
        else if (tab === "check") { if (!d || d.kind !== kind) d = await api("lotto_latest", {kind}); chk = mine.length === rule().pick && (kind !== "威力彩" || second) ? await api("lotto_check", {kind, nums: mine.join(","), second}) : null; }
        else if (tab === "sug") sug = sug || await api("lotto_sug");
        else if (tab === "odds") ok_ = await api("lotto_odds", {kind, k: kk || rule().pick + 2});
      } catch (e) { err = e; }
      draw();
    }
    function kindSeg() { return `<div class="seg sm" style="margin-bottom:10px">${KINDS.map(k => `<button aria-pressed="${k === kind}" data-k="${k}">${k}</button>`).join("")}</div>`; }
    function draw() {
      let h = `<div class="chips scrollx" style="margin-bottom:12px">${[["latest", "最新開獎"], ["check", "對獎"], ["sug", "建議號碼"], ["gen", "產生號碼"], ["odds", "機率・複式"]].map(([k, t]) => `<button class="chip press" aria-pressed="${tab === k}" data-tab="${k}">${t}</button>`).join("")}</div>`;
      if (err) h += UI.errHtml(err, load);
      if (tab === "latest") {
        h += kindSeg();
        if (!d || d.kind !== kind) h += skel(3);
        else h += `<div class="card">${d.rows.map((r, i) => `<div class="drow${i ? "" : " first"}"><span class="small muted">${esc(r.date)}</span>${balls(r.nums, r.sp)}</div>`).join("")}</div>
          <div class="cap">${kind === "大樂透" ? "＋後面是特別號" : kind === "威力彩" ? "＋後面是第二區" : "今彩539 沒有特別號"}・資料來源：pilio 整理的台灣彩券開獎</div>`;
      } else if (tab === "check") {
        const R = rule();
        h += kindSeg() + `<div class="card"><div class="sub">我的號碼（選 ${R.pick} 個${kind === "威力彩" ? "＋第二區 1 個" : ""}）</div><div style="margin:8px 0">${mine.length ? balls(mine, kind === "威力彩" ? second : null) : `<span class="muted">點下面的號碼</span>`}</div>
          ${mine.length ? `<button class="textbtn" style="padding:0" data-clear>清除重選</button>` : ""}</div>
          <div class="numpad80 n${R.max_n}">${Array.from({length: R.max_n}, (_, i) => i + 1).map(n => `<button class="press" aria-pressed="${mine.includes(n)}" data-n="${n}">${pad2(n)}</button>`).join("")}</div>
          ${kind === "威力彩" ? `<div class="grouph">第二區</div><div class="numpad80">${[1, 2, 3, 4, 5, 6, 7, 8].map(n => `<button class="press z" aria-pressed="${n === second}" data-z="${n}">${pad2(n)}</button>`).join("")}</div>` : ""}`;
        if (chk) {
          const wins = chk.rows.filter(r => r.prize);
          h += `<div class="label"><span>對最近 ${chk.rows.length} 期</span><span>${wins.length ? `中 ${wins.length} 期 🎉` : "都沒中"}</span></div><div class="card">${chk.rows.map(r => `<div class="drow"><span class="small muted">${esc(r.date)}</span>${balls(r.nums, r.sp, r.hit, r.sp_hit)}
            <b class="${r.prize ? "upc" : "muted"}">${r.prize ? `${esc(r.prize)}${r.amount === "浮動" ? "（浮動獎金）" : `　${fmt(r.amount)} 元`}` : `中 ${r.hit.length}`}</b></div>`).join("")}</div>
            <div class="cap">紅框是對中的號碼。實際獎金以台灣彩券公告為準。</div>`;
        } else if (mine.length === R.pick && kind === "威力彩" && !second) h += `<div class="note">再選第二區 1 個號碼。</div>`;
      } else if (tab === "sug") {
        if (!sug) h += skel(3);
        else h += `<div class="grid2">${sug.rows.map(r => `<div class="card"><b>${r.game === "賓果" ? `🎰 賓果 ${r.stars} 星` : "🎱 " + r.game}</b> <span class="small muted">${r.price} 元</span>
            <div style="margin:8px 0">${balls(r.nums, r.second)}</div>
            <div class="kvrow"><span>中獎</span><b>${pct(r.p_any)}</b></div><div class="kvrow"><span>${r.game === "賓果" ? "全中" : "頭獎"}</span><b>${esc(fmtProb(r.p_top).split("（")[0])}</b></div>
            <div class="kvrow"><span>平均拿回</span><b>${Math.round(r.ev)} / ${r.price}</b></div>
            ${r.game === "賓果" ? `<div class="small muted">想常中：改選 ${sug.freq_stars} 星，中獎 ${pct(sug.freq_win, 0)}</div>` : ""}</div>`).join("")}</div>
          <button class="btn ghost block press" style="margin-top:10px" data-resug>🔄 換一組號碼</button>
          <div class="cap" style="text-align:left">「中獎」＝買 1 注中任何一個獎的機率；「平均拿回」＝長期平均每注拿回多少錢。每一組號碼被開出的機率都一樣；大樂透、威力彩用「避開大眾選號」，中頭獎時比較不用跟別人分。</div>`;
      } else if (tab === "gen") {
        h += kindSeg() + `<div class="grouph">注數</div><div class="chips scrollx">${[1, 2, 3, 5, 10].map(k => `<button class="chip press" aria-pressed="${k === gn}" data-gn="${k}">${k} 注</button>`).join("")}</div>
          <div class="grouph">選號方式</div><div class="chips">${Object.entries(M().lotto_modes || {anti: "避開大眾選號"}).map(([k, t]) => `<button class="chip press" aria-pressed="${k === gm}" data-gm="${k}">${esc(t)}</button>`).join("")}
          ${kind === "威力彩" ? `<button class="chip press" aria-pressed="${hot}" data-hot>第二區參考近期熱門</button>` : ""}</div>
          <div class="cap" style="text-align:left">${{anti: "不會提高中獎機率，只避開生日號、連號、等差直線，中浮動獎金時比較不會跟人分。", random: "每組號碼被開出的機率完全相同。", structure: "和值、AC 值、奇偶都是民間說法，統計上沒有優勢。"}[gm] || ""}</div>
          <button class="btn block press" style="margin-top:10px" data-gen>🎲 產生號碼</button>`;
        if (gen && gen.kind === kind) h += `<div class="card" style="margin-top:12px">${gen.rows.map((t, i) => `<div class="drow"><span class="small muted">第 ${i + 1} 注</span>${balls(t.nums, t.second)}<span class="small muted">和 ${t.sum}・AC ${t.ac}・奇偶 ${t.odd}:${t.nums.length - t.odd}</span></div>`).join("")}
          <div class="row" style="margin-top:8px;justify-content:space-between"><b>共 ${gen.rows.length} 注・${fmt(gen.rows.length * gen.price)} 元</b><button class="textbtn" data-gcopy>複製</button></div></div>`;
      } else {
        h += kindSeg();
        if (ok_ && ok_.kind === kind) {
          const R = rule();
          h += `<div class="kv"><div><span>單注</span><b>${ok_.price}</b></div><div><span>頭獎</span><b>1/${fmt(1 / ok_.rows[0].p)}</b></div><div><span>任一獎</span><b>1/${(1 / ok_.any).toFixed(1)}</b></div></div>
            <div class="card" style="margin-top:10px">${ok_.rows.map(r => `<div class="kvrow"><span>${esc(r.name)} <small class="muted">${esc(r.cond)}</small></span><span class="small muted">${esc(fmtProb(r.p))}</span><b class="num">${ok_.fixed[r.name] ? fmt(ok_.fixed[r.name]) : "浮動"}</b></div>`).join("")}</div>
            <div class="label"><span>複式／包牌試算：選幾個號碼</span></div><div class="chips scrollx">${Array.from({length: 9}, (_, i) => R.pick + i).map(k => `<button class="chip press" aria-pressed="${k === ok_.k}" data-kk="${k}">${k} 個</button>`).join("")}</div>
            <div class="kv" style="margin-top:10px"><div><span>共幾注</span><b>${fmt(ok_.wheel.combos)}</b></div><div><span>花費</span><b>${fmt(ok_.wheel.cost)}</b></div><div><span>頭獎機率</span><b>1/${fmt(1 / ok_.wheel.p)}</b></div></div>
            <div class="cap" style="text-align:left">複式只是一次買很多注：花費多幾倍、機率就多幾倍，每一塊錢的中獎機率完全沒有變好。</div>`;
        } else h += skel(2);
      }
      h += `<div class="note">每期開獎都是獨立隨機事件，沒有任何選號方法能提高中獎機率，請理性購買。</div>`;
      body.innerHTML = h;
      $$("[data-tab]", body).forEach(b => b.onclick = () => { tab = b.dataset.tab; draw(); load(); });
      $$("[data-k]", body).forEach(b => b.onclick = () => { kind = b.dataset.k; store.set("lotto.kind", kind); mine = store.get(`lotto.mine.${kind}`, []); second = 0; chk = null; kk = 0; draw(); load(); });
      $$("[data-n]", body).forEach(b => b.onclick = () => {
        const n = +b.dataset.n, R = rule();
        if (mine.includes(n)) mine = mine.filter(x => x !== n); else if (mine.length < R.pick) mine = [...mine, n].sort((a, c) => a - c); else { UI.toast(`最多 ${R.pick} 個，先點掉一個`); return; }
        store.set(`lotto.mine.${kind}`, mine); chk = null;
        if (mine.length === R.pick) load(); else draw();
      });
      $$("[data-z]", body).forEach(b => b.onclick = () => { second = +b.dataset.z; chk = null; load(); });
      const cl = $("[data-clear]", body); if (cl) cl.onclick = () => { mine = []; second = 0; chk = null; store.set(`lotto.mine.${kind}`, mine); draw(); };
      const rs = $("[data-resug]", body); if (rs) rs.onclick = () => { sug = null; load(); };
      $$("[data-gn]", body).forEach(b => b.onclick = () => { gn = +b.dataset.gn; draw(); });
      $$("[data-gm]", body).forEach(b => b.onclick = () => { gm = b.dataset.gm; draw(); });
      const ht = $("[data-hot]", body); if (ht) ht.onclick = () => { hot = !hot; draw(); };
      const g = $("[data-gen]", body); if (g) g.onclick = async () => { g.disabled = true; try { gen = await api("lotto_gen", {kind, n: gn, mode: gm, hot: hot ? 1 : ""}); } catch (e) { err = e; } draw(); };
      const gc = $("[data-gcopy]", body); if (gc) gc.onclick = async () => UI.toast(await L.copyText([`【${kind}】`, ...gen.rows.map((t, i) => `第${i + 1}注: ${t.nums.map(pad2).join(" ")}${t.second ? " + " + pad2(t.second) : ""}`)].join("\n")) ? "已複製" : "沒辦法自動複製");
      $$("[data-kk]", body).forEach(b => b.onclick = () => { kk = +b.dataset.kk; load(); });
      UI.bindRetry(body, load);
    }
    UI.ptr($(".scroll", s), () => { sug = null; return load(); });
    draw(); load();
  }

  // ════════════════════════════════════════════════════════════════════
  //  AI 下注顧問（照舊版功能：預算、目標、玩法、賓果加倍 → 方案、號碼、勝算、比較、理由）
  // ════════════════════════════════════════════════════════════════════
  function openAdvisor(from) {
    const st = Object.assign({bud: 500, goal: "ev", game: "AI", mult: "AI"}, store.get("adv.v1", {}));
    let d, err;
    const s = UI.push(pageHtml("AI 下注顧問", from));
    const body = $("[data-body]", s);
    async function load() { d = undefined; draw(); try { d = await api("advisor", st); err = null; } catch (e) { d = null; err = e; } draw(); }
    const chipRow = (key, opts) => `<div class="chips scrollx">${opts.map(([v, t]) => `<button class="chip press" aria-pressed="${String(st[key]) === String(v)}" data-${key}="${v}">${esc(t)}</button>`).join("")}</div>`;
    function draw() {
      let h = `<div class="grouph">預算</div>${chipRow("bud", [100, 200, 300, 500, 1000, 2000, 5000, 10000].map(v => [v, fmt(v) + " 元"]))}
        <div class="grouph">目標</div>${chipRow("goal", Object.entries(M().goal_labels || {ev: "回收最多、虧最少"}))}
        <div class="grouph">玩法</div>${chipRow("game", [["AI", "AI 幫我選"], ["賓果", "賓果"], ["今彩539", "今彩539"], ["大樂透", "大樂透"], ["威力彩", "威力彩"]])}
        <div class="grouph">賓果加倍</div>${chipRow("mult", [["AI", "AI 決定"], ...(M().bingo_mults || [1, 2, 5, 10]).map(m => [m, m === 1 ? "不加倍" : m + " 倍"])])}`;
      if (d === undefined) h += `<div style="margin-top:12px">${skel(3)}</div>`;
      else if (!d) h += UI.errHtml(err, load);
      else if (d.err) h += `<div class="note">${esc(d.err)}</div>`;
      else {
        const b = d.b, bingo = b.game === "賓果", u = bingo ? "期" : "注";
        h += `<div class="note bad" style="margin-top:12px"><b>先說結論：所有彩券長期都是虧錢。</b>這份方案花 ${fmt(b.cost)} 元，平均只拿回約 ${fmt(b.ev_total)} 元（回收率 ${pct(b.rtp)}），平均虧 ${fmt(b.loss)} 元。</div>
          <div class="card advcard"><div class="sub">🤖 我的建議</div><div class="big">${esc(b.name)}</div>
          <div class="small muted">目標：${esc(d.goal_label)}・預算 ${fmt(d.bud)} 元 → ${b.n} ${u} × ${fmt(b.price)} 元 = ${fmt(b.cost)} 元${d.bud > b.cost ? `（剩 ${fmt(d.bud - b.cost)} 元不用買）` : ""}</div>
          <div style="margin:10px 0">${bingo ? `<div class="small">投注單選「${b.stars} 星」，${b.mult > 1 ? `倍數選「${b.mult} 倍」` : "不加倍"}；固定這組號碼連續買 ${b.n} 期。不選超級獎號和猜大小。</div>${balls(d.tickets[0].nums)}
            ${b.n > d.max_periods ? `<div class="small" style="margin-top:6px">⚠️ 每張投注單最多連買 ${d.max_periods} 期，${b.n} 期要分 ${b.slips} 張。</div>` : ""}`
            : `<div class="small">到投注站（或網路）選「${esc(b.game)}」，照下面號碼劃記，每注 ${b.price} 元。</div>${d.tickets.map((t, i) => `<div class="drow"><span class="small muted">第 ${i + 1} 注</span>${balls(t.nums, t.second)}</div>`).join("")}${d.more ? `<div class="small muted">還有 ${d.more} 注，按「複製方案」可以全部複製</div>` : ""}`}</div>
          <button class="btn ghost block press" data-copy>複製方案</button></div>
          <div class="label"><span>這份方案的勝算</span></div>
          <div class="kv"><div><span>單${u}中獎</span><b>${esc(fmtProb(b.p_any1).split("（")[0])}</b></div><div><span>至少中一次</span><b>${pct(b.p_any)}</b></div><div><span>整份淨賺</span><b>${pct(b.p_gain, 2)}</b></div>
            <div><span>回本以上</span><b>${pct(b.p_even, 2)}</b></div><div><span>平均拿回</span><b>${fmt(b.ev_total)}</b></div><div><span>${bingo ? "全中" : "中頭獎"}</span><b style="font-size:16px">${esc(fmtProb(b.p_top).split("（")[0])}</b></div></div>
          ${["大樂透", "威力彩"].includes(b.game) ? `<div class="cap" style="text-align:left">頭～肆獎是浮動獎金：平均拿回用官方總獎金率估算，淨賺機率假設中浮動獎就賺錢，是估計值。</div>` : ""}
          <div class="label"><span>各獎項機率</span><span>買 ${b.n} ${u}至少中一次</span></div>
          <div class="card">${d.tiers.map(t => `<div class="kvrow"><span>${esc(t.name)}</span><span class="small muted">${esc(fmtProb(t.p).split("（")[0])}・${esc(t.prize)}</span><b class="num">${pct(t.any, t.any < .01 ? 2 : 1)}</b></div>`).join("")}</div>`;
        if (b.mult_rows && b.mult_rows.length > 1) h += `<div class="label"><span>加倍比較（${b.stars} 星，同樣 ${fmt(d.bud)} 元）</span><span>淨賺機率</span></div>
          <div class="card">${b.mult_rows.map(x => `<div class="kvrow${x.mult === b.mult ? " me" : ""}"><span>${x.mult === b.mult ? "★ " : ""}${x.mult === 1 ? "不加倍" : x.mult + " 倍"}</span><span class="small muted">${x.n} 期×${fmt(x.price)}・至少中 ${pct(x.p_any)}</span><b class="num">${pct(x.p_gain, 2)}</b></div>`).join("")}
          <div class="small muted" style="margin-top:6px">加倍不會改變平均拿回，只改變結果有多集中：倍數越高，期數越少、單期輸贏越大。</div></div>`;
        h += `<div class="label"><span>同樣 ${fmt(d.bud)} 元，各玩法比較</span><span>回收率</span></div>
          <div class="card">${d.rows.map(x => `<div class="kvrow${x.name === b.name ? " me" : ""}"><span>${x.name === b.name ? "★ " : ""}${esc(x.name)}</span><span class="small muted">${x.n}${x.game === "賓果" ? "期" : "注"}・至少中 ${pct(x.p_any)}・淨賺 ${pct(x.p_gain || 0, 2)}</span><b class="num">${pct(x.rtp)}</b></div>`).join("")}</div>
          <div class="label"><span>為什麼這樣建議</span></div><div class="card">${d.reasons.map(t => `<p class="reason">• ${esc(t)}</p>`).join("")}</div>
          <details class="card" style="margin-top:10px"><summary><b>🛡️ 自我控管</b></summary><p class="reason">• 預算花完就停，不要「追損」加碼——前面輸了不會讓之後的機率變好。</p><p class="reason">• 加倍會放大單期輸贏，請確認你能接受一次輸掉整個倍數。</p>
            <p class="reason">• 不要用生活費、借來的錢下注。</p><p class="reason">• 沒有任何方案或「AI」能預測開獎；這裡提供的是精確機率和比較合理的下注方式。</p></details>`;
      }
      body.innerHTML = h;
      ["bud", "goal", "game", "mult"].forEach(k => $$(`[data-${k}]`, body).forEach(b => b.onclick = () => {
        st[k] = k === "bud" ? +b.dataset[k] : b.dataset[k]; store.set("adv.v1", st); load();
      }));
      const cp = $("[data-copy]", body); if (cp) cp.onclick = async () => UI.toast(await L.copyText(d.lines) ? "已複製" : "沒辦法自動複製");
      UI.bindRetry(body, load);
    }
    load();
  }

  // ════════════════════════════════════════════════════════════════════
  //  聚餐分帳：詳細分帳（成員方塊、每筆支出用抽屜＋數字鍵盤）、快速平分
  // ════════════════════════════════════════════════════════════════════
  function openSplit(from) {
    let tab = "detail", res = null, err = null;
    let items = store.get("split.items", []), svc = store.get("split.svc", false);
    const q = Object.assign({total: 1200, n: 4, svc: false}, store.get("split.quick", {}));
    const s = UI.push(pageHtml("聚餐分帳", from));
    const body = $("[data-body]", s);
    const members = () => { const m = pref("split_members", null); return Array.isArray(m) && m.length ? m : ["我", "小明", "小華"]; };
    const saveItems = () => store.set("split.items", items);
    async function calc() {
      const ms = members(), its = items.filter(x => ms.includes(x.payer) && +x.amount > 0);
      if (ms.length < 2 || !its.length) { res = null; draw(); return; }
      try { res = await api("split", null, {members: ms, items: its, svc}); err = null; } catch (e) { err = e; res = null; }
      draw();
    }
    function draw() {
      let h = `<div class="seg" style="margin-bottom:12px"><button aria-pressed="${tab === "detail"}" data-tab="detail">🧾 詳細分帳</button><button aria-pressed="${tab === "quick"}" data-tab="quick">⚡ 快速平分</button></div>`;
      if (tab === "quick") {
        const amt = q.total * (q.svc ? 1.1 : 1), each = Math.ceil(amt / q.n);
        h += `<div class="card center"><div class="sub">每人</div><div class="big num" style="color:var(--accent)">NT$ ${fmt(each)}</div>
          <div class="small muted">合計 ${fmt(amt)} 元 ÷ ${q.n} 人（無條件進位，多收 ${fmt(each * q.n - amt)} 元）</div></div>
          <div class="cardlist" style="margin-top:12px"><button class="setrow press" data-qt><span class="w"><b>總金額</b></span><span class="v num">${fmt(q.total)} 元</span></button>
          <button class="setrow press" data-qsvc><span class="w"><b>加一成服務費</b></span><span class="v">${q.svc ? "✅ 有" : "沒有"}</span></button></div>
          <div class="grouph">幾個人</div><div class="tiles">${[2, 3, 4, 5, 6, 7, 8, 9, 10, 12].map(k => `<button class="tile press" data-qn="${k}" aria-pressed="${k === q.n}">${k} 人</button>`).join("")}</div>`;
      } else {
        const ms = members();
        const names = [...new Set([...ms, ...recent("split_names")])].slice(0, 20);
        h += `<div class="grouph">成員（點一下加入／拿掉）</div><div class="chips">${names.map(m => `<button class="chip press" aria-pressed="${ms.includes(m)}" data-m="${esc(m)}">${esc(m)}</button>`).join("")}<button class="chip press" data-addm>＋ 新名字</button></div>`;
        h += `<div class="label"><span>支出 ${items.length} 筆</span><button data-svc>${svc ? "✅ 每筆加 10% 服務費" : "加 10% 服務費"}</button></div>`;
        h += items.length ? `<div class="cardlist">${items.map((x, i) => `<button class="rowi press" data-it="${i}" style="grid-template-columns:auto 1fr auto"><span class="ic c${(ms.indexOf(x.payer) % 8 + 8) % 8 + 1}">${esc(String(x.payer || "?").slice(0, 1))}</span>
            <span class="w"><b>${esc(x.name || "支出")}</b><span>${esc(x.payer)} 付${x.share && x.share.length ? `・${esc(x.share.join("、"))} 分` : "・全部人平分"}${ms.includes(x.payer) ? "" : "・⚠️ 付款人不在成員裡"}</span></span><span class="m num">${fmt(x.amount)}</span></button>`).join("")}</div>`
          : `<div class="empty"><div class="big">🧾</div><b>還沒有支出</b><p>按下面「記一筆」：誰付的、多少錢、哪些人要分。</p></div>`;
        h += `<button class="btn block press" style="margin-top:12px" data-new>${icon("plus")}記一筆</button>`;
        if (err) h += UI.errHtml(err, calc);
        if (ms.length < 2) h += `<div class="note">至少要兩個人。</div>`;
        else if (res) {
          h += `<div class="label"><span>要怎麼轉帳</span><span>總計 NT$ ${fmt(res.total)}</span></div>`;
          h += res.transfers.length ? `<div class="card">${res.transfers.map(([a, b, v]) => `<div class="xfer"><b>${esc(a)}</b><span class="muted">➜</span><b>${esc(b)}</b><span class="amt num">NT$ ${fmt(v)}</span></div>`).join("")}</div>` : `<div class="note">大家剛好付平，不用轉帳 🎉</div>`;
          h += `<div class="label"><span>每個人</span><span>已付・應付</span></div><div class="card">${ms.map(m => { const df = Math.round(res.paid[m] - res.owe[m]); return `<div class="kvrow"><span>${esc(m)}</span><span class="small muted">${fmt(res.paid[m])}・${fmt(res.owe[m])}</span><b class="num ${df > 0 ? "upc" : df < 0 ? "dnc" : ""}">${df > 0 ? "收 " : df < 0 ? "付 " : ""}${fmt(Math.abs(df))}</b></div>`; }).join("")}</div>
            <div class="row" style="margin-top:12px"><button class="btn ghost press" style="flex:1" data-copy>複製結果（貼 LINE）</button><button class="btn danger press" style="flex:1" data-clr>${icon("trash")}清空重來</button></div>`;
        }
      }
      body.innerHTML = h;
      $$("[data-tab]", body).forEach(b => b.onclick = () => { tab = b.dataset.tab; draw(); });
      const qs = () => store.set("split.quick", q);
      const qt = $("[data-qt]", body); if (qt) qt.onclick = () => numSheet("總金額", {value: q.total, unit: "元", presets: [300, 500, 800, 1000, 1200, 1500, 2000, 3000, 5000]}, v => { q.total = v; qs(); draw(); });
      const qv = $("[data-qsvc]", body); if (qv) qv.onclick = () => { q.svc = !q.svc; qs(); draw(); };
      $$("[data-qn]", body).forEach(b => b.onclick = () => { q.n = +b.dataset.qn; qs(); draw(); });
      $$("[data-m]", body).forEach(b => b.onclick = () => {
        const m = b.dataset.m, ms = members();
        setPref("split_members", ms.includes(m) ? ms.filter(x => x !== m) : [...ms, m]); calc();
      });
      const am = $("[data-addm]", body); if (am) am.onclick = () => textSheet("加成員", {placeholder: "名字，可以一次打好幾個（用空白分開）"}, v => {
        const add = v.split(/[\s,，、]+/).map(x => x.trim().slice(0, 12)).filter(Boolean);
        add.forEach(x => recentAdd("split_names", x, 20));
        setPref("split_members", [...new Set([...members(), ...add])].slice(0, 20)); calc();
      });
      const sv = $("[data-svc]", body); if (sv) sv.onclick = () => { svc = !svc; store.set("split.svc", svc); calc(); };
      const nw = $("[data-new]", body); if (nw) nw.onclick = () => itemSheet(null);
      $$("[data-it]", body).forEach(b => b.onclick = () => itemSheet(+b.dataset.it));
      const cp = $("[data-copy]", body); if (cp) cp.onclick = async () => UI.toast(await L.copyText(`🍱 分帳結果（總計 $${fmt(res.total)}）\n` + res.transfers.map(([a, b, v]) => `${a} → ${b}：$${fmt(v)}`).join("\n")) ? "已複製" : "沒辦法自動複製");
      twoTap($("[data-clr]", body), () => { items = []; saveItems(); res = null; UI.toast("已清空"); draw(); });
      UI.bindRetry(body, calc);
    }
    // 記一筆：項目方塊、金額鍵盤、誰付、哪些人分
    function itemSheet(i) {
      const ms = members(), e = i === null ? {name: "晚餐", payer: ms[0], amount: 0, share: []} : {...items[i]};
      const st = {v: e.amount ? String(Math.round(e.amount)) : "", max: 7};
      const sh = UI.sheet(i === null ? "記一筆支出" : "修改這筆", `<div class="amt"><span>NT$</span><b data-amt class="num">0</b></div>
        <div class="chips scrollx" data-names style="margin-bottom:8px"></div>
        <div class="chips scrollx" data-payer style="margin-bottom:8px"></div>
        <div class="chips scrollx" data-share style="margin-bottom:8px"></div>
        ${keysHtml(st)}<button class="btn block press" data-save>${i === null ? "記一筆" : "儲存"}</button>
        ${i !== null ? `<button class="btn danger block press" data-del style="margin-top:10px">${icon("trash")}刪除這筆</button>` : ""}`);
      function dr() {
        $("[data-amt]", sh).textContent = (+st.v || 0).toLocaleString("en-US");
        $("[data-names]", sh).innerHTML = `<span class="small muted" style="align-self:center;flex:none">項目</span>` + ["晚餐", "午餐", "飲料", "唱歌", "車資", "門票", "住宿", "其他"].map(t => `<button class="chip press" aria-pressed="${t === e.name}" data-nm="${t}">${t}</button>`).join("");
        $("[data-payer]", sh).innerHTML = `<span class="small muted" style="align-self:center;flex:none">誰付</span>` + ms.map(m => `<button class="chip press" aria-pressed="${m === e.payer}" data-py="${esc(m)}">${esc(m)}</button>`).join("");
        $("[data-share]", sh).innerHTML = `<span class="small muted" style="align-self:center;flex:none">誰分</span><button class="chip press" aria-pressed="${!e.share.length}" data-all>全部人</button>` + ms.map(m => `<button class="chip press" aria-pressed="${e.share.includes(m)}" data-sh="${esc(m)}">${esc(m)}</button>`).join("");
        $$("[data-nm]", sh).forEach(b => b.onclick = () => { e.name = b.dataset.nm; dr(); });
        $$("[data-py]", sh).forEach(b => b.onclick = () => { e.payer = b.dataset.py; dr(); });
        $("[data-all]", sh).onclick = () => { e.share = []; dr(); };
        $$("[data-sh]", sh).forEach(b => b.onclick = () => { const m = b.dataset.sh; e.share = e.share.includes(m) ? e.share.filter(x => x !== m) : [...e.share, m]; if (e.share.length === ms.length) e.share = []; dr(); });
        $("[data-save]", sh).disabled = !(+st.v > 0);
      }
      bindKeys(sh, st, dr);
      $("[data-save]", sh).onclick = () => {
        e.amount = +st.v; if (!(e.amount > 0)) return;
        if (i === null) items.push(e); else items[i] = e;
        saveItems(); UI.closeSheet(); calc();
      };
      twoTap($("[data-del]", sh), () => { items.splice(i, 1); saveItems(); UI.closeSheet(); calc(); });
      dr();
    }
    ready(body).then(calc);
  }

  // ════════════════════════════════════════════════════════════════════
  //  換算・BMI・計時（分頁切換、數字鍵盤）
  // ════════════════════════════════════════════════════════════════════
  function openTools(from) {
    let tab = store.get("tools.tab", "conv"), cat = store.get("conv.cat", "面積");
    const cv = store.get("conv.v1", {});
    const T = {mode: 1, total: 180, left: 180, run: false, t0: 0, base: 0, timer: null, laps: []};
    const s = UI.push(pageHtml("換算・BMI・計時", from), {onPop: () => clearInterval(T.timer)});
    const body = $("[data-body]", s);
    const units = () => (cat === "溫度" ? {"°C": 0, "°F": 0, "K": 0} : (M().units || {})[cat] || {});
    function conv(v, src, dst) {
      if (cat === "溫度") { const c = src === "°C" ? v : src === "°F" ? (v - 32) * 5 / 9 : v - 273.15; return dst === "°C" ? c : dst === "°F" ? c * 9 / 5 + 32 : c + 273.15; }
      const u = units(); return v * u[src] / u[dst];
    }
    const nf = r => (Math.abs(r) < 1e6 ? (+r.toFixed(4)).toLocaleString("en-US", {maximumFractionDigits: 4}) : fmt(r));
    function draw() {
      let h = `<div class="seg" style="margin-bottom:12px">${[["conv", "📐 換算"], ["bmi", "⚖️ BMI"], ["timer", "⏱️ 計時"]].map(([k, t]) => `<button aria-pressed="${tab === k}" data-tab="${k}">${t}</button>`).join("")}</div>`;
      if (tab === "conv") {
        const cats = [...Object.keys(M().units || {}), "溫度"], us = Object.keys(units());
        const c = cv[cat] || {v: {面積: 30, 重量: 1, 長度: 170, 容量: 1, 溫度: 25}[cat] || 1, u: us[0]};
        if (!us.includes(c.u)) c.u = us[0];
        h += `<div class="chips scrollx">${cats.map(k => `<button class="chip press" aria-pressed="${k === cat}" data-cat="${k}">${k}</button>`).join("")}</div>
          <button class="card convin press" data-val><span class="sub">輸入（點一下改數字）</span><span class="big num">${nf(c.v)}</span><span class="u">${esc(c.u)}</span></button>
          <div class="chips scrollx" style="margin:10px 0">${us.map(u => `<button class="chip press" aria-pressed="${u === c.u}" data-u="${esc(u)}">${esc(u)}</button>`).join("")}</div>
          <div class="kv">${us.filter(u => u !== c.u).map(u => `<div><span>${esc(u)}</span><b>${nf(conv(c.v, c.u, u))}</b></div>`).join("")}</div>
          <div class="cap">1 坪 ≈ 3.3058 平方公尺・1 台斤 = 600 公克 = 16 台兩・1 甲 ≈ 2934 坪</div>`;
        cv[cat] = c;
      } else if (tab === "bmi") {
        const b = Object.assign({cm: 170, kg: 65, age: 30, male: true, act: 1.375}, pref("bmi", {}) || {});
        const m = b.cm / 100, bmi = b.kg / (m * m), lv = (M().bmi_levels || [[18.5, "過輕", "#2f7de1"], [24, "正常", "#2e9e5b"], [27, "過重", "#d6a400"], [1e9, "肥胖", "#d63a3a"]]).find(x => bmi < x[0]);
        const bmr = 10 * b.kg + 6.25 * b.cm - 5 * b.age + (b.male ? 5 : -161), tdee = bmr * b.act;
        h += `<div class="card center"><div class="sub">BMI</div><div class="big num" style="color:${lv[2]}">${bmi.toFixed(1)}</div><div><b style="color:${lv[2]}">${lv[1]}</b> <span class="small muted">（標準 18.5～24）</span></div></div>
          <div class="cardlist" style="margin-top:12px">${[["cm", "身高", "公分"], ["kg", "體重", "公斤"], ["age", "年齡", "歲"]].map(([k, t, u]) => `<button class="setrow press" data-b="${k}"><span class="w"><b>${t}</b></span><span class="v num">${b[k]} ${u}</span></button>`).join("")}</div>
          <div class="seg sm" style="margin:10px 0"><button aria-pressed="${b.male}" data-sex="1">男</button><button aria-pressed="${!b.male}" data-sex="0">女</button></div>
          <div class="grouph">活動量</div><div class="chips">${[[1.2, "久坐"], [1.375, "每週運動 1～3 天"], [1.55, "3～5 天"], [1.725, "6～7 天"]].map(([v, t]) => `<button class="chip press" aria-pressed="${v === b.act}" data-act="${v}">${t}</button>`).join("")}</div>
          <div class="kv" style="margin-top:12px;grid-template-columns:repeat(2,1fr)"><div><span>健康體重（公斤）</span><b>${(18.5 * m * m).toFixed(1)}～${(24 * m * m).toFixed(1)}</b></div>
            <div><span>基礎代謝 BMR（大卡）</span><b>${fmt(bmr)}</b></div><div><span>每日消耗 TDEE（大卡）</span><b>${fmt(tdee)}</b></div><div><span>想減重約吃（大卡）</span><b>${fmt(tdee - 500)}</b></div></div>
          <div class="cap">BMI 分級依國健署成人標準；熱量用 Mifflin-St Jeor 公式估算，只供參考。</div>`;
      } else {
        h += `<div class="seg sm" style="margin-bottom:10px"><button aria-pressed="${T.mode === 1}" data-tm="1">⏳ 倒數計時</button><button aria-pressed="${T.mode === 2}" data-tm="2">⏱️ 碼表</button></div>
          <div class="ring"><svg viewBox="0 0 210 210"><circle cx="105" cy="105" r="95" class="trk"/><circle cx="105" cy="105" r="95" class="arc" data-arc stroke-dasharray="597"/></svg><div class="t num" data-t></div></div>
          ${T.mode === 1 ? `<div class="chips" style="justify-content:center;margin:10px 0">${[[180, "🍜 泡麵 3 分"], [480, "🥚 水煮蛋 8 分"], [1500, "🍅 番茄鐘 25 分"], [300, "🧘 休息 5 分"]].map(([v, t]) => `<button class="chip press" data-pre="${v}">${t}</button>`).join("")}<button class="chip press" data-custom>✏️ 自己設</button></div>` : ""}
          <div class="row" style="justify-content:center;gap:10px"><button class="btn press" style="min-width:110px" data-go>${T.run ? "⏸ 暫停" : "▶ 開始"}</button>${T.mode === 2 ? `<button class="btn ghost press" data-lap>🏁 計圈</button>` : ""}<button class="btn ghost press" data-rs>↺ 重設</button></div>
          <div class="laps" data-laps>${T.laps.map((l, i) => `第 ${T.laps.length - i} 圈 ${fmtms(l)}`).join("<br>")}</div>
          <div class="cap">時間到會嗶嗶叫（手機會震動）。請讓這頁開著；iPhone 鎖螢幕或切到別的 App 時計時會暫停提醒。</div>`;
      }
      body.innerHTML = h;
      $$("[data-tab]", body).forEach(b => b.onclick = () => { tab = b.dataset.tab; store.set("tools.tab", tab); draw(); });
      if (tab === "conv") {
        $$("[data-cat]", body).forEach(b => b.onclick = () => { cat = b.dataset.cat; store.set("conv.cat", cat); draw(); });
        $$("[data-u]", body).forEach(b => b.onclick = () => { cv[cat].u = b.dataset.u; store.set("conv.v1", cv); draw(); });
        $("[data-val]", body).onclick = () => numSheet(`輸入${cat}（${cv[cat].u}）`, {value: cv[cat].v, unit: cv[cat].u, dot: true, max: 9}, v => { cv[cat].v = v; store.set("conv.v1", cv); draw(); });
      } else if (tab === "bmi") {
        const b = Object.assign({cm: 170, kg: 65, age: 30, male: true, act: 1.375}, pref("bmi", {}) || {});
        const sv = () => { setPref("bmi", b); draw(); };
        $$("[data-b]", body).forEach(x => x.onclick = () => {
          const k = x.dataset.b, cfg = {cm: ["身高", "公分", [150, 160, 165, 170, 175, 180], 100, 230], kg: ["體重", "公斤", [50, 60, 65, 70, 80, 90], 20, 250], age: ["年齡", "歲", [20, 30, 40, 50, 60, 70], 10, 100]}[k];
          numSheet(cfg[0], {value: b[k], unit: cfg[1], presets: cfg[2], dot: k === "kg", max: 5}, v => { if (v < cfg[3] || v > cfg[4]) { UI.toast(`${cfg[0]}要在 ${cfg[3]}～${cfg[4]} 之間`); return; } b[k] = v; sv(); });
        });
        $$("[data-sex]", body).forEach(x => x.onclick = () => { b.male = x.dataset.sex === "1"; sv(); });
        $$("[data-act]", body).forEach(x => x.onclick = () => { b.act = +x.dataset.act; sv(); });
      } else bindTimer();
    }
    // ── 計時器（跟舊版 TIMER_HTML 一樣：倒數、碼表、計圈、嗶聲＋震動） ──
    const fmtS = x => { x = Math.max(0, x); const hh = Math.floor(x / 3600), mm = Math.floor(x % 3600 / 60), ss = Math.floor(x % 60); return (hh ? hh + ":" : "") + pad2(mm) + ":" + pad2(ss); };
    const fmtms = ms => fmtS(ms / 1000) + "." + Math.floor(ms % 1000 / 100);
    function beep() {
      try { const a = new (window.AudioContext || window.webkitAudioContext)(); [0, .35, .7, 1.05].forEach(dl => { const o = a.createOscillator(), g = a.createGain(); o.frequency.value = 880; o.connect(g); g.connect(a.destination); g.gain.setValueAtTime(.25, a.currentTime + dl); g.gain.exponentialRampToValueAtTime(.001, a.currentTime + dl + .3); o.start(a.currentTime + dl); o.stop(a.currentTime + dl + .3); }); } catch (e) { /* 沒聲音 */ }
      if (navigator.vibrate) navigator.vibrate([300, 150, 300, 150, 300]);
    }
    function tdraw() {
      const t = $("[data-t]", body), arc = $("[data-arc]", body); if (!t) return;
      if (T.mode === 1) { t.textContent = fmtS(Math.ceil(T.left)); arc.style.strokeDashoffset = 597 * (1 - (T.total ? T.left / T.total : 0)); }
      else { const ms = T.base + (T.run ? Date.now() - T.t0 : 0); t.textContent = fmtms(ms); arc.style.strokeDashoffset = 597 * (1 - ((ms / 1000) % 60) / 60); }
    }
    function ttick() { if (T.mode === 1) { T.left = T.total - (T.base + (Date.now() - T.t0)) / 1000; if (T.left <= 0) { T.left = 0; tstop(); beep(); UI.toast("⏰ 時間到！"); const t = $("[data-t]", body); if (t) t.classList.add("done"); } } tdraw(); }
    function tstart() { if (T.mode === 1 && T.left <= 0) return; T.run = true; T.t0 = Date.now(); clearInterval(T.timer); T.timer = setInterval(ttick, 100); }
    function tstop() { if (T.run) T.base += Date.now() - T.t0; T.run = false; clearInterval(T.timer); if (tab === "timer") { const g = $("[data-go]", body); if (g) g.textContent = "▶ 開始"; } tdraw(); }
    function treset() { tstop(); T.base = 0; T.laps = []; if (T.mode === 1) T.left = T.total; }
    function bindTimer() {
      $("[data-go]", body).onclick = () => { if (T.run) tstop(); else tstart(); draw(); };
      $("[data-rs]", body).onclick = () => { treset(); draw(); };
      const lp = $("[data-lap]", body); if (lp) lp.onclick = () => { if (!T.run) return; T.laps.unshift(T.base + Date.now() - T.t0); $("[data-laps]", body).innerHTML = T.laps.map((l, i) => `第 ${T.laps.length - i} 圈 ${fmtms(l)}`).join("<br>"); };
      $$("[data-tm]", body).forEach(b => b.onclick = () => { T.mode = +b.dataset.tm; treset(); draw(); });
      $$("[data-pre]", body).forEach(b => b.onclick = () => { T.total = +b.dataset.pre; treset(); tstart(); draw(); });
      const cu = $("[data-custom]", body); if (cu) cu.onclick = () => numSheet("倒數幾分鐘", {value: Math.round(T.total / 60), unit: "分", presets: [1, 2, 5, 10, 15, 30, 45, 60], max: 3, dot: true}, v => { if (v > 0) { T.total = Math.round(v * 60); treset(); draw(); } });
      tdraw();
    }
    draw();
  }

  // ════════════════════════════════════════════════════════════════════
  //  大頭照（照舊版：自動轉正、置中裁切不變形、可排滿 4×6 吋相紙）。照片送到電腦處理，不會存檔
  // ════════════════════════════════════════════════════════════════════
  function openPhoto(from) {
    let src = null, out = null, err = null, busy = false, t = null;
    const o = Object.assign({size: 1, cx: .5, cy: .4, sheet: false, fmt: "JPG"}, store.get("photo.v1", {}));
    const s = UI.push(pageHtml("大頭照", from));
    const body = $("[data-body]", s);
    // 手機照片很大：先在手機上縮到長邊 2400（還是夠 300dpi 的 2 吋照片），也自動依 EXIF 轉正
    function shrink(file) {
      return new Promise((res, rej) => {
        const url = URL.createObjectURL(file), im = new Image();
        im.onload = () => {
          const k = Math.min(1, 2400 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement("canvas");
          c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
          const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
          URL.revokeObjectURL(url); res(c.toDataURL("image/jpeg", .92));
        };
        im.onerror = () => { URL.revokeObjectURL(url); rej(new Error("讀不到這張照片（HEIC 請在 iPhone 設定 → 相機 → 格式 選「最相容」，或改選其他照片）")); };
        im.src = url;
      });
    }
    async function make() {
      if (!src) return;
      busy = true; draw();
      try { out = await api("photo", null, {img: src, ...o}, 60000); err = null; } catch (e) { err = e; }
      busy = false; draw();
    }
    const later = () => { clearTimeout(t); t = setTimeout(make, 350); };
    function draw() {
      const sizes = M().photo_sizes || ["1 吋", "2 吋大頭照", "2 吋半身照"];
      let h = `<label class="btn block press" style="position:relative">${src ? "📷 換一張照片" : "📷 拍照或選照片"}<input type="file" accept="image/*" data-file style="position:absolute;inset:0;opacity:0;width:100%"></label>
        <div class="cap" style="margin-bottom:10px">iPhone 點了會問要「拍照」還是「照片圖庫」。照片只在電腦處理，不會存檔。</div>
        <div class="grouph">尺寸</div><div class="chips">${sizes.map((t, i) => `<button class="chip press" aria-pressed="${i === o.size}" data-sz="${i}">${esc(t.replace(/\s*\(.*\)/, ""))}</button>`).join("")}</div>
        <div class="grouph">取景位置</div><div class="card"><label class="sl">左右 <input type="range" min="0" max="1" step="0.05" value="${o.cx}" data-cx></label><label class="sl">上下（小＝偏上） <input type="range" min="0" max="1" step="0.05" value="${o.cy}" data-cy></label></div>
        <div class="row" style="margin-top:10px"><button class="chip press" aria-pressed="${o.sheet}" data-sheet>排滿 4×6 吋相紙（可以直接沖印）</button>
        <div class="seg sm" style="margin-left:auto">${["JPG", "PNG"].map(f => `<button aria-pressed="${f === o.fmt}" data-fmt="${f}">${f}</button>`).join("")}</div></div>`;
      if (err) h += UI.errHtml(err, make);
      if (busy) h += `<div class="cap"><span class="spin"></span>處理中…</div>`;
      if (out) h += `<div class="card center" style="margin-top:12px"><img class="photoout" src="${out.img}" alt="大頭照"><div class="small muted" style="margin:6px 0">${esc(out.info)}</div>
        <a class="btn block press" download="photo.${o.fmt.toLowerCase()}" href="${out.img}">💾 下載 ${o.fmt}</a>
        <div class="cap">iPhone：也可以長按上面的圖片 →「加入照片」存到相簿。</div></div>`;
      else if (!src) h += `<div class="empty"><div class="big">📸</div><b>先選一張照片</b><p>會自動轉正、依尺寸置中裁切，不會變形。</p></div>`;
      body.innerHTML = h;
      const sv = () => store.set("photo.v1", o);
      $("[data-file]", body).onchange = async e => {
        const f = e.target.files && e.target.files[0]; if (!f) return;
        busy = true; draw();
        try { src = await shrink(f); err = null; } catch (er) { err = er; busy = false; draw(); return; }
        make();
      };
      $$("[data-sz]", body).forEach(b => b.onclick = () => { o.size = +b.dataset.sz; sv(); make(); });
      $("[data-cx]", body).oninput = e => { o.cx = +e.target.value; sv(); later(); };
      $("[data-cy]", body).oninput = e => { o.cy = +e.target.value; sv(); later(); };
      $("[data-sheet]", body).onclick = () => { o.sheet = !o.sheet; sv(); make(); draw(); };
      $$("[data-fmt]", body).forEach(b => b.onclick = () => { o.fmt = b.dataset.fmt; sv(); make(); });
      UI.bindRetry(body, make);
    }
    draw();
  }

  // ════════════════════════════════════════════════════════════════════
  //  設定與診斷：開新版設定、連線診斷、這支手機存了什麼
  // ════════════════════════════════════════════════════════════════════
  function openDiag(from) {
    let d, err, running = false;
    const s = UI.push(pageHtml("設定與診斷", from));
    const body = $("[data-body]", s);
    async function run() {
      running = true; draw();
      try { d = await api("diag", null, undefined, 60000); err = null; } catch (e) { err = e; }
      running = false; draw();
    }
    function draw() {
      let size = 0, keys = 0;
      try { for (const k of Object.keys(localStorage)) { keys++; size += (localStorage.getItem(k) || "").length; } } catch (e) { /* 讀不到 */ }
      const p = L.S.p || {};
      const cnt = (v, u) => (Array.isArray(v) ? `${v.length} ${u}` : v && typeof v === "object" ? `${Object.keys(v).length} ${u}` : "—");
      let h = `<div class="cardlist"><button class="setrow press" data-set><span class="w"><b>設定</b><span>家、天氣城市、常用功能、外觀、匯出記帳、從舊版重新匯入</span></span><span class="v">${icon("chev")}</span></button></div>
        <div class="label"><span>這支手機存的資料</span><span>${keys} 項・約 ${Math.round(size / 1024)} KB</span></div>
        <div class="kv">${[["記帳", cnt(pref("ledger", []), "筆")], ["自選股", cnt(pref("watch", []), "檔")], ["漫畫追蹤", cnt(pref("comic_follow", []), "部")],
          ["轉盤", cnt(p.wheels || pref("wheels", null), "個")], ["常去戲院", cnt(pref("fav_cinemas", []), "間")], ["我的店家", cnt(pref("food_mine", []), "家")]].map(([a, b]) => `<div><span>${a}</span><b style="font-size:17px">${b}</b></div>`).join("")}</div>
        <div class="cap" style="text-align:left">${L.S.funAt ? `娛樂、工具的資料在 ${new Date(L.S.funAt).toLocaleString("zh-TW", {hour12: false})} 從舊版搬過來，之後以新版為主。` : "娛樂、工具的資料還沒從舊版搬過來（打開漫畫、轉盤等頁時會自動搬）。"}</div>
        <div class="label"><span>連線診斷</span>${d ? `<span>${esc(d.time)} 測</span>` : ""}</div>`;
      if (running) h += `<div class="cap"><span class="spin"></span>測試各資料來源，最多 40 秒…</div>${skel(3)}`;
      else if (err) h += UI.errHtml(err, run);
      else if (d) {
        const bad = d.rows.filter(r => !r.ok).length;
        h += `<div class="note${bad ? " bad" : ""}">${bad ? `有 ${bad} 個資料來源連不到，那幾頁可能抓不到資料。` : "全部都連得到 👍"}</div>
          <div class="card">${d.rows.map(r => `<div class="kvrow"><span>${r.ok ? "✅" : "❌"} ${esc(r.name)}</span><b class="small ${r.ok ? "" : "upc"}" style="font-weight:500;text-align:right">${esc(r.msg)}</b></div>`).join("")}</div>`;
      }
      h += `<button class="btn ghost block press" style="margin-top:12px" data-run${running ? " disabled" : ""}>${d ? "再測一次" : "開始測試"}</button>
        <div class="cap">版本 ${esc(L.APP_VER)}・${esc((d && d.version) || M().version || "")}</div>`;
      body.innerHTML = h;
      $("[data-set]", body).onclick = L.openSettings;
      $("[data-run]", body).onclick = run;
      UI.bindRetry(body, run);
    }
    draw();
  }

  Object.assign(L.PAGES, {comics: openComics, food: openFood, movies: openMovies, wheel: openWheel, bingo: openBingo, lotto: openLotto,
    advisor: openAdvisor, split: openSplit, tools: openTools, photo: openPhoto, settings: openDiag, diag: openDiag});
})();
