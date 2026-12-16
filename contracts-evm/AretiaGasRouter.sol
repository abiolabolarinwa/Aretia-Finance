// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/**
 * AretiaGasRouter: buy a token with USDC without holding the network's coin (ETH on Base) for gas.
 *
 * The person signs ONE message: USDC's own "receive with authorization" (EIP-3009). Its 32-byte nonce is not random: it is the hash
 * of the whole order (who, how much USDC, which token, the least they accept, the most they pay for gas, the deadline, this contract,
 * this chain and a salt). Aretia's hot wallet (the relayer) sends the transaction and pays the gas; this contract
 *   1. recomputes the nonce from the order it is given, so a changed order makes USDC reject the signature,
 *   2. pulls the USDC (only this contract can, as the payee of a "receive" authorization, so no one can front-run it),
 *   3. pays the gas fee (at most what was signed) in USDC to the fee wallet,
 *   4. swaps the rest through ONE fixed exchange router set at deployment, measuring what arrived here,
 *   5. sends every bought token to the person, and reverts everything if it is less than the signed minimum.
 * Nothing is kept here between calls; the router's allowance is set to the amount and cleared afterwards.
 *
 * UNAUDITED. Not deployed. Owner 2026-12-16: Base first.
 */

interface IERC20 {
  function balanceOf(address) external view returns (uint256);
  function transfer(address, uint256) external returns (bool);
  function approve(address, uint256) external returns (bool);
}

interface IUSDC3009 {
  function receiveWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s) external;
}

contract AretiaGasRouter {
  struct Order {
    address from; // the person; also who receives the tokens
    uint256 amount; // USDC in, gas fee included (6 decimals)
    address tokenOut; // the token bought
    uint256 minOut; // the least of tokenOut the person accepts
    uint256 maxFee; // the most USDC the person pays for gas
    uint256 deadline; // unix time; the authorization's validBefore
    bytes32 salt; // makes two equal orders different
  }

  bytes32 public constant ORDER_TYPEHASH = keccak256('AretiaGasOrder(address from,uint256 amount,address tokenOut,uint256 minOut,uint256 maxFee,uint256 deadline,bytes32 salt,address router,uint256 chainId)');

  address public immutable usdc;
  address public immutable router;
  address public immutable feeWallet;
  address public owner;
  mapping(address => bool) public isRelayer;
  bool private locked;

  event Bought(address indexed from, address indexed tokenOut, uint256 usdcIn, uint256 fee, uint256 out, bytes32 nonce);
  event RelayerSet(address indexed relayer, bool on);
  event OwnerSet(address indexed owner);

  error NotOwner();
  error NotRelayer();
  error Reentered();
  error FeeTooHigh();
  error BadOrder();
  error SwapFailed();
  error TooLittleOut();
  error TransferFailed();

  constructor(address usdc_, address router_, address feeWallet_, address owner_, address relayer_) {
    if (usdc_ == address(0) || router_ == address(0) || feeWallet_ == address(0) || owner_ == address(0)) revert BadOrder();
    usdc = usdc_;
    router = router_;
    feeWallet = feeWallet_;
    owner = owner_;
    if (relayer_ != address(0)) {
      isRelayer[relayer_] = true;
      emit RelayerSet(relayer_, true);
    }
    emit OwnerSet(owner_);
  }

  function setRelayer(address relayer, bool on) external {
    if (msg.sender != owner) revert NotOwner();
    isRelayer[relayer] = on;
    emit RelayerSet(relayer, on);
  }

  function setOwner(address next) external {
    if (msg.sender != owner) revert NotOwner();
    if (next == address(0)) revert BadOrder();
    owner = next;
    emit OwnerSet(next);
  }

  /** The nonce the person signs: the hash of the order, this contract and this chain. */
  function orderNonce(Order calldata o) public view returns (bytes32) {
    return keccak256(abi.encode(ORDER_TYPEHASH, o.from, o.amount, o.tokenOut, o.minOut, o.maxFee, o.deadline, o.salt, address(this), router, block.chainid));
  }

  /**
   * Runs a signed order. `fee` is what the relayer charges for gas (at most o.maxFee); `swapData` is the router call that swaps
   * (o.amount - fee) USDC into o.tokenOut, delivering to this contract.
   */
  function buy(Order calldata o, uint256 fee, bytes calldata swapData, uint8 v, bytes32 r, bytes32 s) external returns (uint256 out) {
    if (locked) revert Reentered();
    locked = true;
    if (!isRelayer[msg.sender]) revert NotRelayer();
    if (fee > o.maxFee || fee >= o.amount) revert FeeTooHigh();
    if (o.tokenOut == usdc || o.tokenOut == address(0) || o.from == address(0)) revert BadOrder();

    bytes32 nonce = _pull(o, v, r, s);
    if (fee > 0) _send(usdc, feeWallet, fee);
    out = _swap(o, o.amount - fee, swapData);
    emit Bought(o.from, o.tokenOut, o.amount, fee, out, nonce);
    locked = false;
  }

  /** Pulls the signed USDC here; the nonce is the order's hash, so a changed order fails USDC's signature check. */
  function _pull(Order calldata o, uint8 v, bytes32 r, bytes32 s) private returns (bytes32 nonce) {
    nonce = orderNonce(o);
    uint256 before = IERC20(usdc).balanceOf(address(this));
    IUSDC3009(usdc).receiveWithAuthorization(o.from, address(this), o.amount, 0, o.deadline, nonce, v, r, s);
    if (IERC20(usdc).balanceOf(address(this)) - before != o.amount) revert BadOrder();
  }

  /** Swaps `spend` USDC through the one router, returns unspent USDC to the person and sends them what was bought (at least minOut). */
  function _swap(Order calldata o, uint256 spend, bytes calldata swapData) private returns (uint256 out) {
    uint256 usdcBefore = IERC20(usdc).balanceOf(address(this)) - spend;
    uint256 outBefore = IERC20(o.tokenOut).balanceOf(address(this));
    if (!IERC20(usdc).approve(router, spend)) revert TransferFailed();
    (bool ok, ) = router.call(swapData);
    if (!ok) revert SwapFailed();
    if (!IERC20(usdc).approve(router, 0)) revert TransferFailed();
    uint256 usdcLeft = IERC20(usdc).balanceOf(address(this)) - usdcBefore;
    if (usdcLeft > 0) _send(usdc, o.from, usdcLeft);
    out = IERC20(o.tokenOut).balanceOf(address(this)) - outBefore;
    if (out < o.minOut) revert TooLittleOut();
    _send(o.tokenOut, o.from, out);
  }

  function _send(address token, address to, uint256 amount) private {
    (bool ok, bytes memory ret) = token.call(abi.encodeWithSelector(IERC20.transfer.selector, to, amount));
    if (!ok || (ret.length > 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
  }
}
