const mysql = require("mysql2/promise");

function isTruthy(v) {
  return ["1", "true", "yes", "on"].includes(String(v || "").toLowerCase());
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function makeError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function getMysqlConfigFromEnv() {
  // Prefer a single URL if provided (e.g. mysql://user:pass@host:3306/dbname)
  const url = process.env.MYSQL_URL || process.env.DATABASE_URL;
  if (url) return { url };

  const host = process.env.MYSQL_HOST;
  if (!host) return null;

  return {
    host,
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || "root",
    password: process.env.MYSQL_PASSWORD || "",
    database: process.env.MYSQL_DATABASE || "dvote"
  };
}

function isEnabled() {
  // Explicit opt-out possible for local dev
  if (isTruthy(process.env.MYSQL_DISABLED)) return false;
  const cfg = getMysqlConfigFromEnv();
  return Boolean(cfg);
}

let pool = null;

function getPool() {
  if (!isEnabled()) return null;
  if (pool) return pool;

  const cfg = getMysqlConfigFromEnv();
  if (!cfg) return null;

  pool = mysql.createPool({
    ...(cfg.url ? { uri: cfg.url } : cfg),
    waitForConnections: true,
    connectionLimit: Number(process.env.MYSQL_CONNECTION_LIMIT || 10),
    // Keep DATETIME as JS Date objects
    dateStrings: false
  });
  return pool;
}

async function initSchema() {
  const p = getPool();
  if (!p) return { enabled: false };

  const retries = Math.max(1, Number(process.env.MYSQL_INIT_RETRIES || 30));
  const delayMs = Math.max(50, Number(process.env.MYSQL_INIT_RETRY_DELAY_MS || 1000));
  let lastErr = null;
  for (let i = 0; i < retries; i += 1) {
    try {
      await p.query("SELECT 1");
      lastErr = null;
      break;
    } catch (e) {
      lastErr = e;
      if (i < retries - 1) await sleep(delayMs);
    }
  }
  if (lastErr) throw lastErr;

  // NOTE: using utf8mb4_bin so wallet checksum case stays consistent.
  await p.query(`
    CREATE TABLE IF NOT EXISTS voter_links (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      chain_id BIGINT UNSIGNED NOT NULL,
      contract_address CHAR(42) NOT NULL,
      tc_hash CHAR(64) NOT NULL,
      wallet_address CHAR(42) NOT NULL,
      issued_at DATETIME(3) NOT NULL,
      created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      PRIMARY KEY (id),
      UNIQUE KEY uniq_tc (chain_id, contract_address, tc_hash),
      UNIQUE KEY uniq_wallet (chain_id, contract_address, wallet_address),
      INDEX idx_tc (tc_hash),
      INDEX idx_wallet (wallet_address)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
  `);

  await p.query(`
    CREATE TABLE IF NOT EXISTS voter_tokens (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      chain_id BIGINT UNSIGNED NOT NULL,
      contract_address CHAR(42) NOT NULL,
      token VARCHAR(128) NOT NULL,
      token_hash CHAR(66) NOT NULL,
      wallet_address CHAR(42) NOT NULL,
      issued_at DATETIME(3) NOT NULL,
      created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      PRIMARY KEY (id),
      UNIQUE KEY uniq_token (chain_id, contract_address, token),
      UNIQUE KEY uniq_tokenhash (chain_id, contract_address, token_hash),
      INDEX idx_wallet (chain_id, contract_address, wallet_address)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
  `);

  return { enabled: true };
}

async function getExistingLink({ chainId, contractAddress, tcHash, walletAddress }) {
  const p = getPool();
  if (!p) throw makeError("MYSQL_DISABLED", "MySQL is not enabled.");

  const [rows] = await p.query(
    `
      SELECT tc_hash, wallet_address
      FROM voter_links
      WHERE chain_id = ? AND contract_address = ?
        AND (tc_hash = ? OR wallet_address = ?)
      LIMIT 2
    `,
    [chainId, contractAddress, tcHash, walletAddress]
  );

  let tcExists = false;
  let walletExists = false;
  for (const r of rows) {
    if (r.tc_hash === tcHash) tcExists = true;
    if (r.wallet_address === walletAddress) walletExists = true;
  }

  return { tcExists, walletExists };
}

async function issueTokenAndLinkVoter({
  chainId,
  contractAddress,
  tcHash,
  walletAddress,
  token,
  tokenHash,
  issuedAt
}) {
  const p = getPool();
  if (!p) throw makeError("MYSQL_DISABLED", "MySQL is not enabled.");

  const conn = await p.getConnection();
  try {
    await conn.beginTransaction();

    await conn.query(
      `
        INSERT INTO voter_links (chain_id, contract_address, tc_hash, wallet_address, issued_at)
        VALUES (?, ?, ?, ?, ?)
      `,
      [chainId, contractAddress, tcHash, walletAddress, issuedAt]
    );

    await conn.query(
      `
        INSERT INTO voter_tokens (chain_id, contract_address, token, token_hash, wallet_address, issued_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `,
      [chainId, contractAddress, token, tokenHash, walletAddress, issuedAt]
    );

    await conn.commit();
    return { ok: true };
  } catch (e) {
    try {
      await conn.rollback();
    } catch {
      // ignore
    }

    // If two requests race, unique indexes guarantee correctness; we just map to nicer errors.
    if (e && e.code === "ER_DUP_ENTRY") {
      const existing = await getExistingLink({ chainId, contractAddress, tcHash, walletAddress });
      if (existing.tcExists) {
        throw makeError(
          "TC_ALREADY_VERIFIED",
          "This ID number has already been verified (only once allowed)."
        );
      }
      if (existing.walletExists) {
        throw makeError(
          "WALLET_ALREADY_LINKED",
          "This wallet is already linked to a verified ID number for this election."
        );
      }
      throw makeError("DUPLICATE", "Duplicate record.");
    }

    throw e;
  } finally {
    conn.release();
  }
}

async function getTokenRecord({ chainId, contractAddress, token }) {
  const p = getPool();
  if (!p) throw makeError("MYSQL_DISABLED", "MySQL is not enabled.");

  const [rows] = await p.query(
    `
      SELECT token_hash AS tokenHash, wallet_address AS walletAddress
      FROM voter_tokens
      WHERE chain_id = ? AND contract_address = ? AND token = ?
      LIMIT 1
    `,
    [chainId, contractAddress, token]
  );
  return rows && rows[0] ? rows[0] : null;
}

async function resetOffchainAll() {
  const p = getPool();
  if (!p) throw makeError("MYSQL_DISABLED", "MySQL is not enabled.");
  await p.query(`DELETE FROM voter_tokens`);
  await p.query(`DELETE FROM voter_links`);
}

module.exports = {
  isEnabled,
  initSchema,
  getExistingLink,
  issueTokenAndLinkVoter,
  getTokenRecord,
  resetOffchainAll
};

