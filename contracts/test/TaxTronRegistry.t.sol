// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {TaxTronRegistry} from "../src/TaxTronRegistry.sol";
import {TaxMath} from "../src/lib/TaxMath.sol";

/// A treasury that refuses ETH, to prove payments fail loudly instead of being lost.
contract RejectingTreasury {
    receive() external payable {
        revert("no thanks");
    }
}

/// An applicant contract that tries to re-enter the registry while receiving its certificate.
contract ReentrantApplicant is IERC721Receiver {
    TaxTronRegistry internal immutable registry;
    bytes32 internal immutable inspectionId;

    constructor(TaxTronRegistry registry_, bytes32 inspectionId_) {
        registry = registry_;
        inspectionId = inspectionId_;
    }

    function register() external payable {
        registry.payRegistrationFee{value: msg.value}(inspectionId);
    }

    function onERC721Received(address, address, uint256 tokenId, bytes calldata) external returns (bytes4) {
        registry.payTax{value: 0}(tokenId, registry.currentYear());
        return IERC721Receiver.onERC721Received.selector;
    }

    receive() external payable {}
}

contract TaxTronRegistryTest is Test {
    TaxTronRegistry internal registry;

    address internal admin = makeAddr("admin");
    address internal treasury = makeAddr("treasury");
    address internal inspector = makeAddr("inspector");
    address internal registrar = makeAddr("registrar");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal mallory = makeAddr("mallory");

    uint256 internal constant WEI_PER_PKR = 1e12; // PKR 1,000,000 = 1 ETH
    uint256 internal constant JUNE_15_2026 = 1_781_481_600;
    uint256 internal constant JAN_1_2027 = 1_798_761_600;
    uint256 internal constant JUNE_15_2028 = 1_844_640_000;

    bytes32 internal constant INSPECTION_1 = keccak256("INSP-1");
    bytes32 internal constant INSPECTION_2 = keccak256("INSP-2");

    uint256 internal REG_FEE; // in wei

    function setUp() public {
        vm.warp(JUNE_15_2026);
        registry = new TaxTronRegistry(admin, treasury, WEI_PER_PKR);
        bytes32 inspectorRole = registry.INSPECTOR_ROLE();
        bytes32 registrarRole = registry.REGISTRAR_ROLE();
        vm.startPrank(admin);
        registry.grantRole(inspectorRole, inspector);
        registry.grantRole(registrarRole, registrar);
        vm.stopPrank();

        REG_FEE = registry.registrationFeeWei();
        vm.deal(alice, 100 ether);
        vm.deal(bob, 100 ether);
        vm.deal(mallory, 100 ether);
    }

    // -------------------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------------------

    function _spec(string memory plate, string memory chassis)
        internal
        pure
        returns (TaxTronRegistry.VehicleSpec memory)
    {
        return TaxTronRegistry.VehicleSpec({
            make: "Honda",
            model: "Civic",
            plate: plate,
            modelYear: 2023,
            engineCC: 1799,
            vehicleClass: TaxTronRegistry.VehicleClass.Car,
            chassisHash: keccak256(bytes(chassis)),
            engineHash: keccak256("R18A1-123456")
        });
    }

    function _approve(bytes32 id, address applicant, TaxTronRegistry.VehicleSpec memory spec) internal {
        vm.prank(inspector);
        registry.approveInspection(id, applicant, spec);
    }

    /// Approve and pay: alice owns token 1 (LEA-1234, Civic 2023 1799cc).
    function _registerAlice() internal returns (uint256 tokenId) {
        _approve(INSPECTION_1, alice, _spec("LEA-1234", "JHMFA1F80AS123456"));
        vm.prank(alice);
        tokenId = registry.payRegistrationFee{value: REG_FEE}(INSPECTION_1);
    }

    function _payTax(address payer, uint256 tokenId, uint16 year) internal {
        uint256 amount = registry.quoteTaxWei(tokenId, year);
        vm.prank(payer);
        registry.payTax{value: amount}(tokenId, year);
    }

    function _unauthorized(address account, bytes32 role) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, account, role);
    }

    // -------------------------------------------------------------------------------------
    // Deployment and configuration
    // -------------------------------------------------------------------------------------

    function test_constructor_setsDefaults() public view {
        assertEq(registry.treasury(), treasury);
        assertEq(registry.weiPerPkr(), WEI_PER_PKR);
        assertEq(registry.registrationFeePkr(), 5_000);
        assertEq(registry.transferFeePkr(), 5_000);
        assertEq(registry.registrationFeeWei(), 5_000 * WEI_PER_PKR);
        assertEq(registry.defaultAdmin(), admin);
        assertEq(registry.currentYear(), 2026);
        assertEq(registry.getTaxBands(TaxTronRegistry.VehicleClass.Car).length, 5);
        assertEq(registry.getAgeDiscounts().length, 2);
    }

    function test_constructor_rejectsZeroTreasuryAndRate() public {
        vm.expectRevert(TaxTronRegistry.ZeroAddress.selector);
        new TaxTronRegistry(admin, address(0), WEI_PER_PKR);
        vm.expectRevert(TaxTronRegistry.InvalidRate.selector);
        new TaxTronRegistry(admin, treasury, 0);
    }

    function test_supportsInterface() public view {
        assertTrue(registry.supportsInterface(type(IERC721).interfaceId));
        assertTrue(registry.supportsInterface(type(IAccessControl).interfaceId));
        assertTrue(registry.supportsInterface(0x49064906)); // ERC-4906 metadata updates
        assertFalse(registry.supportsInterface(0xdeadbeef));
    }

    function test_adminSetters() public {
        vm.startPrank(admin);
        registry.setFees(7_000, 3_000);
        registry.setExchangeRate(2e12);
        address newTreasury = makeAddr("newTreasury");
        registry.setTreasury(newTreasury);
        vm.stopPrank();

        assertEq(registry.registrationFeePkr(), 7_000);
        assertEq(registry.transferFeePkr(), 3_000);
        assertEq(registry.registrationFeeWei(), 7_000 * 2e12);
        assertEq(registry.treasury(), newTreasury);
    }

    function test_adminSetters_validateInput() public {
        vm.startPrank(admin);
        vm.expectRevert(TaxTronRegistry.ZeroAddress.selector);
        registry.setTreasury(address(0));
        vm.expectRevert(TaxTronRegistry.InvalidRate.selector);
        registry.setExchangeRate(0);
        vm.stopPrank();
    }

    function test_adminSetters_onlyAdmin() public {
        bytes32 adminRole = registry.DEFAULT_ADMIN_ROLE();
        vm.startPrank(mallory);
        vm.expectRevert(_unauthorized(mallory, adminRole));
        registry.setFees(0, 0);
        vm.expectRevert(_unauthorized(mallory, adminRole));
        registry.setExchangeRate(1);
        vm.expectRevert(_unauthorized(mallory, adminRole));
        registry.setTreasury(mallory);
        vm.expectRevert(_unauthorized(mallory, adminRole));
        registry.pause();
        vm.stopPrank();
    }

    function test_setTaxBands_replacesScheduleAndValidates() public {
        TaxMath.Band[] memory bands = new TaxMath.Band[](2);
        bands[0] = TaxMath.Band(1500, 1_000);
        bands[1] = TaxMath.Band(type(uint32).max, 2_000);
        vm.prank(admin);
        registry.setTaxBands(TaxTronRegistry.VehicleClass.Car, bands);
        TaxMath.Band[] memory stored = registry.getTaxBands(TaxTronRegistry.VehicleClass.Car);
        assertEq(stored.length, 2);
        assertEq(stored[1].amountPkr, 2_000);

        bands[1].maxEngineCC = 1500;
        vm.prank(admin);
        vm.expectRevert(TaxMath.BandsNotAscending.selector);
        registry.setTaxBands(TaxTronRegistry.VehicleClass.Car, bands);
    }

    function test_setAgeDiscounts_replacesAndValidates() public {
        TaxMath.AgeDiscount[] memory d = new TaxMath.AgeDiscount[](1);
        d[0] = TaxMath.AgeDiscount(2, 5_000);
        vm.prank(admin);
        registry.setAgeDiscounts(d);
        assertEq(registry.getAgeDiscounts().length, 1);

        d[0].discountBps = 10_001;
        vm.prank(admin);
        vm.expectRevert(TaxMath.DiscountTooLarge.selector);
        registry.setAgeDiscounts(d);
    }

    function test_defaultAdmin_handoverIsTwoStep() public {
        address newAdmin = makeAddr("newAdmin");
        vm.prank(admin);
        registry.beginDefaultAdminTransfer(newAdmin);
        assertEq(registry.defaultAdmin(), admin); // nothing changes until accepted

        vm.warp(block.timestamp + 1);
        vm.prank(newAdmin);
        registry.acceptDefaultAdminTransfer();
        assertEq(registry.defaultAdmin(), newAdmin);
    }

    // -------------------------------------------------------------------------------------
    // Inspection approval
    // -------------------------------------------------------------------------------------

    function test_approveInspection_storesAndReserves() public {
        vm.expectEmit(true, true, false, true);
        emit TaxTronRegistry.InspectionApproved(INSPECTION_1, alice, "LEA-1234");
        _approve(INSPECTION_1, alice, _spec("LEA-1234", "CH-1"));

        TaxTronRegistry.InspectionApproval memory a = registry.getApproval(INSPECTION_1);
        assertEq(a.applicant, alice);
        assertFalse(a.consumed);
        assertEq(a.spec.plate, "LEA-1234");
        assertFalse(registry.isPlateAvailable("LEA-1234"));
        assertFalse(registry.isChassisAvailable(keccak256("CH-1")));
    }

    function test_approveInspection_onlyInspector() public {
        bytes32 role = registry.INSPECTOR_ROLE();
        vm.prank(mallory);
        vm.expectRevert(_unauthorized(mallory, role));
        registry.approveInspection(INSPECTION_1, mallory, _spec("LEA-1234", "CH-1"));
    }

    function test_approveInspection_cannotApproveTwice() public {
        _approve(INSPECTION_1, alice, _spec("LEA-1234", "CH-1"));
        vm.prank(inspector);
        vm.expectRevert(abi.encodeWithSelector(TaxTronRegistry.AlreadyApproved.selector, INSPECTION_1));
        registry.approveInspection(INSPECTION_1, alice, _spec("LEA-9999", "CH-9"));
    }

    function test_approveInspection_enforcesUniquePlateAndChassis() public {
        _approve(INSPECTION_1, alice, _spec("LEA-1234", "CH-1"));

        vm.startPrank(inspector);
        vm.expectRevert(TaxTronRegistry.PlateUnavailable.selector);
        registry.approveInspection(INSPECTION_2, bob, _spec("LEA-1234", "CH-2"));
        vm.expectRevert(TaxTronRegistry.ChassisUnavailable.selector);
        registry.approveInspection(INSPECTION_2, bob, _spec("LEA-5678", "CH-1"));
        vm.stopPrank();
    }

    function test_approveInspection_plateStaysTakenAfterRegistration() public {
        _registerAlice();
        vm.prank(inspector);
        vm.expectRevert(TaxTronRegistry.PlateUnavailable.selector);
        registry.approveInspection(INSPECTION_2, bob, _spec("LEA-1234", "CH-2"));
    }

    function test_approveInspection_validatesSpec() public {
        TaxTronRegistry.VehicleSpec memory s = _spec("LEA-1234", "CH-1");
        vm.startPrank(inspector);

        s.make = "";
        vm.expectRevert(TaxTronRegistry.EmptyField.selector);
        registry.approveInspection(INSPECTION_1, alice, s);

        s = _spec("LEA-1234", "CH-1");
        s.engineHash = bytes32(0);
        vm.expectRevert(TaxTronRegistry.EmptyField.selector);
        registry.approveInspection(INSPECTION_1, alice, s);

        s = _spec("LEA-1234", "CH-1");
        s.engineCC = 0;
        vm.expectRevert(TaxTronRegistry.InvalidEngineCC.selector);
        registry.approveInspection(INSPECTION_1, alice, s);

        s = _spec("LEA-1234", "CH-1");
        s.modelYear = 1900;
        vm.expectRevert(TaxTronRegistry.InvalidModelYear.selector);
        registry.approveInspection(INSPECTION_1, alice, s);

        s.modelYear = 2028; // current year is 2026; next year's models are allowed, not later
        vm.expectRevert(TaxTronRegistry.InvalidModelYear.selector);
        registry.approveInspection(INSPECTION_1, alice, s);

        vm.expectRevert(TaxTronRegistry.ZeroAddress.selector);
        registry.approveInspection(INSPECTION_1, address(0), _spec("LEA-1234", "CH-1"));
        vm.stopPrank();
    }

    function test_revokeApproval_releasesReservations() public {
        _approve(INSPECTION_1, alice, _spec("LEA-1234", "CH-1"));
        vm.prank(inspector);
        registry.revokeApproval(INSPECTION_1);

        assertTrue(registry.isPlateAvailable("LEA-1234"));
        assertTrue(registry.isChassisAvailable(keccak256("CH-1")));
        assertEq(registry.getApproval(INSPECTION_1).applicant, address(0));

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(TaxTronRegistry.ApprovalNotFound.selector, INSPECTION_1));
        registry.payRegistrationFee{value: REG_FEE}(INSPECTION_1);
    }

    function test_revokeApproval_notAfterPayment() public {
        _registerAlice();
        vm.prank(inspector);
        vm.expectRevert(abi.encodeWithSelector(TaxTronRegistry.ApprovalAlreadyUsed.selector, INSPECTION_1));
        registry.revokeApproval(INSPECTION_1);
    }

    function test_revokeApproval_unknownId() public {
        vm.prank(inspector);
        vm.expectRevert(abi.encodeWithSelector(TaxTronRegistry.ApprovalNotFound.selector, INSPECTION_2));
        registry.revokeApproval(INSPECTION_2);
    }

    // -------------------------------------------------------------------------------------
    // Registration (audit finding C-1)
    // -------------------------------------------------------------------------------------

    function test_payRegistrationFee_mintsCertificateAndPaysTreasury() public {
        _approve(INSPECTION_1, alice, _spec("LEA-1234", "CH-1"));

        vm.expectEmit(true, true, true, true);
        emit TaxTronRegistry.VehicleRegistered(1, INSPECTION_1, alice, "LEA-1234", REG_FEE);
        vm.prank(alice);
        uint256 tokenId = registry.payRegistrationFee{value: REG_FEE}(INSPECTION_1);

        assertEq(tokenId, 1);
        assertEq(registry.ownerOf(1), alice);
        assertEq(treasury.balance, REG_FEE);
        assertEq(registry.totalRegistered(), 1);
        assertEq(registry.tokenOfInspection(INSPECTION_1), 1);
        assertEq(registry.tokenOfPlate(keccak256("LEA-1234")), 1);
        assertEq(registry.tokenOfChassis(keccak256("CH-1")), 1);

        TaxTronRegistry.Vehicle memory v = registry.getVehicle(1);
        assertEq(v.spec.make, "Honda");
        assertEq(v.registeredYear, 2026);
        assertEq(uint8(v.status), uint8(TaxTronRegistry.VehicleStatus.Active));
        assertTrue(registry.getApproval(INSPECTION_1).consumed);
    }

    function test_payRegistrationFee_refundsOverpayment() public {
        _approve(INSPECTION_1, alice, _spec("LEA-1234", "CH-1"));
        uint256 before = alice.balance;
        vm.prank(alice);
        registry.payRegistrationFee{value: REG_FEE + 1 ether}(INSPECTION_1);
        assertEq(alice.balance, before - REG_FEE);
        assertEq(treasury.balance, REG_FEE);
        assertEq(address(registry).balance, 0);
    }

    function test_attack_cannotRegisterWithoutApproval() public {
        vm.prank(mallory);
        vm.expectRevert(abi.encodeWithSelector(TaxTronRegistry.ApprovalNotFound.selector, INSPECTION_1));
        registry.payRegistrationFee{value: REG_FEE}(INSPECTION_1);
    }

    function test_attack_cannotPayForSomeoneElsesApproval() public {
        _approve(INSPECTION_1, alice, _spec("LEA-1234", "CH-1"));
        vm.prank(mallory);
        vm.expectRevert(TaxTronRegistry.NotApplicant.selector);
        registry.payRegistrationFee{value: REG_FEE}(INSPECTION_1);
    }

    function test_attack_cannotUnderpayRegistration() public {
        _approve(INSPECTION_1, alice, _spec("LEA-1234", "CH-1"));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(TaxTronRegistry.InsufficientPayment.selector, REG_FEE, 0));
        registry.payRegistrationFee{value: 0}(INSPECTION_1);
    }

    function test_attack_cannotRegisterTwice() public {
        _registerAlice();
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(TaxTronRegistry.ApprovalAlreadyUsed.selector, INSPECTION_1));
        registry.payRegistrationFee{value: REG_FEE}(INSPECTION_1);
    }

    function test_attack_reentrancyDuringMintIsBlocked() public {
        ReentrantApplicant attacker = new ReentrantApplicant(registry, INSPECTION_1);
        _approve(INSPECTION_1, address(attacker), _spec("LEA-1234", "CH-1"));
        vm.deal(address(attacker), 1 ether);
        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        attacker.register{value: REG_FEE}();
    }

    function test_paymentToRejectingTreasuryRevertsInsteadOfLosingFunds() public {
        RejectingTreasury bad = new RejectingTreasury();
        vm.prank(admin);
        registry.setTreasury(address(bad));
        _approve(INSPECTION_1, alice, _spec("LEA-1234", "CH-1"));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(TaxTronRegistry.PaymentFailed.selector, address(bad)));
        registry.payRegistrationFee{value: REG_FEE}(INSPECTION_1);
    }

    function testFuzz_payRegistrationFee_conservesFunds(uint96 extra) public {
        _approve(INSPECTION_1, alice, _spec("LEA-1234", "CH-1"));
        uint256 sent = REG_FEE + uint256(extra) % 50 ether;
        vm.deal(alice, sent);
        vm.prank(alice);
        registry.payRegistrationFee{value: sent}(INSPECTION_1);
        assertEq(treasury.balance, REG_FEE);
        assertEq(alice.balance, sent - REG_FEE);
        assertEq(address(registry).balance, 0);
    }

    // -------------------------------------------------------------------------------------
    // Certificate NFT (audit findings C-2, H-2)
    // -------------------------------------------------------------------------------------

    function test_attack_certificateCannotBeTransferredDirectly() public {
        uint256 tokenId = _registerAlice();
        vm.startPrank(alice);
        vm.expectRevert(TaxTronRegistry.Soulbound.selector);
        registry.transferFrom(alice, bob, tokenId);
        vm.expectRevert(TaxTronRegistry.Soulbound.selector);
        registry.safeTransferFrom(alice, bob, tokenId);
        vm.expectRevert(TaxTronRegistry.Soulbound.selector);
        registry.approve(bob, tokenId);
        vm.expectRevert(TaxTronRegistry.Soulbound.selector);
        registry.setApprovalForAll(bob, true);
        vm.stopPrank();
        assertEq(registry.ownerOf(tokenId), alice);
    }

    function test_setTokenURI_onlyRegistrar() public {
        uint256 tokenId = _registerAlice();
        bytes32 role = registry.REGISTRAR_ROLE();

        vm.prank(mallory);
        vm.expectRevert(_unauthorized(mallory, role));
        registry.setTokenURI(tokenId, "ipfs://evil");

        vm.prank(registrar);
        registry.setTokenURI(tokenId, "ipfs://bafyCertificate");
        assertEq(registry.tokenURI(tokenId), "ipfs://bafyCertificate");
    }

    function test_unknownVehicleReverts() public {
        vm.expectRevert(abi.encodeWithSelector(TaxTronRegistry.VehicleNotFound.selector, 42));
        registry.getVehicle(42);
        vm.prank(registrar);
        vm.expectRevert(abi.encodeWithSelector(TaxTronRegistry.VehicleNotFound.selector, 42));
        registry.setTokenURI(42, "ipfs://x");
    }

    // -------------------------------------------------------------------------------------
    // Annual tax (audit findings C-3, H-1)
    // -------------------------------------------------------------------------------------

    function test_annualTax_followsScheduleAndAgeDiscount() public {
        uint256 tokenId = _registerAlice(); // Car, 1799cc, model 2023
        assertEq(registry.annualTaxPkr(tokenId, 2026), 6_000); // 1601-2000cc band, age 3
        assertEq(registry.annualTaxPkr(tokenId, 2029), 6_000 * 8 / 10); // age 6 -> 20% off
        assertEq(registry.annualTaxPkr(tokenId, 2034), 6_000 * 7 / 10); // age 11 -> 30% off
        assertEq(registry.quoteTaxWei(tokenId, 2026), 6_000 * WEI_PER_PKR);
    }

    function test_annualTax_motorcycleAndOtherClasses() public {
        TaxTronRegistry.VehicleSpec memory bike = _spec("BIKE-1", "CH-B");
        bike.vehicleClass = TaxTronRegistry.VehicleClass.Motorcycle;
        bike.engineCC = 125;
        _approve(INSPECTION_2, bob, bike);
        vm.prank(bob);
        uint256 tokenId = registry.payRegistrationFee{value: REG_FEE}(INSPECTION_2);
        assertEq(registry.annualTaxPkr(tokenId, 2026), 800);
    }

    function test_annualTax_adminOverride() public {
        uint256 tokenId = _registerAlice();
        vm.prank(admin);
        registry.setTaxOverride(tokenId, 1_234);
        assertEq(registry.annualTaxPkr(tokenId, 2026), 1_234);

        vm.prank(admin);
        registry.setTaxOverride(tokenId, 0);
        assertEq(registry.annualTaxPkr(tokenId, 2026), 6_000);
    }

    function test_payTax_currentYear() public {
        uint256 tokenId = _registerAlice();
        uint256 amount = registry.quoteTaxWei(tokenId, 2026);

        vm.expectEmit(true, true, true, true);
        emit TaxTronRegistry.TaxPaid(tokenId, 2026, alice, 6_000, amount);
        _payTax(alice, tokenId, 2026);

        assertTrue(registry.taxPaid(tokenId, 2026));
        assertFalse(registry.hasOutstandingTax(tokenId));
        assertEq(treasury.balance, REG_FEE + amount);
    }

    function test_payTax_isTrackedPerYear() public {
        uint256 tokenId = _registerAlice();
        _payTax(alice, tokenId, 2026);

        vm.warp(JAN_1_2027);
        assertTrue(registry.hasOutstandingTax(tokenId));
        uint16[] memory due = registry.outstandingTaxYears(tokenId);
        assertEq(due.length, 1);
        assertEq(due[0], 2027);

        _payTax(alice, tokenId, 2027);
        assertFalse(registry.hasOutstandingTax(tokenId));
    }

    function test_outstandingTaxYears_listsEveryUnpaidYear() public {
        uint256 tokenId = _registerAlice();
        vm.warp(JUNE_15_2028);
        uint16[] memory due = registry.outstandingTaxYears(tokenId);
        assertEq(due.length, 3);
        assertEq(due[0], 2026);
        assertEq(due[2], 2028);

        _payTax(alice, tokenId, 2027); // arrears can be paid in any order
        due = registry.outstandingTaxYears(tokenId);
        assertEq(due.length, 2);
        assertEq(due[0], 2026);
        assertEq(due[1], 2028);
    }

    function test_payTax_rejectsInvalidPayments() public {
        uint256 tokenId = _registerAlice();
        uint256 amount = registry.quoteTaxWei(tokenId, 2026);

        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(TaxTronRegistry.TaxYearOutOfRange.selector, 2027));
        registry.payTax{value: amount}(tokenId, 2027); // future year
        vm.expectRevert(abi.encodeWithSelector(TaxTronRegistry.TaxYearOutOfRange.selector, 2025));
        registry.payTax{value: amount}(tokenId, 2025); // before registration
        vm.expectRevert(
            abi.encodeWithSelector(TaxTronRegistry.InsufficientPayment.selector, amount, amount - 1)
        );
        registry.payTax{value: amount - 1}(tokenId, 2026);
        registry.payTax{value: amount}(tokenId, 2026);
        vm.expectRevert(abi.encodeWithSelector(TaxTronRegistry.TaxAlreadyPaid.selector, 2026));
        registry.payTax{value: amount}(tokenId, 2026);
        vm.stopPrank();

        vm.prank(mallory);
        vm.expectRevert(TaxTronRegistry.NotVehicleOwner.selector);
        registry.payTax{value: amount}(tokenId, 2026);
    }

    // -------------------------------------------------------------------------------------
    // Ownership transfer (audit finding H-2)
    // -------------------------------------------------------------------------------------

    function test_transfer_fullFlow() public {
        uint256 tokenId = _registerAlice();
        _payTax(alice, tokenId, 2026);
        uint256 fee = registry.transferFeeWei();

        vm.prank(alice);
        registry.requestTransfer(tokenId, bob);
        assertEq(
            uint8(registry.getPendingTransfer(tokenId).state), uint8(TaxTronRegistry.TransferState.Requested)
        );

        vm.prank(admin);
        registry.approveTransfer(tokenId);

        uint256 treasuryBefore = treasury.balance;
        vm.expectEmit(true, true, true, true);
        emit TaxTronRegistry.TransferCompleted(tokenId, alice, bob, fee);
        vm.prank(bob);
        registry.completeTransfer{value: fee}(tokenId);

        assertEq(registry.ownerOf(tokenId), bob);
        assertEq(treasury.balance, treasuryBefore + fee);
        assertEq(uint8(registry.getPendingTransfer(tokenId).state), uint8(TaxTronRegistry.TransferState.None));
        assertTrue(registry.taxPaid(tokenId, 2026)); // tax history stays with the vehicle
    }

    function test_transfer_requiresTaxCleared() public {
        uint256 tokenId = _registerAlice();
        vm.prank(alice);
        vm.expectRevert(TaxTronRegistry.OutstandingTax.selector);
        registry.requestTransfer(tokenId, bob);
    }

    function test_transfer_taxFallingDueBeforeCompletionBlocksIt() public {
        uint256 tokenId = _registerAlice();
        _payTax(alice, tokenId, 2026);
        vm.prank(alice);
        registry.requestTransfer(tokenId, bob);
        vm.prank(admin);
        registry.approveTransfer(tokenId);

        vm.warp(JAN_1_2027); // 2027 tax is now due
        uint256 fee = registry.transferFeeWei();
        vm.prank(bob);
        vm.expectRevert(TaxTronRegistry.OutstandingTax.selector);
        registry.completeTransfer{value: fee}(tokenId);
    }

    function test_transfer_guards() public {
        uint256 tokenId = _registerAlice();
        _payTax(alice, tokenId, 2026);
        uint256 fee = registry.transferFeeWei();

        vm.prank(mallory);
        vm.expectRevert(TaxTronRegistry.NotVehicleOwner.selector);
        registry.requestTransfer(tokenId, mallory);

        vm.startPrank(alice);
        vm.expectRevert(TaxTronRegistry.InvalidRecipient.selector);
        registry.requestTransfer(tokenId, alice);
        vm.expectRevert(TaxTronRegistry.InvalidRecipient.selector);
        registry.requestTransfer(tokenId, address(0));
        registry.requestTransfer(tokenId, bob);
        vm.expectRevert(TaxTronRegistry.TransferAlreadyPending.selector);
        registry.requestTransfer(tokenId, bob);
        vm.stopPrank();

        vm.prank(bob);
        vm.expectRevert(TaxTronRegistry.TransferNotApproved.selector);
        registry.completeTransfer{value: fee}(tokenId);

        bytes32 adminRole = registry.DEFAULT_ADMIN_ROLE();
        vm.prank(mallory);
        vm.expectRevert(_unauthorized(mallory, adminRole));
        registry.approveTransfer(tokenId);

        vm.prank(admin);
        registry.approveTransfer(tokenId);

        vm.prank(mallory);
        vm.expectRevert(TaxTronRegistry.NotTransferRecipient.selector);
        registry.completeTransfer{value: fee}(tokenId);

        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TaxTronRegistry.InsufficientPayment.selector, fee, 0));
        registry.completeTransfer{value: 0}(tokenId);
    }

    function test_transfer_noPendingTransfer() public {
        uint256 tokenId = _registerAlice();
        vm.prank(bob);
        vm.expectRevert(TaxTronRegistry.NoPendingTransfer.selector);
        registry.completeTransfer(tokenId);
        vm.prank(admin);
        vm.expectRevert(TaxTronRegistry.NoPendingTransfer.selector);
        registry.approveTransfer(tokenId);
        vm.prank(alice);
        vm.expectRevert(TaxTronRegistry.NoPendingTransfer.selector);
        registry.cancelTransfer(tokenId);
    }

    function test_cancelTransfer_byOwnerOrAdminOnly() public {
        uint256 tokenId = _registerAlice();
        _payTax(alice, tokenId, 2026);

        vm.prank(alice);
        registry.requestTransfer(tokenId, bob);
        vm.prank(mallory);
        vm.expectRevert(TaxTronRegistry.NotAuthorized.selector);
        registry.cancelTransfer(tokenId);
        vm.prank(alice);
        registry.cancelTransfer(tokenId);

        vm.prank(alice);
        registry.requestTransfer(tokenId, bob);
        vm.prank(admin);
        registry.cancelTransfer(tokenId);
        assertEq(uint8(registry.getPendingTransfer(tokenId).state), uint8(TaxTronRegistry.TransferState.None));
    }

    function test_suspendedVehicleCannotBeTransferred() public {
        uint256 tokenId = _registerAlice();
        _payTax(alice, tokenId, 2026);

        vm.prank(admin);
        registry.setVehicleStatus(tokenId, TaxTronRegistry.VehicleStatus.Suspended, "Reported stolen");
        vm.prank(alice);
        vm.expectRevert(TaxTronRegistry.VehicleNotActive.selector);
        registry.requestTransfer(tokenId, bob);

        vm.prank(admin);
        vm.expectRevert(TaxTronRegistry.InvalidStatus.selector);
        registry.setVehicleStatus(tokenId, TaxTronRegistry.VehicleStatus.None, "");
    }

    function test_suspensionAfterApprovalBlocksCompletion() public {
        uint256 tokenId = _registerAlice();
        _payTax(alice, tokenId, 2026);
        vm.prank(alice);
        registry.requestTransfer(tokenId, bob);
        vm.startPrank(admin);
        registry.approveTransfer(tokenId);
        registry.setVehicleStatus(tokenId, TaxTronRegistry.VehicleStatus.Suspended, "Court order");
        vm.stopPrank();

        uint256 fee = registry.transferFeeWei();
        vm.prank(bob);
        vm.expectRevert(TaxTronRegistry.VehicleNotActive.selector);
        registry.completeTransfer{value: fee}(tokenId);
    }

    // -------------------------------------------------------------------------------------
    // Emergency pause
    // -------------------------------------------------------------------------------------

    function test_pause_blocksCitizenAndInspectorActions() public {
        uint256 tokenId = _registerAlice();
        vm.prank(admin);
        registry.pause();

        vm.prank(inspector);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        registry.approveInspection(INSPECTION_2, bob, _spec("LEA-5678", "CH-2"));

        vm.prank(alice);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        registry.payTax{value: 1 ether}(tokenId, 2026);

        vm.prank(admin);
        registry.unpause();
        _payTax(alice, tokenId, 2026);
        assertTrue(registry.taxPaid(tokenId, 2026));
    }
}
