// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {ERC721URIStorage} from "@openzeppelin/contracts/token/ERC721/extensions/ERC721URIStorage.sol";
import {
    AccessControlDefaultAdminRules
} from "@openzeppelin/contracts/access/extensions/AccessControlDefaultAdminRules.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {TaxMath} from "./lib/TaxMath.sol";

/// @title TaxTronRegistry
/// @notice Vehicle registry, certificate NFT and tax ledger in one contract.
///
/// Lifecycle:
///   1. An inspector approves an off-chain inspection on-chain (`approveInspection`), fixing the
///      applicant's address and the vehicle's specification.
///   2. Only that applicant can pay the registration fee (`payRegistrationFee`), which mints the
///      vehicle's certificate NFT to them. `ownerOf(tokenId)` is the single source of truth for
///      ownership.
///   3. Annual tax is computed on-chain from the configured schedule and paid per calendar year.
///   4. Ownership moves only through the official flow: the owner requests a transfer, an admin
///      approves it, and the buyer completes it by paying the transfer fee. Certificates are
///      otherwise non-transferable.
///
/// Prices are configured in PKR and converted to wei through one admin-set demo exchange rate.
/// No personal identity data (CNIC, name, email) is stored on-chain; chassis and engine numbers
/// are stored as keccak256 hashes.
contract TaxTronRegistry is ERC721URIStorage, AccessControlDefaultAdminRules, Pausable, ReentrancyGuard {
    using TaxMath for TaxMath.Band[];
    using TaxMath for TaxMath.AgeDiscount[];

    // ---------------------------------------------------------------------------------------
    // Roles and types
    // ---------------------------------------------------------------------------------------

    /// @notice Can approve and revoke inspections.
    bytes32 public constant INSPECTOR_ROLE = keccak256("INSPECTOR_ROLE");
    /// @notice Can attach certificate metadata (IPFS URIs). Held by the API's service wallet.
    bytes32 public constant REGISTRAR_ROLE = keccak256("REGISTRAR_ROLE");

    enum VehicleClass {
        Motorcycle,
        Car,
        SUV,
        Commercial
    }

    enum VehicleStatus {
        None,
        Active,
        Suspended
    }

    enum TransferState {
        None,
        Requested,
        Approved
    }

    struct VehicleSpec {
        string make;
        string model;
        string plate;
        uint16 modelYear;
        uint32 engineCC;
        VehicleClass vehicleClass;
        bytes32 chassisHash;
        bytes32 engineHash;
    }

    struct Vehicle {
        VehicleSpec spec;
        bytes32 inspectionId;
        uint16 registeredYear;
        uint64 registeredAt;
        VehicleStatus status;
    }

    struct InspectionApproval {
        address applicant;
        uint64 approvedAt;
        bool consumed;
        VehicleSpec spec;
    }

    struct PendingTransfer {
        address to;
        TransferState state;
        uint64 requestedAt;
    }

    // ---------------------------------------------------------------------------------------
    // Storage
    // ---------------------------------------------------------------------------------------

    address public treasury;
    /// @notice Demo exchange rate: how many wei one Pakistani rupee is worth.
    uint256 public weiPerPkr;
    uint256 public registrationFeePkr;
    uint256 public transferFeePkr;

    uint256 private _nextTokenId = 1;
    bool private _officialTransfer;

    mapping(uint256 tokenId => Vehicle) private _vehicles;
    mapping(bytes32 inspectionId => InspectionApproval) private _approvals;
    mapping(bytes32 inspectionId => uint256) public tokenOfInspection;
    mapping(bytes32 plateHash => uint256) public tokenOfPlate;
    mapping(bytes32 chassisHash => uint256) public tokenOfChassis;
    mapping(bytes32 plateHash => bytes32 inspectionId) private _plateReservedBy;
    mapping(bytes32 chassisHash => bytes32 inspectionId) private _chassisReservedBy;
    mapping(uint256 tokenId => mapping(uint16 year => bool)) public taxPaid;
    mapping(uint256 tokenId => uint256) public taxOverridePkr;
    mapping(uint256 tokenId => PendingTransfer) private _transfers;
    mapping(VehicleClass => TaxMath.Band[]) private _taxBands;
    TaxMath.AgeDiscount[] private _ageDiscounts;

    // ---------------------------------------------------------------------------------------
    // Events
    // ---------------------------------------------------------------------------------------

    event InspectionApproved(bytes32 indexed inspectionId, address indexed applicant, string plate);
    event InspectionRevoked(bytes32 indexed inspectionId);
    event VehicleRegistered(
        uint256 indexed tokenId,
        bytes32 indexed inspectionId,
        address indexed owner,
        string plate,
        uint256 feeWei
    );
    event TaxPaid(
        uint256 indexed tokenId,
        uint16 indexed year,
        address indexed payer,
        uint256 amountPkr,
        uint256 amountWei
    );
    event TransferRequested(uint256 indexed tokenId, address indexed from, address indexed to);
    event TransferApproved(uint256 indexed tokenId);
    event TransferCancelled(uint256 indexed tokenId, address indexed cancelledBy);
    event TransferCompleted(
        uint256 indexed tokenId, address indexed from, address indexed to, uint256 feeWei
    );
    event VehicleStatusChanged(uint256 indexed tokenId, VehicleStatus status, string reason);
    event TreasuryUpdated(address treasury);
    event ExchangeRateUpdated(uint256 weiPerPkr);
    event FeesUpdated(uint256 registrationFeePkr, uint256 transferFeePkr);
    event TaxBandsUpdated(VehicleClass indexed vehicleClass);
    event AgeDiscountsUpdated();
    event TaxOverrideSet(uint256 indexed tokenId, uint256 amountPkr);

    // ---------------------------------------------------------------------------------------
    // Errors
    // ---------------------------------------------------------------------------------------

    error ZeroAddress();
    error InvalidRate();
    error EmptyField();
    error InvalidEngineCC();
    error InvalidModelYear();
    error PlateUnavailable();
    error ChassisUnavailable();
    error AlreadyApproved(bytes32 inspectionId);
    error ApprovalNotFound(bytes32 inspectionId);
    error ApprovalAlreadyUsed(bytes32 inspectionId);
    error NotApplicant();
    error VehicleNotFound(uint256 tokenId);
    error NotVehicleOwner();
    error VehicleNotActive();
    error InvalidStatus();
    error TaxYearOutOfRange(uint16 year);
    error TaxAlreadyPaid(uint16 year);
    error OutstandingTax();
    error InvalidRecipient();
    error TransferAlreadyPending();
    error NoPendingTransfer();
    error TransferNotApproved();
    error NotTransferRecipient();
    error NotAuthorized();
    error InsufficientPayment(uint256 required, uint256 sent);
    error PaymentFailed(address to);
    error Soulbound();

    // ---------------------------------------------------------------------------------------
    // Construction
    // ---------------------------------------------------------------------------------------

    /// @param admin Initial default admin (two-step handover via AccessControlDefaultAdminRules).
    /// @param treasury_ Address that receives all fees and taxes.
    /// @param weiPerPkr_ Demo exchange rate, e.g. 1e12 means PKR 1,000,000 = 1 ETH.
    constructor(address admin, address treasury_, uint256 weiPerPkr_)
        ERC721("TaxTron Vehicle Certificate", "TTVC")
        AccessControlDefaultAdminRules(0, admin)
    {
        if (treasury_ == address(0)) revert ZeroAddress();
        if (weiPerPkr_ == 0) revert InvalidRate();
        treasury = treasury_;
        weiPerPkr = weiPerPkr_;
        registrationFeePkr = 5_000;
        transferFeePkr = 5_000;

        // Default schedule, carried over from the original TaxTron rules (PKR per year).
        _pushBand(VehicleClass.Motorcycle, 125, 800);
        _pushBand(VehicleClass.Motorcycle, 250, 1_200);
        _pushBand(VehicleClass.Motorcycle, type(uint32).max, 1_600);
        _pushBand(VehicleClass.Car, 1_000, 3_000);
        _pushBand(VehicleClass.Car, 1_600, 4_500);
        _pushBand(VehicleClass.Car, 2_000, 6_000);
        _pushBand(VehicleClass.Car, 3_000, 9_000);
        _pushBand(VehicleClass.Car, type(uint32).max, 12_000);
        _pushBand(VehicleClass.SUV, type(uint32).max, 8_000);
        _pushBand(VehicleClass.Commercial, type(uint32).max, 12_000);
        _ageDiscounts.push(TaxMath.AgeDiscount({olderThanYears: 5, discountBps: 2_000}));
        _ageDiscounts.push(TaxMath.AgeDiscount({olderThanYears: 10, discountBps: 3_000}));
    }

    // ---------------------------------------------------------------------------------------
    // Inspector actions
    // ---------------------------------------------------------------------------------------

    /// @notice Approve an inspection, reserving its plate and chassis for `applicant`.
    function approveInspection(bytes32 inspectionId, address applicant, VehicleSpec calldata spec)
        external
        onlyRole(INSPECTOR_ROLE)
        whenNotPaused
    {
        if (inspectionId == bytes32(0) || applicant == address(0)) revert ZeroAddress();
        if (_approvals[inspectionId].approvedAt != 0 || tokenOfInspection[inspectionId] != 0) {
            revert AlreadyApproved(inspectionId);
        }
        _validateSpec(spec);

        bytes32 plateHash = keccak256(bytes(spec.plate));
        if (tokenOfPlate[plateHash] != 0 || _plateReservedBy[plateHash] != bytes32(0)) {
            revert PlateUnavailable();
        }
        if (tokenOfChassis[spec.chassisHash] != 0 || _chassisReservedBy[spec.chassisHash] != bytes32(0)) {
            revert ChassisUnavailable();
        }

        _plateReservedBy[plateHash] = inspectionId;
        _chassisReservedBy[spec.chassisHash] = inspectionId;
        _approvals[inspectionId] =
            InspectionApproval({applicant: applicant, approvedAt: _now64(), consumed: false, spec: spec});

        emit InspectionApproved(inspectionId, applicant, spec.plate);
    }

    /// @notice Withdraw an approval that has not been paid for yet, releasing its reservations.
    function revokeApproval(bytes32 inspectionId) external onlyRole(INSPECTOR_ROLE) {
        InspectionApproval storage approval = _approvals[inspectionId];
        if (approval.approvedAt == 0) revert ApprovalNotFound(inspectionId);
        if (approval.consumed) revert ApprovalAlreadyUsed(inspectionId);

        delete _plateReservedBy[keccak256(bytes(approval.spec.plate))];
        delete _chassisReservedBy[approval.spec.chassisHash];
        delete _approvals[inspectionId];

        emit InspectionRevoked(inspectionId);
    }

    // ---------------------------------------------------------------------------------------
    // Citizen actions
    // ---------------------------------------------------------------------------------------

    /// @notice Pay the registration fee for an approved inspection and receive the certificate NFT.
    function payRegistrationFee(bytes32 inspectionId)
        external
        payable
        nonReentrant
        whenNotPaused
        returns (uint256 tokenId)
    {
        InspectionApproval storage approval = _approvals[inspectionId];
        if (approval.approvedAt == 0) revert ApprovalNotFound(inspectionId);
        if (approval.consumed) revert ApprovalAlreadyUsed(inspectionId);
        if (approval.applicant != msg.sender) revert NotApplicant();

        uint256 fee = registrationFeeWei();
        if (msg.value < fee) revert InsufficientPayment(fee, msg.value);

        approval.consumed = true;
        tokenId = _nextTokenId++;

        bytes32 plateHash = keccak256(bytes(approval.spec.plate));
        delete _plateReservedBy[plateHash];
        delete _chassisReservedBy[approval.spec.chassisHash];
        tokenOfPlate[plateHash] = tokenId;
        tokenOfChassis[approval.spec.chassisHash] = tokenId;
        tokenOfInspection[inspectionId] = tokenId;

        _vehicles[tokenId] = Vehicle({
            spec: approval.spec,
            inspectionId: inspectionId,
            registeredYear: currentYear(),
            registeredAt: _now64(),
            status: VehicleStatus.Active
        });

        emit VehicleRegistered(tokenId, inspectionId, msg.sender, approval.spec.plate, fee);
        _safeMint(msg.sender, tokenId);

        _settle(fee);
    }

    /// @notice Pay one calendar year's tax for a vehicle you own.
    function payTax(uint256 tokenId, uint16 year) external payable nonReentrant whenNotPaused {
        Vehicle storage vehicle = _requireVehicle(tokenId);
        if (ownerOf(tokenId) != msg.sender) revert NotVehicleOwner();
        if (year < vehicle.registeredYear || year > currentYear()) revert TaxYearOutOfRange(year);
        if (taxPaid[tokenId][year]) revert TaxAlreadyPaid(year);

        uint256 amountPkr = annualTaxPkr(tokenId, year);
        uint256 amountWei = pkrToWei(amountPkr);
        if (msg.value < amountWei) revert InsufficientPayment(amountWei, msg.value);

        taxPaid[tokenId][year] = true;
        emit TaxPaid(tokenId, year, msg.sender, amountPkr, amountWei);

        _settle(amountWei);
    }

    /// @notice Ask to transfer your vehicle to `to`. Needs admin approval, then the buyer completes it.
    function requestTransfer(uint256 tokenId, address to) external whenNotPaused {
        Vehicle storage vehicle = _requireVehicle(tokenId);
        address owner = ownerOf(tokenId);
        if (owner != msg.sender) revert NotVehicleOwner();
        if (to == address(0) || to == owner) revert InvalidRecipient();
        if (vehicle.status != VehicleStatus.Active) revert VehicleNotActive();
        if (hasOutstandingTax(tokenId)) revert OutstandingTax();
        if (_transfers[tokenId].state != TransferState.None) revert TransferAlreadyPending();

        _transfers[tokenId] = PendingTransfer({to: to, state: TransferState.Requested, requestedAt: _now64()});
        emit TransferRequested(tokenId, owner, to);
    }

    /// @notice Buyer completes an approved transfer by paying the transfer fee.
    function completeTransfer(uint256 tokenId) external payable nonReentrant whenNotPaused {
        Vehicle storage vehicle = _requireVehicle(tokenId);
        PendingTransfer memory pending = _transfers[tokenId];
        if (pending.state == TransferState.None) revert NoPendingTransfer();
        if (pending.to != msg.sender) revert NotTransferRecipient();
        if (pending.state != TransferState.Approved) revert TransferNotApproved();
        if (vehicle.status != VehicleStatus.Active) revert VehicleNotActive();
        if (hasOutstandingTax(tokenId)) revert OutstandingTax();

        uint256 fee = transferFeeWei();
        if (msg.value < fee) revert InsufficientPayment(fee, msg.value);

        address from = ownerOf(tokenId);
        delete _transfers[tokenId];

        _officialTransfer = true;
        _transfer(from, msg.sender, tokenId);
        _officialTransfer = false;

        emit TransferCompleted(tokenId, from, msg.sender, fee);
        _settle(fee);
    }

    /// @notice Cancel a pending transfer. Allowed for the current owner or an admin.
    function cancelTransfer(uint256 tokenId) external {
        _requireVehicle(tokenId);
        if (_transfers[tokenId].state == TransferState.None) revert NoPendingTransfer();
        if (ownerOf(tokenId) != msg.sender && !hasRole(DEFAULT_ADMIN_ROLE, msg.sender)) {
            revert NotAuthorized();
        }
        delete _transfers[tokenId];
        emit TransferCancelled(tokenId, msg.sender);
    }

    // ---------------------------------------------------------------------------------------
    // Admin and registrar actions
    // ---------------------------------------------------------------------------------------

    function approveTransfer(uint256 tokenId) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _requireVehicle(tokenId);
        PendingTransfer storage pending = _transfers[tokenId];
        if (pending.state != TransferState.Requested) revert NoPendingTransfer();
        pending.state = TransferState.Approved;
        emit TransferApproved(tokenId);
    }

    function setVehicleStatus(uint256 tokenId, VehicleStatus status, string calldata reason)
        external
        onlyRole(DEFAULT_ADMIN_ROLE)
    {
        Vehicle storage vehicle = _requireVehicle(tokenId);
        if (status == VehicleStatus.None) revert InvalidStatus();
        vehicle.status = status;
        emit VehicleStatusChanged(tokenId, status, reason);
    }

    function setTreasury(address treasury_) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (treasury_ == address(0)) revert ZeroAddress();
        treasury = treasury_;
        emit TreasuryUpdated(treasury_);
    }

    function setExchangeRate(uint256 weiPerPkr_) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (weiPerPkr_ == 0) revert InvalidRate();
        weiPerPkr = weiPerPkr_;
        emit ExchangeRateUpdated(weiPerPkr_);
    }

    function setFees(uint256 registrationFeePkr_, uint256 transferFeePkr_)
        external
        onlyRole(DEFAULT_ADMIN_ROLE)
    {
        registrationFeePkr = registrationFeePkr_;
        transferFeePkr = transferFeePkr_;
        emit FeesUpdated(registrationFeePkr_, transferFeePkr_);
    }

    function setTaxBands(VehicleClass vehicleClass, TaxMath.Band[] calldata bands)
        external
        onlyRole(DEFAULT_ADMIN_ROLE)
    {
        TaxMath.validateBands(bands);
        delete _taxBands[vehicleClass];
        for (uint256 i; i < bands.length; ++i) {
            _taxBands[vehicleClass].push(bands[i]);
        }
        emit TaxBandsUpdated(vehicleClass);
    }

    function setAgeDiscounts(TaxMath.AgeDiscount[] calldata discounts) external onlyRole(DEFAULT_ADMIN_ROLE) {
        TaxMath.validateDiscounts(discounts);
        delete _ageDiscounts;
        for (uint256 i; i < discounts.length; ++i) {
            _ageDiscounts.push(discounts[i]);
        }
        emit AgeDiscountsUpdated();
    }

    /// @notice Fix a vehicle's annual tax manually (0 returns it to the schedule).
    function setTaxOverride(uint256 tokenId, uint256 amountPkr) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _requireVehicle(tokenId);
        taxOverridePkr[tokenId] = amountPkr;
        emit TaxOverrideSet(tokenId, amountPkr);
    }

    function setTokenURI(uint256 tokenId, string calldata uri) external onlyRole(REGISTRAR_ROLE) {
        _requireVehicle(tokenId);
        _setTokenURI(tokenId, uri);
    }

    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    // ---------------------------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------------------------

    function currentYear() public view returns (uint16) {
        return TaxMath.yearOf(block.timestamp);
    }

    function pkrToWei(uint256 amountPkr) public view returns (uint256) {
        return amountPkr * weiPerPkr;
    }

    function registrationFeeWei() public view returns (uint256) {
        return pkrToWei(registrationFeePkr);
    }

    function transferFeeWei() public view returns (uint256) {
        return pkrToWei(transferFeePkr);
    }

    function totalRegistered() external view returns (uint256) {
        return _nextTokenId - 1;
    }

    function getVehicle(uint256 tokenId) external view returns (Vehicle memory) {
        return _requireVehicle(tokenId);
    }

    function getApproval(bytes32 inspectionId) external view returns (InspectionApproval memory) {
        return _approvals[inspectionId];
    }

    function getPendingTransfer(uint256 tokenId) external view returns (PendingTransfer memory) {
        return _transfers[tokenId];
    }

    function getTaxBands(VehicleClass vehicleClass) external view returns (TaxMath.Band[] memory) {
        return _taxBands[vehicleClass];
    }

    function getAgeDiscounts() external view returns (TaxMath.AgeDiscount[] memory) {
        return _ageDiscounts;
    }

    function isPlateAvailable(string calldata plate) external view returns (bool) {
        bytes32 plateHash = keccak256(bytes(plate));
        return tokenOfPlate[plateHash] == 0 && _plateReservedBy[plateHash] == bytes32(0);
    }

    function isChassisAvailable(bytes32 chassisHash) external view returns (bool) {
        return tokenOfChassis[chassisHash] == 0 && _chassisReservedBy[chassisHash] == bytes32(0);
    }

    /// @notice Annual tax in PKR for `year`, after the age discount or a manual override.
    function annualTaxPkr(uint256 tokenId, uint16 year) public view returns (uint256) {
        Vehicle storage vehicle = _requireVehicle(tokenId);
        uint256 manual = taxOverridePkr[tokenId];
        if (manual != 0) return manual;

        uint256 base = _taxBands[vehicle.spec.vehicleClass].bandAmount(vehicle.spec.engineCC);
        uint256 age = year > vehicle.spec.modelYear ? year - vehicle.spec.modelYear : 0;
        uint256 discountBps = _ageDiscounts.discountFor(age);
        return base * (TaxMath.MAX_BPS - discountBps) / TaxMath.MAX_BPS;
    }

    function quoteTaxWei(uint256 tokenId, uint16 year) external view returns (uint256) {
        return pkrToWei(annualTaxPkr(tokenId, year));
    }

    /// @notice Calendar years, from the registration year to now, whose tax is unpaid.
    function outstandingTaxYears(uint256 tokenId) public view returns (uint16[] memory unpaid) {
        Vehicle storage vehicle = _requireVehicle(tokenId);
        uint16 nowYear = currentYear();
        uint256 count = 0;
        for (uint16 y = vehicle.registeredYear; y <= nowYear; ++y) {
            if (!taxPaid[tokenId][y]) ++count;
        }
        unpaid = new uint16[](count);
        uint256 i = 0;
        for (uint16 y = vehicle.registeredYear; y <= nowYear; ++y) {
            if (!taxPaid[tokenId][y]) unpaid[i++] = y;
        }
    }

    function hasOutstandingTax(uint256 tokenId) public view returns (bool) {
        Vehicle storage vehicle = _requireVehicle(tokenId);
        uint16 nowYear = currentYear();
        for (uint16 y = vehicle.registeredYear; y <= nowYear; ++y) {
            if (!taxPaid[tokenId][y]) return true;
        }
        return false;
    }

    // ---------------------------------------------------------------------------------------
    // Soulbound certificate: only the official transfer flow can move a token
    // ---------------------------------------------------------------------------------------

    function approve(address, uint256) public pure override(ERC721, IERC721) {
        revert Soulbound();
    }

    function setApprovalForAll(address, bool) public pure override(ERC721, IERC721) {
        revert Soulbound();
    }

    function _update(address to, uint256 tokenId, address auth) internal override(ERC721) returns (address) {
        address from = _ownerOf(tokenId);
        if (from != address(0) && !_officialTransfer) revert Soulbound();
        return super._update(to, tokenId, auth);
    }

    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(ERC721URIStorage, AccessControlDefaultAdminRules)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }

    // ---------------------------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------------------------

    function _requireVehicle(uint256 tokenId) internal view returns (Vehicle storage vehicle) {
        vehicle = _vehicles[tokenId];
        if (vehicle.status == VehicleStatus.None) revert VehicleNotFound(tokenId);
    }

    function _validateSpec(VehicleSpec calldata spec) internal view {
        if (bytes(spec.make).length == 0 || bytes(spec.model).length == 0 || bytes(spec.plate).length == 0) {
            revert EmptyField();
        }
        if (spec.chassisHash == bytes32(0) || spec.engineHash == bytes32(0)) revert EmptyField();
        if (spec.engineCC == 0) revert InvalidEngineCC();
        if (spec.modelYear < 1950 || spec.modelYear > currentYear() + 1) revert InvalidModelYear();
    }

    /// @dev uint64 seconds overflow in ~584 billion years.
    function _now64() private view returns (uint64) {
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint64(block.timestamp);
    }

    function _pushBand(VehicleClass vehicleClass, uint32 maxEngineCC, uint64 amountPkr) private {
        _taxBands[vehicleClass].push(TaxMath.Band({maxEngineCC: maxEngineCC, amountPkr: amountPkr}));
    }

    /// @dev Send `due` to the treasury and refund any overpayment. Called after all state changes.
    function _settle(uint256 due) private {
        _send(treasury, due);
        uint256 excess = msg.value - due;
        if (excess != 0) _send(msg.sender, excess);
    }

    /// @dev `to` is only ever the admin-set treasury or `msg.sender` (refunds), never caller-chosen.
    function _send(address to, uint256 amount) private {
        if (amount == 0) return;
        // forge-lint: disable-next-line(arbitrary-send-eth)
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert PaymentFailed(to);
    }
}
