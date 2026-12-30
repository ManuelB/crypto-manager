// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {X509} from "./X509.sol";

/// @title Address of one campaign
/// @notice Donors simply send tokens here. Only the campaign contract can move them on.
contract DonationBox {
    using SafeERC20 for IERC20;

    address private immutable _campaigns = msg.sender;

    error NotAllowed();

    function empty(IERC20 token, address recipient) external returns (uint256 amount) {
        if (msg.sender != _campaigns) revert NotAllowed();
        amount = token.balanceOf(address(this));
        token.safeTransfer(recipient, amount);
    }
}

/// @title Donations for the owner of a website
/// @notice Collects money for an organization that is known only by its domain. The organization claims it with the
///         private key of its TLS certificate. What it has not claimed 90 days after the end of the collection goes to
///         an address that was fixed at the start.
/// @dev The contract has no owner and charges no fees. See docs/adr/0007-donations.md.
contract Donations {
    struct Campaign {
        address organizer;
        uint64 end;
        address fallbackRecipient;
        DonationBox box;
        string domain;
        string title;
    }

    uint256 public constant CLAIM_PERIOD = 90 days;
    uint256 public constant MAX_DURATION = 366 days;

    uint256 public count;
    bytes[] private _roots;
    mapping(uint256 id => Campaign) private _campaigns;
    mapping(address organizer => uint256[]) private _byOrganizer;
    mapping(uint256 id => mapping(IERC20 token => uint256)) public claimed;
    mapping(uint256 id => mapping(IERC20 token => uint256)) public released;

    event CampaignCreated(uint256 indexed id, address indexed organizer, string domain, address box);
    event Claimed(uint256 indexed id, address indexed recipient, IERC20 token, uint256 amount);
    event Released(uint256 indexed id, address indexed recipient, IERC20 token, uint256 amount);

    error InvalidDomain();
    error InvalidEnd();
    error InvalidRecipient();
    error UnknownCampaign();
    error ClaimPeriodOver();
    error ClaimPeriodRunning();
    error WrongSignature();
    error NothingToPay();

    /// @param roots RSA moduli of the trusted certificate authorities, all with the exponent 65537
    constructor(bytes[] memory roots) {
        _roots = roots;
    }

    /// @param domain            For example "example.org", in lower case
    /// @param fallbackRecipient Gets what the organization does not claim
    /// @param end               End of the collection. The organization can claim until 90 days after it.
    function create(string calldata domain, string calldata title, address fallbackRecipient, uint64 end)
        external
        returns (uint256 id)
    {
        if (!_isDomain(bytes(domain))) revert InvalidDomain();
        if (end <= block.timestamp || end > block.timestamp + MAX_DURATION) revert InvalidEnd();
        if (fallbackRecipient == address(0)) revert InvalidRecipient();
        id = ++count;
        DonationBox box = new DonationBox();
        _campaigns[id] = Campaign(msg.sender, end, fallbackRecipient, box, domain, title);
        _byOrganizer[msg.sender].push(id);
        emit CampaignCreated(id, msg.sender, domain, address(box));
    }

    /// @notice Pays everything collected so far to the organization. Possible repeatedly until 90 days after the end.
    /// @dev Anyone may submit this, because the signature covers the recipient.
    /// @param chain     Certificates as DER, the one of the website first, without the root
    /// @param signature Signature over claimText(id, recipient) by the key of the first certificate
    function claim(uint256 id, IERC20 token, address recipient, bytes[] calldata chain, bytes calldata signature)
        external
        returns (uint256 amount)
    {
        Campaign storage campaign = _get(id);
        if (block.timestamp >= campaign.end + CLAIM_PERIOD) revert ClaimPeriodOver();
        if (recipient == address(0) || recipient == address(campaign.box)) revert InvalidRecipient();
        X509.Key memory key = X509.verify(chain, _roots, campaign.domain);
        if (!X509.isSignature(key, sha256(bytes(claimText(id, recipient))), signature)) revert WrongSignature();
        amount = _empty(campaign, token, recipient);
        claimed[id][token] += amount;
        emit Claimed(id, recipient, token, amount);
    }

    /// @notice Pays what is left to the address fixed at the start. Anyone may trigger this once the time is over.
    function release(uint256 id, IERC20 token) external returns (uint256 amount) {
        Campaign storage campaign = _get(id);
        if (block.timestamp < campaign.end + CLAIM_PERIOD) revert ClaimPeriodRunning();
        amount = _empty(campaign, token, campaign.fallbackRecipient);
        released[id][token] += amount;
        emit Released(id, campaign.fallbackRecipient, token, amount);
    }

    /// @notice The text the organization has to sign, without a line break at the end.
    /// @dev Contract and network are part of it, so a signature cannot be used anywhere else.
    function claimText(uint256 id, address recipient) public view returns (string memory) {
        return string.concat(
            "I claim the donations for ", _get(id).domain,
            ".\nCampaign: ", Strings.toString(id),
            "\nPay to: ", Strings.toChecksumHexString(recipient),
            "\nContract: ", Strings.toChecksumHexString(address(this)),
            "\nChain ID: ", Strings.toString(block.chainid)
        );
    }

    function get(uint256 id) external view returns (Campaign memory) {
        return _get(id);
    }

    function byOrganizer(address organizer) external view returns (uint256[] memory) {
        return _byOrganizer[organizer];
    }

    function trustedRoots() external view returns (bytes[] memory) {
        return _roots;
    }

    function _get(uint256 id) private view returns (Campaign storage campaign) {
        campaign = _campaigns[id];
        if (campaign.organizer == address(0)) revert UnknownCampaign();
    }

    function _empty(Campaign storage campaign, IERC20 token, address recipient) private returns (uint256 amount) {
        amount = campaign.box.empty(token, recipient);
        if (amount == 0) revert NothingToPay();
    }

    /// @dev Lower-case letters, digits, hyphens and at least one dot. International names in their "xn--" form.
    function _isDomain(bytes calldata name) private pure returns (bool) {
        if (name.length < 4 || name.length > 253) return false;
        bool dot = false;
        bytes1 previous = ".";
        for (uint256 i = 0; i < name.length; i++) {
            bytes1 c = name[i];
            if (c == ".") {
                if (previous == "." || previous == "-") return false;
                dot = true;
            } else if (c == "-") {
                if (previous == ".") return false;
            } else if (!((c >= "a" && c <= "z") || (c >= "0" && c <= "9"))) {
                return false;
            }
            previous = c;
        }
        return dot && previous != "." && previous != "-";
    }
}
