import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { CORE_PROTOCOL_VERSION } from "launcher/shared/core/snapshot.ts";

const directory = resolve(
  import.meta.dir,
  "../test/fixtures/core",
  CORE_PROTOCOL_VERSION,
);
const vectors = {
  "link-code-v1.json":
    "a67f62910d5ae52d2f8a4fececea66b919ed0ccffd961597ff0ec700e6f6eec3",
  "public-address-v1.json":
    "42cb67d11d278a81fe337c7e8b7525d2f04eb326108db89223db91f8544f6c18",
};
for (const [file, digest] of Object.entries(vectors)) {
  const bytes = await readFile(resolve(directory, file));
  if (createHash("sha256").update(bytes).digest("hex") !== digest)
    throw new Error("Protocol snapshot differs: " + file);
}
