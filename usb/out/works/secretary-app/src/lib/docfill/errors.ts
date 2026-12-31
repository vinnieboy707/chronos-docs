/** Machine-readable reason a document can't be inspected or filled. */
export type DocfillErrorCode =
  | "unreadable"
  | "encrypted"
  | "xfa_only"
  | "no_fields"
  | "unknown_field"
  | "bad_option"
  | "too_long"
  | "wrong_kind"
  | "bad_value"
  | "font"
  | "not_docx"
  | "fill_failed"
  | "plan";

/**
 * A document can't be inspected or filled. The message is plain English and
 * safe to show; it names fields or placeholders but never carries values.
 */
export class DocfillError extends Error {
  readonly code: DocfillErrorCode;

  constructor(code: DocfillErrorCode, message: string) {
    super(message);
    this.name = "DocfillError";
    this.code = code;
  }
}
