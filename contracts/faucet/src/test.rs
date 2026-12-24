#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, Env,
};

const NOW: u64 = 1_798_000_000;
const DAY: u64 = 86_400;
const AMOUNT: i128 = 10_000_000_000; // 1,000 TUSD at 7 decimals

fn setup(funded: i128) -> (Env, FaucetClient<'static>, TokenClient<'static>) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(NOW);
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let id = env.register(Faucet, (sac.address(), AMOUNT, DAY));
    StellarAssetClient::new(&env, &sac.address()).mint(&id, &funded);
    let faucet = FaucetClient::new(&env, &id);
    let token = TokenClient::new(&env, &sac.address());
    (env, faucet, token)
}

fn too_soon() -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(Error::TooSoon as u32)
}

#[test]
fn pays_once_per_cooldown_per_account() {
    let (env, faucet, token) = setup(10 * AMOUNT);
    let (a, b) = (Address::generate(&env), Address::generate(&env));
    assert_eq!(faucet.next_drip(&a), 0);
    assert_eq!(faucet.drip(&a), AMOUNT);
    assert_eq!(faucet.next_drip(&a), NOW + DAY);
    assert_eq!(faucet.try_drip(&a), Err(Ok(too_soon())));
    faucet.drip(&b); // another account has its own cooldown

    env.ledger().set_timestamp(NOW + DAY - 1);
    assert_eq!(faucet.try_drip(&a), Err(Ok(too_soon())));
    env.ledger().set_timestamp(NOW + DAY);
    faucet.drip(&a);
    assert_eq!(token.balance(&a), 2 * AMOUNT);
    assert_eq!(token.balance(&b), AMOUNT);
}

#[test]
fn the_account_must_sign() {
    let (env, faucet, _) = setup(AMOUNT);
    let a = Address::generate(&env);
    env.set_auths(&[]);
    assert!(faucet.try_drip(&a).is_err());
    assert_eq!(faucet.next_drip(&a), 0);
}

#[test]
fn an_empty_faucet_does_not_use_up_a_turn() {
    let (env, faucet, _) = setup(AMOUNT - 1);
    let a = Address::generate(&env);
    assert!(faucet.try_drip(&a).is_err());
    assert_eq!(faucet.next_drip(&a), 0);
}

#[test]
#[should_panic]
fn a_zero_amount_is_refused() {
    let env = Env::default();
    env.register(Faucet, (Address::generate(&env), 0i128, DAY));
}
