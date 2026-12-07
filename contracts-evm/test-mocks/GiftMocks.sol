// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/**
 * TEST ONLY. Tokens for contracts-evm/test/giftcard.test.mjs:
 *  - MockUSDC: a plain 6-decimal token with mint and a blacklist (like USDC's), returns true.
 *  - FeeToken: keeps 1% of every transfer, so the receiver gets less than asked.
 *  - FalseToken: transfers nothing and returns false.
 *  - ReentrantToken: on transferFrom/transfer, calls back into a target with stored calldata.
 */
contract MockUSDC {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => bool) public blacklisted;
    uint8 public constant decimals = 6;

    function mint(address to, uint256 a) external { balanceOf[to] += a; }
    function setBlacklist(address a, bool b) external { blacklisted[a] = b; }
    function approve(address s, uint256 a) external returns (bool) { allowance[msg.sender][s] = a; return true; }
    function transfer(address to, uint256 a) external virtual returns (bool) { _move(msg.sender, to, a); return true; }
    function transferFrom(address f, address to, uint256 a) external virtual returns (bool) {
        require(allowance[f][msg.sender] >= a, "allowance");
        allowance[f][msg.sender] -= a;
        _move(f, to, a);
        return true;
    }
    function _move(address f, address to, uint256 a) internal virtual {
        require(!blacklisted[f] && !blacklisted[to], "blacklisted");
        require(balanceOf[f] >= a, "balance");
        balanceOf[f] -= a;
        balanceOf[to] += a;
    }
}

contract FeeToken is MockUSDC {
    function _move(address f, address to, uint256 a) internal override {
        require(balanceOf[f] >= a, "balance");
        balanceOf[f] -= a;
        balanceOf[to] += a - a / 100;
    }
}

contract FalseToken is MockUSDC {
    function transfer(address, uint256) external pure override returns (bool) { return false; }
    function transferFrom(address, address, uint256) external pure override returns (bool) { return false; }
}

contract ReentrantToken is MockUSDC {
    address public target;
    bytes public data;
    bool public lastOk;
    function arm(address t, bytes calldata d) external { target = t; data = d; }
    function _move(address f, address to, uint256 a) internal override {
        super._move(f, to, a);
        if (target != address(0)) {
            address t = target;
            target = address(0);
            (lastOk, ) = t.call(data);
            require(lastOk, "reentry blocked");
        }
    }
}

/** A recipient that is a contract, to show accept works for smart-contract wallets too. */
contract GiftWallet {
    function exec(address to, bytes calldata d) external returns (bytes memory) {
        (bool ok, bytes memory r) = to.call(d);
        require(ok, "exec");
        return r;
    }
}
