/* 🧰 生活助手 App：理財類 7 頁（2026-11-12 第 3 批 App 改版，照 App設計樣品.html 的記帳＋數字鍵盤抽屜）
   記帳、繳費提醒、股票、匯率、油價、發票對獎、比價。都是推進頁，由 app.js 的 openFeature 打開。
   資料（記帳 ledger、繳費 dues、訂閱 subs、自選股 watch、持股 holdings、比價追蹤 shop_watch…）存在 life.v1 的 p，
   第一次打開由 app.js 從舊版匯入（LIFE.ensureMoney）。新增的「預算」存 p.budget。共用外殼在 ui.js、共用小工具在 app.js 的 window.LIFE。 */
"use strict";
(() => {
  const {$, $$, esc, icon, store, api} = UI;
  const L = window.LIFE;
  const {pref, setPref, pageHtml, twNow, dayOf, diffDays, wdOf, md, skel} = L;
  const M = () => L.M || {};
  const WD = "一二三四五六日";

  // ── 小工具 ──
  const fmt = n => Math.round(+n || 0).toLocaleString("en-US");
  const fmtN = (n, d = 2) => (n === null || n === undefined || isNaN(+n) ? "—" : (+n).toLocaleString("en-US", {minimumFractionDigits: d, maximumFractionDigits: d}));
  const fmtR = v => (v === null || v === undefined ? "—" : String(+v));   // 匯率照銀行給的位數
  const isoOf = d => d.toISOString().slice(0, 10);
  const catName = c => String(c || "").replace(/^[^一-鿿A-Za-z0-9]+/u, "").trim() || "其他";
  const catEmoji = c => (String(c || "").match(/^[^一-鿿A-Za-z0-9\s]+/u) || ["📦"])[0].trim();
  const CATS = () => M().cats || ["🍱 餐飲", "🛒 日用", "🚌 交通", "🎮 娛樂", "👕 服飾", "🏠 居家", "💊 醫療", "📚 學習", "🎁 人情", "💡 帳單", "📦 其他"];
  const PAL = ["#0b7a63", "#d08a00", "#2a7fa8", "#c2413a", "#6a4bb5", "#8a5a2b", "#b34d7a", "#39566b", "#2e9e5b", "#ec7a1c", "#888"];
  const catIdx = c => { const i = CATS().indexOf(c); return i < 0 ? CATS().length - 1 : i; };
  const catCls = c => `c${catIdx(c) % 8 + 1}`;
  const catCol = c => PAL[catIdx(c) % PAL.length];
  const dayLabel = (iso, n) => {
    const dt = dayOf(iso), dd = diffDays(n.date, dt);
    return `${dd === 0 ? "今天 " : dd === 1 ? "昨天 " : dd === 2 ? "前天 " : ""}${md(dt)}（${wdOf(dt)}）`;
  };
  const upCls = v => (v > 0 ? "upc" : v < 0 ? "dnc" : "");
  const arrow = v => (v > 0 ? "▲" : v < 0 ? "▼" : "");
  // 點兩下才刪：第一次變「確定刪除？」，3 秒內再點才真的刪（不能用 confirm()）
  function twoTap(btn, fn, label = "確定刪除？") {
    if (!btn) return;
    btn.onclick = e => {
      e.stopPropagation();
      if (btn.dataset.armed) { fn(); return; }
      btn.dataset.armed = "1"; const t0 = btn.innerHTML; btn.textContent = label;
      setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.innerHTML = t0; } }, 3000);
    };
  }

  // ── 數字鍵盤（抽屜裡用）：st = {v: "目前打的字", max: 位數上限, dot: 可以打小數點, raw: 保留開頭的 0（發票號碼）} ──
  const keysHtml = st => `<div class="keys">${["1", "2", "3", "4", "5", "6", "7", "8", "9", st.dot ? "." : st.raw ? "C" : "00", "0", "⌫"]
    .map(k => `<button type="button" data-k="${k}" aria-label="${k === "⌫" ? "刪除" : k === "C" ? "清除" : k}">${k}</button>`).join("")}</div>`;
  function bindKeys(root, st, onChange) {
    $(".keys", root).onclick = e => {
      const k = (e.target.closest("button") || {}).dataset?.k;
      if (!k) return;
      let v = st.v || "";
      if (k === "⌫") v = v.slice(0, -1);
      else if (k === "C") v = "";
      else if (k === ".") { if (!v.includes(".")) v = (v || "0") + "."; }
      else {
        const nv = v + k, [, dec = ""] = nv.split(".");
        if (nv.replace(".", "").length <= st.max && dec.length <= (st.dec ?? 2)) v = st.raw || nv.includes(".") ? nv : nv.replace(/^0+(?=\d)/, "");
      }
      st.v = v;
      onChange(k);
    };
  }
  const showNum = v => (!v ? "0" : v.includes(".") ? (+v.split(".")[0]).toLocaleString("en-US") + "." + v.split(".")[1] : (+v).toLocaleString("en-US"));

  // 等理財資料從舊版匯入（第一次才會等，最多 5 秒）
  async function ready(body) {
    if (L.S.moneyAt) return;
    body.innerHTML = `<div class="cap"><span class="spin"></span>第一次打開，從舊版搬資料過來…</div>${skel(2)}`;
    await L.ensureMoney();
  }
  const notImported = () => (L.S.moneyAt ? "" : `<div class="note">還沒讀到舊版的資料（網路不通或第一次在這台用）。之後讀到會自動合併進來，不會蓋掉你在這裡記的。</div>`);

  // ════════════════════════════════════════════════════════════════════
  //  記帳
  // ════════════════════════════════════════════════════════════════════
  const ledgerAll = () => { const a = pref("ledger", []); return Array.isArray(a) ? a : []; };
  function saveLedger(rows) { rows.sort((a, b) => String(a.d).localeCompare(String(b.d))); setPref("ledger", rows); }
  const subMonthly = () => (pref("subs", []) || []).reduce((a, s) => a + (+s.amt || 0) / (s.cycle === "每年" ? 12 : 1), 0);

  function openLedger(from) {
    let ym = twNow().iso.slice(0, 7), flash = null;
    const s = UI.push(pageHtml("記帳", from, `<button class="iconbtn press" data-bud aria-label="設定預算">${icon("edit")}</button>`) +
      `<button class="fab press" aria-label="記一筆" data-fab>${icon("plus")}</button>`);
    const sc = $(".scroll", s), body = $("[data-body]", s);
    sc.classList.add("withfab");
    $("[data-fab]", s).onclick = () => entrySheet(null);
    $("[data-bud]", s).onclick = budgetSheet;

    function draw() {
      const n = twNow(), all = ledgerAll(), curYm = n.iso.slice(0, 7);
      const rows = all.map((x, i) => ({...x, i})).filter(x => x && typeof x.d === "string" && x.d.startsWith(ym));
      const tot = rows.reduce((a, x) => a + (+x.amt || 0), 0);
      const [y, m] = ym.split("-").map(Number), dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const isCur = ym === curYm, passed = isCur ? n.d : ym < curYm ? dim : 0;
      const budget = +pref("budget", 0) || 0;
      let h = notImported();
      h += `<div class="calnav" style="margin:2px 0 8px"><button class="press" data-m="-1" aria-label="上個月">${icon("back")}</button>
        <b>${y} 年 ${m} 月</b><button class="press" data-m="1" aria-label="下個月"${ym >= curYm ? " disabled" : ""}>${icon("chev")}</button></div>`;
      // 本月已花＋預算
      h += `<div class="card budget"><div class="sub">${m} 月${isCur ? "已花" : "花了"}</div>
        <div class="big num">${fmt(tot)}${budget ? `<small>／預算 ${fmt(budget)}</small>` : ""}</div>`;
      if (budget) h += `<div class="bar"><i class="${tot > budget ? "over" : ""}" style="width:${Math.min(100, tot / budget * 100)}%"></i></div>`;
      const avg = passed ? tot / passed : 0;
      if (budget && isCur) {
        const left = budget - tot, days = dim - n.d + 1;
        h += `<div class="row2"><span>${left >= 0 ? `還可以花 <b>NT$ ${fmt(left)}</b>` : `<b class="upc">超過預算 ${fmt(-left)}</b>`}</span>
          <span>${left > 0 ? `之後每天 <b>${fmt(left / days)}</b> 以內` : `平均每天 ${fmt(avg)}`}</span></div>`;
      } else if (budget) h += `<div class="row2"><span>${tot <= budget ? `省下 <b>${fmt(budget - tot)}</b>` : `<b class="upc">超過 ${fmt(tot - budget)}</b>`}</span><span>平均每天 ${fmt(avg)}・${rows.length} 筆</span></div>`;
      else h += `<div class="row2"><span>平均每天 <b>${fmt(avg)}</b>・${rows.length} 筆</span><button class="textbtn" style="padding:0" data-bud2>設預算</button></div>`;
      const sm = subMonthly();
      if (sm) h += `<div class="row2" style="margin-top:4px"><span>另外訂閱固定支出每月約 ${fmt(sm)} 元</span></div>`;
      h += `</div>`;
      // 分類
      if (rows.length) {
        const by = {};
        rows.forEach(x => { by[x.cat || "📦 其他"] = (by[x.cat || "📦 其他"] || 0) + (+x.amt || 0); });
        const cs = Object.entries(by).sort((a, b) => b[1] - a[1]), mx = cs[0][1];
        h += `<div class="label"><span>分類</span><span>占這個月的比例</span></div><div class="card">${cs.map(([c, v]) =>
          `<div class="catbar"><span>${esc(catEmoji(c))} ${esc(catName(c))}</span><span class="b"><i style="width:${v / mx * 100}%;background:${catCol(c)}"></i></span>
          <span class="v">${fmt(v)}<small>${Math.round(v / tot * 100)}%</small></span></div>`).join("")}</div>`;
      }
      // 依日期分組的清單（新的在上面）
      if (!rows.length) h += `<div class="empty"><div class="big">📒</div><b>${isCur ? "這個月還沒記帳" : "這個月沒有記帳"}</b><p>按右下角 ＋ 記一筆；左滑一筆可以修改或刪除。</p></div>`;
      else {
        const days = {};
        rows.forEach(x => (days[x.d.slice(0, 10)] = days[x.d.slice(0, 10)] || []).push(x));
        h += Object.keys(days).sort().reverse().map(d => {
          const rs = days[d].reverse();
          return `<div class="day"><span>${esc(dayLabel(d, n))}</span><span>NT$ ${fmt(rs.reduce((a, x) => a + (+x.amt || 0), 0))}</span></div>
            <div class="cardlist">${rs.map(x => `<div class="swipe" data-i="${x.i}"><div class="rowi${flash === x.i ? " new" : ""}" role="button" tabindex="0">
              <span class="ic ${catCls(x.cat)}">${esc(catName(x.cat).slice(0, 1))}</span><span class="w"><b>${esc(catName(x.cat))}</b><span>${esc(x.note || "")}${x.inv ? `${x.note ? "・" : ""}🧾 ${esc(x.inv)}` : ""}</span></span>
              <span class="m num">${fmt(x.amt)}</span></div>
              <div class="acts2"><button class="e" data-edit="${x.i}">修改</button><button class="d" data-del="${x.i}">刪除</button></div></div>`).join("")}</div>`;
        }).join("");
        h += `<div class="cap">左滑一筆可以修改或刪除，點一下也可以修改</div>`;
      }
      body.innerHTML = h;
      flash = null;
      $$("[data-m]", body).forEach(b => b.onclick = () => {
        const [yy, mm] = ym.split("-").map(Number), t = new Date(Date.UTC(yy, mm - 1 + +b.dataset.m, 1));
        ym = t.toISOString().slice(0, 7); draw();
      });
      const b2 = $("[data-bud2]", body); if (b2) b2.onclick = budgetSheet;
      bindSwipe();
    }
    // 左滑：露出修改／刪除；點一下：修改
    function bindSwipe() {
      const closeAll = except => $$(".swipe.open", body).forEach(x => { if (x !== except) x.classList.remove("open"); });
      $$(".swipe", body).forEach(sw => {
        const row = $(".rowi", sw), i = +sw.dataset.i;
        let x0 = null, y0 = null, dx = 0, moved = false;
        row.addEventListener("touchstart", e => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; moved = false; }, {passive: true});
        row.addEventListener("touchmove", e => {
          if (x0 === null) return;
          dx = e.touches[0].clientX - x0;
          if (!moved && Math.abs(e.touches[0].clientY - y0) > Math.abs(dx)) { x0 = null; return; }   // 上下捲動就不算
          if (Math.abs(dx) > 8) moved = true;
          const base = sw.classList.contains("open") ? -140 : 0;
          row.style.transition = "none";
          row.style.transform = `translateX(${Math.max(-160, Math.min(0, base + dx))}px)`;
        }, {passive: true});
        row.addEventListener("touchend", () => {
          if (x0 === null) return;
          row.style.transition = ""; row.style.transform = "";
          if (moved) { if (dx < -40) { closeAll(sw); sw.classList.add("open"); } else if (dx > 30) sw.classList.remove("open"); }
          x0 = null;
          if (moved) row.dataset.swiped = "1";
        });
        row.onclick = () => {
          if (row.dataset.swiped) { delete row.dataset.swiped; return; }
          if (sw.classList.contains("open") || $(".swipe.open", body)) { closeAll(); return; }
          entrySheet(i);
        };
        row.onkeydown = e => { if (e.key === "Enter") entrySheet(i); };
        $("[data-edit]", sw).onclick = () => { sw.classList.remove("open"); entrySheet(i); };
        twoTap($("[data-del]", sw), () => delEntry(i), "確定？");
      });
    }
    function delEntry(i) {
      const all = ledgerAll(), x = all[i];
      if (!x) return;
      all.splice(i, 1); saveLedger(all);
      UI.toast(`已刪除：${catName(x.cat)} ${fmt(x.amt)} 元`); draw();
    }
    // 記一筆／修改：金額大字、類別、最近用過的金額、數字鍵盤、日期、常用備註
    function entrySheet(i) {
      const all = ledgerAll(), e = i === null ? null : all[i];
      if (i !== null && !e) return;
      const st = {v: e ? String(Math.round(+e.amt || 0)) : "", max: 7};
      let cat = e ? e.cat : (store.get("ledger.lastcat") || CATS()[0]);
      if (!CATS().includes(cat) && !e) cat = CATS()[0];
      let note = e ? e.note || "" : "", d = e ? String(e.d).slice(0, 10) : twNow().iso, typing = false;
      // 一個畫面放得下：金額、類別、備註（橫滑）、日期（橫滑）、常用金額、鍵盤、記一筆
      const sh = UI.sheet(e ? "修改這一筆" : "記一筆", `<div class="amt"><span>NT$</span><b data-amt>0</b></div>
        <div class="chips" data-cats style="justify-content:center;gap:6px"></div>
        <div class="chips scrollx" data-notes style="margin-bottom:8px"></div><div data-typing></div>
        <div class="chips scrollx" data-days style="margin-bottom:8px"></div><div class="chips scrollx" data-quick></div>
        ${keysHtml(st)}<button class="btn block press" data-save disabled>${e ? "儲存修改" : "記一筆"}</button>
        ${e ? `<button class="btn danger block press" data-del style="margin-top:10px">${icon("trash")}刪除這一筆</button>` : ""}`);
      const n = twNow();
      function recentAmts() {
        const out = [];
        for (let k = all.length - 1; k >= 0 && out.length < 5; k--) {
          const x = all[k];
          if (x && x.cat === cat && +x.amt > 0 && !out.includes(Math.round(+x.amt))) out.push(Math.round(+x.amt));
        }
        return out.length ? out : (M().ledger_amounts || [50, 100, 150, 200, 500]).slice(0, 6);
      }
      function recentNotes() {
        const seen = new Set(), out = [];
        for (let k = all.length - 1; k >= 0 && out.length < 6; k--) {
          const t = all[k] && all[k].note;
          if (t && !seen.has(t) && !(M().note_cats || {})[t]) { seen.add(t); out.push(t); }
        }
        return out;
      }
      function draw() {
        $("[data-amt]", sh).textContent = showNum(st.v);
        $("[data-save]", sh).disabled = !(+st.v > 0);
        $("[data-cats]", sh).innerHTML = CATS().map(c => `<button class="chip press" aria-pressed="${c === cat}" data-c="${esc(c)}">${esc(catEmoji(c))} ${esc(catName(c))}</button>`).join("");
        $("[data-quick]", sh).innerHTML = `<span class="small muted" style="align-self:center;flex:none">常用</span>` +
          recentAmts().map(v => `<button class="chip press" data-v="${v}">${fmt(v)}</button>`).join("");
        const ds = [0, 1, 2].map(k => isoOf(new Date(n.date.getTime() - k * 86400000)));
        const other = !ds.includes(d);
        $("[data-days]", sh).innerHTML = `<span class="small muted" style="align-self:center;flex:none">日期</span>` + ds.map((x, k) => `<button class="chip press" aria-pressed="${x === d}" data-d="${x}">${["今天", "昨天", "前天"][k]} ${md(dayOf(x))}</button>`).join("") +
          `<label class="chip press" style="position:relative" aria-pressed="${other}">${other ? `📅 ${md(dayOf(d))}（${wdOf(dayOf(d))}）` : "📅 其他日期"}
            <input type="date" data-pick value="${esc(d)}" max="${n.iso}" style="position:absolute;inset:0;opacity:0;width:100%"></label>`;
        const nc = Object.keys(M().note_cats || {}), rn = recentNotes(), nb = $("[data-notes]", sh), sl = nb.scrollLeft;
        const own = !!note && !rn.includes(note) && !nc.includes(note);
        nb.innerHTML = `<span class="small muted" style="align-self:center;flex:none">備註</span>` +
          `<button class="chip press" data-type aria-pressed="${typing || own}">✏️ ${own ? esc(note.slice(0, 10)) : "自己打"}</button>` +
          [...rn, ...nc].map(t => `<button class="chip press" aria-pressed="${t === note}" data-n="${esc(t)}">${esc(t)}</button>`).join("");
        nb.scrollLeft = sl;   // 重畫時不要跳回最左邊
        $$("[data-c]", sh).forEach(b => b.onclick = () => { cat = b.dataset.c; draw(); });
        $$("[data-v]", sh).forEach(b => b.onclick = () => { st.v = b.dataset.v; draw(); });
        $$("[data-d]", sh).forEach(b => b.onclick = () => { d = b.dataset.d; draw(); });
        const pk = $("[data-pick]", sh); pk.onchange = () => { if (/^\d{4}-\d\d-\d\d$/.test(pk.value)) { d = pk.value; draw(); } };
        $$("[data-n]", sh).forEach(b => b.onclick = () => {
          note = note === b.dataset.n ? "" : b.dataset.n;
          const c = (M().note_cats || {})[note];
          if (c && CATS().includes(c)) cat = c;     // 點「早餐」「加油」這類，類別也跟著換
          typing = false; $("[data-typing]", sh).innerHTML = ""; draw();
        });
        $("[data-type]", sh).onclick = () => {
          typing = true;
          $("[data-typing]", sh).innerHTML = `<input class="inl" data-t maxlength="40" placeholder="例如：午餐便當" value="${esc(note)}" style="margin-top:8px">`;
          const t = $("[data-t]", sh); t.focus(); t.oninput = () => { note = t.value.trim(); };
        };
      }
      bindKeys(sh, st, draw);
      $("[data-save]", sh).onclick = () => {
        const amt = Math.round(+st.v);
        if (!(amt > 0)) return;
        const t = $("[data-t]", sh); if (t) note = t.value.trim();
        const rows = ledgerAll(), x = {...(e || {}), d, amt, cat, note};
        if (e) rows[i] = x; else rows.push(x);
        saveLedger(rows);
        store.set("ledger.lastcat", cat);
        UI.closeSheet();
        ym = d.slice(0, 7);
        flash = ledgerAll().indexOf(x);
        UI.toast(`${e ? "已修改" : "已記一筆"}：${catName(cat)} NT$ ${fmt(amt)}`);
        draw_();
      };
      twoTap($("[data-del]", sh), () => { UI.closeSheet(); delEntry(i); });
      draw();
    }
    const draw_ = () => draw();
    function budgetSheet() {
      const st = {v: String(+pref("budget", 0) || ""), max: 7};
      const sh = UI.sheet("每月預算", `<div class="cap" style="margin:0 0 6px">每個月想花多少（不含訂閱固定支出）</div><div class="amt"><span>NT$</span><b data-amt>0</b></div>
        <div class="chips scrollx" style="justify-content:center">${[5000, 8000, 10000, 15000, 20000, 30000].map(v => `<button class="chip press" data-v="${v}">${fmt(v)}</button>`).join("")}</div>
        ${keysHtml(st)}<button class="btn block press" data-save>存預算</button><button class="btn ghost block press" data-none style="margin-top:8px">不設預算</button>`);
      const d = () => { $("[data-amt]", sh).textContent = showNum(st.v); };
      bindKeys(sh, st, d);
      $$("[data-v]", sh).forEach(b => b.onclick = () => { st.v = b.dataset.v; d(); });
      $("[data-save]", sh).onclick = () => { setPref("budget", Math.round(+st.v) || 0); UI.closeSheet(); UI.toast(+st.v ? `預算改成每月 ${fmt(st.v)} 元` : "已取消預算"); draw(); };
      $("[data-none]", sh).onclick = () => { setPref("budget", 0); UI.closeSheet(); UI.toast("已取消預算"); draw(); };
      d();
    }
    UI.ptr(sc, async () => { await L.ensureMoney(); draw(); });
    ready(body).then(draw);
  }

  // ════════════════════════════════════════════════════════════════════
  //  繳費提醒（含訂閱扣款）
  // ════════════════════════════════════════════════════════════════════
  function clampDay(y, m, d) { const last = new Date(Date.UTC(y, m, 0)).getUTCDate(); return new Date(Date.UTC(y, m - 1, Math.min(Math.max(+d || 1, 1), last))); }
  function nextDue(it, today) {   // 跟 daily.next_due 一樣：每月(day)、每年(month, day)、單次(date)
    const y = today.getUTCFullYear(), m = today.getUTCMonth() + 1;
    if (it.kind === "每月") { let d = clampDay(y, m, it.day); if (d < today) d = clampDay(m === 12 ? y + 1 : y, m % 12 + 1, it.day); return d; }
    if (it.kind === "每年") { const d = clampDay(y, +it.month || 1, it.day); return d >= today ? d : clampDay(y + 1, +it.month || 1, it.day); }
    if (it.kind === "單次" && it.date) { const d = dayOf(it.date); return isNaN(d) ? null : d; }
    return null;
  }
  function dueItems(withSubs) {
    const today = twNow().date, out = [];
    (pref("dues", []) || []).forEach((it, idx) => {
      if (!it || !it.name) return;
      let d = nextDue(it, today);
      if (d && it.paid === isoOf(d)) {   // 這期已經繳了：單次的就不顯示，每月／每年的跳到下一期
        if (it.kind === "單次") return;
        d = nextDue(it, new Date(d.getTime() + 86400000));
      }
      if (d) out.push({...it, due: d, idx});
    });
    if (withSubs) (pref("subs", []) || []).forEach((s, si) => {
      const it = {name: s.name, sub: si, amt: s.amt, kind: s.cycle || "每月", day: s.day || 1, month: s.month || 1, before: 2};
      const d = nextDue(it, today);
      if (d) out.push({...it, due: d});
    });
    return out.map(x => {
      const left = diffDays(x.due, today), before = +x.before || 3;
      return {...x, left, color: left < 0 || left <= Math.min(before, 3) ? "red" : left <= before ? "amber" : ""};
    }).sort((a, b) => a.due - b.due);
  }
  const kindText = x => (x.kind === "每月" ? `每月 ${x.day} 號` : x.kind === "每年" ? `每年 ${x.month}/${x.day}` : "單次");

  function openDues(from) {
    const s = UI.push(pageHtml("繳費提醒", from, `<button class="iconbtn press" data-add aria-label="新增提醒">${icon("plus")}</button>`));
    const body = $("[data-body]", s);
    $("[data-add]", s).onclick = () => dueSheet(null);
    function draw() {
      const withSubs = store.get("dues.subs", true), items = dueItems(withSubs);
      const dues = pref("dues", []) || [], subs = pref("subs", []) || [];
      let h = notImported();
      const urgent = items.filter(x => x.color === "red");
      if (urgent.length) h += `<div class="hint warn" style="margin-bottom:10px"><div class="big">${urgent.length}<small>項</small></div><p><b>3 天內到期或已過期</b><br>${esc(urgent.slice(0, 3).map(x => x.name).join("、"))}</p></div>`;
      h += `<div class="seg sm" style="margin-bottom:10px"><button aria-pressed="${!withSubs}" data-ws="0">只看繳費</button><button aria-pressed="${withSubs}" data-ws="1">加上訂閱扣款</button></div>`;
      if (!items.length) h += `<div class="empty"><div class="big">📅</div><b>還沒有提醒</b><p>右上 ＋ 新增，或從下面的常見項目加。快到期的會排最前面，今天頁也會提醒。</p></div>`;
      else h += `<div class="list">${items.map((x, k) => {
        const big = x.left < 0 ? `${-x.left}<small>天前過期</small>` : x.left === 0 ? `今天<small>到期</small>` : `${x.left}<small>天後</small>`;
        return `<div class="card duecard ${x.color}" role="button" tabindex="0" data-it="${k}"><span class="left">${big}</span>
          <span class="w"><b>${x.sub !== undefined ? "🔁 " : ""}${esc(x.name)}${+x.amt ? `・${fmt(x.amt)} 元` : ""}</b>
          <span>${md(x.due)}（${wdOf(x.due)}）・${esc(kindText(x))}${x.note ? "・" + esc(x.note) : ""}</span></span>
          ${x.sub === undefined ? `<button class="paidbtn press" data-paid="${k}">${x.kind === "單次" ? "辦好了" : "已繳"}</button>` : `<span class="small muted">扣款</span>`}</div>`;
      }).join("")}</div>`;
      // 訂閱
      const monthly = subMonthly();
      h += `<div class="label"><span>訂閱扣款（${subs.length}）・每月約 ${fmt(monthly)} 元・一年 ${fmt(monthly * 12)}</span><button data-addsub>＋ 加訂閱</button></div>`;
      h += subs.length ? `<div class="cardlist">${subs.map((x, k) => `<button class="rowlink press" data-sub="${k}"><span class="w"><b>${esc(x.name)}</b><span>${x.cycle === "每年" ? `每年 ${x.month}/${x.day}` : `每月 ${x.day} 號`} 扣款</span></span>
        <span class="num" style="font-size:20px;font-weight:600">${fmt(x.amt)}<small class="muted" style="font-size:11px"> 元/${x.cycle === "每年" ? "年" : "月"}</small></span></button>`).join("")}</div>`
        : `<div class="cap" style="margin-top:0">Netflix、手機月租這類固定扣款加在這裡，扣款前 2 天會提醒。</div>`;
      // 常見項目
      const have = new Set(dues.map(x => x.name));
      const pre = (M().due_presets || []).filter(p => !have.has(p[0]));
      if (pre.length) h += `<div class="label"><span>快速加入常見項目</span></div><div class="tiles">${pre.map((p, k) => `<button class="tile press" data-pre="${k}" style="font-size:13px">${esc(p[0])}<br><small class="muted" style="font-weight:500">${p[1] === "每年" ? `每年 ${p[2]}/${p[3]}` : `每月 ${p[3]} 號`}</small></button>`).join("")}</div>`;
      h += `<div class="cap">點一項可以修改或刪除・快到期的今天頁會提醒</div>`;
      body.innerHTML = h;
      $$("[data-ws]", body).forEach(b => b.onclick = () => { store.set("dues.subs", b.dataset.ws === "1"); draw(); });
      $$("[data-it]", body).forEach(b => b.onclick = e => {
        if (e.target.closest("[data-paid]")) return;
        const x = items[+b.dataset.it];
        if (x.sub !== undefined) subSheet(x.sub); else dueSheet(x.idx);
      });
      $$("[data-paid]", body).forEach(b => b.onclick = e => {
        e.stopPropagation();
        const x = items[+b.dataset.paid], ds = pref("dues", []) || [];
        ds[x.idx] = {...ds[x.idx], paid: isoOf(x.due)}; setPref("dues", ds);
        UI.toast(x.kind === "單次" ? `「${x.name}」辦好了，已從清單拿掉` : `「${x.name}」這期已繳，改提醒下一期`);
        draw();
      });
      const as = $("[data-addsub]", body); if (as) as.onclick = () => subSheet(null);
      $$("[data-sub]", body).forEach(b => b.onclick = () => subSheet(+b.dataset.sub));
      $$("[data-pre]", body).forEach(b => b.onclick = () => {
        const p = pre[+b.dataset.pre], ds = pref("dues", []) || [];
        ds.push({name: p[0], kind: p[1], month: p[2] || 1, day: p[3], before: p[4], note: p[5]});
        setPref("dues", ds); UI.toast(`已加入：${p[0]}（日期可以點進去改）`); draw();
      });
    }
    // 新增／修改繳費提醒：名稱方塊、多久一次、日期、金額（數字鍵盤）、提早幾天、備註
    function dueSheet(idx) {
      const ds = pref("dues", []) || [], e = idx === null ? null : ds[idx];
      const n = twNow();
      const f = e ? {...e} : {name: "", kind: "每月", day: n.d, month: n.m, before: 3, note: "", date: isoOf(new Date(n.date.getTime() + 30 * 86400000))};
      if (f.kind === "單次" && !f.date) f.date = n.iso;
      const st = {v: f.amt ? String(Math.round(f.amt)) : "", max: 7};
      let pad = false;
      const sh = UI.sheet(e ? "修改提醒" : "新增提醒", `<div data-w></div>`);
      const w = $("[data-w]", sh);
      function draw2() {
        const names = M().due_names || [];
        w.innerHTML = `<div class="grouph" style="margin-top:0">名稱</div><div class="chips" style="margin-bottom:8px">${names.map(t => `<button class="chip press" aria-pressed="${t === f.name}" data-nm="${esc(t)}">${esc(t)}</button>`).join("")}</div>
          <input class="inl" data-name maxlength="30" placeholder="或自己打，例如：驗車、房租" value="${esc(names.includes(f.name) ? "" : f.name)}">
          <div class="grouph">多久一次</div><div class="seg">${["每月", "每年", "單次"].map(k => `<button aria-pressed="${f.kind === k}" data-kind="${k}">${k}</button>`).join("")}</div>
          ${f.kind === "每年" ? `<div class="grouph">幾月</div><div class="daygrid">${Array.from({length: 12}, (_, k) => `<button aria-pressed="${+f.month === k + 1}" data-mo="${k + 1}">${k + 1}</button>`).join("")}</div>` : ""}
          ${f.kind === "單次" ? `<div class="grouph">日期</div><input class="inl" type="date" data-date value="${esc(f.date || n.iso)}">`
            : `<div class="grouph">${f.kind === "每月" ? "每月幾號" : "幾號"}</div><div class="daygrid">${Array.from({length: 31}, (_, k) => `<button aria-pressed="${+f.day === k + 1}" data-dy="${k + 1}">${k + 1}</button>`).join("")}</div>`}
          <div class="grouph">金額（可以不填）</div><div class="fieldrow"><button aria-pressed="${pad}" data-amtbtn><span>NT$</span><b>${st.v ? showNum(st.v) : "—"}</b></button></div>
          <div data-pad ${pad ? "" : "hidden"}>${keysHtml(st)}</div>
          <div class="grouph">提早幾天提醒</div><div class="chips">${[0, 1, 2, 3, 5, 7, 14, 30].map(v => `<button class="chip press" aria-pressed="${+f.before === v}" data-bf="${v}">${v ? v + " 天" : "當天"}</button>`).join("")}</div>
          <div class="grouph">備註（可以不填）</div><input class="inl" data-note maxlength="40" placeholder="例如：記得帶行照" value="${esc(f.note || "")}">
          <button class="btn block press" data-save>${e ? "儲存修改" : "新增"}</button>
          ${e && e.paid ? `<button class="btn ghost block press" data-unpaid style="margin-top:8px">取消「已繳」（${esc(e.paid)}）</button>` : ""}
          ${e ? `<button class="btn danger block press" data-del style="margin-top:8px">${icon("trash")}刪除這個提醒</button>` : ""}`;
        const keep = () => { f.name = $("[data-name]", w).value.trim() || (names.includes(f.name) ? f.name : ""); const nt = $("[data-note]", w); f.note = nt.value.trim(); const dt = $("[data-date]", w); if (dt) f.date = dt.value; };
        $$("[data-nm]", w).forEach(b => b.onclick = () => { keep(); f.name = b.dataset.nm; $("[data-name]", w).value = ""; draw2(); });
        $("[data-name]", w).oninput = ev => { if (ev.target.value.trim()) $$("[data-nm]", w).forEach(b => b.setAttribute("aria-pressed", "false")); };
        $$("[data-kind]", w).forEach(b => b.onclick = () => { keep(); f.kind = b.dataset.kind; draw2(); });
        $$("[data-mo]", w).forEach(b => b.onclick = () => { keep(); f.month = +b.dataset.mo; draw2(); });
        $$("[data-dy]", w).forEach(b => b.onclick = () => { keep(); f.day = +b.dataset.dy; draw2(); });
        $$("[data-bf]", w).forEach(b => b.onclick = () => { keep(); f.before = +b.dataset.bf; draw2(); });
        $("[data-amtbtn]", w).onclick = () => { keep(); pad = !pad; draw2(); };
        if (pad) bindKeys(w, st, () => { $("[data-amtbtn] b", w).textContent = st.v ? showNum(st.v) : "—"; });
        $("[data-save]", w).onclick = () => {
          keep();
          if (!f.name) { UI.toast("請選或打一個名稱"); return; }
          const it = {...(e || {}), name: f.name, kind: f.kind, before: +f.before, note: f.note};
          delete it.date; delete it.day; delete it.month; delete it.amt;
          if (f.kind === "單次") { if (!/^\d{4}-\d\d-\d\d$/.test(f.date || "")) { UI.toast("請選日期"); return; } it.date = f.date; }
          else if (f.kind === "每月") it.day = +f.day || 1;
          else { it.month = +f.month || 1; it.day = +f.day || 1; }
          if (+st.v > 0) it.amt = Math.round(+st.v);
          if (e && (e.kind !== it.kind || e.day !== it.day || e.month !== it.month || e.date !== it.date)) delete it.paid;   // 改了日期就重新算
          const all = pref("dues", []) || [];
          if (e) all[idx] = it; else all.push(it);
          setPref("dues", all); UI.closeSheet(); UI.toast(e ? "已修改" : `已新增：${it.name}`); draw();
        };
        const up = $("[data-unpaid]", w); if (up) up.onclick = () => { const all = pref("dues", []) || []; delete all[idx].paid; setPref("dues", all); UI.closeSheet(); draw(); };
        twoTap($("[data-del]", w), () => { const all = pref("dues", []) || []; all.splice(idx, 1); setPref("dues", all); UI.closeSheet(); UI.toast("已刪除"); draw(); });
      }
      draw2();
    }
    // 訂閱：常見訂閱方塊、金額鍵盤、每月／每年、扣款日
    function subSheet(k) {
      const subs = pref("subs", []) || [], e = k === null ? null : subs[k];
      const f = e ? {...e} : {name: "", amt: 0, cycle: "每月", day: twNow().d, month: 1};
      const st = {v: f.amt ? String(Math.round(f.amt)) : "", max: 6};
      const sh = UI.sheet(e ? "修改訂閱" : "加訂閱", `<div data-w></div>`);
      const w = $("[data-w]", sh);
      function draw2() {
        const pre = M().sub_presets || [];
        w.innerHTML = `<div class="chips" style="margin-bottom:8px">${pre.map(([nm, a], j) => `<button class="chip press" aria-pressed="${nm === f.name}" data-p="${j}">${esc(nm)}</button>`).join("")}</div>
          <input class="inl" data-name maxlength="30" placeholder="或自己打名稱" value="${esc(pre.some(p => p[0] === f.name) ? "" : f.name)}">
          <div class="amt" style="margin-top:8px"><span>NT$</span><b data-amt>${showNum(st.v)}</b></div>${keysHtml(st)}
          <div class="grouph">多久扣一次</div><div class="seg">${["每月", "每年"].map(c => `<button aria-pressed="${f.cycle === c}" data-cy="${c}">${c}</button>`).join("")}</div>
          ${f.cycle === "每年" ? `<div class="grouph">幾月扣</div><div class="daygrid">${Array.from({length: 12}, (_, j) => `<button aria-pressed="${+f.month === j + 1}" data-mo="${j + 1}">${j + 1}</button>`).join("")}</div>` : ""}
          <div class="grouph">幾號扣款</div><div class="daygrid">${Array.from({length: 31}, (_, j) => `<button aria-pressed="${+f.day === j + 1}" data-dy="${j + 1}">${j + 1}</button>`).join("")}</div>
          <button class="btn block press" data-save>${e ? "儲存修改" : "加入"}</button>
          ${e ? `<button class="btn danger block press" data-del style="margin-top:8px">${icon("trash")}刪除這個訂閱</button>` : ""}`;
        const keep = () => { const t = $("[data-name]", w).value.trim(); if (t) f.name = t; };
        bindKeys(w, st, () => { $("[data-amt]", w).textContent = showNum(st.v); });
        $$("[data-p]", w).forEach(b => b.onclick = () => { const p = pre[+b.dataset.p]; f.name = p[0]; st.v = String(p[1]); draw2(); });
        $$("[data-cy]", w).forEach(b => b.onclick = () => { keep(); f.cycle = b.dataset.cy; draw2(); });
        $$("[data-mo]", w).forEach(b => b.onclick = () => { keep(); f.month = +b.dataset.mo; draw2(); });
        $$("[data-dy]", w).forEach(b => b.onclick = () => { keep(); f.day = +b.dataset.dy; draw2(); });
        $("[data-save]", w).onclick = () => {
          keep();
          if (!f.name) { UI.toast("請選或打一個名稱"); return; }
          const it = {name: f.name, amt: Math.round(+st.v) || 0, cycle: f.cycle, day: +f.day || 1, month: +f.month || 1};
          const all = pref("subs", []) || [];
          if (e) all[k] = it; else all.push(it);
          setPref("subs", all); UI.closeSheet(); UI.toast(e ? "已修改" : `已加入：${it.name}`); draw();
        };
        twoTap($("[data-del]", w), () => { const all = pref("subs", []) || []; all.splice(k, 1); setPref("subs", all); UI.closeSheet(); UI.toast("已刪除"); draw(); });
      }
      draw2();
    }
    ready(body).then(draw);
  }

  // ════════════════════════════════════════════════════════════════════
  //  股票：自選股（紅漲綠跌）、持股損益、個股走勢、除權息
  // ════════════════════════════════════════════════════════════════════
  const watchList = () => { const w = pref("watch", ["0050", "2330", "00878"]); return Array.isArray(w) ? w.filter(c => typeof c === "string") : []; };
  const stockName = c => { for (const cs of Object.values(M().stocks || {})) { const f = cs.find(x => x[0] === c); if (f) return f[1]; } return (M().stock_zh || {})[c] || ""; };
  let QUOTES = store.get("stock.last", {});
  let DIV = null;
  const loadDiv = () => (DIV ? Promise.resolve(DIV) : api("dividends").then(d => (DIV = d.rows || [])));
  // 盤中（週一到五 9:00～13:35）才需要一直更新
  const marketOpen = () => { const n = twNow(), wd = (n.date.getUTCDay() + 6) % 7, t = n.h * 60 + n.mi; return wd < 5 && t >= 540 && t <= 815; };
  const FEE = 0.001425;
  const sellCost = (code, v) => (v <= 0 ? 0 : Math.max(v * FEE, 20) + v * (String(code).startsWith("00") ? 0.001 : 0.003));

  function openStock(from) {
    let edit = false, err = null, timer = null;
    const s = UI.push(pageHtml("股票", from, `<button class="textbtn press" data-ed>編輯</button><button class="iconbtn press" data-add aria-label="加自選股">${icon("plus")}</button>`),
      {onPop: () => clearInterval(timer)});
    const body = $("[data-body]", s);
    $("[data-add]", s).onclick = () => addStockSheet(() => { draw(); load(); });
    $("[data-ed]", s).onclick = () => { edit = !edit; $("[data-ed]", s).textContent = edit ? "完成" : "編輯"; draw(); };
    async function load() {
      const codes = [...new Set([...watchList(), ...(pref("holdings", []) || []).map(h => h.code)])];
      if (!codes.length) { draw(); return; }
      try { const d = await api("quotes", {codes: codes.join(",")}); Object.assign(QUOTES, d.quotes); QUOTES._at = Date.now(); store.set("stock.last", QUOTES); err = null; }
      catch (e) { err = e; }
      draw();
    }
    function draw() {
      const w = watchList(), hold = (pref("holdings", []) || []).filter(h => h && h.code && +h.shares > 0);
      let h = notImported();
      if (edit) {
        h += `<div class="label"><span>自選股（${w.length}）</span><span>排順序、拿掉</span></div><div class="cardlist">${w.map((c, i) => `<div class="erow"><span class="ic c4">${esc(c.slice(0, 2))}</span><b>${esc(c)} ${esc(stockName(c) || (QUOTES[c] || {}).name || "")}</b>
          <span class="acts"><button data-mv="${i}|-1" aria-label="往上移"${i ? "" : " disabled"}>${icon("up")}</button><button data-mv="${i}|1" aria-label="往下移"${i < w.length - 1 ? "" : " disabled"}>${icon("down")}</button>
          <button class="del" data-rm="${i}" aria-label="拿掉">${icon("x")}</button></span></div>`).join("") || '<div class="cap">還沒有自選股</div>'}</div>`;
        body.innerHTML = h;
        $$("[data-mv]", body).forEach(b => b.onclick = () => { const [i, d] = b.dataset.mv.split("|").map(Number), a = [...watchList()]; [a[i], a[i + d]] = [a[i + d], a[i]]; setPref("watch", a); draw(); });
        $$("[data-rm]", body).forEach(b => b.onclick = () => { const a = [...watchList()]; const c = a.splice(+b.dataset.rm, 1)[0]; setPref("watch", a); UI.toast(`已拿掉 ${c}`); draw(); });
        return;
      }
      // 持股合計
      if (hold.length) {
        let val = 0, cost = 0, today = 0, miss = 0;
        hold.forEach(x => { const q = QUOTES[x.code]; if (!q || !q.price) { miss++; return; } const v = q.price * x.shares; val += v; cost += (+x.cost || 0) * x.shares; today += (q.price - (q.prev || q.price)) * x.shares; });
        const pnl = val - cost;
        h += `<div class="label" style="margin-top:4px"><span>我的持股（${hold.length} 檔）</span><span>漲紅跌綠</span></div><div class="kv"><div><span>總市值</span><b>${fmt(val)}</b></div>
          <div><span>未實現損益</span><b class="${upCls(pnl)}">${pnl > 0 ? "+" : ""}${fmt(pnl)}</b><span class="${upCls(pnl)}">${cost ? (pnl / cost * 100).toFixed(2) + "%" : ""}</span></div>
          <div><span>今天</span><b class="${upCls(today)}">${today > 0 ? "+" : ""}${fmt(today)}</b></div></div>${miss ? `<div class="cap">有 ${miss} 檔查不到報價，沒算進去</div>` : ""}`;
      }
      h += `<div class="label"><span>自選股</span><span>${QUOTES._at ? UI.ago(QUOTES._at) : ""}${marketOpen() ? "・盤中每 30 秒更新" : ""}</span></div>`;
      if (err && !QUOTES._at) h += UI.errHtml(err, load);
      if (!w.length) h += `<div class="empty"><div class="big">📈</div><b>還沒有自選股</b><p>按右上 ＋ 從熱門 ETF、個股挑，或打代號。</p></div>`;
      else h += `<div class="cardlist">${w.map(c => {
        const q = QUOTES[c];
        if (!q) return `<button class="stk press" data-c="${esc(c)}"><span class="w"><b>${esc(stockName(c) || c)}</b><span>${esc(c)}</span></span><span class="p"><span class="spin"></span></span></button>`;
        const diff = q.price && q.prev ? q.price - q.prev : 0, pct = q.prev ? diff / q.prev * 100 : 0;
        return `<button class="stk press" data-c="${esc(c)}"><span class="w"><b>${esc(q.name || stockName(c) || c)}</b><span>${esc(c)}・${esc(q.market || "")}${q.volume ? `・量 ${fmt(q.volume)} 張` : ""}</span></span>
          <span class="p"><b class="${upCls(diff)}">${q.price ? fmtN(q.price) : "—"}</b><span class="${upCls(diff)}">${arrow(diff)} ${fmtN(Math.abs(diff))}（${pct > 0 ? "+" : ""}${pct.toFixed(2)}%）</span></span></button>`;
      }).join("")}</div>`;
      // 自選股的除權息
      const wset = new Set(w), today = twNow().iso;
      const dv = (DIV || []).filter(x => wset.has(x.code) && x.date >= today);
      if (dv.length) h += `<div class="label"><span>自選股快要除權息</span></div><div class="list">${dv.slice(0, 6).map(x => { const nd = diffDays(dayOf(x.date), twNow().date);
        return `<div class="alert amber"><b>${esc(x.code)} ${esc(x.name)}　${md(dayOf(x.date))} 除${esc(x.kind)}</b><div class="s">${x.cash ? `現金股利 ${+(+x.cash).toFixed(4)} 元` : ""}${x.stock ? `・每張配 ${+(x.stock * 1000).toFixed(2)} 股` : ""}・${nd === 0 ? "就是今天" : `還有 ${nd} 天`}</div></div>`; }).join("")}</div>`;
      h += `<div class="cap">點一支看走勢、持股和股利・資料：證交所／櫃買中心${(Object.values(QUOTES).find(q => q && q.time) || {}).time ? "・資料時間 " + esc(Object.values(QUOTES).find(q => q && q.time).time) : ""}</div>`;
      body.innerHTML = h;
      $$("[data-c]", body).forEach(b => b.onclick = () => openStockDetail(b.dataset.c, () => { draw(); load(); }));
      UI.bindRetry(body, load);
    }
    UI.ptr($(".scroll", s), load);
    timer = setInterval(() => { if (document.visibilityState === "visible" && UI.topScreen() === s && marketOpen() && !edit) load(); }, 30000);
    ready(body).then(() => { draw(); load(); loadDiv().then(draw, () => {}); });
  }
  // 加自選股：搜尋（代號或名稱）＋熱門 ETF／個股方塊＋最近看過；打的代號不在清單也可以加
  function addStockSheet(onAdd) {
    const sh = UI.sheet("加自選股", `<form class="field" data-f>${icon("search")}<input type="search" placeholder="代號或名稱，例如 2330、高股息" aria-label="找股票" enterkeyhint="search"></form><div data-list></div>`);
    const list = $("[data-list]", sh), inp = $("input", sh);
    function draw(q) {
      q = (q || "").trim().toUpperCase();
      const w = new Set(watchList()), recent = store.get("stock.recent", []);
      const hit = (c, n) => !q || c.includes(q) || String(n).toUpperCase().includes(q);
      const tile = (c, n) => `<button class="tile press" data-c="${esc(c)}" aria-pressed="${w.has(c)}" style="font-size:14px">${esc(c)}<br><small style="font-weight:500">${esc(n || stockName(c))}</small></button>`;
      let h = "";
      if (!q && recent.length) h += `<div class="grouph">最近看過</div><div class="tiles">${recent.map(c => tile(c, stockName(c))).join("")}</div>`;
      Object.entries(M().stocks || {}).forEach(([g, cs]) => { const f = cs.filter(([c, n]) => hit(c, n)); if (f.length) h += `<div class="grouph">${esc(g)}</div><div class="tiles">${f.map(([c, n]) => tile(c, n)).join("")}</div>`; });
      if (q && /^[0-9A-Z]{4,8}$/.test(q) && !Object.values(M().stocks || {}).some(cs => cs.some(x => x[0] === q))) h += `<div class="grouph">用代號加</div><div class="tiles">${tile(q, "")}</div>`;
      if (!h) h = `<div class="note">找不到「${esc(q)}」。可以直接打 4～6 碼股票代號（例如 2330、00878）。</div>`;
      list.innerHTML = h + `<div class="cap">已經在自選股的會反白，再點一次可以拿掉</div>`;
      $$("[data-c]", list).forEach(b => b.onclick = () => {
        const c = b.dataset.c, a = watchList();
        if (a.includes(c)) { setPref("watch", a.filter(x => x !== c)); UI.toast(`已拿掉 ${c}`); }
        else { setPref("watch", [...a, c]); UI.toast(`已加入自選股：${c} ${stockName(c)}`); }
        draw(inp.value); onAdd && onAdd();
      });
    }
    inp.oninput = () => draw(inp.value);
    $("[data-f]", sh).onsubmit = e => { e.preventDefault(); inp.blur(); };
    draw("");
  }
  // 簡單線圖（SVG）：values 是收盤價，labels 是日期
  function lineChart(values, labels, color) {
    const W = 340, H = 170, pl = 6, pr = 42, pt = 10, pb = 20;
    const lo = Math.min(...values), hi = Math.max(...values);
    const pad = hi - lo ? 0 : Math.abs(hi) * 0.05 || 1;   // 全部一樣（例如油價幾週沒調）時線畫在中間
    const top_ = hi + pad, span = top_ - (lo - pad);
    const x = i => pl + i * (W - pl - pr) / Math.max(1, values.length - 1), y = v => pt + (top_ - v) / span * (H - pt - pb);
    const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="走勢圖，最高 ${hi}，最低 ${lo}">
      <line class="gl" x1="${pl}" x2="${W - pr}" y1="${y(hi)}" y2="${y(hi)}"/><line class="gl" x1="${pl}" x2="${W - pr}" y1="${y(lo)}" y2="${y(lo)}"/>
      <polygon class="ar" fill="${color}" points="${x(0)},${H - pb} ${pts} ${x(values.length - 1)},${H - pb}"/>
      <polyline class="ln" stroke="${color}" points="${pts}"/>
      <text x="${W - pr + 4}" y="${y(hi) + 4}">${fmtN(hi)}</text>${hi !== lo ? `<text x="${W - pr + 4}" y="${y(lo) + 4}">${fmtN(lo)}</text>` : ""}
      <text x="${pl}" y="${H - 4}">${esc(String(labels[0] || "").slice(5))}</text><text x="${W - pr}" y="${H - 4}" text-anchor="end">${esc(String(labels[labels.length - 1] || "").slice(5))}</text></svg>`;
  }
  function openStockDetail(code, onChange) {
    let rng = store.get("stock.rng", "3mo"), d, err;
    const s = UI.push(pageHtml(stockName(code) || code, "股票", `<button class="iconbtn press" data-star aria-label="自選股">${icon("starO")}</button>`), {onPop: onChange});
    const body = $("[data-body]", s), star = $("[data-star]", s);
    store.set("stock.recent", [code, ...store.get("stock.recent", []).filter(c => c !== code)].slice(0, 8));
    const drawStar = () => { const on = watchList().includes(code); star.innerHTML = icon(on ? "star" : "starO"); star.style.color = on ? "var(--led)" : ""; star.setAttribute("aria-label", on ? "從自選股拿掉" : "加入自選股"); };
    star.onclick = () => { const a = watchList(); setPref("watch", a.includes(code) ? a.filter(c => c !== code) : [...a, code]); UI.toast(a.includes(code) ? "已從自選股拿掉" : "已加入自選股"); drawStar(); };
    async function load(refresh) {
      try { d = await api("stock", {code, rng, refresh: refresh ? 1 : ""}); err = null; } catch (e) { d = null; err = e; }
      draw();
    }
    function draw() {
      if (d === undefined) { body.innerHTML = skel(3); return; }
      if (!d) { body.innerHTML = UI.errHtml(err, () => load(true)); UI.bindRetry(body, () => load(true)); return; }
      const diff = d.price - d.prev, pct = d.prev ? diff / d.prev * 100 : 0, col = diff >= 0 ? "var(--hot)" : "var(--ok)";
      let h = `<div class="card"><div class="small muted">${esc(d.code)} ${esc(d.name || "")}</div><div class="bigprice"><b class="${upCls(diff)}">${fmtN(d.price)}</b>
        <span class="${upCls(diff)}">${arrow(diff)} ${fmtN(Math.abs(diff))}（${pct > 0 ? "+" : ""}${pct.toFixed(2)}%）</span></div>
        <div class="seg sm" style="margin:12px 0 6px">${Object.entries(M().stock_ranges || {"1個月": "1mo", "3個月": "3mo", "6個月": "6mo", "1年": "1y"}).map(([t, v]) => `<button aria-pressed="${v === rng}" data-r="${v}">${t}</button>`).join("")}</div>
        ${(d.values || []).length > 1 ? lineChart(d.values, d.labels, (d.values[d.values.length - 1] >= d.values[0]) ? "#d8413c" : "#2e7d32") : `<div class="cap">這個區間沒有走勢資料</div>`}</div>
        <div class="kv" style="margin-top:10px"><div><span>昨收</span><b>${fmtN(d.prev)}</b></div><div><span>今天最高</span><b>${d.high ? fmtN(d.high) : "—"}</b></div><div><span>今天最低</span><b>${d.low ? fmtN(d.low) : "—"}</b></div>
          <div><span>成交量</span><b>${d.volume ? fmt(d.volume) : "—"}</b><span>張</span></div><div><span>52 週最高</span><b>${d.hi52 ? fmtN(d.hi52) : "—"}</b></div><div><span>52 週最低</span><b>${d.lo52 ? fmtN(d.lo52) : "—"}</b></div></div>`;
      // 我的持股
      const hold = (pref("holdings", []) || []).find(x => x.code === code);
      h += `<div class="label"><span>我的持股</span><button data-hold>${hold ? "修改" : "＋ 設定持股"}</button></div>`;
      if (hold && +hold.shares > 0) {
        const val = d.price * hold.shares, cost = (+hold.cost || 0) * hold.shares, pnl = val - cost, net = pnl - sellCost(code, val);
        h += `<div class="kv"><div><span>股數</span><b>${fmt(hold.shares)}</b><span>${hold.shares >= 1000 ? (hold.shares / 1000).toFixed(hold.shares % 1000 ? 2 : 0) + " 張" : "零股"}</span></div>
          <div><span>平均成本</span><b>${fmtN(hold.cost)}</b></div><div><span>市值</span><b>${fmt(val)}</b></div>
          <div><span>未實現損益</span><b class="${upCls(pnl)}">${pnl > 0 ? "+" : ""}${fmt(pnl)}</b><span class="${upCls(pnl)}">${cost ? (pnl / cost * 100).toFixed(2) + "%" : ""}</span></div>
          <div><span>扣稅費入袋</span><b class="${upCls(net)}">${net > 0 ? "+" : ""}${fmt(net)}</b></div><div><span>今天</span><b class="${upCls(diff)}">${diff > 0 ? "+" : ""}${fmt(diff * hold.shares)}</b></div></div>
          <div class="cap">「扣稅費入袋」＝賣掉要付手續費 0.1425%（最低 20 元，沒算折扣）和證交稅（ETF 0.1%、股票 0.3%）後</div>`;
      } else h += `<div class="cap" style="margin-top:0">輸入股數和平均成本，就會算出損益</div>`;
      // 股利
      h += `<div class="label"><span>除權息</span><span>證交所、櫃買中心預告</span></div><div data-div>${DIV ? divHtml() : skel(1)}</div>`;
      h += `<div class="src">📡 ${esc(d.src || "")}・資料時間 ${esc(d.asof || "—")}・查詢 ${esc(d.asked || "")}・漲紅跌綠</div>`;
      body.innerHTML = h;
      $$("[data-r]", body).forEach(b => b.onclick = () => { rng = b.dataset.r; store.set("stock.rng", rng); load(); });
      $("[data-hold]", body).onclick = () => holdSheet(code, d.price, draw);
    }
    function divHtml() {
      const rows = (DIV || []).filter(x => x.code === code);
      if (!rows.length) return `<div class="note">最近沒有這支的除權息公告（預告表通常在除權息日前一、兩週才會出現）。</div>`;
      return `<div class="list">${rows.map(x => { const nd = diffDays(dayOf(x.date), twNow().date);
        return `<div class="alert ${nd >= 0 ? "amber" : ""}"><b>${md(dayOf(x.date))}（${wdOf(dayOf(x.date))}）除${esc(x.kind)}</b><div class="s">${x.cash ? `現金股利 ${+(+x.cash).toFixed(4)} 元${d && d.price ? `・單次殖利率 ${(x.cash / d.price * 100).toFixed(2)}%` : ""}` : ""}${x.stock ? `・每張配 ${+(x.stock * 1000).toFixed(2)} 股` : ""}・${nd < 0 ? "已除" : nd === 0 ? "就是今天" : `還有 ${nd} 天`}</div></div>`; }).join("")}</div>`;
    }
    drawStar();
    UI.ptr($(".scroll", s), () => load(true));
    draw(); load();
    loadDiv().then(() => { const el = $("[data-div]", body); if (el) el.innerHTML = divHtml(); }, () => { const el = $("[data-div]", body); if (el) el.innerHTML = `<div class="note">除權息資料暫時抓不到。</div>`; });
  }
  // 設定持股：股數（1 張＝1000 股）、平均成本（可以有小數），共用一個數字鍵盤
  function holdSheet(code, price, after) {
    const all = pref("holdings", []) || [], i = all.findIndex(x => x.code === code), e = i >= 0 ? all[i] : null;
    const sh_ = {v: e ? String(Math.round(e.shares)) : "", max: 9}, co = {v: e && e.cost ? String(+e.cost) : "", max: 8, dot: true};
    let cur = "sh";
    const sh = UI.sheet(`我的持股・${code}`, `<div class="fieldrow"><button data-f="sh"><span>股數</span><b data-v="sh"></b></button><button data-f="co"><span>平均成本（每股）</span><b data-v="co"></b></button></div>
      <div class="chips scrollx" data-q></div><div data-pad></div>
      <button class="btn block press" data-save>儲存</button>${e ? `<button class="btn danger block press" data-del style="margin-top:8px">${icon("trash")}刪掉這筆持股</button>` : ""}`);
    function draw() {
      $("[data-v=sh]", sh).textContent = sh_.v ? showNum(sh_.v) : "—";
      $("[data-v=co]", sh).textContent = co.v ? showNum(co.v) : "—";
      $$("[data-f]", sh).forEach(b => b.setAttribute("aria-pressed", b.dataset.f === cur));
      $("[data-q]", sh).innerHTML = cur === "sh" ? [1000, 2000, 5000, 10000, 100, 500].map(v => `<button class="chip press" data-qv="${v}">${v >= 1000 ? v / 1000 + " 張" : v + " 股"}</button>`).join("")
        : price ? `<button class="chip press" data-qv="${price}">用現價 ${fmtN(price)}</button>` : "";
      $$("[data-qv]", sh).forEach(b => b.onclick = () => { (cur === "sh" ? sh_ : co).v = b.dataset.qv; draw(); });
    }
    function pad() { const st = cur === "sh" ? sh_ : co; $("[data-pad]", sh).innerHTML = keysHtml(st); bindKeys($("[data-pad]", sh), st, draw); draw(); }
    $$("[data-f]", sh).forEach(b => b.onclick = () => { cur = b.dataset.f; pad(); });
    $("[data-save]", sh).onclick = () => {
      const shares = Math.round(+sh_.v), cost = +co.v || 0;
      const a = (pref("holdings", []) || []).filter(x => x.code !== code);
      if (shares > 0) a.push({code, shares, cost});
      setPref("holdings", a); UI.closeSheet(); UI.toast(shares > 0 ? "已儲存持股" : "已拿掉持股"); after();
    };
    twoTap($("[data-del]", sh), () => { setPref("holdings", (pref("holdings", []) || []).filter(x => x.code !== code)); UI.closeSheet(); UI.toast("已刪掉持股"); after(); });
    pad();
  }

  // ════════════════════════════════════════════════════════════════════
  //  匯率：銀行牌告（現鈔／即期）＋換算（數字鍵盤抽屜）
  // ════════════════════════════════════════════════════════════════════
  const FX_ORDER = ["USD", "JPY", "EUR", "CNY", "HKD", "KRW", "GBP", "AUD", "SGD", "THB", "CAD", "CHF", "NZD", "VND", "MYR", "PHP", "IDR", "SEK", "ZAR", "MXN", "DKK", "TRY", "INR"];
  const fxName = c => (M().fx_names || {})[c] || ["💱", c];
  let BANK = store.get("fx.last", null);
  function openFx(from) {
    let err;
    const s = UI.push(pageHtml("匯率", from));
    const body = $("[data-body]", s);
    async function load() {
      const [a, b] = await Promise.allSettled([api("bank"), api("rates")]);
      if (a.status === "fulfilled") {
        BANK = a.value; BANK._at = Date.now(); err = null;
        // 牌告沒有的常用幣別（韓元、越南盾）用國際中間價估算（跟舊版「中間價換算」同一個來源）
        const mid = b.status === "fulfilled" ? b.value.rates || {} : {};
        ["KRW", "VND"].forEach(c => { if (!BANK.rates[c] && mid[c]) { const v = +(1 / mid[c]).toPrecision(4); BANK.rates[c] = {mid: [v, v]}; } });
        store.set("fx.last", BANK);
      } else err = a.reason;
      draw();
    }
    function draw() {
      if (!BANK) { body.innerHTML = err ? UI.errHtml(err, load) : skel(4); UI.bindRetry(body, load); return; }
      const r = BANK.rates || {}, fav = pref("fx_cur", "USD");
      const codes = Object.keys(r).sort((a, b) => (FX_ORDER.indexOf(a) + 1 || 99) - (FX_ORDER.indexOf(b) + 1 || 99));
      if (codes.includes(fav)) codes.splice(codes.indexOf(fav), 1), codes.unshift(fav);
      const cell = (x, t) => (x ? `<span class="c">${fmtR(x[1])}<small>${t}・買 ${fmtR(x[0])}</small></span>` : `<span class="c muted" style="font-size:13px">—<small>${t}</small></span>`);
      body.innerHTML = (err ? UI.errHtml(err, load) : "") + `<div class="note">大字是<b>你買外幣</b>的價（銀行賣出），小字「買」是<b>你換回台幣</b>的價（銀行買入）。點一個幣別可以換算。</div>
        <div class="cardlist">${codes.map(c => { const [f, nm] = fxName(c); return `<button class="fxrow press" data-c="${c}"><span class="w"><b>${f} ${esc(nm)}</b><span>${c}${c === fav ? "・上次換算" : ""}</span></span>
          ${r[c].mid ? `<span class="c" style="grid-column:span 2">${fmtR(r[c].mid[0])}<small>國際中間價（估算，銀行沒有牌告）</small></span>` : cell(r[c].cash, "現鈔") + cell(r[c].spot, "即期")}</button>`; }).join("")}</div>
        <div class="src">📡 ${esc(BANK.bank || "")}牌告・${esc(BANK.time || "")} 查詢${BANK._at ? "・" + UI.ago(BANK._at) : ""}・各家銀行牌告差距通常很小</div>`;
      $$("[data-c]", body).forEach(b => b.onclick = () => fxSheet(b.dataset.c));
      UI.bindRetry(body, load);
    }
    // 換算：我要買／賣外幣、現鈔／即期、輸入外幣或台幣（另一邊自動算）
    function fxSheet(c) {
      setPref("fx_cur", c);
      const rr = BANK.rates[c], kinds = ["cash", "spot", "mid"].filter(k => rr[k]);
      let buy = store.get("fx.buy", true), kind = kinds.includes(store.get("fx.kind", "cash")) ? store.get("fx.kind", "cash") : kinds[0], side = "fx";
      const st = {v: "", max: 9, dot: true};
      const [f, nm] = fxName(c);
      const sh = UI.sheet(`${f} ${nm}換算`, `<div class="seg" style="margin-bottom:8px">${[[1, `我要買${nm}`], [0, `我要賣${nm}`]].map(([v, t]) => `<button aria-pressed="${!!v === buy}" data-b="${v}">${t}</button>`).join("")}</div>
        ${kinds.length > 1 ? `<div class="seg sm" style="margin-bottom:10px">${kinds.map(k => `<button aria-pressed="${k === kind}" data-k2="${k}">${k === "cash" ? "💵 現鈔" : "🏦 即期（帳戶）"}</button>`).join("")}</div>` : ""}
        <div class="fieldrow"><button data-side="fx"><span>${esc(nm)}（${c}）</span><b data-v="fx"></b></button><button data-side="tw"><span>台幣（NT$）</span><b data-v="tw"></b></button></div>
        <div class="fxres" data-res></div><div class="chips scrollx" data-q></div>${keysHtml(st)}`);
      function draw2() {
        const rate = rr[kind][buy ? 1 : 0], v = +st.v || 0;
        const fx = side === "fx" ? v : v / rate, tw = side === "tw" ? v : v * rate;
        $("[data-v=fx]", sh).textContent = side === "fx" ? showNum(st.v) : fmtN(fx, c === "JPY" || c === "KRW" || c === "VND" || c === "IDR" ? 0 : 2);
        $("[data-v=tw]", sh).textContent = side === "tw" ? showNum(st.v) : fmt(tw);
        $$("[data-side]", sh).forEach(b => b.setAttribute("aria-pressed", b.dataset.side === side));
        $("[data-res]", sh).innerHTML = `<span>${buy ? (side === "fx" ? `買 ${showNum(st.v)} ${c} 要準備` : `${showNum(st.v)} 台幣可以買到`) : (side === "fx" ? `賣 ${showNum(st.v)} ${c} 可以拿回` : `要拿到 ${showNum(st.v)} 台幣得賣`)}</span>
          <b>${side === "fx" ? `NT$ ${fmt(tw)}` : `${fmtN(fx, 2)} ${c}`}</b><span>匯率 ${fmtR(rate)}${kind === "mid" ? "（國際中間價，實際到銀行換會差一點）" : `（銀行${buy ? "賣出" : "買入"}價・${kind === "cash" ? "現鈔" : "即期"}）`}</span>`;
        const qs = side === "fx" ? (c === "JPY" ? [10000, 30000, 50000, 100000] : c === "KRW" ? [100000, 300000, 500000, 1000000] : [100, 500, 1000, 3000, 5000]) : [1000, 5000, 10000, 30000, 50000];
        $("[data-q]", sh).innerHTML = qs.map(v => `<button class="chip press" data-qv="${v}">${fmt(v)}</button>`).join("");
        $$("[data-qv]", sh).forEach(b => b.onclick = () => { st.v = b.dataset.qv; draw2(); });
      }
      bindKeys(sh, st, draw2);
      $$("[data-b]", sh).forEach(b => b.onclick = () => { buy = b.dataset.b === "1"; store.set("fx.buy", buy); $$("[data-b]", sh).forEach(x => x.setAttribute("aria-pressed", x === b)); draw2(); });
      $$("[data-k2]", sh).forEach(b => b.onclick = () => { kind = b.dataset.k2; store.set("fx.kind", kind); $$("[data-k2]", sh).forEach(x => x.setAttribute("aria-pressed", x === b)); draw2(); });
      $$("[data-side]", sh).forEach(b => b.onclick = () => { if (side !== b.dataset.side) { side = b.dataset.side; st.v = ""; draw2(); } });
      st.v = side === "fx" ? (c === "JPY" ? "10000" : c === "KRW" ? "100000" : "1000") : "";
      draw2();
    }
    UI.ptr($(".scroll", s), load);
    ready(body).then(() => { draw(); load(); });
  }

  // ════════════════════════════════════════════════════════════════════
  //  油價：中油這週牌價、跟上週比、走勢、加油試算
  // ════════════════════════════════════════════════════════════════════
  function openOil(from) {
    let oil = store.get("oil.last", null), hist = null, err, fuel = store.get("oil.fuel", 1), lit = store.get("oil.lit", 30);
    const s = UI.push(pageHtml("油價", from));
    const body = $("[data-body]", s);
    const names = () => (M().oil_names || ["92 無鉛汽油", "95 無鉛汽油", "98 無鉛汽油", "超級柴油"]).map(x => x.replace(" 無鉛汽油", " 無鉛").replace("超級", ""));
    async function load() {
      const [a, b] = await Promise.allSettled([api("oil"), api("oil_hist")]);
      if (a.status === "fulfilled") { oil = a.value; store.set("oil.last", oil); err = null; } else err = a.reason;
      if (b.status === "fulfilled") hist = b.value.rows;
      draw();
    }
    function draw() {
      if (!oil) { body.innerHTML = err ? UI.errHtml(err, load) : skel(3); UI.bindRetry(body, load); return; }
      const nm = names();
      // 跟上一次調價比（歷史表第 2 筆）；沒有歷史就用 oil.prev
      const prev = hist && hist[1] ? hist[1].prices : oil.prev;
      let h = `<div class="label" style="margin-top:4px"><span>中油這週牌價（元／公升）</span><span>${esc(oil.date)} 起</span></div><div class="oilgrid">${nm.map((n, i) => {
        const p = oil.prices[i], pv = prev ? prev[i] : null, ch = pv ? p - pv : 0;
        return `<div><span>${esc(n)}</span><b>${p.toFixed(1)}</b><em class="${upCls(ch)}">${!pv ? "" : Math.abs(ch) < 0.05 ? "跟上週一樣" : `比上週${ch > 0 ? "漲" : "跌"} ${Math.abs(ch).toFixed(1)}`}</em></div>`; }).join("")}</div>`;
      if (hist && hist.length > 2) {
        const rows = [...hist].reverse(), vals = rows.map(r => r.prices[fuel]);
        h += `<div class="label"><span>最近 ${rows.length} 週牌價</span></div><div class="card"><div class="seg sm" style="margin-bottom:8px">${nm.map((n, i) => `<button aria-pressed="${i === fuel}" data-fu="${i}">${esc(n.split(" ")[0])}</button>`).join("")}</div>
          ${lineChart(vals, rows.map(r => r.date.replace(/^(\d+)\//, (m0, y) => (+y + 1911) + "/")), "#d08a00")}</div>`;
      }
      // 加油試算
      h += `<div class="label"><span>加油試算</span></div><div class="card"><div class="chips scrollx" style="margin-bottom:10px">${[10, 20, 30, 40, 50].map(v => `<button class="chip press" aria-pressed="${v === lit}" data-l="${v}">${v} 公升</button>`).join("")}</div>
        <div class="kv k2">${nm.map((n, i) => `<div><span>${esc(n)}</span><b>${fmt(lit * oil.prices[i])}</b><span>元</span></div>`).join("")}</div></div>`;
      h += `<div class="src">資料來源：${esc(oil.src || "台灣中油")}（每週日晚上公布、週一凌晨生效）</div>`;
      body.innerHTML = h;
      $$("[data-fu]", body).forEach(b => b.onclick = () => { fuel = +b.dataset.fu; store.set("oil.fuel", fuel); draw(); });
      $$("[data-l]", body).forEach(b => b.onclick = () => { lit = +b.dataset.l; store.set("oil.lit", lit); draw(); });
    }
    UI.ptr($(".scroll", s), load);
    draw(); load();
  }

  // ════════════════════════════════════════════════════════════════════
  //  發票對獎：這期號碼、數字鍵盤打末 3 碼即時判斷、貼上多張、拍 QR Code、記帳裡的發票
  // ════════════════════════════════════════════════════════════════════
  const TIERS = [[8, "頭獎", 200000], [7, "二獎", 40000], [6, "三獎", 10000], [5, "四獎", 4000], [4, "五獎", 1000], [3, "六獎", 200]];
  function checkInv(num, p) {   // 跟 core.check_invoice 一樣
    const d = String(num).replace(/\D/g, ""), F = p.first || [], ex = p.extra || [];
    if (d.length === 3) {
      if (F.some(f => f.endsWith(d)) || ex.includes(d)) return {ok: true, prize: "末三碼相符", amount: 200, note: "至少中六獎 200 元！接著從頭打完整 8 碼，看有沒有更大的獎"};
      return {ok: false, prize: "沒中", amount: 0, note: [...(p.special || []), ...(p.grand || [])].some(x => x.endsWith(d)) ? "末三碼跟特別獎或特獎一樣，接著從頭打完整 8 碼確認" : ""};
    }
    if (d.length !== 8) return {ok: false, prize: "格式不對", amount: 0, note: "請打 8 碼發票號碼或末 3 碼"};
    if ((p.special || []).includes(d)) return {ok: true, prize: "特別獎", amount: 10000000, note: "恭喜！請盡快兌獎"};
    if ((p.grand || []).includes(d)) return {ok: true, prize: "特獎", amount: 2000000, note: "恭喜！請盡快兌獎"};
    let best = null;
    for (const f of F) for (const [k, name, amt] of TIERS) if (d.slice(-k) === f.slice(-k)) { if (!best || amt > best[1]) best = [name, amt]; break; }
    if (ex.includes(d.slice(-3)) && (!best || best[1] < 200)) best = ["增開六獎", 200];
    return best ? {ok: true, prize: best[0], amount: best[1], note: "請核對發票，到郵局或銀行兌獎"} : {ok: false, prize: "沒中", amount: 0, note: ""};
  }
  const prizeText = a => (a >= 10000 ? `${a / 10000} 萬元` : `${fmt(a)} 元`);
  // 發票日期 → 哪一期（民國年、結束月），找不到就是還沒開獎或太舊
  function periodFor(iso, ps) {
    const dt = dayOf(iso), m = dt.getUTCMonth() + 1, roc = dt.getUTCFullYear() - 1911, mEnd = m + (m % 2);
    const p = ps.find(x => x.roc === roc && x.m_end === mEnd);
    if (p) return {p};
    const newest = ps.reduce((a, x) => (x.roc * 100 + x.m_end > a ? x.roc * 100 + x.m_end : a), 0);
    return {wait: roc * 100 + mEnd > newest, title: `${roc}年 ${String(mEnd - 1).padStart(2, "0")}~${String(mEnd).padStart(2, "0")}月`};
  }
  function openInvoice(from) {
    let ps = store.get("inv.last", null), err, pi = 0, scanned = [];
    const st = {v: "", max: 8, raw: true};
    let res = null, fresh = false, mode = 3;
    const history = [];
    const s = UI.push(pageHtml("發票對獎", from));
    const body = $("[data-body]", s);
    async function load() {
      try { ps = await api("invoice"); store.set("inv.last", ps); err = null; } catch (e) { err = e; }
      draw();
    }
    const hl = (num, k) => `${esc(num.slice(0, -k))}<i>${esc(num.slice(-k))}</i>`;
    function draw() {
      if (!ps) { body.innerHTML = err ? UI.errHtml(err, load) : skel(3); UI.bindRetry(body, load); return; }
      const p = ps[pi], n = twNow(), inv = L.nextInvoiceDraw(n), dd = diffDays(inv.date, n.date), expired = n.iso > p.claim_end;
      let h = `<div class="hint" style="margin-bottom:10px"><div class="big">${dd === 0 ? "今天" : `${dd}<small>天</small>`}</div><p><b>下次開獎 ${md(inv.date)}（${wdOf(inv.date)}）</b><br>${esc(inv.period)}的發票</p></div>`;
      h += `<div class="seg sm" style="margin-bottom:10px">${ps.slice(0, 3).map((x, i) => `<button aria-pressed="${i === pi}" data-p="${i}">${esc(x.title)}</button>`).join("")}</div>`;
      h += `<div class="card invnums"><div class="n"><span>特別獎 1,000 萬</span><b>${p.special.map(x => hl(x, 3)).join(" ")}</b></div>
        <div class="n"><span>特獎 200 萬</span><b>${p.grand.map(x => hl(x, 3)).join(" ")}</b></div>
        ${p.first.map((x, i) => `<div class="n"><span>${i ? "" : "頭獎 20 萬（末 3 碼中就有 200 元）"}</span><b>${hl(x, 3)}</b></div>`).join("")}
        ${p.extra.length ? `<div class="n"><span>增開六獎 200 元</span><b>${p.extra.map(x => `<i>${esc(x)}</i>`).join(" ")}</b></div>` : ""}
        <div class="small ${expired ? "upc" : "muted"}">領獎期間 ${esc(p.claim_start.replace(/-/g, "/"))}～${esc(p.claim_end.replace(/-/g, "/"))}${expired ? "・已經過了" : ""}</div></div>`;
      // 數字鍵盤對獎
      h += `<div class="label"><span>對獎</span><span>末 3 碼中了會請你打完整 8 碼</span></div><div class="card invpad" data-pad></div>`;
      if (history.length) h += `<div class="label"><span>剛剛對過</span><button data-clrh>清掉</button></div><div class="cardlist">${history.slice(0, 10).map(x => `<div class="rowi" style="grid-template-columns:1fr auto"><span class="w"><b class="num" style="font-size:20px;letter-spacing:2px">${esc(x.num)}</b><span>${esc(x.r.note || "")}</span></span><span class="m" style="font-size:16px;${x.r.ok ? "color:var(--hot)" : "color:var(--muted)"}">${x.r.ok ? "🎉 " + esc(x.r.prize) : "沒中"}</span></div>`).join("")}</div>`;
      // 拍 QR、貼上多張
      h += `<div class="label"><span>其他對獎方式</span></div><div class="cardlist">
        <label class="rowlink press" style="cursor:pointer"><span class="w"><b>📷 拍發票 QR Code</b><span>拍電子發票左邊的 QR Code，自動對到正確的期別（可以一次選好幾張照片）</span></span><span class="chev">${icon("chev")}</span>
          <input type="file" accept="image/*" multiple data-scan hidden></label>
        <button class="rowlink press" data-paste><span class="w"><b>📋 貼上很多張</b><span>每行一張，8 碼或末 3 碼</span></span><span class="chev">${icon("chev")}</span></button></div><div data-scanres></div>`;
      const mine = (pref("ledger", []) || []).filter(x => x && x.inv && x.d);
      if (mine.length) {
        const rows = mine.slice(-30).reverse().map(x => { const pf = periodFor(x.d, ps); return {x, pf, r: pf.p ? checkInv(String(x.inv).slice(2), pf.p) : null}; });
        const wins = rows.filter(r => r.r && r.r.ok);
        h += `<div class="label"><span>記帳裡的發票（${mine.length}）</span><span>${wins.length ? `🎉 中了 ${wins.length} 張` : "目前沒有中獎"}</span></div><div class="cardlist">${rows.slice(0, 15).map(({x, pf, r}) =>
          `<div class="rowi" style="grid-template-columns:1fr auto"><span class="w"><b>${esc(x.inv)}</b><span>${esc(String(x.d).slice(5).replace("-", "/"))}・${esc(pf.p ? pf.p.title : pf.title)}${x.note ? "・" + esc(x.note) : ""}</span></span>
          <span class="m" style="font-size:15px;${r && r.ok ? "color:var(--hot)" : "color:var(--muted)"}">${r ? (r.ok ? "🎉 " + esc(r.prize) : "沒中") : pf.wait ? "還沒開獎" : "太舊"}</span></div>`).join("")}</div>`;
      }
      h += `<div class="src">資料來源：財政部稅務入口網（統一發票中獎號碼）</div>`;
      body.innerHTML = h;
      $$("[data-p]", body).forEach(b => b.onclick = () => { pi = +b.dataset.p; st.v = ""; res = null; fresh = false; draw(); });
      const ch = $("[data-clrh]", body); if (ch) ch.onclick = () => { history.length = 0; draw(); };
      $("[data-paste]", body).onclick = pasteSheet;
      $("[data-scan]", body).onchange = ev => scan(ev.target.files);
      drawScan();
      padDraw();
    }
    // 模式：mode 3＝打末 3 碼、8＝打完整 8 碼。打滿就馬上對；對完再按數字就是下一張。
    // 末三碼中了（或跟特別獎、特獎末三碼一樣）會自動換成 8 碼模式，讓你從頭打完整號碼看中幾獎。
    function padDraw() {
      const el = $("[data-pad]", body); if (!el) return;
      const v = fresh ? res && res.num || "" : st.v, r = res;
      const cls = r && r.ok ? (r.num && r.num.length === 8 ? "win" : "maybe") : "";
      el.innerHTML = `<div class="seg sm" style="margin-bottom:8px">${[[3, "打末 3 碼"], [8, "打完整 8 碼"]].map(([m, t]) => `<button aria-pressed="${mode === m}" data-mode="${m}">${t}</button>`).join("")}</div>
        <div class="invres ${cls}">${!r ? `<div><b style="color:var(--muted);font-size:16px">${mode === 3 ? "打末 3 碼就會馬上告訴你" : "打完 8 碼就會對"}</b></div>`
        : r.ok ? `<div><b>${r.num.length === 8 ? `🎉 中${esc(r.prize)}！${prizeText(r.amount)}` : "🎉 末三碼中了！"}</b><p>${esc(r.note)}</p></div>`
          : `<div><b>${r.num ? "沒中" : esc(r.prize)}</b><p>${esc(r.note || (r.num ? "換下一張：直接打下一個號碼" : ""))}</p></div>`}</div>
        <div class="amt"><b class="num">${esc(fresh ? v : v.padEnd(Math.max(mode, v.length), "_"))}</b></div>${keysHtml(st)}`;
      $$("[data-mode]", el).forEach(b => b.onclick = () => { mode = +b.dataset.mode; st.v = ""; res = null; fresh = false; padDraw(); });
      bindKeys(el, st, k => {
        if (fresh) { st.v = k === "⌫" || k === "C" ? "" : k; fresh = false; }   // 上一張對完：打下一個數字就是新的一張
        res = null;
        if (st.v.length > mode) st.v = st.v.slice(0, mode);
        if (st.v.length === mode) {
          res = {...checkInv(st.v, ps[pi]), num: st.v};
          history.unshift({num: st.v, r: res}); history.splice(20);
          fresh = true;
          mode = mode === 3 && (res.ok || res.note) ? 8 : 3;
          if (res.ok && navigator.vibrate) navigator.vibrate(res.num.length === 8 ? [80, 60, 80] : 60);
          draw();   // 連「剛剛對過」一起更新
        } else padDraw();
      });
    }
    function pasteSheet() {
      const sh = UI.sheet("貼上很多張", `<textarea class="inl" data-t placeholder="每行一張，例如：&#10;12345678&#10;567" inputmode="numeric"></textarea>
        <button class="btn block press" data-go>對獎</button><div data-out style="margin-top:10px"></div>`);
      $("[data-go]", sh).onclick = () => {
        const p = ps[pi], toks = $("[data-t]", sh).value.split(/[\s,;、]+/).map(t => t.replace(/\D/g, "")).filter(Boolean);
        if (!toks.length) { UI.toast("請先貼上號碼"); return; }
        const rows = toks.map(t => ({t, r: checkInv(t, p)})), wins = rows.filter(x => x.r.ok);
        $("[data-out]", sh).innerHTML = `<div class="invres ${wins.length ? "win" : ""}"><div><b>${wins.length ? `🎉 中了 ${wins.length} 張` : `${rows.length} 張都沒中`}</b><p>${esc(p.title)}</p></div></div>
          <div class="cardlist">${rows.map(x => `<div class="rowi" style="grid-template-columns:1fr auto"><span class="w"><b class="num" style="font-size:19px">${esc(x.t)}</b><span>${esc(x.r.note)}</span></span>
          <span class="m" style="font-size:15px;${x.r.ok ? "color:var(--hot)" : "color:var(--muted)"}">${x.r.ok ? "🎉 " + esc(x.r.prize) : esc(x.r.prize)}</span></div>`).join("")}</div>`;
      };
    }
    // 拍 QR：照片縮小後傳給電腦解 QR Code
    async function scan(files) {
      if (!files || !files.length) return;
      const out = $("[data-scanres]", body);
      out.innerHTML = `<div class="cap"><span class="spin"></span>讀 QR Code 中…</div>`;
      let fails = 0;
      for (const f of files) {
        try {
          const img = await shrink(f, 1800, 0.9);
          const d = await api("inv_scan", null, {img}, 60000);
          if (!d.found.length) fails++;
          d.found.forEach(x => { if (!scanned.some(y => y.track + y.number === x.track + x.number)) scanned.unshift(x); });
        } catch (e) { fails++; }
      }
      drawScan(fails);
    }
    function drawScan(fails) {
      const out = $("[data-scanres]", body); if (!out) return;
      if (!scanned.length) { out.innerHTML = fails ? `<div class="note bad">讀不到發票 QR Code：拍近一點、對焦清楚、避免反光，只拍左邊那個 QR Code 也可以。</div>` : ""; return; }
      const led = pref("ledger", []) || [];
      const rows = scanned.map(x => { const pf = periodFor(x.date, ps); return {x, pf, r: pf.p ? checkInv(x.number, pf.p) : null}; });
      const wins = rows.filter(r => r.r && r.r.ok);
      out.innerHTML = `${fails ? `<div class="note">有 ${fails} 張照片讀不到 QR Code。</div>` : ""}<div class="invres ${wins.length ? "win" : ""}" style="margin-top:10px"><div><b>${wins.length ? `🎉 中了 ${wins.length} 張！` : `掃了 ${rows.length} 張，都沒中`}</b>
        ${wins.length ? `<p>${wins.map(w => `${esc(w.x.track)}-${esc(w.x.number)} ${esc(w.r.prize)}`).join("、")}</p>` : ""}</div></div>
        <div class="cardlist">${rows.map(({x, pf, r}, i) => `<div class="rowi" style="grid-template-columns:1fr auto auto"><span class="w"><b>${esc(x.track)}-${esc(x.number)}</b><span>${esc(String(x.date).replace(/-/g, "/"))}・${esc(pf.p ? pf.p.title : pf.title)}${x.amount ? `・${fmt(x.amount)} 元` : ""}</span></span>
          <span class="m" style="font-size:15px;${r && r.ok ? "color:var(--hot)" : "color:var(--muted)"}">${r ? (r.ok ? "🎉 " + esc(r.prize) : "沒中") : pf.wait ? "還沒開獎" : "太舊"}</span>
          ${x.amount && !led.some(y => y.inv === x.track + x.number) ? `<span class="acts"><button class="textbtn" data-led="${i}">記帳</button></span>` : `<span class="small muted">${x.amount ? "已記帳" : ""}</span>`}</div>`).join("")}</div>
        <div class="cap">按「記帳」會用發票上的日期、金額記一筆（類別先放「其他」，可以到記帳頁改）</div>`;
      $$("[data-led]", out).forEach(b => b.onclick = () => {
        const x = rows[+b.dataset.led].x, all = pref("ledger", []) || [];
        if (all.some(y => y.inv === x.track + x.number)) return;
        all.push({d: x.date, amt: x.amount, cat: CATS()[CATS().length - 1], note: x.item || "", inv: x.track + x.number});
        all.sort((a, c) => String(a.d).localeCompare(String(c.d))); setPref("ledger", all);
        UI.toast(`已記帳 ${fmt(x.amount)} 元`); drawScan();
      });
    }
    UI.ptr($(".scroll", s), load);
    draw(); load();
  }
  // 照片縮小成 JPEG data URL（傳給電腦用，iPhone 照片動輒 3～5 MB）
  function shrink(file, max, q) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file), im = new Image();
      im.onload = () => {
        const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
        const c = document.createElement("canvas");
        c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
        c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url); res(c.toDataURL("image/jpeg", q));
      };
      im.onerror = () => { URL.revokeObjectURL(url); rej(new Error("讀不到這張照片")); };
      im.src = url;
    });
  }

  // ════════════════════════════════════════════════════════════════════
  //  比價：搜尋＋最近搜尋、最划算、各平台結果卡片、同款比價、目標價提醒、📷 拍照比價（電腦版才有）
  // ════════════════════════════════════════════════════════════════════
  const SORTS = [["price", "最便宜"], ["score", "最相關"], ["sold", "最熱銷"], ["rating", "評價最好"]];
  const pbadge = p => `<span class="pbadge" style="background:${(M().shop_color || {})[p] || "#666"}">${esc((M().shop_short || {})[p] || p)}</span>`;
  const imgUrl = u => (u ? `img?u=${encodeURIComponent(u)}` : "");
  const shopWatch = () => { const w = pref("shop_watch", {}); return w && typeof w === "object" && !Array.isArray(w) ? w : {}; };
  function recordShop(kw, sm) {   // 有追蹤的關鍵字：記下今天最低到手價（一天一筆，留 90 筆），跟舊版一樣
    const W = shopWatch(), w = W[kw];
    if (!w || !sm || !sm.best) return;
    const b = sm.best, n = twNow(), day = `${n.y}/${String(n.m).padStart(2, "0")}/${String(n.d).padStart(2, "0")}`;
    const e = [day, b.price + (b.ship || 0), (M().shop_short || {})[b.platform] || b.platform];
    w.hist = w.hist || [];
    if (w.hist.length && w.hist[w.hist.length - 1][0] === day) w.hist[w.hist.length - 1] = e; else w.hist.push(e);
    w.hist.splice(0, Math.max(0, w.hist.length - 90));
    setPref("shop_watch", W);
  }
  function openShop(from) {
    let kw = "", d = null, err = null, sort = "price", busy = false;
    const s = UI.push(pageHtml("比價", from));
    const body = $("[data-body]", s);
    const plats = () => { const p = pref("shop_plats", null); const all = M().shop_plats || []; return Array.isArray(p) && p.filter(x => all.includes(x)).length ? p.filter(x => all.includes(x)) : all; };
    async function search(q) {
      kw = String(q || "").trim();
      if (!kw) { d = null; draw(); return; }
      setPref("shop_recent", [kw, ...(pref("shop_recent", []) || []).filter(x => x !== kw)].slice(0, 8));
      busy = true; d = null; err = null; draw();
      try { d = await api("shop", {q: kw, sort, plats: plats().join(",")}, undefined, 60000); recordShop(kw, d.summary); } catch (e) { err = e; }
      busy = false; draw();
    }
    function draw() {
      const recent = pref("shop_recent", []) || [], W = shopWatch();
      let h = notImported() + `<form class="field" data-f>${icon("search")}<input type="search" enterkeyhint="search" placeholder="品牌＋型號最準，例如：羅技 M720" aria-label="搜尋商品" value="${esc(kw)}">
        <button class="textbtn" type="submit">比價</button></form>`;
      if (recent.length) h += `<div class="chips scrollx" style="margin-top:8px">${recent.map((x, i) => `<button class="chip press" data-rq="${i}" aria-pressed="${x === kw}">🕘 ${esc(x)}</button>`).join("")}</div>`;
      if (M().has_claude) h += `<label class="btn ghost block press" style="margin-top:10px;cursor:pointer">📷 拍照比價（拍商品、包裝或型號貼紙）<input type="file" accept="image/*" data-photo hidden></label><div data-photores></div>`;
      if (!kw) {
        const ks = Object.keys(W);
        if (ks.length) {
          h += `<div class="label"><span>🔔 我的降價追蹤（${ks.length}）</span><span>每次搜尋會記下當天最低價</span></div><div class="cardlist">${ks.map((k, i) => {
            const w = W[k], hs = w.hist || [], last = hs[hs.length - 1], tgt = +w.target || 0, hit = last && tgt && last[1] <= tgt;
            const lo = hs.length ? Math.min(...hs.map(x => x[1])) : null, ch = hs.length >= 2 ? hs[hs.length - 1][1] - hs[hs.length - 2][1] : 0;
            return `<button class="rowlink press" data-wk="${i}"><span class="w"><b>${hit ? "🎯 " : ""}${esc(k)}</b><span>${last ? `最低 $${fmt(last[1])}（${esc(last[2])}・${esc(last[0].slice(5))}）` : "還沒查價"}${ch ? `<span class="${ch < 0 ? "dnc" : "upc"}"> ${ch < 0 ? "▼" : "▲"}${fmt(Math.abs(ch))}</span>` : ""}${lo ? `・歷史最低 $${fmt(lo)}` : ""}${tgt ? `・目標 $${fmt(tgt)}` : ""}${hit ? `・<b class="upc" style="display:inline">已到目標價！</b>` : ""}</span></span><span class="chev">${icon("chev")}</span></button>`;
          }).join("")}</div>`;
        }
        h += `<div class="card" style="margin-top:14px"><b>💡 怎麼用</b><div class="small muted" style="margin-top:4px">・打<b>品牌＋型號</b>最準，例如「羅技 M720」「象印 NL-AAF10」<br>・同時比 ${esc(plats().map(p => (M().shop_short || {})[p] || p).join("、"))}，露天會加上運費算到手價<br>・「同款比價」把不同平台的同一個型號放在一起<br>・按「🔔 追蹤」可以設目標價，到了會在這裡標出來</div></div>`;
        h += `<div class="label"><span>比價平台</span></div><div class="chips">${(M().shop_plats || []).map(p => `<button class="chip press" data-pl="${esc(p)}" aria-pressed="${plats().includes(p)}">${esc((M().shop_short || {})[p] || p)}</button>`).join("")}</div>`;
      } else if (busy) h += `<div class="cap"><span class="spin"></span>同時查各平台，約 5～15 秒…</div>${skel(3)}`;
      else if (err) h += UI.errHtml(err, () => search(kw));
      else if (d) h += resultHtml(d);
      body.innerHTML = h;
      const form = $("[data-f]", body);
      form.onsubmit = e => { e.preventDefault(); const q = $("input", form).value.trim(); $("input", form).blur(); search(q); };
      $$("[data-rq]", body).forEach(b => b.onclick = () => search(recent[+b.dataset.rq]));
      $$("[data-wk]", body).forEach(b => b.onclick = () => search(Object.keys(W)[+b.dataset.wk]));
      $$("[data-pl]", body).forEach(b => b.onclick = () => {
        const p = b.dataset.pl, cur = plats(), next = cur.includes(p) ? cur.filter(x => x !== p) : [...cur, p];
        if (!next.length) { UI.toast("至少要選一個平台"); return; }
        setPref("shop_plats", next); draw();
      });
      $$("[data-sort]", body).forEach(b => b.onclick = () => { sort = b.dataset.sort; search(kw); });
      const tw = $("[data-watch]", body); if (tw) tw.onclick = () => watchSheet(kw, d);
      const ph = $("[data-photo]", body); if (ph) ph.onchange = ev => photo(ev.target.files[0]);
      const clr = $("[data-clear]", body); if (clr) clr.onclick = () => { kw = ""; d = null; draw(); };
      UI.bindRetry(body, () => search(kw));
    }
    function resultHtml(d) {
      const sm = d.summary, W = shopWatch(), w = W[d.kw];
      let h = `<div class="chips scrollx" style="margin:10px 0 0">${Object.entries(d.status).map(([p, x]) => `<span class="chip" style="font-size:12px">${pbadge(p)}${x.err ? "⛔ 被擋" : x.n + " 筆"}</span>`).join("")}</div>`;
      if (!sm) {
        h += `<div class="note">${d.raw ? `查到 ${d.raw} 筆，但都被篩掉了（配件、不相關）。換個說法，或打更完整的型號。` : "各平台都沒有回應（可能被網站暫時擋下），稍後再試，或用下面的連結自己搜尋。"}</div>`;
      } else {
        const b = sm.best, tot = b.price + (b.ship || 0), save = sm.median - tot;
        h += `<div class="label"><span>🏆 目前最划算</span><button data-clear>清除</button></div><a class="card bestcard press" href="${esc(b.url)}" target="_blank" rel="noopener">
          <img src="${esc(imgUrl(b.img))}" alt="" loading="lazy" onerror="this.style.visibility='hidden'"><span class="w">${pbadge(b.platform)}<span class="t">${esc(b.title)}</span>
          <span class="pr">$${fmt(tot)}</span><span class="m">${b.ship ? `含運費 ${fmt(b.ship)}・` : ""}${save > 0 ? `比中位數便宜 $${fmt(save)}` : "接近市場行情"}・前往購買 ↗</span></span></a>
          <div class="kv k4" style="margin-top:10px"><div><span>最低</span><b>${fmt(sm.min)}</b></div><div><span>中位數</span><b>${fmt(sm.median)}</b></div><div><span>最高</span><b>${fmt(sm.max)}</b></div><div><span>筆數</span><b>${sm.n}</b></div></div>
          <button class="btn ghost block press" style="margin-top:10px" data-watch>${w ? `🔔 已追蹤${+w.target ? `・目標 $${fmt(w.target)}` : ""}（點一下修改）` : "🔔 追蹤這個商品・設目標價"}</button>`;
        h += `<div class="seg sm" style="margin:14px 0 4px">${SORTS.map(([k, t]) => `<button aria-pressed="${k === sort}" data-sort="${k}">${t}</button>`).join("")}</div>`;
        h += `<div class="cardlist">${d.items.slice(0, 40).map(i => { const t = i.price + (i.ship || 0);
          return `<a class="pcard" href="${esc(i.url)}" target="_blank" rel="noopener"><img src="${esc(imgUrl(i.img))}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
            <span class="w"><span class="pr">$${fmt(t)}${i.ship ? `<small>含運 ${fmt(i.ship)}</small>` : ""}${i.orig ? `<small style="text-decoration:line-through">$${fmt(i.orig)}</small>` : ""}</span>
            <span class="t">${esc(i.title)}</span><span class="m">${pbadge(i.platform)}${[i.rating ? `⭐ ${(+i.rating).toFixed(1)}` : "", i.sold_text || "", i.odd ? "⚠️ 價格異常低" : "", (i.acc || []).length ? "疑似配件" : ""].filter(Boolean).map(esc).join("・") || esc(i.credit || "")}</span></span></a>`; }).join("")}</div>
          <div class="cap">已過濾 ${d.dropped} 筆不相關或配件${d.count > 40 ? `・只列前 40 筆（共 ${d.count} 筆）` : ""}</div>`;
        if (d.groups.length) h += `<div class="label"><span>同款跨平台比價</span><span>依型號自動配對</span></div><div class="list">${d.groups.map(g => {
          const bt = g.items[0].price + (g.items[0].ship || 0);
          return `<div class="card"><b class="small">${esc(g.key)}</b><span class="small muted">・${g.items.length} 個平台${g.save > 0 ? `・最多差 $${fmt(g.save)}` : "・各平台同價"}</span>
            ${g.items.map((x, k) => `<a class="rowi" href="${esc(x.url)}" target="_blank" rel="noopener" style="grid-template-columns:auto 1fr auto;color:inherit;text-decoration:none;padding:8px 0">${pbadge(x.platform)}<span class="w"><span style="font-size:12px;color:var(--muted);display:-webkit-box;-webkit-line-clamp:1;-webkit-box-orient:vertical;overflow:hidden">${esc(x.title)}</span></span>
              <span class="m" style="font-size:18px">${k ? "" : "🏆 "}$${fmt(x.price + (x.ship || 0))}${k ? `<small class="upc">+${fmt(x.price + (x.ship || 0) - bt)}</small>` : ""}</span></a>`).join("")}</div>`; }).join("")}</div>`;
      }
      h += `<div class="label"><span>到各平台自己搜尋</span><span>蝦皮會擋查詢，點這裡開</span></div><div class="chips">${Object.entries(d.links).map(([n, u]) => `<a class="chip press" href="${esc(u)}" target="_blank" rel="noopener" style="text-decoration:none;color:inherit">${esc(n)} ↗</a>`).join("")}</div>`;
      h += `<div class="src">${esc(d.time)} 查詢・價格以各網站為準</div>`;
      return h;
    }
    // 追蹤＋目標價（數字鍵盤）
    function watchSheet(k, d) {
      const W = shopWatch(), w = W[k], low = d && d.summary ? Math.round(d.summary.min) : 0;
      const st = {v: w && +w.target ? String(w.target) : "", max: 8};
      const pre = [...new Set([0.95, 0.9, 0.85, 0.8].map(r => Math.max(0, Math.round(low * r / 10) * 10)))].filter(Boolean);
      const sh = UI.sheet("追蹤・目標價", `<div class="cap" style="margin:0 0 6px">「${esc(k)}」最低到手價到這個價格以下，追蹤清單會標出來（0＝只記錄價格）</div>
        <div class="amt"><span>$</span><b data-amt>0</b></div><div class="chips scrollx" style="justify-content:center">${pre.map(v => `<button class="chip press" data-v="${v}">${fmt(v)}</button>`).join("")}</div>
        ${keysHtml(st)}<button class="btn block press" data-save>${w ? "儲存" : "開始追蹤"}</button>${w ? `<button class="btn danger block press" data-del style="margin-top:8px">取消追蹤</button>` : ""}
        ${w && (w.hist || []).length >= 2 ? `<div class="label"><span>最低到手價紀錄</span></div>${lineChart(w.hist.map(x => x[1]), w.hist.map(x => x[0]), "#0b7a63")}` : ""}`);
      const dd = () => { $("[data-amt]", sh).textContent = showNum(st.v); };
      bindKeys(sh, st, dd);
      $$("[data-v]", sh).forEach(b => b.onclick = () => { st.v = b.dataset.v; dd(); });
      $("[data-save]", sh).onclick = () => {
        const W2 = shopWatch(); W2[k] = {target: Math.round(+st.v) || 0, hist: (W2[k] || {}).hist || []}; setPref("shop_watch", W2);
        if (d) recordShop(k, d.summary);
        UI.closeSheet(); UI.toast(+st.v ? `已追蹤，目標價 $${fmt(st.v)}` : "已追蹤"); draw();
      };
      twoTap($("[data-del]", sh), () => { const W2 = shopWatch(); delete W2[k]; setPref("shop_watch", W2); UI.closeSheet(); UI.toast("已取消追蹤"); draw(); }, "確定取消？");
      dd();
    }
    async function photo(f) {
      if (!f) return;
      const out = $("[data-photores]", body);
      out.innerHTML = `<div class="cap"><span class="spin"></span>🤖 Claude 正在看這是什麼商品（約 10～20 秒）…</div>`;
      try {
        const r = await api("shop_photo", null, {img: await shrink(f, 1280, 0.88)}, 150000);
        if (!r.kw) { out.innerHTML = `<div class="note">看不出是什麼商品：${esc(r.name)}。換個角度、拍清楚型號再試一次。</div>`; return; }
        UI.toast(`認出來了：${r.kw}${r.sure ? "" : "（型號不確定）"}`);
        search(r.kw);
      } catch (e) { out.innerHTML = UI.errHtml(e); }
    }
    ready(body).then(draw);
  }

  Object.assign(L.PAGES, {ledger: openLedger, dues: openDues, stock: openStock, fx: openFx, oil: openOil, invoice: openInvoice, shop: openShop});
})();
