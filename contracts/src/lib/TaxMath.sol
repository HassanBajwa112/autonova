// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title TaxMath
/// @notice Pure helpers for TaxTron's annual tax schedule and calendar years.
library TaxMath {
    /// @dev One engine-capacity band of a tax schedule. A vehicle falls in the first band
    ///      whose `maxEngineCC` is greater than or equal to its engine capacity.
    struct Band {
        uint32 maxEngineCC;
        uint64 amountPkr;
    }

    /// @dev An age discount: applies when the vehicle is strictly older than `olderThanYears`.
    struct AgeDiscount {
        uint16 olderThanYears;
        uint16 discountBps;
    }

    uint16 internal constant MAX_BPS = 10_000;

    error EmptySchedule();
    error BandsNotAscending();
    error LastBandMustBeOpenEnded();
    error DiscountTooLarge();

    /// @notice Gregorian calendar year (UTC) for a unix timestamp.
    /// @dev Howard Hinnant's days-to-civil algorithm, exact for all timestamps >= 1970.
    ///      Its integer divisions are intentional, so the divide-before-multiply lint is disabled.
    // forge-lint: disable-start(divide-before-multiply)
    function yearOf(uint256 timestamp) internal pure returns (uint16) {
        uint256 z = timestamp / 1 days + 719_468;
        uint256 era = z / 146_097;
        uint256 doe = z - era * 146_097;
        uint256 yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
        uint256 doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        uint256 mp = (5 * doy + 2) / 153;
        uint256 month = mp < 10 ? mp + 3 : mp - 9;
        uint256 year = yoe + era * 400 + (month <= 2 ? 1 : 0);
        // Years fit in uint16 until 65535 AD.
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint16(year);
    }

    // forge-lint: disable-end(divide-before-multiply)

    /// @notice Base annual tax for an engine capacity under a schedule.
    function bandAmount(Band[] storage bands, uint32 engineCC) internal view returns (uint256) {
        uint256 len = bands.length;
        if (len == 0) revert EmptySchedule();
        for (uint256 i; i < len; ++i) {
            if (engineCC <= bands[i].maxEngineCC) return bands[i].amountPkr;
        }
        // Unreachable when the schedule was validated (last band is open-ended).
        return bands[len - 1].amountPkr;
    }

    /// @notice Largest discount (in basis points) that applies to a vehicle of `ageYears`.
    function discountFor(AgeDiscount[] storage discounts, uint256 ageYears)
        internal
        view
        returns (uint16 best)
    {
        uint256 len = discounts.length;
        for (uint256 i; i < len; ++i) {
            if (ageYears > discounts[i].olderThanYears && discounts[i].discountBps > best) {
                best = discounts[i].discountBps;
            }
        }
    }

    /// @notice Reverts unless bands are strictly ascending and the last one covers any engine size.
    function validateBands(Band[] calldata bands) internal pure {
        uint256 len = bands.length;
        if (len == 0) revert EmptySchedule();
        for (uint256 i = 1; i < len; ++i) {
            // forge-lint: disable-next-line(require-revert-in-loop)
            if (bands[i].maxEngineCC <= bands[i - 1].maxEngineCC) revert BandsNotAscending();
        }
        if (bands[len - 1].maxEngineCC != type(uint32).max) revert LastBandMustBeOpenEnded();
    }

    function validateDiscounts(AgeDiscount[] calldata discounts) internal pure {
        for (uint256 i; i < discounts.length; ++i) {
            // forge-lint: disable-next-line(require-revert-in-loop)
            if (discounts[i].discountBps > MAX_BPS) revert DiscountTooLarge();
        }
    }
}
