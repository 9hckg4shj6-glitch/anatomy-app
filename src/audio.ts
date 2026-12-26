import type { Term } from "./content";
import { preferences } from "./settings";

// scripts/build-audio.mjs が作る { 語ID: "audio/<語ID>.<ハッシュ>.mp3" }。無ければブラウザの読み上げで代わりにする。
let manifest: Promise<Record<string, string>> | null = null;
let current: HTMLAudioElement | null = null;

export function loadAudioManifest(): Promise<Record<string, string>> {
  manifest ??= fetch(`${import.meta.env.BASE_URL}audio/index.json`)
    .then((response) => (response.ok ? response.json() : {}))
    .catch(() => ({}));
  return manifest;
}

export async function speak(term: Pick<Term, "id" | "en">): Promise<void> {
  current?.pause();
  window.speechSynthesis?.cancel();
  const file = (await loadAudioManifest())[term.id];
  if (file) {
    current = new Audio(`${import.meta.env.BASE_URL}${file}`);
    try {
      await current.play();
      return;
    } catch {
      // 自動再生の制限などで鳴らなければ読み上げへ
    }
  }
  if (!("speechSynthesis" in window)) return;
  const utterance = new SpeechSynthesisUtterance(term.en);
  utterance.lang = "en-US";
  utterance.rate = 0.85;
  speechSynthesis.speak(utterance);
}

/** 鳴っている発音を止める（骨学の学習で節を移るとき・画面を離れるとき） */
export function stopSpeaking(): void {
  current?.pause();
  current = null;
  window.speechSynthesis?.cancel();
}

/** 発音を鳴らせるか（録音があるか、ブラウザの読み上げがある）。無ければ🔊を置かない */
export async function canSpeak(term: Pick<Term, "id">): Promise<boolean> {
  return !!(await loadAudioManifest())[term.id] || "speechSynthesis" in window;
}

/** 画面を開いたときや答え合わせのときに自動で鳴らす（設定で切れる。🔊のボタンは speak で鳴らす） */
export function autoSpeak(term: Pick<Term, "id" | "en">): void {
  if (preferences.autoSpeak) void speak(term);
}
