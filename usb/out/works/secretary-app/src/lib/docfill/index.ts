/**
 * Browser-side document autofill: match vault values to PDF form fields and
 * `{{placeholders}}` in Word files, review, then produce a filled copy.
 * Filling only produces a file; signing, sending and submitting stay with the user.
 */
export { DocfillError, type DocfillErrorCode } from "./errors";
export {
  CATALOGUE,
  SENSITIVE_KEYS,
  availableKeys,
  formatSignatureDate,
  getDef,
  isSensitive,
  labelFor,
  resolve,
  resolveValues,
  type FieldDef,
  type KeyInfo,
  type VaultData,
} from "./fields";
export {
  NAME_WEIGHT,
  REVIEW_FLOOR,
  SENSITIVE_THRESHOLD,
  THRESHOLD,
  VAULT_KEY_RE,
  formSignature,
  matchFields,
  normalise,
  score,
  type Match,
  type MatchInput,
  type MatchOptions,
  type SavedMap,
} from "./matcher";
export { fillPdf, inspectPdf, readPdfValues, type FieldKind, type FillPdfOptions, type FormField } from "./pdf";
export { PLACEHOLDER_RE, fillDocx, findPlaceholders, type DocxFillResult } from "./docx";
export {
  acceptRow,
  buildValues,
  mask,
  planCounts,
  preparePlan,
  rememberMap,
  setRow,
  skipRow,
  type FillPlan,
  type PlanOptions,
  type PlanRow,
  type RowStatus,
  type SetRowOptions,
} from "./plan";
