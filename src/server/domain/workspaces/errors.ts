export type OperationErrorKind = "not-found" | "forbidden" | "conflict" | "invalid";

// 利用者に理由を伝える失敗。presentation 層が HTTP のステータスに変換する。
export class OperationError extends Error {
  readonly kind: OperationErrorKind;

  constructor(kind: OperationErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}
