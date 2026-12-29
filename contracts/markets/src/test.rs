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
const FIRST: u64 = 0;
const UNIT: i128 = 1_0000000; // 1 token at 7 decimals
const STRIKE: i128 = 18_018_018_018_018; // 1/5.55 USD per BRL at 14 decimals
const HIGH: i128 = STRIKE + 1;
const LOW: i128 = STRIKE - 1;
const FEE_BPS: u32 = 200;

struct T {
    env: Env,
    c: MarketsClient<'static>,
    oracle: MirrorOracleClient<'static>,
    token: TokenClient<'static>,
    fee_to: Address,
}

fn err(e: Error) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(e as u32)
}

/// Asserts that a `try_` call failed with this contract error.
macro_rules! refused {
    ($call:expr, $e:expr) => {
        assert_eq!($call.err(), Some(Ok(err($e))))
    };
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
        Markets,
        (
            sac.address(),
            oracle_id.clone(),
            UNIT,
            FEE_BPS,
            fee_to.clone(),
            FIRST,
        ),
    );
    T {
        c: MarketsClient::new(&env, &id),
        oracle: MirrorOracleClient::new(&env, &oracle_id),
        token: TokenClient::new(&env, &sac.address()),
        fee_to,
        env,
    }
}

impl T {
    fn params(&self) -> MarketParams {
        MarketParams {
            currency: symbol_short!("BRL"),
            strike: STRIKE,
            line_at: None,
            close_at: CLOSE,
            settle_at: SETTLE,
            twap_records: 3,
            min_records: 2,
        }
    }

    /// A new account with 100 tokens.
    fn user(&self) -> Address {
        let a = Address::generate(&self.env);
        StellarAssetClient::new(&self.env, &self.token.address).mint(&a, &(100 * UNIT));
        a
    }

    fn salt(&self, n: u8) -> BytesN<32> {
        BytesN::from_array(&self.env, &[n; 32])
    }

    fn seal(&self) -> Bytes {
        Bytes::from_array(&self.env, &[7; 600])
    }

    fn hash(&self, user: &Address, market: u64, side: Side, salt: u8) -> BytesN<32> {
        commitment_hash(
            &self.env,
            &self.c.address,
            market,
            user,
            side,
            &self.salt(salt),
        )
    }

    /// A new user bets `stake` tokens; the salt is the bet's number.
    fn bet(&self, market: u64, side: Side, stake: i128) -> Address {
        let u = self.user();
        let n = self.c.market(&market).bets as u8;
        let hash = self.hash(&u, market, side, n);
        let id = self
            .c
            .bet(&u, &market, &(stake * UNIT), &hash, &self.seal());
        assert_eq!(id, n as u32);
        u
    }

    fn open(&self, market: u64, bet: u32, side: Side) {
        self.c.open(&market, &bet, &side, &self.salt(bet as u8));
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

    fn settle_with(&self, id: u64, p: i128) -> Outcome {
        self.prices(&[(SETTLE - 2 * RES, p), (SETTLE - RES, p), (SETTLE, p)]);
        self.at(SETTLE + SETTLE_DELAY);
        self.c.settle(&id)
    }
}

use Side::{Stronger, Weaker};

/// Stakes: a 10 stronger, b 30 stronger, c 20 weaker.
fn market(t: &T) -> (u64, Address, Address, Address) {
    let id = t.c.create_market(&t.params());
    let a = t.bet(id, Stronger, 10);
    let b = t.bet(id, Stronger, 30);
    let c = t.bet(id, Weaker, 20);
    (id, a, b, c)
}

fn open_all(t: &T, id: u64) {
    t.at(CLOSE);
    t.open(id, 0, Stronger);
    t.open(id, 1, Stronger);
    t.open(id, 2, Weaker);
}

#[test]
fn stakes_are_held_and_the_split_stays_hidden() {
    let t = setup();
    let (id, a, _, _) = market(&t);
    assert_eq!(t.bal(&a), 90 * UNIT);
    assert_eq!(t.bal(&t.c.address), 60 * UNIT);
    let m = t.c.market(&id);
    assert_eq!((m.pool, m.bets, m.opened), (60 * UNIT, 3, 0));
    assert_eq!((m.stronger, m.weaker), (0, 0));
    let b = t.c.bet_info(&id, &0);
    assert_eq!((b.user, b.stake, b.paid), (a, 10 * UNIT, false));
    assert_eq!(b.sealed, t.seal());
    assert!(b.pick.is_empty());
}

#[test]
fn winners_split_the_losing_stakes_less_the_fee() {
    let t = setup();
    let (id, a, b, c) = market(&t);
    open_all(&t, id);
    let m = t.c.market(&id);
    assert_eq!((m.opened, m.stronger, m.weaker), (3, 40 * UNIT, 20 * UNIT));
    assert_eq!(t.settle_with(id, HIGH), Outcome::Stronger);

    // a wins 20 × 10/40 = 5, b wins 15; the 2% fee is on winnings only.
    assert_eq!(t.c.claim(&id, &0), 149 * UNIT / 10);
    assert_eq!(t.c.claim(&id, &1), 447 * UNIT / 10);
    refused!(t.c.try_claim(&id, &2), Error::NothingToClaim);
    refused!(t.c.try_claim(&id, &0), Error::AlreadyPaid);

    assert_eq!(t.bal(&a), 1049 * UNIT / 10);
    assert_eq!(t.bal(&b), 1147 * UNIT / 10);
    assert_eq!(t.bal(&c), 80 * UNIT);
    assert_eq!(t.bal(&t.fee_to), 4 * UNIT / 10);
    assert_eq!(t.bal(&t.c.address), 0);
}

#[test]
fn the_weaker_side_can_win() {
    let t = setup();
    let (id, _, _, c) = market(&t);
    open_all(&t, id);
    assert_eq!(t.settle_with(id, LOW), Outcome::Weaker);
    assert_eq!(t.c.claim(&id, &2), 592 * UNIT / 10); // 20 + 40 - 0.8
    refused!(t.c.try_claim(&id, &0), Error::NothingToClaim);
    assert_eq!(t.bal(&c), 1392 * UNIT / 10);
    assert_eq!(t.bal(&t.c.address), 0);
}

#[test]
fn a_winner_never_gets_back_less_than_the_stake() {
    let t = setup();
    let id = t.c.create_market(&t.params());
    let users = [t.bet(id, Stronger, 50), t.bet(id, Stronger, 70)];
    t.at(CLOSE);
    t.open(id, 0, Stronger);
    t.open(id, 1, Stronger);
    t.settle_with(id, HIGH);
    t.c.claim(&id, &0);
    t.c.claim(&id, &1);
    assert!(users.iter().all(|u| t.bal(u) == 100 * UNIT));
    assert_eq!(t.bal(&t.fee_to), 0);
}

#[test]
fn everyone_is_refunded_when_nobody_picked_the_winning_side() {
    let t = setup();
    let id = t.c.create_market(&t.params());
    let users = [t.bet(id, Weaker, 5), t.bet(id, Weaker, 9)];
    t.at(CLOSE);
    t.open(id, 0, Weaker);
    t.open(id, 1, Weaker);
    t.settle_with(id, HIGH);
    assert_eq!(t.c.claim(&id, &0), 5 * UNIT);
    refused!(t.c.try_claim(&id, &0), Error::AlreadyPaid);
    t.c.claim(&id, &1);
    assert!(users.iter().all(|u| t.bal(u) == 100 * UNIT));
    assert_eq!(t.bal(&t.c.address), 0);
}

#[test]
fn a_tie_refunds_everyone_even_with_picks_still_sealed() {
    let t = setup();
    let (id, a, b, c) = market(&t);
    assert_eq!(t.settle_with(id, STRIKE), Outcome::Void);
    let m = t.c.market(&id);
    assert_eq!((m.settle_price, m.records_used, m.opened), (STRIKE, 3, 0));
    for n in 0..3 {
        t.c.claim(&id, &n);
    }
    refused!(t.c.try_claim(&id, &2), Error::AlreadyPaid);
    assert!([a, b, c].iter().all(|u| t.bal(u) == 100 * UNIT));
    assert_eq!(t.bal(&t.fee_to), 0);
}

#[test]
fn picks_open_only_once_betting_closes() {
    let t = setup();
    let (id, ..) = market(&t);
    t.at(CLOSE - 1);
    refused!(
        t.c.try_open(&id, &0, &Stronger, &t.salt(0)),
        Error::BettingOpen
    );
    t.at(CLOSE);
    t.open(id, 0, Stronger);
    refused!(
        t.c.try_open(&id, &0, &Stronger, &t.salt(0)),
        Error::AlreadyOpened
    );
    let b = t.c.bet_info(&id, &0);
    assert_eq!(b.pick, vec![&t.env, Stronger]);
}

#[test]
fn only_the_pick_that_was_bet_opens() {
    let t = setup();
    let (id, ..) = market(&t);
    t.at(CLOSE);
    refused!(t.c.try_open(&id, &0, &Weaker, &t.salt(0)), Error::WrongPick);
    refused!(
        t.c.try_open(&id, &0, &Stronger, &t.salt(9)),
        Error::WrongPick
    );
    refused!(
        t.c.try_open(&id, &1, &Stronger, &t.salt(0)),
        Error::WrongPick
    );
    assert_eq!(t.c.market(&id).opened, 0);
}

#[test]
fn a_copied_seal_does_not_open_for_the_copier() {
    let t = setup();
    let (id, ..) = market(&t);
    let b = t.c.bet_info(&id, &0);
    let copier = t.user();
    let n = t.c.bet(&copier, &id, &UNIT, &b.commitment, &b.sealed);
    t.at(CLOSE);
    t.open(id, 0, Stronger);
    refused!(
        t.c.try_open(&id, &n, &Stronger, &t.salt(0)),
        Error::WrongPick
    );
}

#[test]
fn a_pick_nobody_can_open_delays_claims_then_loses() {
    let t = setup();
    let (id, a, ..) = market(&t);
    t.at(CLOSE);
    t.open(id, 0, Stronger);
    t.open(id, 2, Weaker);
    t.settle_with(id, HIGH);
    let end = SETTLE + SETTLE_DELAY + OPEN_WINDOW;

    t.at(end - 1);
    refused!(t.c.try_claim(&id, &0), Error::PicksStillSealed);
    t.at(end);
    refused!(
        t.c.try_open(&id, &1, &Stronger, &t.salt(1)),
        Error::OpeningOver
    );
    refused!(t.c.try_claim(&id, &1), Error::NothingToClaim);
    // a is the only open winner: 10 + (30 + 20) less 2% of 50.
    assert_eq!(t.c.claim(&id, &0), 59 * UNIT);
    assert_eq!(t.bal(&a), 149 * UNIT);
    assert_eq!(t.bal(&t.c.address), 0);
}

#[test]
fn a_pick_can_still_open_late_in_the_window() {
    let t = setup();
    let (id, ..) = market(&t);
    t.at(CLOSE);
    t.open(id, 0, Stronger);
    t.open(id, 2, Weaker);
    t.settle_with(id, HIGH);
    t.at(SETTLE + SETTLE_DELAY + OPEN_WINDOW - 1);
    t.open(id, 1, Stronger);
    assert_eq!(t.c.claim(&id, &1), 447 * UNIT / 10); // no more waiting
}

#[test]
fn nobody_opening_refunds_everyone_after_the_window() {
    let t = setup();
    let (id, a, ..) = market(&t);
    t.settle_with(id, HIGH);
    refused!(t.c.try_claim(&id, &0), Error::PicksStillSealed);
    t.at(SETTLE + SETTLE_DELAY + OPEN_WINDOW);
    assert_eq!(t.c.claim(&id, &0), 10 * UNIT);
    assert_eq!(t.bal(&a), 100 * UNIT);
}

// ---------- a line taken after betting closes ----------

const LINE_AT: u64 = CLOSE + RES; // the first of the averaged periods is at CLOSE + 1,200

impl T {
    fn lined(&self) -> MarketParams {
        MarketParams {
            strike: 0,
            line_at: Some(LINE_AT),
            ..self.params()
        }
    }

    /// Stakes: 10 stronger, 20 weaker. Both picks are open.
    fn lined_market(&self) -> u64 {
        let id = self.c.create_market(&self.lined());
        self.bet(id, Stronger, 10);
        self.bet(id, Weaker, 20);
        self.at(CLOSE);
        self.open(id, 0, Stronger);
        self.open(id, 1, Weaker);
        id
    }
}

#[test]
fn a_line_is_taken_after_closing_and_decides_who_won() {
    for (end, outcome, winner, paid) in [
        (HIGH, Outcome::Stronger, 0, 296 * UNIT / 10), // 10 + 20 - 0.4
        (LOW, Outcome::Weaker, 1, 298 * UNIT / 10),    // 20 + 10 - 0.2
    ] {
        let t = setup();
        let id = t.lined_market();
        assert_eq!(t.c.market(&id).line, 0);
        // Prices from before the line's time and between the line and the window don't count.
        t.prices(&[(LINE_AT, STRIKE), (LINE_AT + RES, 1)]);
        assert_eq!(t.c.set_line(&id), STRIKE);
        assert_eq!(t.c.market(&id).line, STRIKE);
        refused!(t.c.try_set_line(&id), Error::LineAlreadySet);

        assert_eq!(t.settle_with(id, end), outcome);
        refused!(t.c.try_claim(&id, &(1 - winner)), Error::NothingToClaim);
        assert_eq!(t.c.claim(&id, &winner), paid);
        assert_eq!(t.bal(&t.c.address), 0);
    }
}

#[test]
fn settling_takes_the_line_if_nobody_has() {
    let t = setup();
    let id = t.lined_market();
    t.prices(&[(LINE_AT, STRIKE)]);
    assert_eq!(t.settle_with(id, LOW), Outcome::Weaker);
    let m = t.c.market(&id);
    assert_eq!((m.line, m.settle_price), (STRIKE, LOW));
    refused!(t.c.try_set_line(&id), Error::LineAlreadySet);
}

#[test]
fn a_price_that_ends_on_its_line_refunds_everyone() {
    let t = setup();
    let id = t.lined_market();
    t.prices(&[(LINE_AT, STRIKE)]);
    assert_eq!(t.settle_with(id, STRIKE), Outcome::Void);
    assert_eq!(t.c.claim(&id, &0), 10 * UNIT);
    assert_eq!(t.c.claim(&id, &1), 20 * UNIT);
    assert_eq!(t.bal(&t.fee_to), 0);
    assert_eq!(t.bal(&t.c.address), 0);
}

#[test]
fn a_missing_line_price_refunds_everyone_after_six_hours() {
    let t = setup();
    let id = t.lined_market();
    // The periods on both sides of it are there. Neither will do.
    t.prices(&[(LINE_AT - RES, LOW), (LINE_AT + RES, LOW)]);
    refused!(t.c.try_set_line(&id), Error::NotReady);
    t.prices(&[
        (SETTLE - 2 * RES, HIGH),
        (SETTLE - RES, HIGH),
        (SETTLE, HIGH),
    ]);
    t.at(SETTLE + VOID_AFTER - 1);
    refused!(t.c.try_settle(&id), Error::NotReady);
    t.at(SETTLE + VOID_AFTER);
    assert_eq!(t.c.settle(&id), Outcome::Void);
    let m = t.c.market(&id);
    assert_eq!((m.line, m.settle_price, m.records_used), (0, 0, 0));
    refused!(t.c.try_set_line(&id), Error::LineAlreadySet);
    assert_eq!(t.c.claim(&id, &0), 10 * UNIT);
    assert_eq!(t.c.claim(&id, &1), 20 * UNIT);
    assert_eq!(t.bal(&t.c.address), 0);
}

#[test]
fn a_market_with_a_line_but_no_result_still_voids() {
    let t = setup();
    let id = t.lined_market();
    t.prices(&[(LINE_AT, STRIKE)]);
    t.c.set_line(&id);
    t.at(SETTLE + VOID_AFTER);
    assert_eq!(t.c.settle(&id), Outcome::Void);
    assert_eq!(t.c.claim(&id, &1), 20 * UNIT);
}

#[test]
fn the_line_comes_a_whole_period_after_closing_and_before_the_window() {
    let t = setup();
    let at = |line_at: u64| MarketParams {
        line_at: Some(line_at),
        ..t.lined()
    };
    let window = SETTLE - 2 * RES;
    for (good, p) in [
        (true, at(CLOSE + RES)), // the average from CLOSE to CLOSE + RES
        (true, at(window - RES)),
        (false, at(CLOSE)),
        (false, at(CLOSE - RES)),
        (false, at(window)),
        (false, at(SETTLE)),
        (false, at(CLOSE + 2 * RES - 1)), // not a period of the oracle
        (
            false, // a second of what is averaged would already be known
            MarketParams {
                close_at: CLOSE + 1,
                ..at(CLOSE + RES)
            },
        ),
        (
            true,
            MarketParams {
                close_at: CLOSE + 1,
                ..at(CLOSE + 2 * RES)
            },
        ),
        (
            false, // so late that adding a period to it doesn't fit in a u64
            MarketParams {
                close_at: u64::MAX,
                ..t.lined()
            },
        ),
        (
            false, // both a strike and a time for the line
            MarketParams {
                strike: STRIKE,
                ..t.lined()
            },
        ),
        (
            false, // neither
            MarketParams {
                line_at: None,
                ..t.lined()
            },
        ),
        (
            false,
            MarketParams {
                strike: -1,
                ..t.lined()
            },
        ),
    ] {
        let r = t.c.try_create_market(&p);
        if good {
            assert!(r.is_ok(), "refused {p:?}");
        } else {
            refused!(r, Error::InvalidParams);
        }
    }
}

#[test]
fn a_strike_set_at_the_opening_is_the_line_and_cannot_be_replaced() {
    let t = setup();
    let id = t.c.create_market(&t.params());
    assert_eq!(t.c.market(&id).line, STRIKE);
    t.prices(&[(LINE_AT, HIGH)]);
    refused!(t.c.try_set_line(&id), Error::LineAlreadySet);
}

/// An oracle that has a price for every period, even before its time.
#[contract]
struct HastyOracle;

#[contractimpl]
impl HastyOracle {
    pub fn price(_env: Env, _asset: Asset, timestamp: u64) -> Option<PriceData> {
        Some(PriceData {
            price: STRIKE,
            timestamp,
        })
    }
    pub fn resolution(_env: Env) -> u32 {
        RES as u32
    }
}

impl T {
    /// The same contract on another oracle.
    fn on(&self, oracle: Address) -> MarketsClient<'static> {
        let token = self.token.address.clone();
        let id = self.env.register(
            Markets,
            (token, oracle, UNIT, 0u32, self.fee_to.clone(), FIRST),
        );
        MarketsClient::new(&self.env, &id)
    }
}

#[test]
fn an_oracle_ahead_of_the_clock_cannot_give_the_line_away() {
    let t = setup();
    let c = t.on(t.env.register(HastyOracle, ()));
    c.create_market(&t.lined());
    t.at(LINE_AT - 1);
    refused!(c.try_set_line(&0), Error::NotReady);
    t.at(LINE_AT);
    assert_eq!(c.set_line(&0), STRIKE);
}

#[test]
fn a_line_is_never_a_neighbouring_price_or_a_bad_one() {
    let t = setup();
    let c = t.on(t.env.register(SloppyOracle, ())); // answers with the period before
    c.create_market(&t.lined());
    // This oracle's price at SETTLE is -1.
    c.create_market(&MarketParams {
        line_at: Some(SETTLE),
        settle_at: SETTLE + 4 * RES,
        ..t.lined()
    });
    t.at(SETTLE);
    refused!(c.try_set_line(&0), Error::NotReady);
    refused!(c.try_set_line(&1), Error::NotReady);
}

#[test]
fn bet_rules() {
    let t = setup();
    let id = t.c.create_market(&t.params());
    let u = t.user();
    let h = t.hash(&u, id, Stronger, 0);
    let long = Bytes::from_array(&t.env, &[7; MAX_SEALED_BYTES as usize + 1]);
    refused!(
        t.c.try_bet(&u, &9, &UNIT, &h, &t.seal()),
        Error::MarketNotFound
    );
    refused!(
        t.c.try_bet(&u, &id, &(UNIT - 1), &h, &t.seal()),
        Error::StakeTooSmall
    );
    refused!(
        t.c.try_bet(&u, &id, &-UNIT, &h, &t.seal()),
        Error::StakeTooSmall
    );
    refused!(
        t.c.try_bet(&u, &id, &UNIT, &h, &Bytes::new(&t.env)),
        Error::BadSeal
    );
    refused!(t.c.try_bet(&u, &id, &UNIT, &h, &long), Error::BadSeal);
    assert!(t.c.try_bet(&u, &id, &(101 * UNIT), &h, &t.seal()).is_err()); // can't afford it
    t.at(CLOSE - 1);
    let max = long.slice(..MAX_SEALED_BYTES);
    assert_eq!(t.c.bet(&u, &id, &UNIT, &h, &max), 0);
    t.at(CLOSE);
    refused!(
        t.c.try_bet(&u, &id, &UNIT, &h, &t.seal()),
        Error::BettingClosed
    );
    refused!(t.c.try_bet_info(&id, &1), Error::BetNotFound);
}

#[test]
fn one_user_can_place_several_bets_on_both_sides() {
    let t = setup();
    let (m0, m1) = (
        t.c.create_market(&t.params()),
        t.c.create_market(&t.params()),
    );
    let u = t.user();
    for (m, side, salt) in [(m0, Stronger, 0), (m1, Weaker, 0), (m0, Weaker, 1)] {
        t.c.bet(&u, &m, &(10 * UNIT), &t.hash(&u, m, side, salt), &t.seal());
    }
    let refs = [0, 1, 2]
        .map(|n| t.c.user_bet(&u, &n))
        .map(|r| (r.market_id, r.bet_id));
    assert_eq!(refs, [(m0, 0), (m1, 0), (m0, 1)]);
    assert_eq!(t.c.user_bet_count(&u), 3);
    refused!(t.c.try_user_bet(&u, &3), Error::BetNotFound);
    assert_eq!(t.c.user_bet_count(&t.user()), 0);
    t.at(CLOSE);
    t.open(m0, 0, Stronger);
    t.open(m0, 1, Weaker);
    t.settle_with(m0, LOW);
    assert_eq!(t.c.claim(&m0, &1), 198 * UNIT / 10);
}

#[test]
fn only_a_bet_needs_a_signature() {
    let t = setup();
    let u = t.user();
    t.env.set_auths(&[]);
    let id = t.c.create_market(&t.params());
    let h = t.hash(&u, id, Stronger, 0);
    assert!(t.c.try_bet(&u, &id, &UNIT, &h, &t.seal()).is_err());

    t.env.mock_all_auths();
    t.c.bet(&u, &id, &UNIT, &h, &t.seal());
    t.at(CLOSE);
    t.env.set_auths(&[]);
    t.open(id, 0, Stronger);
    t.env.mock_all_auths(); // the oracle's relayer signs its prices
    t.prices(&[
        (SETTLE - 2 * RES, HIGH),
        (SETTLE - RES, HIGH),
        (SETTLE, HIGH),
    ]);
    t.at(SETTLE + SETTLE_DELAY);
    t.env.set_auths(&[]);
    t.c.settle(&id);
    assert_eq!(t.c.claim(&id, &0), UNIT);
    assert_eq!(t.bal(&u), 100 * UNIT);
}

#[test]
fn market_validation() {
    let t = setup();
    let ok = t.params();
    let last_close = SETTLE - 3 * RES; // the window's first price is the average from here
    let horizon = T0 + MAX_HORIZON; // a multiple of 300 s
    for (good, p) in [
        (
            true,
            MarketParams {
                close_at: last_close,
                ..ok.clone()
            },
        ),
        (
            false,
            MarketParams {
                close_at: last_close + 1,
                ..ok.clone()
            },
        ),
        (
            true,
            MarketParams {
                close_at: T0 + 1,
                ..ok.clone()
            },
        ),
        (
            false,
            MarketParams {
                close_at: T0,
                ..ok.clone()
            },
        ),
        (
            false,
            MarketParams {
                strike: 0,
                ..ok.clone()
            },
        ),
        (
            false,
            MarketParams {
                settle_at: SETTLE + 1,
                ..ok.clone()
            },
        ),
        (
            true,
            MarketParams {
                settle_at: horizon,
                ..ok.clone()
            },
        ),
        (
            false,
            MarketParams {
                settle_at: horizon + RES,
                ..ok.clone()
            },
        ),
        (
            false,
            MarketParams {
                settle_at: 0,
                ..ok.clone()
            },
        ),
        (
            false,
            MarketParams {
                min_records: 0,
                ..ok.clone()
            },
        ),
        (
            true,
            MarketParams {
                min_records: 3,
                ..ok.clone()
            },
        ),
        (
            false,
            MarketParams {
                min_records: 4,
                ..ok.clone()
            },
        ),
        (
            false,
            MarketParams {
                twap_records: 0,
                min_records: 0,
                ..ok.clone()
            },
        ),
        (
            true,
            MarketParams {
                twap_records: 12,
                close_at: T0 + 300,
                settle_at: SETTLE + RES,
                ..ok.clone()
            },
        ),
        (
            false,
            MarketParams {
                twap_records: 13,
                close_at: T0 + 1,
                settle_at: SETTLE + 4 * RES,
                ..ok.clone()
            },
        ),
    ] {
        let r = t.c.try_create_market(&p);
        if good {
            assert!(r.is_ok(), "refused {p:?}");
        } else {
            refused!(r, Error::InvalidParams);
        }
    }
    assert_eq!(t.c.market_count(), 5);
}

#[test]
fn settlement_averages_only_its_window() {
    let t = setup();
    let (id, ..) = market(&t);
    // Outside the window: far below the strike. Inside: averages to STRIKE + 1.
    t.prices(&[
        (SETTLE - 3 * RES, 1),
        (SETTLE - 2 * RES, STRIKE - 10),
        (SETTLE - RES, STRIKE + 1),
        (SETTLE, STRIKE + 12),
        (SETTLE + RES, 1),
    ]);
    refused!(t.c.try_claim(&id, &0), Error::NotSettled);
    assert_eq!(t.c.settle(&id), Outcome::Stronger);
    let m = t.c.market(&id);
    assert_eq!((m.settle_price, m.records_used), (STRIKE + 1, 3));
    assert_eq!(m.settled_at, SETTLE + RES);
    refused!(t.c.try_settle(&id), Error::AlreadySettled);
}

#[test]
fn it_settles_as_soon_as_every_price_is_in_and_never_before_its_time() {
    let t = setup();
    let (id, ..) = market(&t);
    t.prices(&[(SETTLE - 2 * RES, HIGH), (SETTLE - RES, HIGH)]);
    t.at(SETTLE);
    refused!(t.c.try_settle(&id), Error::NotReady); // the last one isn't out yet
    t.prices(&[(SETTLE, HIGH)]);
    assert_eq!(t.c.settle(&id), Outcome::Stronger);
    assert_eq!(t.c.market(&id).settled_at, SETTLE);

    // An oracle that has them all already changes nothing.
    let c = t.on(t.env.register(HastyOracle, ()));
    t.at(T0);
    c.create_market(&t.params());
    t.at(SETTLE - 1);
    refused!(c.try_settle(&0), Error::NotReady);
    t.at(SETTLE);
    assert_eq!(c.settle(&0), Outcome::Void); // it only knows one price, the strike
}

#[test]
fn missing_prices_wait_then_void() {
    let t = setup();
    let id = t.c.create_market(&t.params());
    let u = t.bet(id, Stronger, 10);
    t.prices(&[(SETTLE, HIGH)]); // 1 of 3 periods, needs 2
    t.at(SETTLE + VOID_AFTER - 1);
    refused!(t.c.try_settle(&id), Error::NotReady);
    t.at(SETTLE + VOID_AFTER);
    assert_eq!(t.c.settle(&id), Outcome::Void);
    let m = t.c.market(&id);
    assert_eq!((m.settle_price, m.records_used), (0, 0));
    assert_eq!(t.c.claim(&id, &0), 10 * UNIT);
    assert_eq!(t.bal(&u), 100 * UNIT);
}

#[test]
fn the_minimum_number_of_periods_is_enough() {
    let t = setup();
    let id = t.c.create_market(&t.params());
    t.prices(&[(SETTLE - 2 * RES, HIGH), (SETTLE, HIGH)]);
    t.at(SETTLE + SETTLE_DELAY - 1);
    refused!(t.c.try_settle(&id), Error::NotReady); // the missing one may still come
    t.at(SETTLE + SETTLE_DELAY);
    assert_eq!(t.c.settle(&id), Outcome::Stronger);
    assert_eq!(t.c.market(&id).records_used, 2);
}

/// An oracle that answers with its latest price whatever period is asked for, and a
/// negative price at the settlement time.
#[contract]
struct SloppyOracle;

#[contractimpl]
impl SloppyOracle {
    pub fn price(_env: Env, _asset: Asset, timestamp: u64) -> Option<PriceData> {
        Some(if timestamp == SETTLE {
            PriceData {
                price: -1,
                timestamp,
            }
        } else {
            PriceData {
                price: HIGH,
                timestamp: timestamp - RES,
            }
        })
    }
    pub fn resolution(_env: Env) -> u32 {
        RES as u32
    }
}

#[test]
fn settlement_ignores_wrong_periods_and_bad_prices() {
    let t = setup();
    let oracle = t.env.register(SloppyOracle, ());
    let id = t.env.register(
        Markets,
        (
            t.token.address.clone(),
            oracle,
            UNIT,
            0u32,
            t.fee_to.clone(),
            FIRST,
        ),
    );
    let c = MarketsClient::new(&t.env, &id);
    c.create_market(&MarketParams {
        min_records: 1,
        ..t.params()
    });
    t.at(SETTLE + VOID_AFTER);
    assert_eq!(c.settle(&0), Outcome::Void);
}

fn deploy(min_stake: i128, fee_bps: u32, first: u64) -> MarketsClient<'static> {
    let t = setup();
    let args = (
        t.token.address.clone(),
        t.oracle.address.clone(),
        min_stake,
        fee_bps,
        t.fee_to,
        first,
    );
    MarketsClient::new(&t.env, &t.env.register(Markets, args))
}

#[test]
fn config_at_the_limits_is_accepted_and_readable() {
    let c = deploy(1, MAX_FEE_BPS, FIRST);
    assert_eq!(
        (c.min_stake(), c.fee_bps(), c.market_count()),
        (1, MAX_FEE_BPS, 0)
    );
}

#[test]
fn numbering_can_start_above_an_older_contracts() {
    let c = deploy(1, 0, 1_000);
    assert_eq!((c.first_market(), c.market_count()), (1_000, 0));
    let t = MarketParams {
        currency: symbol_short!("BRL"),
        strike: STRIKE,
        line_at: None,
        close_at: CLOSE,
        settle_at: SETTLE,
        twap_records: 1,
        min_records: 1,
    };
    assert_eq!((c.create_market(&t), c.create_market(&t)), (1_000, 1_001));
    assert_eq!(c.market_count(), 2);
    assert_eq!(c.market(&1_000).params, t);
    refused!(c.try_market(&999), Error::MarketNotFound);
}

#[test]
#[should_panic(expected = "#101")]
fn a_fee_above_the_cap_is_refused() {
    deploy(1, MAX_FEE_BPS + 1, FIRST);
}

#[test]
#[should_panic(expected = "#101")]
fn a_zero_minimum_stake_is_refused() {
    deploy(0, 0, FIRST);
}

/// The JavaScript client checks the same vector (client/seal.test.mjs).
#[test]
fn commitment_hash_layout_is_stable() {
    let env = Env::default();
    let addr = |s| Address::from_string(&String::from_str(&env, s));
    let hash = commitment_hash(
        &env,
        &addr("CAHAQWNV6FOY6HPNZODX6246HVUNOWJEMBDTMCMCNRAIHZX2PXULPCRR"),
        42,
        &addr("GC5LVFOFHWHFP6WB3TQP6BT5ZSCEHISW7CTPJOW23254L2MJ2NWYFBY4"),
        Stronger,
        &BytesN::from_array(&env, &[0xab; 32]),
    );
    let hex: std::string::String = hash
        .to_array()
        .iter()
        .map(|b| std::format!("{b:02x}"))
        .collect();
    assert_eq!(
        hex,
        "2d19add4c6c4d4d38ec6f110099d00ddd43c3951933d901d290f80bd6d400fb6"
    );
}
