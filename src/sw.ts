/**
 * Service Worker（vite-plugin-pwa の injectManifest で sw.js に組み立てる。2026-12-01 に generateSW から移した）。
 *
 * 移した理由: GitHub Pages の配信網（Fastly）は index.html・sw.js などを10分ほど控えに持ち、ブラウザの「控えを使わない」
 * （cache: "reload"）も聞かない。そのため公開した直後に新しい版を取り込むと、古い index.html を新しい版として保存してしまい、
 * 「最新版に更新」を押しても、次に開くとまた古い版に戻っていた。ここでは、中身が変わるたびに名前の変わらないファイル
 * （index.html・plates/index.json など、revision つきのもの）を取りに行くとき、アドレスに印を付けて配信網の控えを通らないようにする。
 * ファイル名に中身のハッシュが入っているもの（assets/*.js など）は、そのままでも古いものは来ない。
 *
 * 保存のしかたは前の generateSW の設定（vite.config.ts）と同じ。
 */
import { CacheableResponsePlugin } from "workbox-cacheable-response";
import { clientsClaim } from "workbox-core";
import { ExpirationPlugin } from "workbox-expiration";
import { cleanupOutdatedCaches, PrecacheController, PrecacheRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import { CacheFirst, StaleWhileRevalidate } from "workbox-strategies";

interface ExtendableEvent extends Event { waitUntil(promise: Promise<unknown>): void }
declare const self: { __WB_MANIFEST: (string | { url: string; revision: string | null })[]; skipWaiting(): Promise<void> } & typeof globalThis;

// 新しい版は待たずに入れかわる（ページの側で、レッスンの途中でなければ読み直す。src/main.ts）
void self.skipWaiting();
clientsClaim();

// revision つきのファイルは、取り込むときに cache: "reload" で取りに行く。そのときだけアドレスに印を付ける
// （保存する名前は workbox が決めるので、印は保存に残らない）
const precache = new PrecacheController({
  plugins: [{
    requestWillFetch: async ({ request }) => {
      if (request.cache !== "reload") return request;
      const url = new URL(request.url);
      if (url.origin !== location.origin) return request;
      url.searchParams.set("__fresh", Date.now().toString(36));
      return new Request(url.toString(), { credentials: request.credentials, cache: "reload", integrity: request.integrity || undefined });
    },
  }],
});
precache.addToCacheList(self.__WB_MANIFEST);

/**
 * 取り込み（2026-12-01）。workbox はファイルを1つずつ順に取るので、版が変わったときに十数個のファイルを取り直すと、
 * 1つごとの待ち（スマホの回線で 0.2〜0.5 秒）が積み重なり、「最新版に更新」に十数秒〜数十秒かかっていた。
 * そこで先に、保存に無いファイルだけを同時に 6 つずつ取っておく（workbox の取り方 strategy.handleAll をそのまま使う）。
 * そのあとの workbox の取り込みは、保存にあるかを確かめるだけになる。先に取るのに失敗したファイルは、workbox がもう一度取る
 */
const PARALLEL = 6;
async function prefetchMissing(event: ExtendableEvent): Promise<void> {
  const cache = await caches.open(precache.strategy.cacheName);
  const missing: [string, string][] = [];
  for (const [url, cacheKey] of precache.getURLsToCacheKeys()) {
    if (!(await cache.match(cacheKey))) missing.push([url, cacheKey]);
  }
  let next = 0;
  const worker = async () => {
    while (next < missing.length) {
      const [url, cacheKey] = missing[next++];
      const request = new Request(url, {
        integrity: precache.getIntegrityForCacheKey(cacheKey),
        // workbox と同じ: revision つき（保存の名前に __WB_REVISION__ が付く）は控えを通らずに取る
        cache: cacheKey === url ? "default" : "reload",
        credentials: "same-origin",
      });
      try {
        await Promise.all(precache.strategy.handleAll({ params: { cacheKey }, request, event }));
      } catch {
        // 下の workbox の取り込みでもう一度取る
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, missing.length) }, worker));
}

self.addEventListener("install", (event) => {
  const install = event as ExtendableEvent;
  install.waitUntil(prefetchMissing(install).catch(() => {}).then(() => precache.install(install as never)));
});
self.addEventListener("activate", (event) => (event as ExtendableEvent).waitUntil(precache.activate(event as never)));
registerRoute(new PrecacheRoute(precache));
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(precache.createHandlerBoundToURL("index.html")));

// GLB と、面のピン・筋の付着面の格子（models/areas-*.bin・attach-*.bin。src/areas.ts）、神経を切るの顔（models/nerve-face.*.bin・webp）、音声・平面図は開いたときに保存する（どれもファイル名に中身のハッシュが入っている）
registerRoute(
  ({ url }) => url.pathname.includes("/models/") && /\.(glb|bin|webp)$/.test(url.pathname),
  new CacheFirst({ cacheName: "anatomy-models-v1", plugins: [new ExpirationPlugin({ maxEntries: 60 }), new CacheableResponsePlugin({ statuses: [0, 200] })] }),
);
registerRoute(
  ({ url }) => url.pathname.includes("/plates/") && url.pathname.endsWith(".webp"),
  // 平面図と、その小さな絵（plates/thumbs/）の両方
  new CacheFirst({ cacheName: "anatomy-plates-v1", plugins: [new ExpirationPlugin({ maxEntries: 800 }), new CacheableResponsePlugin({ statuses: [0, 200] })] }),
);
registerRoute(
  // 使い方の絵はファイル名にハッシュが無いので、新しい版があれば裏で取り直す
  ({ url }) => url.pathname.includes("/guide/") && url.pathname.endsWith(".webp"),
  new StaleWhileRevalidate({ cacheName: "anatomy-guide-v1", plugins: [new ExpirationPlugin({ maxEntries: 40 }), new CacheableResponsePlugin({ statuses: [0, 200] })] }),
);
registerRoute(
  ({ url }) => url.pathname.includes("/audio/"),
  new CacheFirst({ cacheName: "anatomy-audio-v1", plugins: [new ExpirationPlugin({ maxEntries: 3000 }), new CacheableResponsePlugin({ statuses: [0, 200] })] }),
);
