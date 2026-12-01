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
import { addPlugins, cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import { CacheFirst, StaleWhileRevalidate } from "workbox-strategies";

declare const self: { __WB_MANIFEST: (string | { url: string; revision: string | null })[]; skipWaiting(): Promise<void> } & typeof globalThis;

// 新しい版は待たずに入れかわる（ページの側で、レッスンの途中でなければ読み直す。src/main.ts）
void self.skipWaiting();
clientsClaim();

// revision つきのファイルは、取り込むときに workbox が cache: "reload" で取りに行く。そのときだけアドレスに印を付ける
// （保存する名前は workbox が決めるので、印は保存に残らない）
addPlugins([{
  requestWillFetch: async ({ request }) => {
    if (request.cache !== "reload") return request;
    const url = new URL(request.url);
    if (url.origin !== location.origin) return request;
    url.searchParams.set("__fresh", Date.now().toString(36));
    return new Request(url.toString(), { credentials: request.credentials, cache: "reload", integrity: request.integrity || undefined });
  },
}]);

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(createHandlerBoundToURL("index.html")));

// GLB と音声・平面図は開いたときに保存する（どれもファイル名に中身のハッシュが入っている）
registerRoute(
  ({ url }) => url.pathname.includes("/models/") && url.pathname.endsWith(".glb"),
  new CacheFirst({ cacheName: "anatomy-models-v1", plugins: [new ExpirationPlugin({ maxEntries: 40 }), new CacheableResponsePlugin({ statuses: [0, 200] })] }),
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
