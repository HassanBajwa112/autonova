// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {TaxTronRegistry} from "../src/TaxTronRegistry.sol";

/// @notice Deploys TaxTronRegistry and assigns demo roles.
///
/// Local defaults use the standard development mnemonic that the local chain is started with
/// ("myth like bonus ..."). Those keys are public: never use them outside a local chain.
///   account 0  admin + inspector   (sign in to the admin console with this wallet)
///   account 1  treasury            (receives all fees and taxes)
///   account 4  inspector           (a second, inspector-only demo wallet)
///   account 9  registrar           (the API's service wallet; attaches certificate metadata)
///
/// Override any of them with env vars: DEPLOYER_PRIVATE_KEY, TREASURY, INSPECTOR, REGISTRAR,
/// WEI_PER_PKR.
contract Deploy is Script {
    uint256 internal constant LOCAL_ADMIN_KEY = 0x4f3edf983ac636a65a842ce7c78d9aa706d3b113bce9c46f30d7d21715b23b1d;
    address internal constant LOCAL_TREASURY = 0xFFcf8FDEE72ac11b5c542428B35EEF5769C409f0;
    address internal constant LOCAL_REGISTRAR = 0x1dF62f291b2E969fB0849d99D9Ce41e2F137006e;
    address internal constant LOCAL_INSPECTOR = 0xd03ea8624C8C5987235048901fB614fDcA89b117;

    function run() external returns (TaxTronRegistry registry) {
        uint256 deployerKey = vm.envOr("DEPLOYER_PRIVATE_KEY", LOCAL_ADMIN_KEY);
        address admin = vm.addr(deployerKey);
        address treasury = vm.envOr("TREASURY", LOCAL_TREASURY);
        address inspector = vm.envOr("INSPECTOR", admin);
        address registrar = vm.envOr("REGISTRAR", LOCAL_REGISTRAR);
        // Demo rate: PKR 1,000,000 = 1 ETH, so the PKR 5,000 registration fee costs 0.005 ETH.
        uint256 weiPerPkr = vm.envOr("WEI_PER_PKR", uint256(1e12));

        vm.startBroadcast(deployerKey);
        registry = new TaxTronRegistry(admin, treasury, weiPerPkr);
        registry.grantRole(registry.INSPECTOR_ROLE(), inspector);
        if (block.chainid == 31337) registry.grantRole(registry.INSPECTOR_ROLE(), LOCAL_INSPECTOR);
        registry.grantRole(registry.REGISTRAR_ROLE(), registrar);
        vm.stopBroadcast();

        console.log("TaxTronRegistry:", address(registry));
        console.log("admin:          ", admin);
        console.log("inspector:      ", inspector);
        console.log("registrar:      ", registrar);
        console.log("treasury:       ", treasury);
    }
}
