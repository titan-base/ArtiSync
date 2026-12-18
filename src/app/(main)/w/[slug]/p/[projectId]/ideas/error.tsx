"use client";

export default function ErrorView() {
  return <main className="p-8">ボードを読み込めませんでした。 <button onClick={() => location.reload()}>再読み込み</button></main>;
}
