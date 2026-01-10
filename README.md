````markdown
## dVote — Off-chain ID Verification + On-chain Voting (Demo)

dVote is a small demo project that combines **off-chain identity number checks** with **on-chain voting**.
It is built for local development using **Ganache** and **MetaMask**.

### What this demo does

- **Off-chain verification (demo)**: validates a Turkish ID number (TCKN) with **11 digits + checksum rules** and checks it against a **mock allowlist** (no real government services).
- **Token issuance (off-chain)**: after verification, the backend issues an **anonymous, single-use voting token**.
- **No PII on-chain**: the ID number is **never written to the blockchain**.
- **On-chain voting (MetaMask)**: the vote is sent by the user via MetaMask to a Solidity smart contract; the contract only sees **tokenHash**.
- **One verification / one vote**: the same ID can’t be verified twice, and a token can only be used once.

### How it works (high level)

1. User verifies an ID number via the UI → backend returns a **token**.
2. UI requests `/api/vote-auth` with `{ token, candidate }` → backend returns `{ tokenHash, signature }` (signed by an issuer wallet).
3. UI sends the on-chain `vote(tokenHash, candidate, signature)` transaction via **MetaMask**.

### Directory structure

```text
.
├── backend/                     # Express API + static UI
│   ├── public/                  # Frontend (HTML/CSS/JS)
│   ├── src/                     # Backend logic (deploy, verify, vote-auth)
│   ├── data/                    # Persisted local state (mounted in Docker)
│   └── Dockerfile
├── contracts/
│   └── Vote.sol                 # Solidity voting contract
├── scripts/
│   └── start-ganache-desktop.sh # Helper for Ganache Desktop setup
├── docker-compose.yml           # Ganache (8545) + app (3000)
├── docker-compose.ganache-desktop.yml # App-only for Ganache Desktop (7545)
└── README.md
```

### Project structure

- `backend/`: Node.js + Express backend (also serves the UI from `backend/public/`)
- `contracts/Vote.sol`: Solidity voting contract
- `docker-compose.yml`: runs Ganache (RPC `8545`) + the app (UI/API `3000`)
- `docker-compose.ganache-desktop.yml`: app-only compose for Ganache Desktop (RPC `7545`)
- `backend/data/`: persisted local state (`state.json`, `contract.json`)

> Note: there is also a `backup/` folder in this repository. It is not required to run the demo.

### Prerequisites

- Docker Desktop (recommended)
- MetaMask browser extension

### Quick start (Docker Ganache — recommended)

From the repository root:

```bash
docker compose up --build
```

Then open:

- **UI + API**: `http://localhost:3000`
- **Ganache RPC**: `http://localhost:8545`

In MetaMask:

- Add a network with RPC `http://127.0.0.1:8545` and Chain ID `1337` (if not auto-added).
- Import an account that has test ETH (Ganache accounts are funded by default).

### Using Ganache Desktop (RPC 7545)

If you want to use Ganache Desktop (usually RPC `http://127.0.0.1:7545`), the backend must deploy and sign using an account that exists in Ganache Desktop.

Option A: run with the dedicated compose file:

```bash
RELAYER_PRIVATE_KEY=0x... docker compose -f docker-compose.ganache-desktop.yml up --build
```

Option B: run the helper script:

```bash
chmod +x ./scripts/start-ganache-desktop.sh
RELAYER_PRIVATE_KEY=0x... ./scripts/start-ganache-desktop.sh
```

If Ganache Desktop is set to an older hardfork (e.g. **MERGE**) and you see `invalid opcode` during deploy, use:

- `SOLC_EVM_VERSION=paris` (already set in `docker-compose.ganache-desktop.yml`), or
- switch Ganache Desktop to a newer hardfork (e.g. **Shanghai**).

### Configuration (environment variables)

The backend reads these env vars (defaults shown):

- **`PORT`**: `3000`
- **`CHAIN_RPC_URL`**: `http://127.0.0.1:8545` (or `http://host.docker.internal:7545` for Ganache Desktop)
- **`CHAIN_ID`**: `1337`
- **`GANACHE_MNEMONIC`**: `candy maple cake sugar pudding cream honey rich smooth crumble sweet treat`
- **`RELAYER_PRIVATE_KEY`**: empty by default (optional; used to pick the issuer/deployer account)
- **`SOLC_EVM_VERSION`**: `shanghai` (use `paris` for older Ganache Desktop hardforks)
- **`ADMIN_SECRET`**: `demo` (used by admin endpoints)

### Demo flow

1. 🌐 Open the UI at `http://localhost:3000`
2. 🆔 Enter one of the mock ID numbers and click **Verify**
3. 🦊 Click **Connect MetaMask** and connect to the local chain
4. 🗳️ Vote for **Candidate A** or **Candidate B** (MetaMask will prompt you to send the transaction)
5. 📊 Watch results update
6. 🛠️ (Optional) Use **Demo Admin** actions:
   - End Election
   - Start New Election (deploys a fresh contract and resets off-chain state)
   - Reset Off-chain Data

### Mock ID numbers (TCKN)

The backend ships with a fixed mock allowlist:

- `43206470680`
- `88734025186`
- `21667841690`
- `82875123220`
- `75143359186`
- `13117992250`
- `81451868326`
- `88045113268`

### API (useful endpoints)

- `GET /api/status`: contract info + results + chain block number
- `POST /api/verify`: `{ tc }` → `{ token }`
- `POST /api/vote-auth`: `{ token, candidate }` → `{ tokenHash, signature, contractAddress }`
- `POST /api/admin/end`: requires `x-admin-secret` header or `{ secret }`
- `POST /api/admin/new-election`: deploys a new contract + resets off-chain state
- `POST /api/admin/reset-offchain`: clears off-chain verification/token state
- `GET /api/mock-tckn`: returns the mock allowlist (demo only)

### Troubleshooting

- **Transaction reverted / results don’t change**: MetaMask may be connected to the wrong RPC/network. Ensure RPC is `8545` (Docker Ganache) or `7545` (Ganache Desktop), and Chain ID matches.
- **No test ETH in MetaMask**: import a funded Ganache account into MetaMask.
- **`invalid opcode` on Ganache Desktop deploy**: set `SOLC_EVM_VERSION=paris` or switch Ganache Desktop hardfork to a newer one.

### Security & privacy notes (important)

> [!WARNING]
> ⚠️ This is a demo and **not production-ready**.
>
> - The “verification” is only format checks + a mock list (no real identity verification).
> - Tokens are stored in the browser (localStorage). If a token is stolen, it can be used by someone else.
> - `ADMIN_SECRET` is a demo-only mechanism and is not secure.

### This demo intentionally avoids (scope & maturity)

To keep the project small and focused, this demo intentionally avoids:

- **Real identity integration** (no external/government validation; only checksum + mock allowlist)
- **Storing personal data on-chain** (only `tokenHash` is used on-chain)
- **Centralized voting relayers** (the backend does not send vote transactions; users vote via MetaMask)
- **Production-grade auth & secrets** (no proper admin auth, secret rotation, rate limiting, etc.)

### 1 TC = 1 Wallet (Brief)

- **Purpose:** Explains the principle of mapping one Turkish ID number (TCKN) to a single wallet. In this demo the goal is to ensure each real or mock TCKN is associated with only one wallet address so that each identity can cast only one vote.
- **How it's implemented (demo):** During verification the backend checks the provided `tc` value and, if a wallet address is already associated with that `tc`, it will not issue a new token. This prevents the same TCKN being used from multiple wallets.
- **Privacy:** The TCKN is never written to the blockchain; it is kept off-chain (e.g. `backend/data/state.json`) for mapping and token management. On-chain transactions include only an anonymous `tokenHash`.
- **Limitations:** This repository is a demo — in production, such mapping and identity verification require legal, secure, and privacy-preserving approaches (KVKK/PDPA compliance, reputable KYC providers, zero-knowledge proofs, etc.).

````
