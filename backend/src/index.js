const path = require("path");
const crypto = require("crypto");
const express = require("express");
const cors = require("cors");
const { ethers } = require("ethers");

const { isValidTckn, sha256Hex } = require("./tckn");
const { getState, setState, getContractInfo, setContractInfo } = require("./state");
const { getWalletFromMnemonic, ensureDeployed } = require("./chain");
const mysqlStore = require("./mysqlStore");

const PORT = Number(process.env.PORT || 3000);
const CHAIN_RPC_URL = process.env.CHAIN_RPC_URL || "http://127.0.0.1:8545";
const EXPECTED_CHAIN_ID = Number(process.env.CHAIN_ID || 1337);
const GANACHE_MNEMONIC =
  process.env.GANACHE_MNEMONIC ||
  "candy maple cake sugar pudding cream honey rich smooth crumble sweet treat";
const RELAYER_PRIVATE_KEY = process.env.RELAYER_PRIVATE_KEY || "";
// Ganache Desktop "MERGE" gibi eski hardfork kullanıyorsa: SOLC_EVM_VERSION=paris önerilir.
const SOLC_EVM_VERSION = process.env.SOLC_EVM_VERSION || "shanghai";

const ADMIN_SECRET = process.env.ADMIN_SECRET || "demo";

const BACKEND_DIR = path.resolve(__dirname, ".."); // .../backend
const ROOT_DIR = path.resolve(__dirname, "..", ".."); // repo root (contracts burada)
const CONTRACT_PATH = path.join(ROOT_DIR, "contracts", "Vote.sol");

// Sistemde önceden tanımlı mock TCKN listesi (tamamen demo amaçlı)
const MOCK_TCKNS = new Set([
  "43206470680",
  "88734025186",
  "21667841690",
  "82875123220",
  "75143359186",
  "13117992250",
  "81451868326",
  "88045113268"
]);

function nowIso() {
  return new Date().toISOString();
}

function browserRpcUrlFor(chainRpcUrl) {
  // Container içi URL'leri (örn: http://ganache:8545) tarayıcıdan erişilebilir URL'e çevirir.
  if (!chainRpcUrl) return "";
  if (chainRpcUrl.includes("ganache:8545")) return "http://127.0.0.1:8545";
  if (chainRpcUrl.includes("host.docker.internal:7545")) return "http://127.0.0.1:7545";
  return chainRpcUrl;
}

function createToken() {
  // Kullanıcıya verilecek oy yetki token'ı (anonim, tek kullanımlık)
  return crypto.randomBytes(24).toString("base64url");
}

function normalizeAddress(input) {
  try {
    return ethers.getAddress(String(input || "").trim());
  } catch {
    return null;
  }
}

function normalizeState(state) {
  const s = state && typeof state === "object" ? state : {};
  if (!s.verifiedTcHashes || typeof s.verifiedTcHashes !== "object") s.verifiedTcHashes = {};
  if (!s.tcToWallet || typeof s.tcToWallet !== "object") s.tcToWallet = {};
  if (!s.walletToTc || typeof s.walletToTc !== "object") s.walletToTc = {};
  if (!s.tokens || typeof s.tokens !== "object") s.tokens = {};
  return s;
}

function adminOk(req) {
  const header = req.header("x-admin-secret");
  const bodySecret = req.body?.secret;
  return header === ADMIN_SECRET || bodySecret === ADMIN_SECRET;
}

async function main() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "32kb" }));

  // Chain init + deploy
  const provider = new ethers.JsonRpcProvider(CHAIN_RPC_URL);
  const wallet = RELAYER_PRIVATE_KEY
    ? new ethers.Wallet(RELAYER_PRIVATE_KEY, provider)
    : getWalletFromMnemonic(GANACHE_MNEMONIC, provider);

  const network = await provider.getNetwork();
  const chainId = Number(network.chainId);
  if (chainId !== EXPECTED_CHAIN_ID) {
    // Ganache bazen farklı chainId ile açılabilir; demo için sert hata vermiyoruz ama uyarıyoruz.
    // eslint-disable-next-line no-console
    console.warn(`[WARN] chainId beklenen=${EXPECTED_CHAIN_ID} gelen=${chainId}`);
  }

  const existing = getContractInfo();
  const deployed = await ensureDeployed({
    provider,
    wallet,
    chainId,
    existing: existing?.chainId === chainId ? existing : null,
    contractPath: CONTRACT_PATH,
    evmVersion: SOLC_EVM_VERSION
  });

  setContractInfo({
    address: deployed.address,
    chainId,
    rpcUrl: CHAIN_RPC_URL,
    browserRpcUrl: browserRpcUrlFor(CHAIN_RPC_URL),
    issuer: wallet.address,
    bytecodeHash: deployed.bytecodeHash,
    deployedAt: deployed.deployedAt || existing?.deployedAt || nowIso()
  });

  let contract = deployed.contract;
  let contractAbi = deployed.abi;

  // Optional MySQL persistence (TC↔wallet + token records)
  if (mysqlStore.isEnabled()) {
    await mysqlStore.initSchema();
    // eslint-disable-next-line no-console
    console.log("[mysql] schema ready");
  } else {
    // eslint-disable-next-line no-console
    console.log("[mysql] disabled (set MYSQL_HOST or MYSQL_URL to enable)");
  }

  // --- API ---
  async function deployNewElectionContract() {
    // Yeni kontrat deploy edip contract.json'ı günceller (eski kontrat zincirde kalır)
    const fresh = await ensureDeployed({
      provider,
      wallet,
      chainId,
      existing: null,
      contractPath: CONTRACT_PATH,
      evmVersion: SOLC_EVM_VERSION
    });

    setContractInfo({
      address: fresh.address,
      chainId,
      rpcUrl: CHAIN_RPC_URL,
      browserRpcUrl: browserRpcUrlFor(CHAIN_RPC_URL),
      issuer: wallet.address,
      bytecodeHash: fresh.bytecodeHash,
      deployedAt: fresh.deployedAt || nowIso()
    });

    contract = fresh.contract;
    contractAbi = fresh.abi;
    return fresh;
  }

  app.get("/api/status", async (_req, res) => {
    const blockNumber = await provider.getBlockNumber();
    const [a, b, ended] = await contract.getResults();
    const info = getContractInfo();
    const iface = new ethers.Interface(contractAbi);
    const voteSelector = iface.getFunction("vote").selector;
    res.json({
      ok: true,
      contract: { ...info, voteSelector },
      chain: { blockNumber },
      results: { a: a.toString(), b: b.toString(), ended }
    });
  });

  app.post("/api/verify", async (req, res) => {
    const tc = String(req.body?.tc || "").trim();
    const voterAddress = normalizeAddress(req.body?.address);

    if (!voterAddress) {
      return res.status(400).json({
        ok: false,
        error: "Wallet address is required. Please connect MetaMask and retry."
      });
    }

    if (!isValidTckn(tc)) {
      return res.status(400).json({
        ok: false,
        error: "Invalid Turkish ID Number (11 digits + checksum validation)."
      });
    }

    if (!MOCK_TCKNS.has(tc)) {
      return res.status(403).json({
        ok: false,
        error: "This ID number is not in the demo mock list."
      });
    }

    const tcHash = sha256Hex(tc);

    const token = createToken();
    const tokenHash = ethers.keccak256(ethers.toUtf8Bytes(token));
    const issuedAt = new Date();

    // If MySQL is enabled, enforce 1 TC ↔ 1 wallet with UNIQUE constraints + transaction.
    if (mysqlStore.isEnabled()) {
      try {
        const contractAddress = await contract.getAddress();
        await mysqlStore.issueTokenAndLinkVoter({
          chainId,
          contractAddress,
          tcHash,
          walletAddress: voterAddress,
          token,
          tokenHash,
          issuedAt
        });
      } catch (e) {
        if (e && e.code === "TC_ALREADY_VERIFIED") {
          return res.status(409).json({ ok: false, error: e.message });
        }
        if (e && e.code === "WALLET_ALREADY_LINKED") {
          return res.status(409).json({ ok: false, error: e.message });
        }
        // eslint-disable-next-line no-console
        console.error(e);
        return res.status(500).json({ ok: false, error: "Could not persist verification." });
      }
    } else {
      // Fallback to local JSON state (demo). Not safe for concurrent writes.
      const state = normalizeState(getState());
      if (state.verifiedTcHashes[tcHash]) {
        return res.status(409).json({
          ok: false,
          error: "This ID number has already been verified (only once allowed)."
        });
      }

      // 1 TC = 1 cüzdan (seçim boyunca): aynı cüzdan başka TC ile tekrar doğrulama yapamasın
      if (state.walletToTc?.[voterAddress]) {
        return res.status(409).json({
          ok: false,
          error: "This wallet is already linked to a verified ID number for this election."
        });
      }

      const issuedAtIso = issuedAt.toISOString();
      state.verifiedTcHashes[tcHash] = { issuedAt: issuedAtIso, wallet: voterAddress };
      state.tcToWallet[tcHash] = voterAddress;
      state.walletToTc[voterAddress] = tcHash;
      state.tokens[token] = { tokenHash, issuedAt: issuedAtIso, wallet: voterAddress };
      setState(state);
    }

    return res.json({
      ok: true,
      token,
      note:
        "The token is anonymous and single-use. The vote transaction is sent by the user via MetaMask; the ID number is never written to the blockchain."
    });
  });

  // MetaMask akışı için: backend tx göndermez. Sadece tokenHash için issuer imzası üretir.
  app.post("/api/vote-auth", async (req, res) => {
    try {
      const token = String(req.body?.token || "").trim();
      const candidateRaw = String(req.body?.candidate || "").trim().toUpperCase();
      const candidate = candidateRaw === "A" ? 0 : candidateRaw === "B" ? 1 : null;
      const voterAddress = normalizeAddress(req.body?.address);

      if (!token) {
        return res.status(400).json({ ok: false, error: "Token is required." });
      }
      if (candidate === null) {
        return res
          .status(400)
          .json({ ok: false, error: "Candidate must be A or B." });
      }
      if (!voterAddress) {
        return res.status(400).json({ ok: false, error: "Wallet address is required." });
      }

      let record = null;
      if (mysqlStore.isEnabled()) {
        const contractAddress = await contract.getAddress();
        record = await mysqlStore.getTokenRecord({ chainId, contractAddress, token });
        if (!record) {
          return res.status(401).json({ ok: false, error: "Token not found." });
        }
        if (record.walletAddress && record.walletAddress !== voterAddress) {
          return res.status(409).json({
            ok: false,
            error: "This token is linked to a different wallet address."
          });
        }
      } else {
        const state = getState();
        record = normalizeState(state).tokens[token];
        if (!record) {
          return res.status(401).json({ ok: false, error: "Token not found." });
        }
        if (record.wallet && record.wallet !== voterAddress) {
          return res.status(409).json({
            ok: false,
            error: "This token is linked to a different wallet address."
          });
        }
      }

      const ended = await contract.electionEnded();
      if (ended) {
        return res.status(409).json({ ok: false, error: "Election has ended." });
      }

      const walletAlreadyVoted = await contract.hasVoted(voterAddress);
      if (walletAlreadyVoted) {
        return res.status(409).json({ ok: false, error: "This wallet has already voted." });
      }

      const tokenHashToUse = record.tokenHash;
      const alreadyUsed = await contract.usedTokenHashes(tokenHashToUse);
      if (alreadyUsed) {
        return res.status(409).json({ ok: false, error: "This token has already been used." });
      }

      const contractAddress = await contract.getAddress();
      const msgHash = ethers.solidityPackedKeccak256(
        ["address", "uint256", "bytes32", "uint8", "address"],
        [contractAddress, chainId, tokenHashToUse, candidate, voterAddress]
      );
      const signature = await wallet.signMessage(ethers.getBytes(msgHash));

      return res.json({
        ok: true,
        contractAddress,
        chainId,
        tokenHash: tokenHashToUse,
        candidate,
        signature
      });
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error(e);
      return res.status(500).json({ ok: false, error: "Vote authorization failed." });
    }
  });

  // Eski (relayer) akışı kapatıldı: merkezi sunucu oy atmasın.
  app.post("/api/vote", (_req, res) => {
    return res.status(410).json({
      ok: false,
      error: "This endpoint is disabled. To vote, send the transaction via MetaMask."
    });
  });

  app.get("/api/results", async (_req, res) => {
    const [a, b, ended] = await contract.getResults();
    res.json({ ok: true, a: a.toString(), b: b.toString(), ended });
  });

  app.post("/api/admin/end", async (req, res) => {
    if (!adminOk(req)) {
      return res.status(401).json({ ok: false, error: "Unauthorized." });
    }

    try {
      const ended = await contract.electionEnded();
      if (ended) return res.json({ ok: true, alreadyEnded: true });

      const tx = await contract.endElection();
      const receipt = await tx.wait();
      return res.json({ ok: true, txHash: receipt.hash });
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error(e);
      return res.status(500).json({ ok: false, error: "Could not end election." });
    }
  });

  app.post("/api/admin/new-election", async (req, res) => {
    if (!adminOk(req)) {
      return res.status(401).json({ ok: false, error: "Unauthorized." });
    }

    try {
      const fresh = await deployNewElectionContract();
      // Off-chain doğrulama/token verisini de sıfırla (yeni seçim temiz başlasın)
      setState({ verifiedTcHashes: {}, tcToWallet: {}, walletToTc: {}, tokens: {} });
      if (mysqlStore.isEnabled()) await mysqlStore.resetOffchainAll();

      return res.json({ ok: true, contractAddress: fresh.address });
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error(e);
      return res.status(500).json({ ok: false, error: "Could not start a new election." });
    }
  });

  app.post("/api/admin/reset-offchain", (req, res) => {
    if (!adminOk(req)) {
      return res.status(401).json({ ok: false, error: "Unauthorized." });
    }

    setState({ verifiedTcHashes: {}, tcToWallet: {}, walletToTc: {}, tokens: {} });
    if (mysqlStore.isEnabled()) {
      mysqlStore
        .resetOffchainAll()
        .then(() => res.json({ ok: true }))
        .catch((e) => {
          // eslint-disable-next-line no-console
          console.error(e);
          res.status(500).json({ ok: false, error: "Could not reset MySQL off-chain data." });
        });
      return;
    }
    return res.json({ ok: true });
  });

  app.get("/api/mock-tckn", (_req, res) => {
    // Kolay demo için (gerçek sistemde göstermeyin)
    res.json({ ok: true, mockTcknList: Array.from(MOCK_TCKNS) });
  });

  // --- UI (static) ---
  const publicDir = path.join(BACKEND_DIR, "public");
  app.use(express.static(publicDir));
  app.get("*", (_req, res) => res.sendFile(path.join(publicDir, "index.html")));

  app.listen(PORT, () => {
    // eslint-disable-next-line no-console
    console.log(`dVote demo running on http://localhost:${PORT}`);
  });
}

main().catch((e) => {
  // eslint-disable-next-line no-console
  console.error(e);
  process.exit(1);
});


