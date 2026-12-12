/* service worker：只快取 App 外殼（網頁、樣式、程式、圖示），讓 App 打開快、沒網路也有畫面。
   外殼用「先上網拿新的，拿不到才用快取」，改了程式不會卡在舊版。資料網站的查詢不經過這裡（別的網域）。
   改版時把 VER 加 1（跟 phone.js 的 PV 一起改）。（照電腦版 網頁版-plain\web\sw.js） */
const VER = "lifephone-0.26";
const SHELL = ["./", "index.html", "ui.css", "app.css", "phone.css", "ui.js", "meta.js", "phone.js", "app.js", "money.js", "fun.js", "summary.html", "manifest.json",
  "icons/icon-192.png", "icons/apple-touch-icon.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VER).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("lifephone-") && k !== VER).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(VER).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, {ignoreSearch: true}).then(r => r || caches.match("index.html"))));
});
