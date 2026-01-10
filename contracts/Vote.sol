// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

contract Vote {
    address public owner;
    address public issuer;

    bool public electionEnded;

    uint256 public votesA;
    uint256 public votesB;

    mapping(bytes32 => bool) public usedTokenHashes;
    mapping(address => bool) public hasVoted;

    event Voted(bytes32 indexed tokenHash, uint8 indexed candidate, address indexed voter);
    event ElectionEnded();

    modifier onlyOwner() {
        require(msg.sender == owner, "only owner");
        _;
    }

    modifier notEnded() {
        require(!electionEnded, "election ended");
        _;
    }

    constructor(address _issuer) {
        owner = msg.sender;
        issuer = _issuer;
    }

    // Kullanıcı MetaMask ile tx'i gönderir. Yetkilendirme, issuer'ın imzasıyla yapılır.
    // signature = issuer tarafından şu mesajın personal_sign imzası:
    // keccak256(abi.encodePacked(address(this), block.chainid, tokenHash, candidate, voterAddress))
    // Not: voterAddress zincirde msg.sender olarak doğrulanır.
    function vote(bytes32 tokenHash, uint8 candidate, bytes calldata signature) external notEnded {
        require(!usedTokenHashes[tokenHash], "token already used");
        require(!hasVoted[msg.sender], "wallet already voted");
        require(candidate == 0 || candidate == 1, "invalid candidate");
        require(_isValidIssuerSig(tokenHash, candidate, signature), "invalid issuer signature");

        usedTokenHashes[tokenHash] = true;
        hasVoted[msg.sender] = true;

        if (candidate == 0) {
            votesA += 1;
        } else {
            votesB += 1;
        }

        emit Voted(tokenHash, candidate, msg.sender);
    }

    function endElection() external onlyOwner notEnded {
        electionEnded = true;
        emit ElectionEnded();
    }

    function getResults() external view returns (uint256 a, uint256 b, bool ended) {
        return (votesA, votesB, electionEnded);
    }

    function _isValidIssuerSig(bytes32 tokenHash, uint8 candidate, bytes calldata signature) internal view returns (bool) {
        if (signature.length != 65) return false;

        bytes32 msgHash = keccak256(
            abi.encodePacked(address(this), block.chainid, tokenHash, candidate, msg.sender)
        );
        bytes32 ethSigned = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", msgHash));

        (bytes32 r, bytes32 s, uint8 v) = _splitSig(signature);
        address recovered = ecrecover(ethSigned, v, r, s);
        return recovered == issuer;
    }

    function _splitSig(bytes calldata sig) internal pure returns (bytes32 r, bytes32 s, uint8 v) {
        // solhint-disable-next-line no-inline-assembly
        assembly {
            r := calldataload(sig.offset)
            s := calldataload(add(sig.offset, 32))
            v := byte(0, calldataload(add(sig.offset, 64)))
        }
        if (v < 27) v += 27;
    }
}


