import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  IMBRIS_API_MODELS,
  authenticateDeveloperApiKey,
  checkDeveloperKeyRateLimit,
  createDeveloperKeyForUser,
  listDeveloperKeysForUser,
  revokeDeveloperKeyForUser,
} from "../server/developerApi.js";

const DB_PATH = path.join(process.cwd(), "dev_api_keys_db.json");
const hadExistingDb = fs.existsSync(DB_PATH);
const originalDbContent = hadExistingDb ? fs.readFileSync(DB_PATH, "utf8") : null;

try {
  // 1. Verify exposed model catalog
  const modelIds = IMBRIS_API_MODELS.map((m) => m.id);
  assert.deepEqual(modelIds, [
    "imbris-auto",
    "imbris-core",
    "imbris-reasoning",
    "imbris-vision",
    "imbris-language",
  ]);

  // 2. Create API key and verify raw key is NOT stored on disk
  const created = createDeveloperKeyForUser({
    ownerEmail: "verify-dev@imbris.test",
    ownerUid: "uid-verify-1",
    name: "Verification Bot",
  });
  assert.equal(created.ok, true);
  assert.ok(created.rawKey?.startsWith("imb_live_"));
  assert.ok(created.key?.id.startsWith("dk_"));

  const dbRaw = fs.readFileSync(DB_PATH, "utf8");
  assert.equal(dbRaw.includes(created.rawKey!), false, "Raw API key must never be stored on disk");

  // 3. Authenticate with raw key and check usage counter increment
  const authOk = authenticateDeveloperApiKey(created.rawKey!);
  assert.equal(authOk.ok, true);
  if (authOk.ok) {
    assert.equal(authOk.record.requestCount, 1);
  }

  // 4. Reject forged key
  const authFail = authenticateDeveloperApiKey("imb_live_forged_key_value_1234567890");
  assert.equal(authFail.ok, false);

  // 5. Per-key rate limiter enforces limit
  const keyId = created.key!.id;
  assert.equal(checkDeveloperKeyRateLimit(keyId, 2).allowed, true);
  assert.equal(checkDeveloperKeyRateLimit(keyId, 2).allowed, true);
  assert.equal(checkDeveloperKeyRateLimit(keyId, 2).allowed, false);

  // 6. Ownership check on revoke & revocation blocks subsequent auth
  const wrongOwner = revokeDeveloperKeyForUser({
    ownerEmail: "attacker@imbris.test",
    keyId,
  });
  assert.equal(wrongOwner.ok, false);
  assert.equal(wrongOwner.status, 403);

  const revoked = revokeDeveloperKeyForUser({
    ownerEmail: "verify-dev@imbris.test",
    keyId,
  });
  assert.equal(revoked.ok, true);
  assert.equal(authenticateDeveloperApiKey(created.rawKey!).ok, false);

  const listed = listDeveloperKeysForUser("verify-dev@imbris.test");
  assert.equal(listed.length, 1);
  assert.equal(listed[0].status, "revoked");

  console.log("All Imbris Developer API verification tests passed!");
} finally {
  if (hadExistingDb && originalDbContent !== null) {
    fs.writeFileSync(DB_PATH, originalDbContent, "utf8");
  } else if (fs.existsSync(DB_PATH)) {
    fs.unlinkSync(DB_PATH);
  }
}
