const fs = require("fs");
const solc = require("solc");
const { ethers } = require("ethers");

function compileVoteContract(contractPath, evmVersion) {
  const source = fs.readFileSync(contractPath, "utf8");

  const input = {
    language: "Solidity",
    sources: {
      "Vote.sol": { content: source }
    },
    settings: {
      ...(evmVersion ? { evmVersion } : {}),
      outputSelection: {
        "*": {
          "*": ["abi", "evm.bytecode.object"]
        }
      }
    }
  };

  const output = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = (output.errors || []).filter((e) => e.severity === "error");
  if (errors.length) {
    const msg = errors.map((e) => e.formattedMessage).join("\n");
    throw new Error(`Solidity compile failed:\n${msg}`);
  }

  const contract = output.contracts["Vote.sol"]["Vote"];
  return { abi: contract.abi, bytecode: `0x${contract.evm.bytecode.object}` };
}

function getWalletFromMnemonic(mnemonic, provider) {
  // ethers v6
  return ethers.Wallet.fromPhrase(mnemonic).connect(provider);
}

async function ensureDeployed({ provider, wallet, chainId, existing, contractPath, evmVersion }) {
  if (!contractPath) throw new Error("contractPath missing for deployment");
  const { abi, bytecode } = compileVoteContract(contractPath, evmVersion);
  const compiledBytecodeHash = ethers.keccak256(bytecode);

  if (existing?.address) {
    const code = await provider.getCode(existing.address);
    // ABI/bytecode değiştiyse eski kontratı tekrar kullanmayalım.
    const okHash = existing.bytecodeHash === compiledBytecodeHash;
    if (code && code !== "0x" && okHash) {
      const contract = new ethers.Contract(existing.address, abi, wallet);
      return {
        contract,
        abi,
        address: existing.address,
        bytecode,
        bytecodeHash: compiledBytecodeHash,
        chainId
      };
    }
  }

  const factory = new ethers.ContractFactory(abi, bytecode, wallet);
  const contract = await factory.deploy(wallet.address);
  await contract.waitForDeployment();
  const address = await contract.getAddress();

  return {
    contract,
    abi,
    address,
    bytecode,
    deployedAt: new Date().toISOString(),
    bytecodeHash: compiledBytecodeHash,
    chainId
  };
}

module.exports = {
  compileVoteContract,
  getWalletFromMnemonic,
  ensureDeployed
};


