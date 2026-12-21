import { argon2Sync, randomBytes } from "node:crypto";
import { sample } from "./demo.mjs";
const b64 = (b) => b.toString("base64").replace(/=+$/, "");
function hash(message) {
  const nonce = randomBytes(16);
  const value = argon2Sync("argon2id", {
    message,
    nonce,
    parallelism: 1,
    tagLength: 32,
    memory: 65536,
    passes: 2,
  });
  return "$argon2id$v=19$m=65536,t=2,p=1$" + b64(nonce) + "$" + b64(value);
}
export async function seedAccess(db) {
  // The original demo seeded 118 IDs using one pair of hashes. Never reset unique or subsequently provisioned accounts.
  const rows = (
    await db.query(`SELECT id,login FROM users u WHERE id BETWEEN 1 AND 118 AND
 ((password_hash IS NULL AND pin_hash IS NULL) OR EXISTS
 (SELECT FROM users v WHERE v.id<>u.id AND v.id BETWEEN 1 AND 118 AND v.password_hash=u.password_hash AND v.pin_hash=u.pin_hash))
 ORDER BY id FOR UPDATE`)
  ).rows;
  for (const user of rows) {
    const { password, pin } = sample(user.login);
    await db.query(
      "UPDATE users SET password_hash=$1,pin_hash=$2 WHERE id=$3",
      [hash(password), hash(pin), user.id],
    );
    await db.query(
      "UPDATE sessions SET revoked=true WHERE user_id=$1 AND NOT revoked",
      [user.id],
    );
  }
  if (rows.length) {
    await db.query(
      "INSERT INTO audit_logs(action,subject) values('Individual demo credentials issued',$1)",
      [String(rows.length)],
    );
    console.log(
      "Individual login hashes created for",
      rows.length,
      "demo identities",
    );
  }
}
