"use client";
import { supabase } from "@/lib/supabase/client";
import { openFile, sealFile, type Sealed } from "@/lib/crypto/envelope";
import type { DocumentRow, DocumentSecret } from "./types";

export const MAX_DOC_BYTES = 25 * 1024 * 1024;

/** Encrypt a file in the browser and store it. The server only receives ciphertext. */
export async function saveDocument(
  key: CryptoKey,
  userId: string,
  seal: (aad: string, v: unknown) => Promise<Sealed>,
  bytes: Uint8Array<ArrayBuffer>,
  meta: DocumentSecret,
  docType: string,
  submissionId: string | null = null,
): Promise<DocumentRow> {
  if (bytes.length === 0) throw new Error("That file is empty.");
  if (bytes.length > MAX_DOC_BYTES - 64) throw new Error("Files can be up to 25 MB.");
  const id = crypto.randomUUID();
  const path = `${userId}/${id}`;
  const blob = await sealFile(key, path, bytes);
  const up = await supabase().storage.from("sec-docs").upload(path, new Blob([blob], { type: "application/octet-stream" }), { upsert: false, contentType: "application/octet-stream" });
  if (up.error) throw new Error("Couldn't upload the encrypted file. Try again.");
  const enc = await seal(`sec_documents:${id}`, meta);
  const { data, error } = await supabase()
    .from("sec_documents")
    .insert({ id, storage_path: path, doc_type: docType, size_bytes: blob.length, submission_id: submissionId, enc })
    .select("*")
    .single();
  if (error) {
    await supabase().storage.from("sec-docs").remove([path]);
    throw new Error("Couldn't save the file details. Nothing was kept.");
  }
  return data as DocumentRow;
}

/** Download and decrypt a stored file. */
export async function loadDocument(key: CryptoKey, row: DocumentRow): Promise<Uint8Array<ArrayBuffer>> {
  const { data, error } = await supabase().storage.from("sec-docs").download(row.storage_path);
  if (error || !data) throw new Error("Couldn't download that file.");
  return openFile(key, row.storage_path, new Uint8Array(await data.arrayBuffer()));
}

/** Delete a stored file and its details. */
export async function deleteDocument(row: DocumentRow): Promise<void> {
  const rm = await supabase().storage.from("sec-docs").remove([row.storage_path]);
  if (rm.error) throw new Error("Couldn't delete the file.");
  const { error } = await supabase().from("sec_documents").delete().eq("id", row.id);
  if (error) throw new Error("The file was removed but its entry wasn't. Try again.");
}

/** Save bytes to the user's device as a download. */
export function downloadBytes(bytes: Uint8Array<ArrayBuffer>, name: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
