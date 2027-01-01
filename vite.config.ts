import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { VitePWA } from "vite-plugin-pwa";

// ピン打ちツール（src/ui/admin.ts）の「保存」を受けて content/pins.json を書きかえる。開発サーバーだけで動く。
function pinWriter(): Plugin {
  return {
    name: "anatomy-pin-writer",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__admin/pins", (req, res) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end();
          return;
        }
        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", () => {
          try {
            const data = JSON.parse(body) as Record<string, { at?: unknown; r?: unknown }>;
            for (const [id, pin] of Object.entries(data)) {
              if (!/^[a-z0-9-]+$/.test(id) || !Array.isArray(pin.at) || typeof pin.r !== "number") throw new Error(`形が違います: ${id}`);
            }
            fs.writeFileSync(path.resolve(import.meta.dirname, "content/pins.json"), body);
            res.end("ok");
          } catch (error) {
            res.statusCode = 400;
            res.end(String(error));
          }
        });
      });
    },
  };
}

// 公開を止めている画面の絵と音（held/public）。npm run dev:held のときだけ手もとで配る（src/held.ts）
function heldFiles(): Plugin {
  const root = path.resolve(import.meta.dirname, "held/public");
  return {
    name: "anatomy-held-files",
    apply: (_, { command, mode }) => command === "serve" && mode === "held",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = decodeURIComponent((req.url ?? "").split("?")[0]);
        const file = path.join(root, url);
        if (!/^\/(histology|heart-sounds)\//.test(url) || !file.startsWith(root + path.sep) || !fs.existsSync(file)) return next();
        res.setHeader("Content-Type", file.endsWith(".webp") ? "image/webp" : "audio/mp4");
        res.end(fs.readFileSync(file));
      });
    },
  };
}

/**
 * 臓器の図（content/organs.json）を2つに分けて読む（2026-11-24 初めの読み込みを軽くする）。
 * virtual:organs-core はほかの画面でも使う所（名前・レッスン・3Dの箱・平面図のIDと名前とラベル）で、はじめの JS に入る。
 * virtual:organs-detail は臓器の図と動きの図鑑だけで使う所（説明・色分け・向き・切り口・平面図の出典・添え書き・要点）で、
 * その画面を開いたときに読む別のファイルになる（src/organ-details.ts）。organs.json は今までどおり1つのまま書く
 */
const ORGAN_CORE = ["id", "ja", "yomi", "en", "units", "with", "around", "box", "plates"];
const PLATE_CORE = ["id", "title", "labels"];

function organSplit(): Plugin {
  const file = path.resolve(import.meta.dirname, "content/organs.json");
  const ids = new Set(["virtual:organs-core", "virtual:organs-detail"]);
  const pick = (object: Record<string, unknown>, keys: string[], keep: boolean) =>
    Object.fromEntries(Object.entries(object).filter(([key]) => key === "id" || keys.includes(key) === keep));
  return {
    name: "anatomy-organ-split",
    resolveId: (id) => (ids.has(id) ? `\0${id}` : null),
    load(id) {
      if (!id.startsWith("\0virtual:organs-")) return null;
      this.addWatchFile(file);
      const { organs } = JSON.parse(fs.readFileSync(file, "utf8")) as { organs: (Record<string, unknown> & { plates: Record<string, unknown>[] })[] };
      const core = id.endsWith("core");
      const data = {
        organs: organs.map((organ) => ({
          ...pick(organ, ORGAN_CORE, core),
          plates: organ.plates.map((plate) => pick(plate, PLATE_CORE, core)),
        })),
      };
      // 大きな JSON は JS の式より JSON.parse の方が速く読める（Vite の JSON の読み込みと同じ）
      return `export default JSON.parse(${JSON.stringify(JSON.stringify(data))});`;
    },
  };
}

/**
 * アプリの版（設定の「アプリの版」、src/app-version.ts）。ビルドした時刻と git のコミットで1つに決め、
 * JS に __APP_BUILD__ として入れ、同じものを dist/version.json に書く。version.json はプリキャッシュしない（globIgnores）ので、
 * 開いている版と公開先の最新版を比べられる
 */
function commitOf(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7);
  try {
    return execSync("git rev-parse --short HEAD", { cwd: import.meta.dirname, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "local";
  }
}
const BUILD = { commit: commitOf(), builtAt: new Date().toISOString() };

function versionFile(): Plugin {
  return {
    name: "anatomy-version-file",
    apply: "build",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify(BUILD) });
    },
  };
}

export default defineConfig({
  define: { __APP_BUILD__: JSON.stringify(BUILD) },
  base: process.env.GITHUB_ACTIONS ? "/anatomy-app/" : "/",
  // BudouX（日本語の文節。src/phrase-parser.ts）は文を分ける部分と日本語のモデルだけを読む。
  // 包みの入口（budoux）から読むと、使わない HTML 処理（サーバー用の DOM）まで入って約 400KB になる。exports が中のファイルを許さないので別名で
  resolve: {
    alias: {
      "budoux-parser": path.resolve(import.meta.dirname, "node_modules/budoux/module/parser.js"),
      "budoux-ja": path.resolve(import.meta.dirname, "node_modules/budoux/module/data/models/ja.js"),
    },
  },
  // three.js（約600KB）と用語データ（2,500語と語根カード・語源で単語）を1つにまとめているため、既定の500KBの警告を上げる。
  // 語源で単語のデータ（約85KB）は今日の画面の復習の数・語のカードにも要るので、初めから読む（2026-11-27 に 3200 → 3400）。
  // ソースマップは公開版に入れない（5.7MB あった。2026-11-24）。骨学試験・使い方・動きの図鑑・臓器の図は開いたときに読む別のファイル（src/main.ts）
  build: {
    target: "es2022", sourcemap: false, chunkSizeWarningLimit: 3400,
    rollupOptions: {
      output: {
        manualChunks(id) {
          // three.js などの部品は、語や図を足しても変わらないので別のファイルに（内容を更新しても取り直さない）
          if (/node_modules\/(three|dexie|ts-fsrs|@open-spaced-repetition)\//.test(id)) return "vendor";
          // 臓器の図の残りの所（臓器の図と動きの図鑑の両方から読む）
          if (id.includes("virtual:organs-detail")) return "organ-details";
          return undefined;
        },
      },
    },
  },
  test: { environment: "jsdom", globals: true },
  plugins: [
    pinWriter(),
    heldFiles(),
    organSplit(),
    versionFile(),
    VitePWA({
      manifest: {
        name: "からだ見聞録",
        short_name: "からだ見聞録",
        description: "解剖学の用語・位置・英語を3Dとフラッシュカードで覚えるオフライン対応アプリ",
        lang: "ja",
        // 上の帯（.topbar）と同じ色にして、スマホの状態表示の所とつなげる
        theme_color: "#fffdf8",
        background_color: "#f4f1ea",
        display: "standalone",
        start_url: ".",
        categories: ["education", "medical"],
        // アイコンは scripts/build-icons.mjs が public/icons/icon.svg から作る
        icons: [
          { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icons/maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
          { src: "icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
        ]
      },
      // Service Worker は src/sw.ts（保存のしかたもそこに書く）。登録はページの側で、版ごとのアドレスで行う（src/app-version.ts）。
      // 2026-12-01 に generateSW から移した（公開先の配信網の控えで、更新しても古い版に戻っていたため。理由は src/sw.ts）
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      injectRegister: false,
      injectManifest: {
        // GLB と音声は数MBになるのでプリキャッシュせず、開いたときに保存する。
        // どちらもファイル名に中身のハッシュが入っている（scripts/build-models.mjs, build-audio.mjs）ので、
        // CacheFirst でも作り直した版が古いまま残ることはない。
        // 臓器の平面図（plates/*.webp、1枚 70〜130KB・計 7.7MB）と使い方の絵（guide/*.webp）も、はじめに全部は保存せず、
        // 開いたときに保存する（2026-11-24。初回の裏の保存が 14MB あり、スマホの回線で重かった）。平面図もファイル名にハッシュが入っている（scripts/plates.mjs）。
        // 平面図のラベルの位置（plates/index.json）はプリキャッシュのまま。平面図ごとの小さな絵（plates/thumbs/*.webp、計 0.6MB）も
        // 開いたときに保存する（平面図と同じファイル名＝ハッシュ入り。scripts/organ-thumbs.mjs）
        // env/*.hdr は動きの図鑑の映り込みの写真スタジオ（0.13MB、src/cinematic.ts）。オフラインでも同じ見た目になるよう保存する
        globPatterns: ["**/*.{html,js,css,json,svg,png,webp,woff2,hdr}"],
        // version.json は公開先の最新版を確かめるためのものなので、保存しない（src/app-version.ts）。
        // 起動画像（splash/*.png、機種ごと・明暗で約30枚）は iOS がホーム画面に置いたときに1枚だけ取るので、保存しない（scripts/build-splash.mjs）
        globIgnores: ["version.json", "splash/*.png", "models/*.glb", "models/*.webp", "audio/*.m4a", "plates/*.webp", "plates/thumbs/*.webp", "guide/*.webp"],
        // 語の内容（content/terms）と臓器の図（content/organs.json）は JS に入るので、語や図が増えると既定の 2 MiB を超える。
        // 超えるとオフラインで開けなくなる（2026-11-20 に JS が 4.2MB になり 4 MiB を超えたので 6 MiB に）
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
      },
    })
  ]
});
