#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Ledger},
    vec, Address, Env, String,
};

const RES: u64 = 300;
const T0: u64 = 1_797_582_300; // 18 Dec 2026 08:25 UTC, a 300 s boundary

fn err(e: Error) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(e as u32)
}

fn brl() -> Asset {
    Asset::Other(symbol_short!("BRL"))
}
fn mxn() -> Asset {
    Asset::Other(symbol_short!("MXN"))
}

fn setup() -> (Env, MirrorOracleClient<'static>, Address) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0 + 60);
    let admin = Address::generate(&env);
    let id = env.register(
        MirrorOracle,
        (
            admin.clone(),
            Asset::Other(symbol_short!("USD")),
            14u32,
            RES as u32,
            vec![&env, brl(), mxn(), brl()],
            String::from_str(&env, "Reflector FX mainnet"),
        ),
    );
    let client = MirrorOracleClient::new(&env, &id);
    (env, client, admin)
}

#[test]
fn config_matches_reflector_shape() {
    let (env, c, admin) = setup();
    assert_eq!(c.admin(), admin);
    assert_eq!(c.base(), Asset::Other(symbol_short!("USD")));
    assert_eq!(c.decimals(), 14);
    assert_eq!(c.resolution(), 300);
    assert_eq!(c.assets(), vec![&env, brl(), mxn()]); // duplicate dropped
    assert_eq!(c.last_timestamp(), 0);
    assert_eq!(c.lastprice(&brl()), None);
    assert_eq!(c.prices(&brl(), &5), None);
}

#[test]
fn stores_and_reads_prices() {
    let (env, c, _) = setup();
    c.set_prices(
        &T0,
        &vec![&env, brl(), mxn()],
        &vec![&env, 17_480_497_446_011i128, 5_030_418_159_521],
    );

    assert_eq!(c.last_timestamp(), T0);
    assert_eq!(
        c.lastprice(&brl()),
        Some(PriceData {
            price: 17_480_497_446_011,
            timestamp: T0
        })
    );
    // Any timestamp inside the period maps to the period start.
    assert_eq!(c.price(&mxn(), &(T0 + 299)).unwrap().timestamp, T0);
    assert_eq!(c.price(&mxn(), &(T0 - 1)), None);
}

#[test]
fn prices_newest_first_and_skips_gaps() {
    let (env, c, _) = setup();
    env.ledger().set_timestamp(T0 + 10 * RES);
    for (i, p) in [(0u64, 100i128), (1, 101), (3, 103)] {
        c.set_prices(&(T0 + i * RES), &vec![&env, brl()], &vec![&env, p]);
    }
    let got = c.prices(&brl(), &4).unwrap();
    let ts: std::vec::Vec<u64> = got.iter().map(|d| d.timestamp).collect();
    assert_eq!(ts, [T0 + 3 * RES, T0 + RES, T0]); // period T0+2*RES was missed
    assert_eq!(c.prices(&brl(), &1).unwrap().len(), 1);
    assert_eq!(c.prices(&brl(), &(MAX_RECORDS + 1)), None);
    assert_eq!(c.prices(&mxn(), &4), None); // asset never priced
}

#[test]
fn rejects_unaligned_old_or_future_timestamps() {
    let (env, c, _) = setup();
    let a = vec![&env, brl()];
    let p = vec![&env, 1i128];
    assert_eq!(
        c.try_set_prices(&(T0 + 1), &a, &p),
        Err(Ok(err(Error::InvalidTimestamp)))
    );
    assert_eq!(
        c.try_set_prices(&(T0 + RES), &a, &p),
        Err(Ok(err(Error::InvalidTimestamp)))
    ); // future
    c.set_prices(&T0, &a, &p);
    assert_eq!(
        c.try_set_prices(&T0, &a, &p),
        Err(Ok(err(Error::InvalidTimestamp)))
    ); // not newer
    assert_eq!(
        c.try_set_prices(&(T0 - RES), &a, &p),
        Err(Ok(err(Error::InvalidTimestamp)))
    );
}

#[test]
fn rejects_bad_updates() {
    let (env, c, _) = setup();
    let ars = Asset::Other(symbol_short!("ARS"));
    assert_eq!(
        c.try_set_prices(&T0, &vec![&env, ars.clone()], &vec![&env, 1i128]),
        Err(Ok(err(Error::AssetMissing)))
    );
    assert_eq!(
        c.try_set_prices(&T0, &vec![&env, brl()], &vec![&env, 0i128]),
        Err(Ok(err(Error::InvalidPricesUpdate)))
    );
    assert_eq!(
        c.try_set_prices(&T0, &vec![&env, brl(), mxn()], &vec![&env, 1i128]),
        Err(Ok(err(Error::InvalidPricesUpdate)))
    );
    c.add_assets(&vec![&env, ars.clone()]);
    c.set_prices(
        &T0,
        &vec![&env, ars.clone()],
        &vec![&env, 61_747_425_085i128],
    );
    assert_eq!(c.lastprice(&ars).unwrap().price, 61_747_425_085);
    assert_eq!(
        c.try_add_assets(&vec![&env, ars]),
        Err(Ok(err(Error::AssetAlreadyExists)))
    );
}

#[test]
fn only_admin_can_write() {
    let (env, c, admin) = setup();
    env.set_auths(&[]); // stop mocking auth
    assert!(c
        .try_set_prices(&T0, &vec![&env, brl()], &vec![&env, 1i128])
        .is_err());

    env.mock_all_auths();
    c.set_prices(&T0, &vec![&env, brl()], &vec![&env, 1i128]);
    let auths = env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, admin);
}

#[test]
fn only_admin_can_add_assets() {
    let (env, c, admin) = setup();
    let ars = Asset::Other(symbol_short!("ARS"));
    env.set_auths(&[]);
    assert!(c.try_add_assets(&vec![&env, ars.clone()]).is_err());
    env.mock_all_auths();
    c.add_assets(&vec![&env, ars]);
    assert_eq!(env.auths()[0].0, admin);
}
