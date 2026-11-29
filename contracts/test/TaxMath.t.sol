// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {TaxMath} from "../src/lib/TaxMath.sol";

contract TaxMathHarness {
    TaxMath.Band[] internal bands;
    TaxMath.AgeDiscount[] internal discounts;

    function setBands(TaxMath.Band[] calldata b) external {
        TaxMath.validateBands(b);
        delete bands;
        for (uint256 i; i < b.length; ++i) bands.push(b[i]);
    }

    function setDiscounts(TaxMath.AgeDiscount[] calldata d) external {
        TaxMath.validateDiscounts(d);
        delete discounts;
        for (uint256 i; i < d.length; ++i) discounts.push(d[i]);
    }

    function amount(uint32 cc) external view returns (uint256) {
        return TaxMath.bandAmount(bands, cc);
    }

    function discount(uint256 age) external view returns (uint16) {
        return TaxMath.discountFor(discounts, age);
    }

    function year(uint256 ts) external pure returns (uint16) {
        return TaxMath.yearOf(ts);
    }
}

contract TaxMathTest is Test {
    TaxMathHarness internal h;

    function setUp() public {
        h = new TaxMathHarness();
    }

    function test_yearOf_knownDates() public view {
        assertEq(h.year(0), 1970);
        assertEq(h.year(951_782_400), 2000); // 2000-02-29 (leap day, century leap year)
        assertEq(h.year(1_735_603_200 + 1 days - 1), 2024); // 2024-12-31 23:59:59
        assertEq(h.year(1_735_689_600), 2025); // 2025-01-01 00:00:00
        assertEq(h.year(1_781_481_600), 2026); // 2026-06-15
        assertEq(h.year(4_107_542_400), 2100); // 2100-03-01 (2100 is not a leap year)
    }

    /// Compare against a naive year-by-year walk for any timestamp up to 2200.
    function testFuzz_yearOf_matchesNaiveWalk(uint256 ts) public view {
        ts = bound(ts, 0, 7_258_118_399);
        uint256 y = 1970;
        uint256 start;
        while (true) {
            bool leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
            uint256 len = leap ? 366 days : 365 days;
            if (ts < start + len) break;
            start += len;
            ++y;
        }
        assertEq(h.year(ts), y);
    }

    function _bands() internal pure returns (TaxMath.Band[] memory b) {
        b = new TaxMath.Band[](3);
        b[0] = TaxMath.Band(1000, 3000);
        b[1] = TaxMath.Band(2000, 6000);
        b[2] = TaxMath.Band(type(uint32).max, 12_000);
    }

    function test_bandAmount_picksFirstMatchingBand() public {
        h.setBands(_bands());
        assertEq(h.amount(1), 3000);
        assertEq(h.amount(1000), 3000);
        assertEq(h.amount(1001), 6000);
        assertEq(h.amount(2000), 6000);
        assertEq(h.amount(2001), 12_000);
        assertEq(h.amount(type(uint32).max), 12_000);
    }

    function test_bandAmount_revertsOnEmptySchedule() public {
        vm.expectRevert(TaxMath.EmptySchedule.selector);
        h.amount(1000);
    }

    function test_validateBands_rejectsBadSchedules() public {
        TaxMath.Band[] memory empty = new TaxMath.Band[](0);
        vm.expectRevert(TaxMath.EmptySchedule.selector);
        h.setBands(empty);

        TaxMath.Band[] memory notAscending = _bands();
        notAscending[1].maxEngineCC = 1000;
        vm.expectRevert(TaxMath.BandsNotAscending.selector);
        h.setBands(notAscending);

        TaxMath.Band[] memory closed = _bands();
        closed[2].maxEngineCC = 5000;
        vm.expectRevert(TaxMath.LastBandMustBeOpenEnded.selector);
        h.setBands(closed);
    }

    function test_discountFor_usesLargestApplicableTier() public {
        TaxMath.AgeDiscount[] memory d = new TaxMath.AgeDiscount[](2);
        d[0] = TaxMath.AgeDiscount(5, 2000);
        d[1] = TaxMath.AgeDiscount(10, 3000);
        h.setDiscounts(d);
        assertEq(h.discount(0), 0);
        assertEq(h.discount(5), 0); // strictly older than 5
        assertEq(h.discount(6), 2000);
        assertEq(h.discount(10), 2000);
        assertEq(h.discount(11), 3000);
    }

    function test_validateDiscounts_rejectsOver100Percent() public {
        TaxMath.AgeDiscount[] memory d = new TaxMath.AgeDiscount[](1);
        d[0] = TaxMath.AgeDiscount(1, 10_001);
        vm.expectRevert(TaxMath.DiscountTooLarge.selector);
        h.setDiscounts(d);
    }
}
