#![cfg(test)]
extern crate std;

use super::*;
use mirror_oracle::{Asset as OAsset, MirrorOracle, MirrorOracleClient};
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Env, String,
};

const RES: u64 = 300;
const T0: u64 = 1_797_582_300; // aligned to 300 s
const CLOSE: u64 = T0 + 1_800;
const SETTLE: u64 = T0 + 3_600; // averaged periods: SETTLE-600, SETTLE-300, SETTLE
const UNIT: i128 = 1_0000000; // 1 token at 7 decimals
const PAYOUT: i128 = 10 * UNIT;
/// 1/5.55 USD per BRL at 14 decimals: "USD/BRL below 5.55" pays when the price is Above.
const STRIKE: i128 = 18_018_018_018_018;
const FEE_BPS: u32 = 100;

struct T {
    env: Env,
    c: CoverContractClient<'static>,
    oracle: MirrorOracleClient<'static>,
    token: TokenClient<'static>,
    fee_to: Address,
}

fn err(e: Error) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(e as u32)
}

fn setup() -> T {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);
    let fee_to = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let oracle_id = env.register(
        MirrorOracle,
        (
            Address::generate(&env),
            OAsset::Other(symbol_short!("USD")),
            14u32,
            RES as u32,
            vec![&env, OAsset::Other(symbol_short!("BRL"))],
            String::from_str(&env, "test"),
        ),
    );
    let id = env.register(
        CoverContract,
        (sac.address(), oracle_id.clone(), FEE_BPS, fee_to.clone()),
    );
    T {
        c: CoverContractClient::new(&env, &id),
        oracle: MirrorOracleClient::new(&env, &oracle_id),
        token: TokenClient::new(&env, &sac.address()),
        fee_to,
        env,
    }
}

impl T {
    fn params(&self) -> SeriesParams {
        SeriesParams {
            currency: symbol_short!("BRL"),
            strike: STRIKE,
            pays_if: PaysIf::Above,
            payout: PAYOUT,
            close_at: CLOSE,
            settle_at: SETTLE,
            twap_records: 3,
            min_records: 2,
        }
    }

    fn user(&self, tokens: i128) -> Address {
        let a = Address::generate(&self.env);
        StellarAssetClient::new(&self.env, &self.token.address).mint(&a, &(tokens * UNIT));
        a
    }

    fn bal(&self, a: &Address) -> i128 {
        self.token.balance(a)
    }

    fn at(&self, ts: u64) {
        self.env.ledger().set_timestamp(ts);
    }

    fn prices(&self, points: &[(u64, i128)]) {
        for &(ts, p) in points {
            if self.env.ledger().timestamp() < ts {
                self.at(ts);
            }
            self.oracle.set_prices(
                &ts,
                &vec![&self.env, OAsset::Other(symbol_short!("BRL"))],
                &vec![&self.env, p],
            );
        }
    }

    fn window(&self, p: i128) {
        self.prices(&[(SETTLE - 2 * RES, p), (SETTLE - RES, p), (SETTLE, p)]);
    }

    fn settle_with(&self, id: u64, p: i128) -> Outcome {
        self.window(p);
        self.at(SETTLE + SETTLE_DELAY);
        self.c.settle(&id)
    }
}

/// Two sellers, two buyers, one series: returns (series, offer1, offer2, s1, s2, a, b).
#[allow(clippy::type_complexity)]
fn market(t: &T) -> (u64, u64, u64, Address, Address, Address, Address) {
    let series = t.c.create_series(&t.params());
    let (s1, s2) = (t.user(1000), t.user(1000));
    let (a, b) = (t.user(100), t.user(100));
    let o1 = t.c.offer(&s1, &series, &(2 * UNIT), &10); // 10 contracts at 2.00
    let o2 = t.c.offer(&s2, &series, &(15 * UNIT / 10), &5); // 5 contracts at 1.50
    t.c.buy(&a, &o1, &3);
    t.c.buy(&b, &o2, &5);
    t.c.buy(&b, &o1, &1);
    (series, o1, o2, s1, s2, a, b)
}

#[test]
fn collateral_and_premiums_are_held_until_settlement() {
    let t = setup();
    let (series, o1, o2, s1, _s2, a, b) = market(&t);
    // Collateral: 15 contracts × 10. Premiums: 4 × 2.00 + 5 × 1.50.
    assert_eq!(t.bal(&t.c.address), 150 * UNIT + 8 * UNIT + 75 * UNIT / 10);
    assert_eq!(t.bal(&s1), 1000 * UNIT - 100 * UNIT);
    assert_eq!(t.bal(&a), 100 * UNIT - 6 * UNIT);
    assert_eq!(t.c.cover(&o1, &b), Some(Cover { quantity: 1, paid: false }));
    assert_eq!(t.c.covers_of(&b), vec![&t.env, o2, o1]);
    assert_eq!(t.c.series_offers(&series), vec![&t.env, o1, o2]);
    assert_eq!(t.c.offer_info(&o1).sold, 4);
    let _ = a;
}

#[test]
fn triggered_pays_buyers_and_sellers_keep_premiums() {
    let t = setup();
    let (series, o1, o2, s1, s2, a, b) = market(&t);
    assert_eq!(t.settle_with(series, STRIKE + 1), Outcome::Triggered);

    assert_eq!(t.c.claim(&a, &o1), 30 * UNIT);
    assert_eq!(t.c.claim(&b, &o2), 50 * UNIT);
    assert_eq!(t.c.claim(&b, &o1), 10 * UNIT);
    assert_eq!(t.bal(&a), 100 * UNIT - 6 * UNIT + 30 * UNIT);

    // Seller 1: premiums 8.00 less 1% fee, plus 6 unsold contracts' collateral.
    assert_eq!(t.c.withdraw(&o1), 8 * UNIT - 8 * UNIT / 100 + 60 * UNIT);
    // Seller 2: sold out, so premiums only.
    let p2 = 75 * UNIT / 10;
    assert_eq!(t.c.withdraw(&o2), p2 - p2 / 100);
    assert_eq!(t.bal(&s1), 1000 * UNIT - 100 * UNIT + 8 * UNIT - 8 * UNIT / 100 + 60 * UNIT);
    assert_eq!(t.bal(&s2), 1000 * UNIT - 50 * UNIT + p2 - p2 / 100);
    assert_eq!(t.bal(&t.fee_to), 8 * UNIT / 100 + p2 / 100);
    assert_eq!(t.bal(&t.c.address), 0);

    assert_eq!(t.c.try_claim(&a, &o1), Err(Ok(err(Error::AlreadyPaid))));
    assert_eq!(t.c.try_withdraw(&o1), Err(Ok(err(Error::AlreadyPaid))));
}

#[test]
fn not_triggered_returns_collateral_and_premiums_to_sellers() {
    let t = setup();
    let (series, o1, o2, s1, _s2, a, b) = market(&t);
    assert_eq!(t.settle_with(series, STRIKE - 1), Outcome::NotTriggered);
    assert_eq!(t.c.try_claim(&a, &o1), Err(Ok(err(Error::NothingToClaim))));
    assert_eq!(t.c.withdraw(&o1), 100 * UNIT + 8 * UNIT - 8 * UNIT / 100);
    t.c.withdraw(&o2);
    assert_eq!(t.bal(&s1), 1000 * UNIT + 8 * UNIT - 8 * UNIT / 100);
    assert_eq!(t.bal(&b), 100 * UNIT - 75 * UNIT / 10 - 2 * UNIT);
    assert_eq!(t.bal(&t.c.address), 0);
}

#[test]
fn void_refunds_everyone_without_fee() {
    let t = setup();
    let (series, o1, o2, s1, s2, a, b) = market(&t);
    t.at(SETTLE + SETTLE_DELAY);
    assert_eq!(t.c.try_settle(&series), Err(Ok(err(Error::NotReady))));
    t.at(SETTLE + VOID_AFTER);
    assert_eq!(t.c.settle(&series), Outcome::Void);
    assert_eq!(t.c.claim(&a, &o1), 6 * UNIT);
    t.c.claim(&b, &o1);
    t.c.claim(&b, &o2);
    t.c.withdraw(&o1);
    t.c.withdraw(&o2);
    for (who, start) in [(&s1, 1000), (&s2, 1000), (&a, 100), (&b, 100)] {
        assert_eq!(t.bal(who), start * UNIT);
    }
    assert_eq!(t.bal(&t.fee_to), 0);
    assert_eq!(t.bal(&t.c.address), 0);
}

#[test]
fn cancel_returns_only_unsold_collateral() {
    let t = setup();
    let (series, o1, _o2, s1, _s2, _a, _b) = market(&t);
    assert_eq!(t.c.cancel(&o1), 60 * UNIT); // 10 offered, 4 sold
    assert_eq!(t.c.offer_info(&o1).quantity, 4);
    assert_eq!(t.c.try_cancel(&o1), Err(Ok(err(Error::NothingToCancel))));
    let c = t.user(100);
    assert_eq!(t.c.try_buy(&c, &o1, &1), Err(Ok(err(Error::NotEnoughLeft))));

    t.settle_with(series, STRIKE - 1);
    assert_eq!(t.c.withdraw(&o1), 40 * UNIT + 8 * UNIT - 8 * UNIT / 100);
    assert_eq!(t.bal(&s1), 1000 * UNIT + 8 * UNIT - 8 * UNIT / 100);

    let t2 = setup();
    let (series2, o, _, _, _, _, _) = market(&t2);
    t2.settle_with(series2, STRIKE + 1);
    assert_eq!(t2.c.try_cancel(&o), Err(Ok(err(Error::AlreadySettled))));
}

#[test]
fn an_offer_with_nothing_left_still_withdraws_cleanly() {
    let t = setup();
    let series = t.c.create_series(&t.params());
    let s = t.user(100);
    let o = t.c.offer(&s, &series, &UNIT, &2);
    t.c.cancel(&o);
    t.settle_with(series, STRIKE + 1);
    assert_eq!(t.c.withdraw(&o), 0);
    assert_eq!(t.bal(&s), 100 * UNIT);
}

#[test]
fn offer_rules() {
    let t = setup();
    let series = t.c.create_series(&t.params());
    let s = t.user(10_000);
    let bad = Err(Ok(err(Error::InvalidParams)));
    assert_eq!(t.c.try_offer(&s, &series, &UNIT, &0), bad);
    assert_eq!(t.c.try_offer(&s, &series, &0, &1), bad);
    assert_eq!(t.c.try_offer(&s, &series, &PAYOUT, &1), bad); // premium must be below payout
    assert!(t.c.try_offer(&s, &series, &(PAYOUT - 1), &1).is_ok());
    assert_eq!(t.c.try_offer(&s, &9, &UNIT, &1), Err(Ok(err(Error::SeriesNotFound))));
    let poor = t.user(5);
    assert!(t.c.try_offer(&poor, &series, &UNIT, &1).is_err()); // can't lock 10
    for _ in 1..MAX_OFFERS_PER_SERIES {
        t.c.offer(&s, &series, &UNIT, &1);
    }
    assert_eq!(t.c.try_offer(&s, &series, &UNIT, &1), Err(Ok(err(Error::TooManyOffers))));
    t.at(CLOSE);
    let other = t.c.create_series(&SeriesParams { close_at: CLOSE + 1, ..t.params() });
    t.at(CLOSE + 1);
    assert_eq!(t.c.try_offer(&s, &other, &UNIT, &1), Err(Ok(err(Error::Closed))));
}

#[test]
fn buy_rules() {
    let t = setup();
    let series = t.c.create_series(&t.params());
    let (s, a) = (t.user(1000), t.user(100));
    let o = t.c.offer(&s, &series, &(2 * UNIT), &3);
    assert_eq!(t.c.try_buy(&a, &o, &0), Err(Ok(err(Error::InvalidParams))));
    assert_eq!(t.c.try_buy(&a, &o, &4), Err(Ok(err(Error::NotEnoughLeft))));
    assert_eq!(t.c.try_buy(&s, &o, &1), Err(Ok(err(Error::OwnOffer))));
    assert_eq!(t.c.try_buy(&a, &7, &1), Err(Ok(err(Error::OfferNotFound))));
    t.c.buy(&a, &o, &1);
    t.c.buy(&a, &o, &2); // adds to the same cover, listed once
    assert_eq!(t.c.cover(&o, &a).unwrap().quantity, 3);
    assert_eq!(t.c.covers_of(&a).len(), 1);
    assert_eq!(t.c.try_buy(&t.user(100), &o, &1), Err(Ok(err(Error::NotEnoughLeft))));
    let o2 = t.c.offer(&s, &series, &(2 * UNIT), &3);
    let poor = t.user(1);
    assert!(t.c.try_buy(&poor, &o2, &1).is_err()); // can't pay 2
    assert_eq!(t.c.cover(&o2, &poor), None);
    t.at(CLOSE);
    assert_eq!(t.c.try_buy(&a, &o2, &1), Err(Ok(err(Error::Closed))));
}

#[test]
fn claim_and_withdraw_need_settlement_and_a_position() {
    let t = setup();
    let (series, o1, _o2, _s1, _s2, a, _b) = market(&t);
    assert_eq!(t.c.try_claim(&a, &o1), Err(Ok(err(Error::NotSettled))));
    assert_eq!(t.c.try_withdraw(&o1), Err(Ok(err(Error::NotSettled))));
    t.settle_with(series, STRIKE + 1);
    let stranger = Address::generate(&t.env);
    assert_eq!(t.c.try_claim(&stranger, &o1), Err(Ok(err(Error::NoCover))));
    assert_eq!(t.c.try_claim(&a, &99), Err(Ok(err(Error::OfferNotFound))));
}

#[test]
fn anyone_can_trigger_payouts_but_money_goes_to_the_owner() {
    let t = setup();
    let (series, o1, _o2, s1, _s2, a, _b) = market(&t);
    t.settle_with(series, STRIKE + 1);
    t.env.set_auths(&[]); // nobody signs
    let before = t.bal(&a);
    t.c.claim(&a, &o1);
    assert_eq!(t.bal(&a), before + 30 * UNIT);
    let before = t.bal(&s1);
    t.c.withdraw(&o1);
    assert!(t.bal(&s1) > before);
}

#[test]
fn sellers_and_buyers_must_sign() {
    let t = setup();
    let series = t.c.create_series(&t.params());
    let (s, a) = (t.user(1000), t.user(100));
    t.env.set_auths(&[]);
    assert!(t.c.try_offer(&s, &series, &UNIT, &1).is_err());
    t.env.mock_all_auths();
    let o = t.c.offer(&s, &series, &UNIT, &2);
    assert_eq!(t.env.auths()[0].0, s);
    t.env.set_auths(&[]);
    assert!(t.c.try_buy(&a, &o, &1).is_err());
    assert!(t.c.try_cancel(&o).is_err());
    t.env.mock_all_auths();
    t.c.buy(&a, &o, &1);
    assert_eq!(t.env.auths()[0].0, a);
    t.c.cancel(&o);
    assert_eq!(t.env.auths()[0].0, s);
}

#[test]
fn creating_a_series_needs_no_signature() {
    let t = setup();
    t.env.set_auths(&[]);
    assert_eq!(t.c.create_series(&t.params()), 0);
    assert_eq!(t.c.series_count(), 1);
}

#[test]
fn series_validation() {
    let t = setup();
    let bad = |f: fn(&mut SeriesParams)| {
        let mut p = t.params();
        f(&mut p);
        t.c.try_create_series(&p)
    };
    let invalid = Err(Ok(err(Error::InvalidParams)));
    assert_eq!(bad(|p| p.strike = 0), invalid);
    assert_eq!(bad(|p| p.payout = 0), invalid);
    assert_eq!(bad(|p| p.close_at = T0), invalid); // already closed
    assert_eq!(bad(|p| p.settle_at += 1), invalid); // not on an oracle period
    assert_eq!(bad(|p| p.twap_records = 0), invalid);
    // The averaging cap, with close_at early enough that only the cap is wrong.
    let long = |n: u32| SeriesParams {
        twap_records: n,
        settle_at: CLOSE + (n as u64 - 1) * RES,
        ..t.params()
    };
    assert_eq!(t.c.try_create_series(&long(MAX_TWAP_RECORDS + 1)), invalid);
    assert!(t.c.try_create_series(&long(MAX_TWAP_RECORDS)).is_ok());
    assert_eq!(bad(|p| p.min_records = 0), invalid);
    assert_eq!(bad(|p| p.min_records = 4), invalid);
    // Closing after the first averaged period (SETTLE - 2 * RES) would let people
    // buy with part of the settlement price already public.
    assert_eq!(bad(|p| p.close_at = SETTLE - 2 * RES + 1), invalid);
    assert_eq!(bad(|p| p.close_at = SETTLE), invalid);
    assert_eq!(bad(|p| p.settle_at = p.close_at - RES), invalid);
    assert!(t.c.try_create_series(&SeriesParams { close_at: SETTLE - 2 * RES, ..t.params() }).is_ok());
    assert_eq!(t.c.try_series(&99), Err(Ok(err(Error::SeriesNotFound))));
}

#[test]
fn settlement_uses_only_the_window_and_ties_never_pay() {
    let t = setup();
    let id = t.c.create_series(&t.params());
    t.prices(&[
        (SETTLE - 2 * RES, STRIKE + 300),
        (SETTLE - RES, STRIKE - 100),
        (SETTLE, STRIKE + 100),
        (SETTLE + RES, 1), // after the window: ignored
    ]);
    t.at(SETTLE + SETTLE_DELAY);
    assert_eq!(t.c.settle(&id), Outcome::Triggered);
    assert_eq!(t.c.series(&id).settle_price, STRIKE + 100);
    assert_eq!(t.c.series(&id).records_used, 3);
    assert_eq!(t.c.try_settle(&id), Err(Ok(err(Error::AlreadySettled))));

    for pays_if in [PaysIf::Above, PaysIf::Below] {
        let t = setup();
        let id = t.c.create_series(&SeriesParams { pays_if, ..t.params() });
        assert_eq!(t.settle_with(id, STRIKE), Outcome::NotTriggered);
    }
    let t = setup();
    let id = t.c.create_series(&SeriesParams { pays_if: PaysIf::Below, ..t.params() });
    assert_eq!(t.settle_with(id, STRIKE - 1), Outcome::Triggered);
}

#[test]
fn settle_waits_for_the_delay_even_with_full_data() {
    let t = setup();
    let id = t.c.create_series(&t.params());
    t.window(STRIKE + 1);
    t.at(SETTLE + SETTLE_DELAY - 1);
    assert_eq!(t.c.try_settle(&id), Err(Ok(err(Error::NotReady))));
    t.at(SETTLE + SETTLE_DELAY);
    assert_eq!(t.c.settle(&id), Outcome::Triggered);
}

#[test]
fn too_few_periods_waits_then_voids() {
    let t = setup();
    let id = t.c.create_series(&t.params());
    t.prices(&[(SETTLE, STRIKE + 1)]); // 1 of 3 periods; min_records is 2
    t.at(SETTLE + VOID_AFTER - 1);
    assert_eq!(t.c.try_settle(&id), Err(Ok(err(Error::NotReady))));
    t.at(SETTLE + VOID_AFTER);
    assert_eq!(t.c.settle(&id), Outcome::Void);
}

/// An oracle that answers every query with the previous period's price, to check
/// that settlement only accepts the exact period it asked for.
mod shifted {
    use crate::{Asset, PriceData};
    use soroban_sdk::{contract, contractimpl, Env};

    #[contract]
    pub struct ShiftedOracle;

    #[contractimpl]
    impl ShiftedOracle {
        pub fn resolution(_env: Env) -> u32 {
            300
        }
        pub fn price(_env: Env, _asset: Asset, timestamp: u64) -> Option<PriceData> {
            Some(PriceData { price: i128::MAX / 4, timestamp: timestamp - 300 })
        }
    }
}

#[test]
fn settlement_rejects_prices_from_other_periods() {
    let env = Env::default();
    env.ledger().set_timestamp(T0);
    let a = Address::generate(&env);
    let oracle = env.register(shifted::ShiftedOracle, ());
    let id = env.register(CoverContract, (a.clone(), oracle, FEE_BPS, a));
    let c = CoverContractClient::new(&env, &id);
    let series = c.create_series(&SeriesParams {
        currency: symbol_short!("BRL"),
        strike: STRIKE,
        pays_if: PaysIf::Above,
        payout: PAYOUT,
        close_at: CLOSE,
        settle_at: SETTLE,
        twap_records: 3,
        min_records: 2,
    });
    env.ledger().set_timestamp(SETTLE + SETTLE_DELAY);
    assert_eq!(c.try_settle(&series), Err(Ok(err(Error::NotReady))));
    env.ledger().set_timestamp(SETTLE + VOID_AFTER);
    assert_eq!(c.settle(&series), Outcome::Void);
}

#[test]
#[should_panic]
fn fee_above_cap_is_refused() {
    let env = Env::default();
    let a = Address::generate(&env);
    env.register(CoverContract, (a.clone(), a.clone(), MAX_FEE_BPS + 1, a));
}

#[test]
fn fee_at_cap_is_accepted() {
    let env = Env::default();
    let a = Address::generate(&env);
    let id = env.register(CoverContract, (a.clone(), a.clone(), MAX_FEE_BPS, a));
    assert_eq!(CoverContractClient::new(&env, &id).fee_bps(), MAX_FEE_BPS);
}
