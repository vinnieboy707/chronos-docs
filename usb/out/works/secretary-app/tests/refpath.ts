import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Folder holding the read-only Python reference copy of the Rotation Engine. */
export const REF_ENGINE = resolve(dirname(fileURLToPath(import.meta.url)), "reference/rotation-engine");
