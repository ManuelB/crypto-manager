// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title Commissions for affiliates
/// @notice Sends commissions straight from the payer to the affiliates and remembers what has been paid for which
///         period. Nobody is paid twice for the same period.
/// @dev The contract never holds money and has no owner.
contract AffiliatePayouts {
    using SafeERC20 for IERC20;

    uint256 public constant MAX_BATCH = 100;

    mapping(bytes32 key => uint256) private _paid;

    event AffiliatePaid(
        address indexed payer, address indexed affiliate, bytes32 indexed period, IERC20 token, uint256 amount
    );
    event BatchPaid(address indexed payer, bytes32 indexed period, uint256 total, string evidence);

    error AlreadyPaid(address affiliate);
    error InvalidBatch();

    /// @param period   Billing period as text, e.g. "2027-01"
    /// @param evidence Reference to the archived data, e.g. an IPFS CID
    function pay(
        IERC20 token,
        bytes32 period,
        address[] calldata affiliates,
        uint256[] calldata amounts,
        string calldata evidence
    ) external {
        uint256 length = affiliates.length;
        if (length == 0 || length > MAX_BATCH || length != amounts.length) revert InvalidBatch();

        uint256 total;
        for (uint256 i; i < length; ++i) {
            _payOne(token, period, affiliates[i], amounts[i]);
            total += amounts[i];
        }
        emit BatchPaid(msg.sender, period, total, evidence);
    }

    /// @notice What `payer` has already paid the affiliates for this period.
    function paid(address payer, IERC20 token, bytes32 period, address[] calldata affiliates)
        external
        view
        returns (uint256[] memory amounts)
    {
        amounts = new uint256[](affiliates.length);
        for (uint256 i; i < affiliates.length; ++i) {
            amounts[i] = _paid[_key(payer, token, period, affiliates[i])];
        }
    }

    function _payOne(IERC20 token, bytes32 period, address affiliate, uint256 amount) private {
        if (affiliate == address(0) || amount == 0) revert InvalidBatch();
        bytes32 key = _key(msg.sender, token, period, affiliate);
        if (_paid[key] != 0) revert AlreadyPaid(affiliate);
        _paid[key] = amount;
        emit AffiliatePaid(msg.sender, affiliate, period, token, amount);
        token.safeTransferFrom(msg.sender, affiliate, amount);
    }

    function _key(address payer, IERC20 token, bytes32 period, address affiliate) private pure returns (bytes32) {
        return keccak256(abi.encode(payer, token, period, affiliate));
    }
}
