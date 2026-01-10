const fs = require("fs");
const path = require("path");

// backend/src -> backend
const DATA_DIR = path.join(__dirname, "..", "data");
const STATE_PATH = path.join(DATA_DIR, "state.json");
const CONTRACT_PATH = path.join(DATA_DIR, "contract.json");

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readJson(filePath, fallback) {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJson(filePath, value) {
  ensureDataDir();
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), "utf8");
}

function getState() {
  ensureDataDir();
  return readJson(STATE_PATH, {
    // tcHash -> { issuedAt }
    verifiedTcHashes: {},
    // tcHash -> walletAddress (checksum)
    tcToWallet: {},
    // walletAddress (checksum) -> tcHash
    walletToTc: {},
    // token -> { tokenHash, used, issuedAt, usedAt }
    tokens: {}
  });
}

function setState(nextState) {
  writeJson(STATE_PATH, nextState);
}

function getContractInfo() {
  ensureDataDir();
  return readJson(CONTRACT_PATH, null);
}

function setContractInfo(info) {
  writeJson(CONTRACT_PATH, info);
}

module.exports = {
  getState,
  setState,
  getContractInfo,
  setContractInfo,
  STATE_PATH,
  CONTRACT_PATH
};


