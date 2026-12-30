// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {P256} from "@openzeppelin/contracts/utils/cryptography/P256.sol";
import {RSA} from "@openzeppelin/contracts/utils/cryptography/RSA.sol";

/// @title Checks TLS certificates
/// @notice Verifies a certificate chain up to a trusted root key, much like a browser does.
/// @dev Issuers must use RSA with SHA-256. The key of the website may be RSA or P-256.
///      Not checked: revocation and certificate transparency, because a contract cannot ask anyone.
///      Fields are found by walking through the structure, never by searching for bytes. The text in a certificate
///      is partly chosen by the applicant, so a search could be led astray.
library X509 {
    /// @dev Public key: RSA with modulus and exponent, or P-256 with a modulus of zero length
    struct Key {
        bytes modulus;
        bytes exponent;
        bytes32 x;
        bytes32 y;
    }

    struct Certificate {
        bytes32 digest;
        bytes signature;
        uint256 notBefore;
        uint256 notAfter;
        Key key;
        bool isAuthority;
        uint256 pathLength;
        bool maySignCertificates;
        bool forServers;
        bool hasName;
    }

    uint256 internal constant MAX_CHAIN = 5;

    uint8 private constant BOOLEAN = 0x01;
    uint8 private constant INTEGER = 0x02;
    uint8 private constant BIT_STRING = 0x03;
    uint8 private constant OCTET_STRING = 0x04;
    uint8 private constant OBJECT_ID = 0x06;
    uint8 private constant UTC_TIME = 0x17;
    uint8 private constant GENERALIZED_TIME = 0x18;
    uint8 private constant SEQUENCE = 0x30;
    uint8 private constant DNS_NAME = 0x82;
    uint8 private constant VERSION = 0xa0;
    uint8 private constant EXTENSIONS = 0xa3;

    // Algorithm identifiers, complete with their parameters
    bytes32 private constant RSA_SHA256 = keccak256(hex"300d06092a864886f70d01010b0500");
    bytes32 private constant RSA_KEY = keccak256(hex"300d06092a864886f70d0101010500");
    bytes32 private constant P256_KEY = keccak256(hex"301306072a8648ce3d020106082a8648ce3d030107");

    // Extensions, all below 2.5.29
    bytes32 private constant KEY_USAGE = keccak256(hex"551d0f");
    bytes32 private constant ALTERNATIVE_NAMES = keccak256(hex"551d11");
    bytes32 private constant BASIC_CONSTRAINTS = keccak256(hex"551d13");
    bytes32 private constant EXTENDED_KEY_USAGE = keccak256(hex"551d25");
    bytes32 private constant SERVER_AUTH = keccak256(hex"2b06010505070301");
    uint8 private constant KEY_CERT_SIGN = 0x04;

    bytes private constant ROOT_EXPONENT = hex"010001";

    error Malformed();
    error UnsupportedAlgorithm();
    error UnsupportedExtension();
    error InvalidChainLength();
    /// @param position Place in the chain, 0 is the certificate of the website
    error NotValidNow(uint256 position);
    error NotAnIssuer(uint256 position);
    error NotForServers(uint256 position);
    error BrokenChain(uint256 position);
    error WrongDomain();
    error UntrustedIssuer();

    /// @notice Verifies a chain for a domain and returns the public key of the website.
    /// @param chain  Certificates as DER, the one of the website first, each signed by the next
    /// @param roots  RSA moduli of the trusted roots, all with the exponent 65537
    /// @param domain Must be listed literally in the certificate, wildcards do not count
    function verify(bytes[] calldata chain, bytes[] storage roots, string memory domain)
        internal
        view
        returns (Key memory key)
    {
        if (chain.length == 0 || chain.length > MAX_CHAIN) revert InvalidChainLength();
        bytes32 name = keccak256(bytes(domain));
        Certificate memory previous;
        for (uint256 i = 0; i < chain.length; i++) {
            Certificate memory current = parse(chain[i], name);
            if (block.timestamp < current.notBefore || block.timestamp > current.notAfter) revert NotValidNow(i);
            if (!current.forServers) revert NotForServers(i);
            if (i == 0) {
                if (!current.hasName) revert WrongDomain();
                key = current.key;
            } else {
                // pathLength counts the issuers between this one and the certificate of the website.
                if (!current.isAuthority || !current.maySignCertificates || current.pathLength < i - 1) {
                    revert NotAnIssuer(i);
                }
                if (!_isSignedBy(previous, current.key.modulus, current.key.exponent)) revert BrokenChain(i - 1);
            }
            previous = current;
        }
        for (uint256 i = 0; i < roots.length; i++) {
            if (_isSignedBy(previous, roots[i], ROOT_EXPONENT)) return key;
        }
        revert UntrustedIssuer();
    }

    /// @param signature RSA: PKCS #1 v1.5. P-256: r and s, 32 bytes each, s in the lower half
    function isSignature(Key memory key, bytes32 digest, bytes calldata signature) internal view returns (bool) {
        if (key.modulus.length > 0) return RSA.pkcs1Sha256(digest, signature, key.exponent, key.modulus);
        return signature.length == 64
            && P256.verify(digest, bytes32(signature[:32]), bytes32(signature[32:]), key.x, key.y);
    }

    function _isSignedBy(Certificate memory certificate, bytes memory modulus, bytes memory exponent)
        private
        view
        returns (bool)
    {
        return modulus.length > 0 && RSA.pkcs1Sha256(certificate.digest, certificate.signature, exponent, modulus);
    }

    /// @param name Hash of the domain to look for
    function parse(bytes calldata der, bytes32 name) internal pure returns (Certificate memory c) {
        (bytes calldata outer, bytes calldata rest) = _read(der, SEQUENCE);
        if (rest.length > 0) revert Malformed();
        _parseBody(_parseSignature(outer, c), c, name);
    }

    /// @dev Returns the signed part of the certificate.
    function _parseSignature(bytes calldata outer, Certificate memory c) private pure returns (bytes calldata body) {
        bytes calldata tail;
        (body, tail) = _read(outer, SEQUENCE);
        c.digest = sha256(outer[:outer.length - tail.length]);
        tail = _expectSignatureAlgorithm(tail);
        (outer, tail) = _read(tail, BIT_STRING);
        if (tail.length > 0) revert Malformed();
        c.signature = _wholeBytes(outer);
    }

    function _parseBody(bytes calldata body, Certificate memory c, bytes32 name) private pure {
        (, body) = _read(body, VERSION);
        (, body) = _read(body, INTEGER); // serial number
        body = _expectSignatureAlgorithm(body);
        (, body) = _read(body, SEQUENCE); // issuer
        body = _parseValidity(body, c);
        (, body) = _read(body, SEQUENCE); // subject
        body = _parseKey(body, c.key);
        _parseExtensions(body, c, name);
    }

    function _expectSignatureAlgorithm(bytes calldata der) private pure returns (bytes calldata) {
        (, bytes calldata rest) = _read(der, SEQUENCE);
        if (keccak256(der[:der.length - rest.length]) != RSA_SHA256) revert UnsupportedAlgorithm();
        return rest;
    }

    function _parseValidity(bytes calldata der, Certificate memory c) private pure returns (bytes calldata) {
        (bytes calldata validity, bytes calldata rest) = _read(der, SEQUENCE);
        (c.notBefore, validity) = _readTime(validity);
        (c.notAfter,) = _readTime(validity);
        return rest;
    }

    function _parseKey(bytes calldata der, Key memory key) private pure returns (bytes calldata) {
        (bytes calldata info, bytes calldata rest) = _read(der, SEQUENCE);
        (, bytes calldata bits) = _read(info, SEQUENCE);
        bytes32 algorithm = keccak256(info[:info.length - bits.length]);
        (bits,) = _read(bits, BIT_STRING);
        bits = _wholeBytes(bits);

        if (algorithm == RSA_KEY) {
            (bits,) = _read(bits, SEQUENCE);
            bytes calldata number;
            (number, bits) = _read(bits, INTEGER);
            // Numbers with the highest bit set start with a zero byte, because integers have a sign.
            if (number.length > 0 && number[0] == 0) number = number[1:];
            key.modulus = number;
            (number,) = _read(bits, INTEGER);
            // Certificate authorities issue 65537 and larger. Tiny exponents such as 1 would allow forgeries.
            if (number.length < 3 || number.length > 32 || number[0] == 0) revert UnsupportedAlgorithm();
            key.exponent = number;
        } else if (algorithm == P256_KEY) {
            if (bits.length != 65 || bits[0] != 0x04) revert UnsupportedAlgorithm();
            key.x = bytes32(bits[1:33]);
            key.y = bytes32(bits[33:]);
        } else {
            revert UnsupportedAlgorithm();
        }
        return rest;
    }

    function _parseExtensions(bytes calldata der, Certificate memory c, bytes32 name) private pure {
        c.pathLength = type(uint256).max;
        c.forServers = true; // applies unless the certificate lists its purposes

        (bytes calldata list,) = _read(der, EXTENSIONS);
        (list,) = _read(list, SEQUENCE);
        while (list.length > 0) {
            bytes calldata extension;
            (extension, list) = _read(list, SEQUENCE);
            bytes calldata id;
            (id, extension) = _read(extension, OBJECT_ID);
            bool critical = extension.length > 0 && uint8(extension[0]) == BOOLEAN;
            if (critical) (, extension) = _read(extension, BOOLEAN);
            (bytes calldata value,) = _read(extension, OCTET_STRING);
            _applyExtension(keccak256(id), critical, value, c, name);
        }
    }

    function _applyExtension(bytes32 id, bool critical, bytes calldata value, Certificate memory c, bytes32 name)
        private
        pure
    {
        if (id == BASIC_CONSTRAINTS) {
            (value,) = _read(value, SEQUENCE);
            if (value.length == 0) return;
            bytes calldata field;
            (field, value) = _read(value, BOOLEAN);
            c.isAuthority = field.length == 1 && field[0] != 0;
            if (value.length > 0) {
                (field,) = _read(value, INTEGER);
                if (field.length != 1) revert Malformed();
                c.pathLength = uint8(field[0]);
            }
        } else if (id == KEY_USAGE) {
            (value,) = _read(value, BIT_STRING);
            c.maySignCertificates = value.length > 1 && uint8(value[1]) & KEY_CERT_SIGN != 0;
        } else if (id == EXTENDED_KEY_USAGE) {
            c.forServers = _contains(value, OBJECT_ID, SERVER_AUTH);
        } else if (id == ALTERNATIVE_NAMES) {
            c.hasName = _contains(value, DNS_NAME, name);
        } else if (critical) {
            // "Critical" means: whoever does not understand this must reject the certificate.
            revert UnsupportedExtension();
        }
    }

    /// @dev Is there an element with this tag and the hash of this content in a list?
    function _contains(bytes calldata der, uint8 wanted, bytes32 hash) private pure returns (bool) {
        (bytes calldata list,) = _read(der, SEQUENCE);
        while (list.length > 0) {
            uint8 tag;
            bytes calldata content;
            (tag, content, list) = _next(list);
            if (tag == wanted && keccak256(content) == hash) return true;
        }
        return false;
    }

    function _wholeBytes(bytes calldata bits) private pure returns (bytes calldata) {
        if (bits.length == 0 || bits[0] != 0) revert Malformed();
        return bits[1:];
    }

    /// @dev Reads "YYMMDDhhmmssZ" or "YYYYMMDDhhmmssZ" as Unix time.
    function _readTime(bytes calldata der) private pure returns (uint256 time, bytes calldata rest) {
        uint8 tag;
        bytes calldata text;
        (tag, text, rest) = _next(der);
        uint256 year;
        if (tag == UTC_TIME && text.length == 13) {
            year = _twoDigits(text, 0);
            year += year < 50 ? 2000 : 1900;
            text = text[2:];
        } else if (tag == GENERALIZED_TIME && text.length == 15) {
            year = _twoDigits(text, 0) * 100 + _twoDigits(text, 2);
            text = text[4:];
        } else {
            revert Malformed();
        }
        if (text[10] != "Z" || year < 1970) revert Malformed();
        time = _days(year, _twoDigits(text, 0), _twoDigits(text, 2)) * 1 days + _twoDigits(text, 4) * 1 hours
            + _twoDigits(text, 6) * 1 minutes + _twoDigits(text, 8);
    }

    /// @dev Days since 1 January 1970. Counts years from March, so that a leap day comes last.
    function _days(uint256 year, uint256 month, uint256 day) private pure returns (uint256) {
        if (month == 0 || month > 12 || day == 0 || day > 31) revert Malformed();
        if (month < 3) {
            year -= 1;
            month += 12;
        }
        return year * 365 + year / 4 - year / 100 + year / 400 + (153 * (month - 3) + 2) / 5 + day - 719_469;
    }

    function _twoDigits(bytes calldata text, uint256 at) private pure returns (uint256) {
        uint256 tens = uint256(uint8(text[at])) - 48;
        uint256 ones = uint256(uint8(text[at + 1])) - 48;
        if (tens > 9 || ones > 9) revert Malformed();
        return tens * 10 + ones;
    }

    function _read(bytes calldata der, uint8 expected) private pure returns (bytes calldata content, bytes calldata rest) {
        uint8 tag;
        (tag, content, rest) = _next(der);
        if (tag != expected) revert Malformed();
    }

    /// @dev Splits off the first element. DER allows exactly one way to write a length, anything else is rejected.
    function _next(bytes calldata der) private pure returns (uint8 tag, bytes calldata content, bytes calldata rest) {
        if (der.length < 2) revert Malformed();
        tag = uint8(der[0]);
        uint256 start = 2;
        uint256 length = uint8(der[1]);
        if (length >= 0x80) {
            uint256 size = length - 0x80;
            if (size == 0 || size > 3 || der.length < 2 + size || der[2] == 0) revert Malformed();
            length = 0;
            for (; start < 2 + size; start++) length = (length << 8) | uint8(der[start]);
            if (length < 0x80) revert Malformed();
        }
        if (der.length - start < length) revert Malformed();
        content = der[start:start + length];
        rest = der[start + length:];
    }
}
