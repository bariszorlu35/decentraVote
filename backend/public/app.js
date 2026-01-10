const $ = (id) => document.getElementById(id);

const state = {
  token: localStorage.getItem("dvote_token") || "",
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
  if (state.token) localStorage.setItem("dvote_token", state.token);
  else localStorage.removeItem("dvote_token");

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
    const mmPart = mm.account
      ? ` • MM: ${mm.account.slice(0, 6)}…${mm.account.slice(-4)}`
      : mm.available
        ? " • MM: not connected"
        : " • MM: unavailable";

    $("chainPill").textContent = `Chain #${contract.chainId} • Contract: ${contract.address.slice(
      0,
      10
    )}…${mmPart}`;

    $("resA").textContent = results.a;
    $("resB").textContent = results.b;
    $("resEnded").textContent = results.ended ? "Ended" : "Ongoing";
  } catch (e) {
    $("chainPill").textContent = "No chain connection";
  }
}

function setMmButtonLabel() {
  const btn = $("mmBtn");
  if (!btn) return;
  if (!state.mm.available) {
    btn.textContent = "No MetaMask";
    btn.disabled = true;
    return;
  }
  btn.disabled = false;
  if (state.mm.account) {
    btn.textContent = `${state.mm.account.slice(0, 6)}…${state.mm.account.slice(-4)}`;
  } else {
    btn.textContent = "Connect MetaMask";
  }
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
    toast("MetaMask not found.");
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
    setMmButtonLabel();
    toast("MetaMask connected.");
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
    if (!state.mm.available) {
      toast("MetaMask is required to verify and bind your wallet.");
      return;
    }
    if (!state.mm.account) {
      await connectMetamask();
      if (!state.mm.account) return;
    }
    const out = await api("/api/verify", {
      method: "POST",
      body: JSON.stringify({ tc, address: state.mm.account })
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
      body: JSON.stringify({ token: state.token, candidate, address: state.mm.account })
    });

    const st = state.lastStatus;
    const voteSelector = st?.contract?.voteSelector;
    if (!voteSelector) throw new Error("voteSelector not found.");

    const data = encodeVoteCalldata(voteSelector, out.tokenHash, out.candidate, out.signature);
    const txHash = await window.ethereum.request({
      method: "eth_sendTransaction",
      params: [
        {
          from: state.mm.account,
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

// wire up
$("verifyForm").addEventListener("submit", onVerify);
$("voteA").addEventListener("click", () => onVote("A"));
$("voteB").addEventListener("click", () => onVote("B"));
$("endBtn").addEventListener("click", onEnd);
$("newElectionBtn").addEventListener("click", onNewElection);
$("resetBtn").addEventListener("click", onResetOffchain);
$("copyTokenBtn").addEventListener("click", copyToken);
$("clearTokenBtn").addEventListener("click", () => setToken(""));
$("mmBtn").addEventListener("click", connectMetamask);

setToken(state.token);
setMmButtonLabel();

if (state.mm.available) {
  const { ethereum } = window;
  ethereum.on?.("accountsChanged", (accounts) => {
    const prev = state.mm.account;
    state.mm.account = (accounts && accounts[0]) || "";
    setMmButtonLabel();
    if (state.token && prev && state.mm.account && prev !== state.mm.account) {
      setToken("");
      toast("MetaMask account changed. Token cleared.");
    }
    refreshStatus();
  });
  ethereum.on?.("chainChanged", (chainIdHex) => {
    state.mm.chainIdHex = chainIdHex || "";
    refreshStatus();
  });
}
refreshStatus();
setInterval(refreshStatus, 4000);


