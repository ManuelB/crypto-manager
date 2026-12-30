// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {X509} from "../X509.sol";

/// @dev For tests only: makes the library callable from outside.
contract X509Harness {
    bytes[] private _roots;

    constructor(bytes[] memory roots) {
        _roots = roots;
    }

    function verify(bytes[] calldata chain, string calldata domain) external view returns (X509.Key memory) {
        return X509.verify(chain, _roots, domain);
    }

    function dates(bytes calldata der) external pure returns (uint256, uint256) {
        X509.Certificate memory c = X509.parse(der, 0);
        return (c.notBefore, c.notAfter);
    }
}
