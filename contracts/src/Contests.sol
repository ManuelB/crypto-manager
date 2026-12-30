// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title Contests with the prize money locked up front
/// @notice Whoever creates a contest pays in the prize money right away. After that there are only two ways out:
///         the organizer names the winners after the end, or takes the money back after a waiting period.
/// @dev The contract has no owner and charges no fees. It does not check whether the winners are right:
///      the scores live off-chain (see docs/adr/0006-contests-and-cheating.md).
///      Only meant for tokens without a transfer fee, such as EURC.
contract Contests {
    using SafeERC20 for IERC20;

    struct Contest {
        address organizer;
        uint64 start;
        uint64 end;
        Status status;
        IERC20 token;
        uint256[] prizes;
        string rules;
        address[] winners;
        string evidence;
    }

    enum Status {
        None,
        Open,
        Settled,
        Refunded
    }

    /// @notice The prize money stays locked this long after the end if nobody has won.
    uint256 public constant REFUND_DELAY = 30 days;
    uint256 public constant MAX_PRIZES = 50;

    uint256 public count;
    mapping(uint256 id => Contest) private _contests;
    mapping(address organizer => uint256[]) private _byOrganizer;

    event ContestCreated(uint256 indexed id, address indexed organizer, IERC20 token, uint256 pool, uint64 end);
    event PrizePaid(uint256 indexed id, address indexed winner, uint256 place, uint256 amount);
    event ContestSettled(uint256 indexed id, string evidence);
    event ContestRefunded(uint256 indexed id, uint256 amount);

    error InvalidPeriod();
    error InvalidPrizes();
    error InvalidWinners();
    error NotOrganizer();
    error NotOpen();
    error TooEarly(uint256 allowedFrom);

    /// @param prizes Prizes by place, first place first
    /// @param rules  Rules of the contest; public, and they can never be changed
    function create(IERC20 token, uint64 start, uint64 end, uint256[] calldata prizes, string calldata rules)
        external
        returns (uint256 id)
    {
        if (end <= start || end <= block.timestamp) revert InvalidPeriod();
        if (prizes.length == 0 || prizes.length > MAX_PRIZES) revert InvalidPrizes();
        uint256 pool;
        for (uint256 i; i < prizes.length; ++i) {
            if (prizes[i] == 0) revert InvalidPrizes();
            pool += prizes[i];
        }

        id = ++count;
        Contest storage c = _contests[id];
        c.organizer = msg.sender;
        c.start = start;
        c.end = end;
        c.status = Status.Open;
        c.token = token;
        c.prizes = prizes;
        c.rules = rules;
        _byOrganizer[msg.sender].push(id);

        emit ContestCreated(id, msg.sender, token, pool, end);
        token.safeTransferFrom(msg.sender, address(this), pool);
    }

    /// @notice Pays out the prizes. With fewer winners than prizes, the rest goes back to the organizer.
    /// @param winners  Addresses by place, first place first
    /// @param evidence Reference to the archived data, e.g. an IPFS CID
    function settle(uint256 id, address[] calldata winners, string calldata evidence) external {
        Contest storage c = _requireOpen(id);
        if (block.timestamp < c.end) revert TooEarly(c.end);
        uint256 places = c.prizes.length;
        if (winners.length == 0 || winners.length > places) revert InvalidWinners();

        c.status = Status.Settled;
        c.winners = winners;
        c.evidence = evidence;
        emit ContestSettled(id, evidence);

        IERC20 token = c.token;
        uint256 rest;
        for (uint256 i; i < places; ++i) {
            uint256 prize = c.prizes[i];
            if (i >= winners.length) {
                rest += prize;
                continue;
            }
            if (winners[i] == address(0)) revert InvalidWinners();
            emit PrizePaid(id, winners[i], i + 1, prize);
            token.safeTransfer(winners[i], prize);
        }
        if (rest > 0) token.safeTransfer(msg.sender, rest);
    }

    /// @notice Takes the prize money back if there is no winner. Only possible after the waiting period.
    function refund(uint256 id) external {
        Contest storage c = _requireOpen(id);
        uint256 allowedFrom = c.end + REFUND_DELAY;
        if (block.timestamp < allowedFrom) revert TooEarly(allowedFrom);

        c.status = Status.Refunded;
        uint256 pool;
        for (uint256 i; i < c.prizes.length; ++i) pool += c.prizes[i];
        emit ContestRefunded(id, pool);
        c.token.safeTransfer(msg.sender, pool);
    }

    function get(uint256 id) external view returns (Contest memory) {
        return _contests[id];
    }

    function byOrganizer(address organizer) external view returns (uint256[] memory) {
        return _byOrganizer[organizer];
    }

    function _requireOpen(uint256 id) private view returns (Contest storage c) {
        c = _contests[id];
        if (c.status != Status.Open) revert NotOpen();
        if (c.organizer != msg.sender) revert NotOrganizer();
    }
}
