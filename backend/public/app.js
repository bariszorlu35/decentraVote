const $ = (id) => document.getElementById(id);

const STORAGE = {
  token: "dvote_token",
  demoAccounts: "dvote_demo_accounts",
  walletKind: "dvote_wallet_kind",
  walletAddress: "dvote_wallet_address"
};

const state = {
  token: localStorage.getItem(STORAGE.token) || "",
  wallet: {
    kind: localStorage.getItem(STORAGE.walletKind) || "", // "metamask" | "demo" | ""
    address: localStorage.getItem(STORAGE.walletAddress) || ""
  },
  demo: {
    accounts: []
  },
  mm: {
    available: typeof window !== "undefined" && typeof window.ethereum !== "undefined",
    account: "",
    chainIdHex: ""
  },
  lastStatus: null
};

function toast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => el.classList.add("hidden"), 3400);
}

function shortAddr(a) {
  const s = String(a || "");
  if (s.length < 12) return s;
  return `${s.slice(0, 6)}…${s.slice(-4)}`;
}

function randomHex(bytesLen) {
  const b = new Uint8Array(bytesLen);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(b);
  } else {
    // Fallback (demo only)
    for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(b)
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
}

function createDemoAddress() {
  // Lowercase address is fine; backend will checksum-normalize it.
  return "0x" + randomHex(20);
}

function loadDemoAccounts() {
  try {
    const raw = localStorage.getItem(STORAGE.demoAccounts);
    const arr = raw ? JSON.parse(raw) : [];
    if (Array.isArray(arr) && arr.length) return arr;
  } catch {
    // ignore
  }

  const accounts = [
    {
      id: "demo-default",
      name: "Demo Account",
      address: createDemoAddress()
    }
  ];
  localStorage.setItem(STORAGE.demoAccounts, JSON.stringify(accounts));
  return accounts;
}

function ensureDemoSelect() {
  state.demo.accounts = loadDemoAccounts();
  const sel = $("demoSelect");
  if (!sel) return;
  sel.innerHTML = "";
  for (const a of state.demo.accounts) {
    const opt = document.createElement("option");
    opt.value = a.address;
    opt.textContent = `${a.name} (${shortAddr(a.address)})`;
    sel.appendChild(opt);
  }
  if (state.wallet.kind === "demo" && state.wallet.address) {
    sel.value = state.wallet.address;
  } else if (state.demo.accounts[0]) {
    sel.value = state.demo.accounts[0].address;
  }
}

function setWallet(kind, address) {
  const prev = `${state.wallet.kind}:${state.wallet.address}`;
  state.wallet.kind = kind || "";
  state.wallet.address = address || "";

  if (state.wallet.kind && state.wallet.address) {
    localStorage.setItem(STORAGE.walletKind, state.wallet.kind);
    localStorage.setItem(STORAGE.walletAddress, state.wallet.address);
  } else {
    localStorage.removeItem(STORAGE.walletKind);
    localStorage.removeItem(STORAGE.walletAddress);
  }

  setWalletButtonLabel();
  updateWalletModalUI();

  const next = `${state.wallet.kind}:${state.wallet.address}`;
  if (state.token && prev && next && prev !== next) {
    setToken("");
    toast("Wallet changed. Token cleared.");
  }
}

function activeWalletAddress() {
  if (state.wallet.kind === "metamask") return state.mm.account || "";
  if (state.wallet.kind === "demo") return state.wallet.address || "";
  return "";
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "content-type": "application/json", ...(options.headers || {}) },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data;
}

function setToken(token) {
  state.token = token || "";
  if (state.token) localStorage.setItem(STORAGE.token, state.token);
  else localStorage.removeItem(STORAGE.token);

  const box = $("tokenBox");
  const value = $("tokenValue");
  if (state.token) {
    box.classList.remove("hidden");
    value.textContent = state.token;
    $("voteHint").textContent = "You're ready: choose Candidate A or Candidate B to vote.";
  } else {
    box.classList.add("hidden");
    value.textContent = "";
    $("voteHint").textContent = "To vote, verify your ID and get a token first.";
  }
}

async function refreshStatus() {
  try {
    const st = await api("/api/status");
    const { contract, results } = st;
    state.lastStatus = st;

    const mm = state.mm;
    const walletAddr = activeWalletAddress();
    const walletPart = walletAddr
      ? ` • Wallet: ${state.wallet.kind === "demo" ? "Demo" : "MM"} ${shortAddr(walletAddr)}`
      : " • Wallet: not connected";

    const mmPart = mm.available
      ? mm.account
        ? ` • MM: ${shortAddr(mm.account)}`
        : " • MM: not connected"
      : " • MM: unavailable";

    $("chainPill").textContent = `Chain #${contract.chainId} • Contract: ${contract.address.slice(
      0,
      10
    )}…${walletPart}${mmPart}`;

    $("resA").textContent = results.a;
    $("resB").textContent = results.b;
    $("resEnded").textContent = results.ended ? "Ended" : "Ongoing";
  } catch (e) {
    $("chainPill").textContent = "No chain connection";
  }
}

function setWalletButtonLabel() {
  const btn = $("mmBtn");
  if (!btn) return;
  btn.disabled = false; // demo wallet works even without MetaMask
  const addr = activeWalletAddress();
  if (!addr) btn.textContent = "Connect Wallet";
  else if (state.wallet.kind === "demo") btn.textContent = `Demo: ${shortAddr(addr)}`;
  else btn.textContent = `MM: ${shortAddr(addr)}`;
}

async function ensureMetamaskOnChain(chainIdDec, rpcUrl) {
  const { ethereum } = window;
  const chainIdHex = "0x" + Number(chainIdDec).toString(16);
  const current = await ethereum.request({ method: "eth_chainId" });
  if (current === chainIdHex) return;

  try {
    await ethereum.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: chainIdHex }]
    });
  } catch (err) {
    if (err && err.code === 4902) {
      await ethereum.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: chainIdHex,
            chainName: `Local Chain (${chainIdDec})`,
            nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 },
            rpcUrls: [rpcUrl]
          }
        ]
      });
      await ethereum.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: chainIdHex }]
      });
    } else {
      throw err;
    }
  }
}

async function connectMetamask() {
  if (!state.mm.available) {
    toast("MetaMask not found. Use Demo Wallet instead.");
    return;
  }
  if (!state.lastStatus) await refreshStatus();

  const st = state.lastStatus;
  const { chainId, browserRpcUrl } = st.contract;

  try {
    await ensureMetamaskOnChain(chainId, browserRpcUrl);
    const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
    state.mm.account = (accounts && accounts[0]) || "";
    state.mm.chainIdHex = await window.ethereum.request({ method: "eth_chainId" });
    if (state.mm.account) {
      setWallet("metamask", state.mm.account);
      toast("MetaMask connected.");
    } else {
      setWallet("", "");
      toast("MetaMask connection cancelled.");
    }
    await refreshStatus();
  } catch (err) {
    toast(err?.message || "Could not connect MetaMask.");
  }
}

function strip0x(h) {
  return String(h || "").startsWith("0x") ? String(h).slice(2) : String(h || "");
}

function pad32(hexNo0x) {
  return hexNo0x.padStart(64, "0");
}

function uintTo32Hex(n) {
  return pad32(Number(n).toString(16));
}

function encodeBytes(hexWith0x) {
  const hex = strip0x(hexWith0x);
  const lenBytes = Math.floor(hex.length / 2);
  const paddedLen = Math.ceil(lenBytes / 32) * 32;
  const padBytes = paddedLen - lenBytes;
  return uintTo32Hex(lenBytes) + hex + "0".repeat(padBytes * 2);
}

function encodeVoteCalldata(voteSelector, tokenHash, candidate, signature) {
  const selector = strip0x(voteSelector); // 4 bytes
  const th = pad32(strip0x(tokenHash));
  const cand = uintTo32Hex(candidate);
  const offset = uintTo32Hex(96); // 0x60
  const tail = encodeBytes(signature);
  return "0x" + selector + th + cand + offset + tail;
}

async function waitForReceipt(txHash, { timeoutMs = 20000, pollMs = 700 } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const r = await window.ethereum.request({
      method: "eth_getTransactionReceipt",
      params: [txHash]
    });
    if (r) return r;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  return null;
}

async function getMmBlockNumberHex() {
  try {
    return await window.ethereum.request({ method: "eth_blockNumber", params: [] });
  } catch {
    return null;
  }
}

async function onVerify(e) {
  e.preventDefault();
  const tc = $("tcInput").value.trim();
  try {
    if (!activeWalletAddress()) {
      openWalletModal();
      toast("Please connect a wallet first.");
      return;
    }
    if (state.wallet.kind === "metamask" && (!state.mm.available || !state.mm.account)) {
      await connectMetamask();
      if (!state.mm.account) return;
    }
    const out = await api("/api/verify", {
      method: "POST",
      body: JSON.stringify({ tc, address: activeWalletAddress() })
    });
    setToken(out.token);
    toast("Verification successful. Token created.");
  } catch (err) {
    toast(err.message);
  }
}

async function onVote(candidate) {
  if (!state.token) {
    toast("Verify your ID and get a token first.");
    return;
  }

  if (!activeWalletAddress()) {
    openWalletModal();
    toast("Please connect a wallet first.");
    return;
  }

  if (state.wallet.kind === "demo") {
    openWalletModal();
    toast("Demo Wallet can't send on-chain transactions. Connect MetaMask to vote on-chain.");
    return;
  }

  if (!state.mm.available) {
    toast("MetaMask is required. Please install MetaMask and connect.");
    return;
  }
  if (!state.mm.account) {
    await connectMetamask();
    if (!state.mm.account) return;
  }
  if (!state.lastStatus) await refreshStatus();

  try {
    const out = await api("/api/vote-auth", {
      method: "POST",
      body: JSON.stringify({ token: state.token, candidate, address: activeWalletAddress() })
    });

    const st = state.lastStatus;
    const voteSelector = st?.contract?.voteSelector;
    if (!voteSelector) throw new Error("voteSelector not found.");

    const data = encodeVoteCalldata(voteSelector, out.tokenHash, out.candidate, out.signature);
    const txHash = await window.ethereum.request({
      method: "eth_sendTransaction",
      params: [
        {
          from: activeWalletAddress(),
          to: out.contractAddress,
          data
        }
      ]
    });

    toast(`Transaction sent. Tx: ${String(txHash).slice(0, 10)}… (waiting)`);

    const receipt = await waitForReceipt(txHash);
    if (!receipt) {
      toast("Transaction not confirmed yet (no receipt).");
      await refreshStatus();
      return;
    }
    if (receipt.status && receipt.status !== "0x1") {
      toast("Transaction reverted. Most likely wrong network/RPC or signature mismatch.");
      await refreshStatus();
      return;
    }

    await refreshStatus();

    // Chain/RPC mismatch diagnostics: warn if MetaMask and backend block numbers differ.
    const mmBlockHex = await getMmBlockNumberHex();
    const backendBlock = state.lastStatus?.chain?.blockNumber;
    if (mmBlockHex && typeof backendBlock === "number") {
      const mmBlock = Number.parseInt(mmBlockHex, 16);
      if (Number.isFinite(mmBlock) && mmBlock !== backendBlock) {
        toast(
          `Warning: MetaMask may be connected to a different RPC. (MM block=${mmBlock}, backend block=${backendBlock})`
        );
      } else {
        toast("Vote recorded on-chain.");
      }
    } else {
      toast("Vote recorded on-chain.");
    }
  } catch (err) {
    toast(err.message);
  }
}

async function onEnd() {
  const secret = $("adminSecret").value;
  try {
    await api("/api/admin/end", {
      method: "POST",
      headers: { "x-admin-secret": secret },
      body: JSON.stringify({ secret })
    });
    toast("Election ended.");
    await refreshStatus();
  } catch (err) {
    toast(err.message);
  }
}

async function onNewElection() {
  const secret = $("adminSecret").value;
  try {
    const out = await api("/api/admin/new-election", {
      method: "POST",
      headers: { "x-admin-secret": secret },
      body: JSON.stringify({ secret })
    });
    setToken("");
    toast(`New election started. Contract: ${out.contractAddress.slice(0, 10)}…`);
    await refreshStatus();
  } catch (err) {
    toast(err.message);
  }
}

async function onResetOffchain() {
  const secret = $("adminSecret").value;
  try {
    await api("/api/admin/reset-offchain", {
      method: "POST",
      headers: { "x-admin-secret": secret },
      body: JSON.stringify({ secret })
    });
    setToken("");
    toast("Off-chain data reset.");
  } catch (err) {
    toast(err.message);
  }
}

function copyToken() {
  if (!state.token) return;
  navigator.clipboard
    .writeText(state.token)
    .then(() => toast("Token copied."))
    .catch(() => toast("Copy failed."));
}

function openWalletModal() {
  const ov = $("walletModalOverlay");
  if (!ov) return;
  ensureDemoSelect();
  ov.classList.remove("hidden");
  ov.setAttribute("aria-hidden", "false");
  updateWalletModalUI();
}

function closeWalletModal() {
  const ov = $("walletModalOverlay");
  if (!ov) return;
  ov.classList.add("hidden");
  ov.setAttribute("aria-hidden", "true");
}

function updateWalletModalUI() {
  const mmBtn = $("mmConnectOption");
  const discBtn = $("walletDisconnect");
  if (mmBtn) {
    mmBtn.disabled = !state.mm.available;
    mmBtn.textContent = state.mm.available ? "Connect MetaMask" : "MetaMask Unavailable";
  }
  if (discBtn) {
    if (activeWalletAddress()) discBtn.classList.remove("hidden");
    else discBtn.classList.add("hidden");
  }
}

function connectDemoFromSelect() {
  ensureDemoSelect();
  const sel = $("demoSelect");
  const address = sel?.value || "";
  if (!address) {
    toast("No demo account selected.");
    return;
  }
  setWallet("demo", address);
  toast("Demo wallet connected.");
  closeWalletModal();
  refreshStatus();
}

function disconnectWallet() {
  if (state.token) setToken("");
  setWallet("", "");
  toast("Wallet disconnected.");
  closeWalletModal();
  refreshStatus();
}

async function tryRestoreMetamaskSession() {
  if (!state.mm.available) return;
  try {
    const accounts = await window.ethereum.request({ method: "eth_accounts" });
    state.mm.account = (accounts && accounts[0]) || "";
    if (state.mm.account) {
      setWallet("metamask", state.mm.account);
    } else if (state.wallet.kind === "metamask") {
      // Previously selected MetaMask but currently not connected
      setWallet("", "");
    }
  } catch {
    // ignore
  } finally {
    setWalletButtonLabel();
  }
}

// wire up
$("verifyForm").addEventListener("submit", onVerify);
$("voteA").addEventListener("click", () => onVote("A"));
$("voteB").addEventListener("click", () => onVote("B"));
$("endBtn").addEventListener("click", onEnd);
$("newElectionBtn").addEventListener("click", onNewElection);
$("resetBtn").addEventListener("click", onResetOffchain);
$("copyTokenBtn").addEventListener("click", copyToken);
$("clearTokenBtn").addEventListener("click", () => setToken(""));
$("mmBtn").addEventListener("click", openWalletModal);
$("walletModalClose")?.addEventListener("click", closeWalletModal);
$("walletModalOverlay")?.addEventListener("click", (e) => {
  if (e.target && e.target.id === "walletModalOverlay") closeWalletModal();
});
$("mmConnectOption")?.addEventListener("click", async () => {
  await connectMetamask();
  if (state.mm.account) closeWalletModal();
});
$("demoConnectOption")?.addEventListener("click", connectDemoFromSelect);
$("walletDisconnect")?.addEventListener("click", disconnectWallet);

setToken(state.token);
setWalletButtonLabel();

// Restore MetaMask session (if already authorized by the user in the browser)
tryRestoreMetamaskSession();

// On first run: if no wallet is selected, auto-select demo wallet (for a smoother demo)
ensureDemoSelect();
if (!state.wallet.kind || !state.wallet.address) {
  const first = state.demo.accounts?.[0]?.address;
  if (first) setWallet("demo", first);
}

if (state.mm.available) {
  const { ethereum } = window;
  ethereum.on?.("accountsChanged", (accounts) => {
    const prev = state.mm.account;
    state.mm.account = (accounts && accounts[0]) || "";
    if (state.wallet.kind === "metamask") setWallet("metamask", state.mm.account);
    setWalletButtonLabel();
    refreshStatus();
  });
  ethereum.on?.("chainChanged", (chainIdHex) => {
    state.mm.chainIdHex = chainIdHex || "";
    refreshStatus();
  });
}
refreshStatus();
setInterval(refreshStatus, 4000);


