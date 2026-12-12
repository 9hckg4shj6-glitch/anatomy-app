/**
 * 3Dの上に出すはじめの案内（右上の印の吹き出し・「ほかに N の系統」）は、1つずつ出す（2026-12-12）。
 * 3D模型を初めて開くと、3つが重なって出て3Dが見えなかった。
 * 案内を出す側は、出すかどうかを決める前に順番を取り（coachTurn）、前の案内が消えるまで待ってから出す。
 * 出さないと決めたとき・出した案内を消したとき・画面を移ったときは done で次へ回す。
 */
let last: Promise<void> = Promise.resolve();

export interface CoachTurn {
  /** 前の案内が消えたら true。その前に画面を移ったら false */
  ready: Promise<boolean>;
  /** この案内は終わった（出さない・消した）。何度呼んでもよい */
  done: () => void;
}

export function coachTurn(signal: AbortSignal): CoachTurn {
  let done!: () => void;
  const mine = new Promise<void>((resolve) => (done = resolve));
  const before = last;
  last = before.then(() => mine);
  signal.addEventListener("abort", () => done(), { once: true });
  return { ready: before.then(() => !signal.aborted), done };
}
