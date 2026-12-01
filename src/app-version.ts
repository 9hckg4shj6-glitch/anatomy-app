/**
 * アプリの版と、最新版への更新（設定の「アプリの版」）。2026-11-26 追加。
 * 内容をこまめに直して公開すると、ホーム画面のアプリは前の版を Service Worker から開き続け、なかなか切りかわらない。
 * そこで、ビルドごとの版（vite.config.ts の __APP_BUILD__ と dist/version.json）を公開先と比べ、ボタンで取りに行けるようにする。
 *
 * Service Worker は「sw.js?v=<版>」のように版ごとのアドレスで登録する（2026-12-01）。GitHub Pages の配信網は sw.js を10分ほど
 * 控えに持つので、ただ registration.update() で sw.js を取り直すと、公開した直後は古い sw.js が来て切りかわらず、
 * 開き直しても古い sw.js を登録し直して、次に開くとまた古い版に戻っていた。版ごとのアドレスなら控えを通らない。
 * 新しい版があるかは、控えを通らない version.json で確かめる。
 *
 * 更新の順: ① 最新版のアドレスで Service Worker を登録し直し、入れかわったら読み直す（skipWaiting・clientsClaim は src/sw.ts）。
 * ② それで切りかわらなければ、Service Worker を外して、保存した画面とプログラム（workbox の precache）だけを消し、
 * ブラウザの控えを通らない URL で開き直す。3D・平面図・音声の保存（ファイル名に中身のハッシュ入り）は消さない
 */
export interface BuildInfo {
  commit: string;
  builtAt: string;
}

export const currentBuild: BuildInfo = __APP_BUILD__;

/** 開き直したときに付ける印（ブラウザや GitHub Pages の控えを通らないように）。開いたら消す */
const FRESH = "fresh";

export const sameBuild = (a: BuildInfo, b: BuildInfo): boolean => a.commit === b.commit && a.builtAt === b.builtAt;

/** 「2026/11/26 14:05」（日本の時刻） */
export function buildLabel(build: BuildInfo): string {
  const date = new Date(build.builtAt);
  if (Number.isNaN(date.getTime())) return build.commit;
  const parts = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(date);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}/${part("month")}/${part("day")} ${part("hour")}:${part("minute")}`;
}

/** 公開先の最新版。通信できないときや開発サーバー（version.json が無い）では null */
export async function fetchLatestBuild(signal?: AbortSignal): Promise<BuildInfo | null> {
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}version.json?t=${Date.now()}`, { cache: "no-store", signal });
    if (!response.ok) return null;
    const data = (await response.json()) as Partial<BuildInfo>;
    return typeof data.commit === "string" && typeof data.builtAt === "string" ? { commit: data.commit, builtAt: data.builtAt } : null;
  } catch {
    return null;
  }
}

/** 版ごとの Service Worker のアドレス（"sw.js?v=…"） */
export function workerUrl(build: BuildInfo): string {
  const time = Date.parse(build.builtAt);
  const stamp = Number.isNaN(time) ? build.builtAt : time.toString(36);
  return `${import.meta.env.BASE_URL}sw.js?v=${encodeURIComponent(`${build.commit}-${stamp}`)}`;
}

/** 版のアドレスで Service Worker を登録する。アドレスが今のものと違えば、その版を取り込みに行く */
async function registerWorker(build: BuildInfo): Promise<ServiceWorkerRegistration | undefined> {
  const container = navigator.serviceWorker as ServiceWorkerContainer | undefined;
  if (!container) return undefined;
  return container.register(workerUrl(build), { scope: import.meta.env.BASE_URL });
}

/** 起動時: この版の Service Worker を登録する（公開版だけ。開発サーバーには sw.js が無い） */
export function startServiceWorker(): void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  const start = () => void registerWorker(currentBuild).catch(() => {});
  if (document.readyState === "complete") start();
  else window.addEventListener("load", start, { once: true });
}

/**
 * ふだんの確かめ（起動したときと画面に戻ってきたとき）: 公開先に新しい版があれば、その版の Service Worker を取り込む。
 * 入れかわったときの読み直しは src/main.ts の controllerchange が行う
 */
let checking = false;
export async function checkForUpdate(): Promise<void> {
  if (!import.meta.env.PROD || checking || !navigator.serviceWorker?.controller) return;
  checking = true;
  try {
    const latest = await fetchLatestBuild();
    if (latest && !sameBuild(latest, currentBuild)) await registerWorker(latest);
  } catch {
    // 通信できないときは次の機会に
  } finally {
    checking = false;
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Service Worker が入れかわるのを待つ（新しい版のプログラムを全部取ってから入れかわるので、少しかかる）。
 * 取り込みに失敗したとき（新しい Service Worker が redundant になったとき）と、時間切れのときは false
 */
async function waitForNewWorker(registration: ServiceWorkerRegistration, ms: number): Promise<boolean> {
  const container = navigator.serviceWorker;
  const worker = registration.installing ?? registration.waiting;
  return new Promise((resolve) => {
    const done = (value: boolean) => {
      clearTimeout(timer);
      container.removeEventListener("controllerchange", changed);
      worker?.removeEventListener("statechange", stateChanged);
      resolve(value);
    };
    const changed = () => done(true);
    const stateChanged = () => {
      if (worker?.state === "redundant") done(false);
    };
    const timer = setTimeout(() => done(false), ms);
    container.addEventListener("controllerchange", changed);
    worker?.addEventListener("statechange", stateChanged);
    // 待つ前に入れかわり終わっていたとき
    if (worker && container.controller?.scriptURL === worker.scriptURL) done(true);
  });
}

/** 保存した画面とプログラムを消して、控えを通らない URL で開き直す */
export async function reloadFresh(): Promise<void> {
  const container = navigator.serviceWorker as ServiceWorkerContainer | undefined;
  try {
    const registrations = (await container?.getRegistrations()) ?? [];
    await Promise.all(registrations.map((registration) => registration.unregister()));
  } catch {
    // 外せなくても開き直す
  }
  if ("caches" in window) {
    try {
      const names = await caches.keys();
      await Promise.all(names.filter((name) => name.startsWith("workbox-precache")).map((name) => caches.delete(name)));
    } catch {
      // 消せなくても開き直す
    }
  }
  const url = new URL(location.href);
  url.searchParams.set(FRESH, String(Date.now()));
  location.replace(url.toString());
}

/**
 * 最新版にする。onStatus で進み具合を伝える。読み直すので、ふつうは戻らない
 * （Service Worker の無い開き方では、すぐ控えを通らない URL で開き直す）
 */
export async function updateToLatest(onStatus: (text: string) => void): Promise<void> {
  const container = navigator.serviceWorker as ServiceWorkerContainer | undefined;
  if (container?.controller) {
    const latest = await fetchLatestBuild();
    if (latest && !sameBuild(latest, currentBuild)) {
      onStatus("新しい版を取り込んでいます…");
      try {
        const registration = await registerWorker(latest);
        // 開いたときの確かめ（checkForUpdate）で、もう入れかわっていたとき: 保存は新しい版なので、読み直すだけでよい
        // （下の reloadFresh だと、保存を消して全部を取り直すことになる）
        const target = new URL(workerUrl(latest), location.href).href;
        if (registration?.active?.scriptURL === target && !registration.installing && !registration.waiting) {
          onStatus("新しい版に切りかえます…");
          location.reload();
          return;
        }
        if (registration && (registration.installing || registration.waiting) && (await waitForNewWorker(registration, 90_000))) {
          onStatus("新しい版に切りかえます…");
          location.reload();
          return;
        }
      } catch {
        // 取り込めなくても、下で開き直す
      }
    }
  }
  onStatus("開き直しています…");
  await wait(300);
  await reloadFresh();
}

/** 開き直したときの印をアドレスから消す（起動時に呼ぶ） */
export function clearFreshMark(): void {
  const url = new URL(location.href);
  if (!url.searchParams.has(FRESH)) return;
  url.searchParams.delete(FRESH);
  history.replaceState(history.state, "", url.toString());
}
