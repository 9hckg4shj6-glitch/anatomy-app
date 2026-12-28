import "./styles.css";
import "./polish.css";
import { isPlateUnit, loadModelIndex, organOfLesson, systemById } from "./content";
import { courseLesson, isBeginner } from "./course";
import { loadPreferences } from "./settings";
import { canUseExam, loadProfile, profileOnLaunch } from "./profile";
import { initAccount, takeAuthReturn } from "./account";
import { h } from "./dom";
import { watchInstallPrompt } from "./install";
import { admin } from "./ui/admin";
import { credits } from "./ui/credits";
import type { AppContext } from "./ui/context";
import { drill } from "./ui/drill";
import { explore } from "./ui/explore";
import { home } from "./ui/home";
import { lesson } from "./ui/lesson";
import { lessons } from "./ui/lessons";
import { modelScreen } from "./ui/model";
import { look } from "./ui/look";
import { clinicalScreen } from "./ui/clinical";
import { records } from "./ui/records";
import { playHub } from "./ui/play";
import { start } from "./ui/start";
import { studyHub } from "./ui/study-hub";
import { loadExam } from "./exam-lazy";
import { loadMarks } from "./marks";
import { progress } from "./ui/progress";
import { review } from "./ui/review";
import { specimenScreen } from "./ui/specimen";
import { rootIndex, rootLesson } from "./ui/roots";
import { settingsScreen } from "./ui/settings-screen";
import { setupSplitter } from "./ui/splitter";
import { stageTip } from "./ui/stage-tip";
import { AnatomyViewer } from "./viewer";
import { loadHeld } from "./held";
import { checkForUpdate, clearFreshMark, startServiceWorker } from "./app-version";
import { hideSplash, watchTheme } from "./theme";
import { startPhraseBreaks } from "./phrase";
import { watchFigureLinks } from "./ui/figure-grow";

// 画面の明るさ（設定の「画面の明るさ」。端末に合わせるときは端末の切りかえも追う）
watchTheme();
// 起動画面は最初の画面を描き終えたら消す。読み込みが止まっても、出たままにはしない
setTimeout(hideSplash, 10000);

const stage = document.getElementById("stage")!;
const panel = document.getElementById("panel")!;
const hintBox = document.getElementById("stage-hint")!;
const tools = document.getElementById("stage-tools")!;
const crumbs = document.getElementById("crumbs")!;
const layout = document.querySelector<HTMLElement>(".layout")!;

/** ページの名前と、その一覧のアドレス（上の帯に「‹ 学ぶ ／ レッスン」と出す）。ここに無い名前は今日（ホーム） */
/** アプリの名前（暫定。2026-11-17 に「解剖学 3D単語帳」から変えた）。index.html・vite.config.ts の manifest もそろえる */
const APP_NAME = "からだ見聞録";

const PAGES: Record<string, [title: string, href: string]> = {
  study: ["学ぶ", "#/study"], look: ["調べる", "#/look"], play: ["遊ぶ", "#/play"], model: ["3D模型", "#/model"], records: ["記録", "#/records"], settings: ["設定", "#/settings"], start: ["はじめに", "#/start"],
  lessons: ["レッスン", "#/lessons"], learn: ["レッスン", "#/lessons"], review: ["復習", "#/review"], drill: ["演習", "#/drill"],
  exam: ["骨学試験", "#/exam"], osteology: ["骨学の学習", "#/osteology"], explore: ["図鑑", "#/explore"], motions: ["動きの図鑑", "#/motions"], ecg: ["心電図", "#/ecg"], organs: ["臓器の図", "#/organs"], clinical: ["臨床知識", "#/clinical"], cut: ["神経を切る", "#/cut"], journey: ["からだの旅", "#/journey"], embryo: ["胚の育ち", "#/embryo"], pelvis: ["男女の骨盤", "#/pelvis"], roots: ["語根カード", "#/roots"], etym: ["語源で単語", "#/etym"],
  progress: ["進捗", "#/progress"], specimen: ["わたしの標本", "#/specimen"], print: ["印刷する", "#/print"], trace: ["なぞって描く", "#/trace"], guide: ["使い方", "#/guide"], credits: ["出典・クレジット", "#/credits"], admin: ["ピン", "#/admin"],
};

/** 下のタブ（今日・学ぶ・調べる・遊ぶ・3D模型・記録）と、ページがどのタブの中にあるか。2026-11-20 に記録から設定を分け、3D模型を足した。
 * 2026-12-04 に遊ぶ（からだの旅・神経を切る・動きの図鑑）を学ぶ・調べるから分けた。
 * 2026-12-12 にタブを7つから5つに: 遊ぶは学ぶの「しくみを体験」（#/play はその一覧のページ）、設定は上の帯の歯車。
 * 2026-12-28 に「遊ぶ」のタブを戻した（利用者の希望。タブは6つ。学ぶの「しくみを体験」の欄も残す）。
 * settings はタブではないが、出典・使い方などの「‹ 設定」の戻り先として残す */
const TABS: Record<string, [label: string, href: string]> = {
  today: ["今日", "#/"], study: ["学ぶ", "#/study"], look: ["調べる", "#/look"], play: ["遊ぶ", "#/play"], model: ["3D模型", "#/model"], records: ["記録", "#/records"], settings: ["設定", "#/settings"],
};
const TAB_OF: Record<string, string> = {
  study: "study", lessons: "study", learn: "study", drill: "study", exam: "study", osteology: "study", roots: "study", etym: "study", organs: "study", print: "study", trace: "study",
  look: "look", explore: "look", ecg: "look", clinical: "look",
  play: "play", journey: "play", cut: "play", motions: "play", embryo: "play", pelvis: "play",
  model: "model",
  records: "records", progress: "records", specimen: "records",
  settings: "settings", guide: "settings", credits: "settings", admin: "settings",
};
/**
 * 使い方（#/guide）は、どのタブからも上の帯の「使い方」で開くので、開いたときのタブのまま（タブの印と「‹」の戻り先）。
 * アドレスから直に開いたときは設定（設定の下に「使い方」がある）
 */
let guideTab = "settings";
/** 設定（上の帯の歯車）は、開いたときのタブへ「‹」で戻る。アドレスから直に開いたときは今日 */
let settingsTab = "today";
/** タブの一番上の画面（上の帯は名前だけ） */
const TAB_ROOTS = new Set(["", "study", "look", "play", "model", "records", "start"]);
/** タブを隠す画面（解いている間・はじめに。上の帯の「‹」で戻る） */
const NO_TABS = new Set(["learn", "review", "start"]);

const brand = document.querySelector<HTMLAnchorElement>(".brand")!;
const brandBack = brand.querySelector<HTMLElement>(".brand-back")!;
const tabbar = document.getElementById("tabbar")!;
const settingsLink = document.querySelector<HTMLAnchorElement>(".topbar-settings")!;

/**
 * 上の帯と下のタブ: タブの一番上の画面では名前だけ、ほかのページでは「‹ タブの名前」とページの名前
 * （一覧より奥にいれば、名前を押すと一覧へ戻る）。今いるタブに印を付ける
 */
function showCrumbs(name: string): void {
  const page = PAGES[name];
  // 設定そのものは「‹ 開いたときのタブ」と「設定」。出典・使い方（設定から）は「‹ 設定」
  const tab = name === "guide" ? guideTab : name === "settings" ? settingsTab : TAB_OF[name] ?? "today";
  const inSettings = name === "settings" || tab === "settings";
  if (inSettings) settingsLink.setAttribute("aria-current", "page");
  else settingsLink.removeAttribute("aria-current");
  // 調べるの「系統から探す」（#/look/<系統ID>）は、上の帯を「‹ 調べる」と系統の名前に
  const lookSystem = name === "look" ? systemById.get(location.hash.split("/")[2] ?? "") : undefined;
  const root = (TAB_ROOTS.has(name) && !lookSystem) || !page;
  document.body.classList.toggle("at-home", root);
  // 骨学の学習の授業・練習（#/osteology/lesson/…）も、解いている間なのでタブを隠す（入口 #/osteology は出す）。
  // 日英クイズ（#/osteology/english）は解いている間だけ画面の側で隠す（src/ui/osteology-english.ts）
  document.body.classList.toggle("no-tabs", NO_TABS.has(name) || (name === "osteology" && /^#\/osteology\/(lesson|practice)\//.test(location.hash)));
  for (const link of tabbar.querySelectorAll<HTMLAnchorElement>(".tab")) {
    if (link.dataset.tab === tab && !inSettings) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  const [tabLabel, tabHref] = TABS[tab];
  brand.href = tabHref;
  brandBack.textContent = tabLabel;
  brand.setAttribute("aria-label", `${tabLabel}へ`);
  if (root) {
    crumbs.replaceChildren();
    document.title = page ? `${page[0]} - ${APP_NAME}` : APP_NAME;
    return;
  }
  if (lookSystem) {
    crumbs.replaceChildren(h("span", { class: "crumb", "aria-current": "page" }, lookSystem.ja));
    document.title = `${lookSystem.ja} - ${APP_NAME}`;
    return;
  }
  const [title, href] = plateLesson(name) ?? page;
  const atIndex = location.hash === href || location.hash === `${href}/`;
  crumbs.replaceChildren(atIndex
    ? h("span", { class: "crumb", "aria-current": "page" }, title)
    : h("a", { class: "crumb", href }, title));
  document.title = `${title} - ${APP_NAME}`;
}

/** 図のレッスン（#/learn/<ID>）なら、上の帯は「臓器の名前の図」へ戻る（図のレッスンは臓器の図で学ぶので。初心者コースは学ぶの道すじにあるので学ぶへ） */
function plateLesson(name: string): [string, string] | undefined {
  if (name !== "learn" || isBeginner()) return undefined;
  const unit = courseLesson(location.hash.split("/")[2] ?? "");
  const organ = unit && isPlateUnit(unit) ? organOfLesson(unit) : undefined;
  return organ ? [`${organ.ja}の図`, `#/organs/${organ.id}`] : undefined;
}

// Google から戻ってきたときのアドレス（?code=…）を受け取り、ログインに出る前の画面に戻す（画面を作る前に。src/account.ts）
takeAuthReturn();
watchInstallPrompt();
const splitter = setupSplitter(document.querySelector<HTMLElement>(".layout")!, stage, panel);

// キーボードで答えたら（iPad のキーボードなど、マウスの無い端末でも）、選択肢に数字キーの番号を添える。
// ? でキーの一覧、/ で検索欄へ（レッスンの一覧と図鑑）
const keyHelp = h("dialog", { class: "key-help", "aria-label": "キーボードの操作" },
  h("h2", {}, "キーボードの操作"),
  h("dl", {},
    ...([
      ["1〜4", "選択肢を選ぶ"], ["0", "わからない"], ["Enter ・ →", "答えたあと次へ"], ["Backspace", "押しまちがえた（取り消して解き直す）"], ["H", "正解したけれど自信がなかった（早めにもう一度出す）"],
      ["← →", "レッスンで前・次の語"], ["Esc", "復習をここでやめる"], ["/", "検索欄へ（無ければ「調べる」へ）"], ["?", "この一覧"],
    ] as const).map(([key, text]) => h("div", {}, h("dt", {}, h("kbd", {}, key)), h("dd", {}, text))),
  ),
  h("form", { method: "dialog" }, h("button", { class: "primary" }, "閉じる")),
);
document.body.append(keyHelp);

// 3Dの動かし方（3Dの右上の「?」）
const gestureHelp = h("dialog", { class: "key-help", "aria-label": "3Dの動かし方" },
  h("h2", {}, "3Dの動かし方"),
  h("dl", {},
    ...([
      ["回す", "1本指でドラッグ（マウスは左ドラッグ）"], ["拡大・縮小", "2本指でつまむ（マウスはホイール）。指の所へ寄る"],
      ["ずらす", "2本指でドラッグ（マウスは右ドラッグ）"], ["名前を見る", "部位をタップ（図鑑。PC は重ねるだけでも）"],
      ["視点を戻す", "自分で動かしたあと右上に出る。アプリが決めた向きへ戻る"], ["⤢", "説明をたたんで3Dを大きく（もう一度押すと戻る）"],
      ["向きの目印", "右上の小さな人。今どちら側から見ているか（「前から見ている」など）。オレンジの「右」は本人の右なので、前から見ると画面の左に来る（設定で消せる）"],
      ["境目", "3Dと説明の境目をドラッグで大きさを変える（ダブルクリックで元に戻す）"],
    ] as const).map(([key, text]) => h("div", {}, h("dt", {}, key), h("dd", {}, text))),
  ),
  h("p", {}, h("a", { href: "#/guide/3d", onClick: () => gestureHelp.close() }, "動く見本で見る（使い方）›")),
  h("form", { method: "dialog" }, h("button", { class: "primary" }, "閉じる")),
);
document.body.append(gestureHelp);
stage.append(h("button", { class: "stage-help", type: "button", "aria-label": "3Dの動かし方", title: "3Dの動かし方", onClick: () => gestureHelp.showModal() }, "?"));
document.addEventListener("keydown", (event) => {
  const typing = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement;
  if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
  if (/^[0-9]$|^Arrow|^Enter$/.test(event.key)) document.documentElement.classList.add("keys");
  if (event.key === "?") {
    event.preventDefault();
    if (keyHelp.open) keyHelp.close();
    else keyHelp.showModal();
  } else if (event.key === "/") {
    const search = document.querySelector<HTMLInputElement>("#panel .search");
    event.preventDefault();
    if (search) search.focus();
    else location.hash = "#/look";
  }
});

// 新しい版が届いたら（Service Worker が入れかわったら）、見るだけの画面（ホーム・臓器の図・図鑑・レッスン一覧など）にいるときか、
// そこへ移るときに読み直して切りかえる。ホームだけにすると、臓器の図の中を行き来している間は古い版のまま（新しい平面図が出ない）だった。
// レッスン・復習・演習・骨学試験の途中では読み直さない（レッスンの進み具合は終わるまで保存しないため）。
clearFreshMark();
let updated = false;
const RELOADABLE = new Set(["", "study", "look", "play", "records", "organs", "explore", "motions", "ecg", "clinical", "lessons", "progress", "specimen", "cut", "journey", "settings", "credits", "guide", "print"]);
// 骨学の学習は入口だけ（授業・練習の途中では、選んだ所や答えている問題を失わないよう読み直さない）
const canReload = () => RELOADABLE.has(location.hash.split("/")[1] ?? "") || /^#\/osteology\/?$/.test(location.hash);
const serviceWorker = navigator.serviceWorker as ServiceWorkerContainer | undefined; // http の LAN では無い
// 初めて開いたとき（前の版が無いとき）の入れかわりは数えない
if (serviceWorker?.controller) {
  serviceWorker.addEventListener("controllerchange", () => {
    updated = true;
    if (canReload()) location.reload();
  });
}
// この版の Service Worker を登録し、公開先に新しい版があれば取り込む（src/app-version.ts）。
// ホーム画面のアプリは開き直しても読み込み直さないことが多いので、画面に戻ってきたときにも確かめる
startServiceWorker();
void checkForUpdate();
// 日本語の見出し・ボタンを文節で改行する（src/phrase.ts。BudouX は初めの表示のあとに読む）
startPhraseBreaks();
// 平面図の小さな絵を押すと、その絵が大きな図になって開く（src/ui/figure-grow.ts）
watchFigureLinks(stage);
// iOS の Safari は、どこかに touchstart が無いと押している間の :active が付かない（押した手ごたえ。src/polish.css）
document.addEventListener("touchstart", () => {}, { passive: true });
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void checkForUpdate();
});

async function boot(): Promise<void> {
  const held = await loadHeld();
  if (held) for (const [name, page] of Object.entries(held.pages)) { PAGES[name] = page; TAB_OF[name] = "study"; }
  let viewer: AnatomyViewer;
  try {
    viewer = new AnatomyViewer(stage);
    await viewer.ready;
  } catch (error) {
    panel.replaceChildren(
      h("h2", {}, "3D表示を始められませんでした"),
      h("p", {}, "このアプリは3D（WebGL）を使います。次を試してください。"),
      h("ul", {},
        h("li", {}, "ほかのアプリやタブを閉じてから、読み直す"),
        h("li", {}, "ブラウザを新しくする（Safari・Chrome・Edge の新しい版）"),
        h("li", {}, "ブラウザの設定で「ハードウェアアクセラレーション」をオンにする（PC）"),
      ),
      h("button", { class: "primary", type: "button", onClick: () => location.reload() }, "読み直す"),
      h("p", { class: "muted" }, String(error)),
    );
    hideSplash();
    return;
  }
  const [index] = await Promise.all([loadModelIndex(), loadPreferences(), loadMarks(), loadProfile()]);
  // 名前と所属をまだ送れていなければ送り、その日にはじめて開いたことを管理者に残す（src/profile.ts。待たない）
  void profileOnLaunch();
  window.addEventListener("online", () => void profileOnLaunch());
  // 前に Google でログインしていれば、ログインを確かめて同期を始める（待たない。src/account.ts）
  void initAccount();
  // ピン打ちツールは ?admin=1 で開いたときだけホームに項目を出す（src/ui/home.ts）
  if (import.meta.env.DEV) Object.assign(window, { viewer }); // 開発時の確認用
  let controller = new AbortController();
  /** 今の画面のアドレスと、離れるときに確かめる文（レッスンの途中） */
  let currentHash = location.hash;
  let leaveWarning: string | null = null;
  /** 同じ画面の中の移動（図鑑で語を選んだあと「戻る」など）を、画面を作り直さずに受ける */
  let stayHandler: ((arg: string) => boolean) | null = null;
  let currentName = "";
  /** 1回でも画面を開いたか（使い方を直に開いたときと、今日から開いたときを分ける） */
  let routed = false;
  /** "#/exam/a/list" → ["exam", "a/list"]（2段目からは arg にまとめる） */
  const parseHash = (): [string, string] => {
    const [, name = "", ...rest] = location.hash.split("/");
    return [name, decodeURIComponent(rest.join("/"))];
  };

  const route = async () => {
    if (updated && canReload()) {
      location.reload();
      return;
    }
    controller.abort("navigate");
    controller = new AbortController();
    currentHash = location.hash;
    leaveWarning = null;
    stayHandler = null;
    const ctx: AppContext = {
      viewer, index, panel, tools, signal: controller.signal,
      hint: (text) => {
        hintBox.textContent = text;
        hintBox.hidden = !text;
      },
      fold: (on) => splitter.fold(on),
      expand: (on, changed) => {
        if (changed) splitter.onExpand = changed;
        splitter.expand(on);
      },
      guard: (message) => (leaveWarning = message),
      stay: (handler) => (stayHandler = handler),
    };
    // 3D模型で動かした部品を元の位置へ戻す（ほかの画面は組み立てた体で）
    void viewer.setModel(null);
    viewer.onPick = null;
    viewer.teethAsJaw = false;
    viewer.onHover = null;
    viewer.onViewMoved = null;
    viewer.setVisibleParts(null);
    viewer.spin(false);
    viewer.setPeel([], []);
    viewer.setDrawing(null);
    viewer.setSection(null);
    viewer.setLabel(null);
    viewer.colorTerms(null);
    viewer.highlight([]);
    tools.replaceChildren();
    // 前の画面の左上の一言（復習の問題文など）を残さない
    ctx.hint("");
    // 3Dの読み込みを待つ画面（レッスンなど）でも、欄が空のままにならないように
    panel.replaceChildren(h("p", { class: "muted" }, "読み込み中…"));
    panel.scrollTop = 0;
    splitter.restore();

    const [name, arg] = parseHash();
    // 骨学試験は一旦、名前に「シマエナガ」を含む人だけ（src/profile.ts の canUseExam）。ほかの人は学ぶへ
    if (name === "exam" && !canUseExam()) {
      history.replaceState(null, "", "#/study");
      await route();
      return;
    }
    // 骨学試験を使える人は、項目のデータを先に読んでおく（今日・記録・復習・語のカードで使う。src/exam-lazy.ts）。
    // 読めなくても（オフラインでまだ保存していないなど）ほかの画面は開く
    if (canUseExam()) await loadExam().catch((error: unknown) => console.warn("骨学試験を読めませんでした", error));
    if (ctx.signal.aborted) return;
    // 使い方は、開いたときのタブのまま（同じ使い方の中で章を移るときは変えない。アドレスから直に開いたときは設定）
    if (name === "guide" && (currentName !== "guide" || !routed)) guideTab = routed ? TAB_OF[currentName] ?? "today" : "settings";
    // 設定は、設定の中（出典・設定から開いた使い方）から戻ってきたときは戻り先を変えない
    if (name === "settings" && currentName !== "settings") {
      const from = !routed ? "today" : currentName === "guide" ? guideTab : TAB_OF[currentName] ?? "today";
      if (from !== "settings") settingsTab = from;
    }
    routed = true;
    currentName = name;
    // 今日（ホーム）は3Dの人体を大きく、境目のつまみは出さない。回る人体が主役なので向きの目印も出さない。
    // はじめに（名前・所属など）も3Dは飾りなので、向きの目印と「3Dを大きく」は出さない
    layout.classList.toggle("is-home", !PAGES[name]);
    layout.classList.toggle("is-start", name === "start");
    layout.classList.toggle("is-model", name === "model");
    // 臨床知識は3Dを使わない読む画面なので、iPad・PC でも3Dを隠して広く使う（styles.css の .layout.is-reading）
    layout.classList.toggle("is-reading", name === "clinical");
    // 動きの図鑑は3Dの中に字幕・札・向きの目印があるので、スマホでは3Dを高めに（styles.css の .layout.is-motion）
    // 心電図はモニター（#/ecg・#/ecg/monitor）・電気の向き・電極の貼り方が3Dの画面
    const ecg3d = name === "ecg" && (arg === "" || /^(vector|electrodes|monitor|drill)/.test(arg));
    layout.classList.toggle("is-motion", name === "motions" || (name === "embryo" && arg !== "quiz") || name === "pelvis" || held?.stage.includes(name) || ecg3d);
    viewer.hideCompass(!PAGES[name] || name === "start" || name === "specimen");
    showCrumbs(name);
    // 3Dを動かして見る画面（レッスン・図鑑・3D模型）を初めて開いたときに、右上の ⤢・?・向きの目印の説明を出す（src/ui/stage-tip.ts）。
    // 臓器の図は立体のときだけ organs.ts が出す（平面図では向きの目印を出さず、隠して確かめるの案内を出す）。
    // 動きの図鑑・心電図では出さない（字幕と札があり、動いている所を隠すので。docs/最初の体験.md）
    if (name === "learn" || name === "explore" || name === "model") void stageTip(stage, ctx.signal);
    window.scrollTo(0, 0);
    try {
      if (name === "learn") await lesson(ctx, arg);
      else if (name === "lessons") await lessons(ctx, arg);
      else if (name === "study") await studyHub(ctx);
      else if (name === "look") await look(ctx, arg);
      // 遊ぶ: からだの旅・神経を切る・胚の育ち・男女の骨盤・動きの図鑑の入口（src/ui/play.ts）
      else if (name === "play") await playHub(ctx);
      // 臨床知識（調べるの中の1欄）: 臨床項目を系統ごとに全部（#/clinical/<系統ID>・#/clinical/find/<言葉>）
      else if (name === "clinical") await clinicalScreen(ctx, arg);
      else if (name === "model") await modelScreen(ctx, arg);
      else if (name === "records") await records(ctx);
      else if (name === "start") await start(ctx, arg);
      else if (name === "review") await review(ctx, arg);
      else if (name === "explore") await explore(ctx, arg);
      else if (name === "motions") await (await import("./ui/motions")).motionScreen(ctx, arg);
      // 心電図（循環器のしくみ。docs/心電図.md・docs/心電図の作り直し.md）: モニター（入口）・電極の貼り方・心臓の電気の向き・実際の 12誘導の見本・読む練習
      else if (name === "ecg") await (await import("./ui/ecg")).ecgScreen(ctx, arg);
      // "#/roots/<レッスンID>" は語根のレッスン、"#/roots/root/<語根のキー>" は一覧でその語根を開く
      else if (name === "roots") await (arg && !arg.startsWith("root/") ? rootLesson(ctx, arg) : rootIndex(ctx, arg.slice("root/".length)));
      // 語源で単語: "#/etym" は一覧、"#/etym/<レッスンID>" はレッスン、"#/etym/word/<語ID>" は一覧でその語を開く（開いたときに読む別のファイル）
      else if (name === "etym") await (await import("./ui/etym")).etymScreen(ctx, arg);
      else if (name === "drill") await drill(ctx, arg);
      else if (name === "organs") await (await import("./ui/organs")).organScreen(ctx, arg);
      else if (name === "cut") await (await import("./ui/nerve-cut")).nerveCutScreen(ctx, arg);
      else if (name === "journey") await (await import("./ui/journey")).journeyScreen(ctx, arg);
      // 胚の育ち（受精から4〜8週の本物の胚の3D。docs/使えそうな素材とUI.md の⑤）
      else if (name === "embryo") await (await import("./ui/embryo")).embryoScreen(ctx, arg);
      // 男女の骨盤をくらべる（同 ④）
      else if (name === "pelvis") await (await import("./ui/pelvis")).pelvisScreen(ctx, arg);
      else if (name === "exam") await (await loadExam()).ui.exam(ctx, arg);
      // 骨学の学習（学ぶの中。骨を回して形と名前を覚える。開いたときに読む別のファイル。骨学試験には頼らない。docs/骨学の学習.md）
      else if (name === "osteology") await (await import("./ui/osteology")).osteologyScreen(ctx, arg);
      else if (name === "progress") await progress(ctx);
      else if (name === "specimen") await specimenScreen(ctx);
      // なぞって描く（手本をなぞる→うすい手本→手本なし→くらべる。docs/使えそうな素材とUI.md の⑦）
      else if (name === "trace") await (await import("./ui/trace")).traceScreen(ctx, arg);
      else if (name === "print") await (await import("./ui/print")).printScreen(ctx, arg);
      else if (name === "settings") await settingsScreen(ctx, arg);
      else if (name === "guide") (await import("./ui/guide")).guide(ctx, arg);
      else if (name === "credits") credits(ctx);
      else if (name === "admin") await admin(ctx, arg);
      // 公開を止めている画面（npm run dev:held のときだけ。src/held.ts）
      else if (held?.screens[name]) await held.screens[name](ctx, arg);
      else await home(ctx);
    } catch (error) {
      if (ctx.signal.aborted) return; // 途中で別の画面へ移った
      console.error(error);
      // 骨学試験・使い方・動きの図鑑・臓器の図は開いたときに読む別のファイルなので、回線が切れていると読めないことがある
      const offline = /dynamically imported module|Importing a module script failed|error loading dynamically/i.test(String(error));
      panel.replaceChildren(
        h("p", {}, offline ? "この画面を読み込めませんでした。回線を確かめてから読み直してください。" : "エラーが起きました。"),
        h("p", { class: "muted" }, String(error)),
        h("div", { class: "nav-row" },
          h("button", { class: "primary", type: "button", onClick: () => location.reload() }, "読み直す"),
          h("a", { class: "ghost-button", href: "#/" }, "ホームへ")),
      );
    }
  };

  // ほかの端末の記録を受けたら、見るだけの画面（今日・学ぶ・記録・進捗）は描き直す（今日の復習の数など）。
  // はじめに・設定はそれぞれの画面で受ける。レッスンや復習の途中は描き直さない
  window.addEventListener("anatomy:synced", () => {
    if ((["", "study", "records", "progress", "specimen"].includes(currentName) || /^#\/osteology\/?$/.test(location.hash)) && !leaveWarning) void route();
  });

  window.addEventListener("hashchange", () => {
    // やめないときは、アドレスだけ元に戻して今の画面を続ける（replaceState では hashchange は起きない）
    const [name, arg] = parseHash();
    if (name === currentName && stayHandler?.(arg)) {
      currentHash = location.hash;
      showCrumbs(name);
      return;
    }
    if (leaveWarning && !confirm(leaveWarning)) {
      history.replaceState(null, "", currentHash || "#/");
      return;
    }
    void route();
  });
  // 起動画面は最初の画面を描き終えたら消す。3Dの読み込みを待つ画面（レッスンなど）は、欄の「読み込み中…」を見せた方が待っていると分かるので、長くても 1.2秒で
  setTimeout(hideSplash, 1200);
  await route();
  hideSplash();
}

void boot();
