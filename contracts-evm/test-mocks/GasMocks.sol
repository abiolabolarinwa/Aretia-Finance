// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

// TEST ONLY. A USDC-like token with EIP-3009 receiveWithAuthorization (EIP-712, like Circle's), a plain token, and a router that
// swaps USDC for the token at a fixed rate, optionally paying less than asked or to someone else (to test the checks).

contract MockUSDC3009 {
  string public constant name = 'USD Coin';
  uint8 public constant decimals = 6;
  mapping(address => uint256) public balanceOf;
  mapping(address => mapping(address => uint256)) public allowance;
  mapping(address => mapping(bytes32 => bool)) public authorizationState;
  bytes32 public immutable DOMAIN_SEPARATOR;
  bytes32 public constant RECEIVE_TYPEHASH = keccak256('ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)');

  constructor() {
    DOMAIN_SEPARATOR = keccak256(abi.encode(keccak256('EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)'), keccak256(bytes(name)), keccak256(bytes('2')), block.chainid, address(this)));
  }

  function mint(address to, uint256 v) external {
    balanceOf[to] += v;
  }

  function transfer(address to, uint256 v) external returns (bool) {
    balanceOf[msg.sender] -= v;
    balanceOf[to] += v;
    return true;
  }

  function approve(address s, uint256 v) external returns (bool) {
    allowance[msg.sender][s] = v;
    return true;
  }

  function transferFrom(address f, address t, uint256 v) external returns (bool) {
    allowance[f][msg.sender] -= v;
    balanceOf[f] -= v;
    balanceOf[t] += v;
    return true;
  }

  function receiveWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s) external {
    require(to == msg.sender, 'caller must be the payee');
    require(block.timestamp > validAfter && block.timestamp < validBefore, 'not valid now');
    require(!authorizationState[from][nonce], 'used');
    bytes32 digest = keccak256(abi.encodePacked('\x19\x01', DOMAIN_SEPARATOR, keccak256(abi.encode(RECEIVE_TYPEHASH, from, to, value, validAfter, validBefore, nonce))));
    require(ecrecover(digest, v, r, s) == from, 'bad signature');
    authorizationState[from][nonce] = true;
    balanceOf[from] -= value;
    balanceOf[to] += value;
  }
}

contract MockToken {
  mapping(address => uint256) public balanceOf;

  function mint(address to, uint256 v) external {
    balanceOf[to] += v;
  }

  function transfer(address to, uint256 v) external returns (bool) {
    balanceOf[msg.sender] -= v;
    balanceOf[to] += v;
    return true;
  }
}

contract MockSwapRouter {
  // out = usdcIn * rate; pays `to`.
  function swap(address usdc, address token, uint256 usdcIn, uint256 rate, address to) external {
    MockUSDC3009(usdc).transferFrom(msg.sender, address(this), usdcIn);
    MockToken(token).mint(to, usdcIn * rate);
  }
}
