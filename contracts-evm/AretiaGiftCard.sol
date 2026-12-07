// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/**
 * Aretia GiftCard escrow for Ethereum-style chains. UNAUDITED. NOT deployed on any network. Read docs/ARETIA_GIFTCARD.md first.
 *
 * A sender locks USDC for ONE named recipient wallet. Only that wallet can accept it, by its own signed transaction; there is no bearer
 * secret. Every gift ends in exactly one of: accepted (USDC to the recipient), cancelled by the sender before expiry, or refunded to the
 * sender after the recipient declines or the gift expires.
 *
 * Design rules, kept on purpose:
 *  - IMMUTABLE. No owner, no admin, no pause, no proxy, no setter, no fee, no sweep. Nobody but the recipient (accept) or the sender
 *    (cancel, refund) can ever move a gift's USDC, and only to themselves. The token and the amount limits are fixed in the constructor.
 *  - ONE TOKEN. The constructor names the chain's native, issuer-issued USDC; nothing else is ever accepted. Deployment must pass the
 *    official address (see docs), never a bridged token.
 *  - FUNDED MEANS FUNDED. createGiftCard measures this contract's balance before and after the pull and reverts unless it rose by
 *    exactly the amount, so a token that charges a fee on transfer, or lies about it, cannot create an underfunded gift.
 *  - EXPIRED IS DERIVED. A pending gift past its expiry can no longer be accepted or cancelled; anyone may then call refundExpiredGift,
 *    which always pays the SENDER.
 *  - Amounts are integers in the token's own units (USDC has 6 decimals). Nothing is floating point.
 */

interface IERC20Min {
    function balanceOf(address) external view returns (uint256);
}

contract AretiaGiftCard {
    enum Status {
        None, // 0: no such gift
        Pending, // 1: funded, waiting for the recipient
        Redeemed, // 2: accepted, USDC paid to the recipient
        Declined, // 3: recipient said no, USDC still here until the sender takes it back
        Cancelled, // 4: sender took it back before the recipient acted
        Refunded, // 5: paid back to the sender after a decline or expiry
        Expired // 6: never stored; reported by getGiftCardStatus for a pending gift past its expiry
    }

    struct Gift {
        address sender;
        uint64 expiry;
        address recipient;
        Status status;
        uint128 amount;
        bytes32 ref; // the app's own reference for the gift (hash of its id and message); not a secret, never needed to accept
    }

    address public immutable usdc;
    uint256 public immutable minAmount;
    uint256 public immutable maxAmount;
    uint256 public constant MIN_LIFETIME = 1 days;
    uint256 public constant MAX_LIFETIME = 365 days;

    uint256 public giftCount;
    /// Sum of every gift still held here (Pending or Declined). Equal to this contract's USDC balance unless someone sent USDC in directly.
    uint256 public totalEscrowed;
    mapping(uint256 => Gift) private gifts;
    uint256 private locked = 1;

    event GiftCreated(uint256 indexed id, address indexed sender, address indexed recipient, uint256 amount, uint64 expiry, bytes32 ref);
    event GiftAccepted(uint256 indexed id, address indexed recipient, uint256 amount);
    event GiftDeclined(uint256 indexed id, address indexed recipient);
    event GiftCancelled(uint256 indexed id, address indexed sender, uint256 amount);
    event GiftRefunded(uint256 indexed id, address indexed sender, uint256 amount);

    error BadConfig();
    error BadRecipient();
    error BadAmount();
    error BadExpiry();
    error NotFunded();
    error NoGift();
    error NotRecipient();
    error NotSender();
    error NotPending();
    error IsExpired();
    error NotRefundable();
    error TransferFailed();
    error Reentrant();

    modifier nonReentrant() {
        if (locked != 1) revert Reentrant();
        locked = 2;
        _;
        locked = 1;
    }

    constructor(address usdc_, uint256 minAmount_, uint256 maxAmount_) {
        if (usdc_.code.length == 0 || minAmount_ == 0 || maxAmount_ < minAmount_ || maxAmount_ > type(uint128).max) revert BadConfig();
        usdc = usdc_;
        minAmount = minAmount_;
        maxAmount = maxAmount_;
    }

    /// Locks `amount` USDC (pulled from the caller, who must have approved it) for `recipient` until `expiry`. Returns the gift id.
    function createGiftCard(address recipient, uint256 amount, uint64 expiry, bytes32 ref) external nonReentrant returns (uint256 id) {
        if (recipient == address(0) || recipient == msg.sender || recipient == address(this)) revert BadRecipient();
        if (amount < minAmount || amount > maxAmount) revert BadAmount();
        if (expiry < block.timestamp + MIN_LIFETIME || expiry > block.timestamp + MAX_LIFETIME) revert BadExpiry();

        uint256 before = IERC20Min(usdc).balanceOf(address(this));
        _call(abi.encodeWithSelector(0x23b872dd, msg.sender, address(this), amount)); // transferFrom
        if (IERC20Min(usdc).balanceOf(address(this)) - before != amount) revert NotFunded();

        id = ++giftCount;
        gifts[id] = Gift(msg.sender, expiry, recipient, Status.Pending, uint128(amount), ref);
        totalEscrowed += amount;
        emit GiftCreated(id, msg.sender, recipient, amount, expiry, ref);
    }

    /// The recipient takes the gift. Pays the full amount to the recipient, once.
    function acceptGiftCard(uint256 id) external nonReentrant {
        Gift storage g = _pending(id);
        if (msg.sender != g.recipient) revert NotRecipient();
        if (block.timestamp >= g.expiry) revert IsExpired();
        g.status = Status.Redeemed;
        uint256 amount = g.amount;
        totalEscrowed -= amount;
        _send(g.recipient, amount);
        emit GiftAccepted(id, g.recipient, amount);
    }

    /// The recipient refuses the gift. The USDC stays here until the sender (or anyone, on the sender's behalf) calls refundExpiredGift.
    /// Allowed after expiry too, so a recipient can always say no.
    function declineGiftCard(uint256 id) external nonReentrant {
        Gift storage g = _pending(id);
        if (msg.sender != g.recipient) revert NotRecipient();
        g.status = Status.Declined;
        emit GiftDeclined(id, g.recipient);
    }

    /// The sender takes a pending gift back before it expires (after expiry, refundExpiredGift does the same).
    function cancelGiftCard(uint256 id) external nonReentrant {
        Gift storage g = _pending(id);
        if (msg.sender != g.sender) revert NotSender();
        if (block.timestamp >= g.expiry) revert IsExpired();
        g.status = Status.Cancelled;
        uint256 amount = g.amount;
        totalEscrowed -= amount;
        _send(g.sender, amount);
        emit GiftCancelled(id, g.sender, amount);
    }

    /// Pays a declined gift, or a pending gift past its expiry, back to its SENDER. Anyone may call it; the money only ever goes to the sender.
    function refundExpiredGift(uint256 id) external nonReentrant {
        Gift storage g = gifts[id];
        if (g.status == Status.None) revert NoGift();
        bool ok = g.status == Status.Declined || (g.status == Status.Pending && block.timestamp >= g.expiry);
        if (!ok) revert NotRefundable();
        g.status = Status.Refunded;
        uint256 amount = g.amount;
        totalEscrowed -= amount;
        _send(g.sender, amount);
        emit GiftRefunded(id, g.sender, amount);
    }

    function getGiftCard(uint256 id) external view returns (Gift memory) {
        return gifts[id];
    }

    /// The stored status, except that a pending gift past its expiry reads as Expired.
    function getGiftCardStatus(uint256 id) public view returns (Status) {
        Gift storage g = gifts[id];
        if (g.status == Status.Pending && block.timestamp >= g.expiry) return Status.Expired;
        return g.status;
    }

    function _pending(uint256 id) private view returns (Gift storage g) {
        g = gifts[id];
        if (g.status == Status.None) revert NoGift();
        if (g.status != Status.Pending) revert NotPending();
    }

    function _send(address to, uint256 amount) private {
        _call(abi.encodeWithSelector(0xa9059cbb, to, amount)); // transfer
    }

    /// Calls the token and accepts only success with no return data or a true bool (the usual safe-transfer rule).
    function _call(bytes memory data) private {
        (bool ok, bytes memory ret) = usdc.call(data);
        if (!ok || (ret.length != 0 && (ret.length != 32 || abi.decode(ret, (uint256)) != 1))) revert TransferFailed();
    }
}
