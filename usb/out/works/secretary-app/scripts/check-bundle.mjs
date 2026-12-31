// Fails when anything secret-looking ends up in the browser bundle or static output.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const roots = [".next/static", ".next/server/app"];
const patterns = [
  [/sb_secret_[A-Za-z0-9_-]{10,}/, "Supabase secret key"],
  [/"role"\s*:\s*"service_role"/, "Supabase service role token"],
  [/eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]*c2VydmljZV9yb2xl/, "service_role JWT"],
  [/VAPID_PRIVATE_KEY\s*[:=]\s*["'][A-Za-z0-9_-]{20,}/, "VAPID private key value"],
  [/CRON_SECRET\s*[:=]\s*["'][A-Za-z0-9_-]{16,}/, "cron secret value"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "PEM private key"],
];
const extraValues = [process.env.VAPID_PRIVATE_KEY, process.env.CRON_SECRET].filter((v) => v && v.length >= 16);

function* walk(dir) {
  let entries = [];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const e of entries) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.(js|html|json|rsc|txt|css|map)$/.test(p)) yield p;
  }
}

let scanned = 0;
const problems = [];
for (const root of roots) {
  for (const file of walk(root)) {
    // server-only route bundles may legitimately reference env names; only client chunks and HTML are public
    if (root === ".next/server/app" && !/\.(html|rsc)$/.test(file)) continue;
    const text = readFileSync(file, "utf8");
    scanned++;
    for (const [re, what] of patterns) if (re.test(text)) problems.push(`${what} in ${file}`);
    for (const v of extraValues) if (text.includes(v)) problems.push(`an environment secret's value in ${file}`);
  }
}
if (scanned === 0) {
  console.error("check-bundle: nothing scanned. Run `next build` first.");
  process.exit(2);
}
if (problems.length) {
  console.error(`check-bundle: ${problems.length} problem(s):\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(`check-bundle: ${scanned} public files scanned, no secrets found.`);
