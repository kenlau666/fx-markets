#![no_std]
//! Fixed-payout currency cover.
//!
//! A **series** fixes the terms: "pays 10 TUSD per contract if USD/BRL is below
//! 5.55 at 12:00 UTC on 15 Jan". Sellers post **offers** (a premium per contract and
//! a quantity) and lock the full payout up front. Buyers pay the premium. Everyone
//! knows the payout before they trade, and it is already in the contract.
//!
//! At settlement the contract averages the oracle's prices over a short window
//! ending at `settle_at`:
//! - **Triggered**: buyers `claim` the payout; sellers `withdraw` their premiums
//!   (less the fee) and any unsold collateral.
//! - **Not triggered**: sellers `withdraw` their collateral and premiums (less fee).
//! - **Void** (oracle data missing for 6 hours): buyers get their premiums back and
//!   sellers their collateral. No fee.
//!
//! There is no admin. Anyone can create a series, settle it, and trigger payouts,
//! which always go to the buyer or seller they belong to.
//!
//! Prices come from any oracle with Reflector's read interface: Reflector itself on
//! mainnet, or the mirror oracle on testnet. Prices are "USD per 1 unit of the
//! currency", so "USD/BRL below 5.55" is `PaysIf::Above` a strike of 1/5.55.

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, token, Address, Env, Symbol, Vec,
};

// ---------- oracle interface (Reflector v7 subset) ----------

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "OracleClient")]
pub trait Oracle {
    fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData>;
    fn resolution(env: Env) -> u32;
}

// ---------- types ----------

/// When the cover pays, in oracle units (USD per unit of the currency).
/// A settlement price equal to the strike never pays.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PaysIf {
    Below,
    Above,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Outcome {
    Pending,
    Triggered,
    NotTriggered,
    Void,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SeriesParams {
    /// Currency code in the oracle, e.g. "BRL".
    pub currency: Symbol,
    /// Strike in oracle units (USD per unit, oracle decimals).
    pub strike: i128,
    pub pays_if: PaysIf,
    /// Token amount paid per contract when triggered.
    pub payout: i128,
    /// No offers or purchases from this time. Must be at or before the first
    /// averaged period, `settle_at - (twap_records - 1) * resolution`.
    pub close_at: u64,
    /// Must be a multiple of the oracle resolution.
    pub settle_at: u64,
    /// Oracle periods averaged, ending at `settle_at`.
    pub twap_records: u32,
    /// Fewest periods that must exist for the series to settle.
    pub min_records: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Series {
    pub params: SeriesParams,
    pub outcome: Outcome,
    /// Average price used to settle (0 while pending, or when void).
    pub settle_price: i128,
    pub records_used: u32,
    pub settled_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Offer {
    pub series_id: u64,
    pub seller: Address,
    /// Token amount per contract, paid by the buyer.
    pub premium: i128,
    /// Contracts collateralised. Reduced to `sold` by `cancel`.
    pub quantity: u32,
    pub sold: u32,
    pub withdrawn: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Cover {
    pub quantity: u32,
    pub paid: bool,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Token,
    Oracle,
    FeeBps,
    FeeTo,
    NextSeries,
    NextOffer,
    Series(u64),
    Offer(u64),
    SeriesOffers(u64),
    Cover(u64, Address),
    CoversOf(Address),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidParams = 1,
    SeriesNotFound = 2,
    OfferNotFound = 3,
    Closed = 4,
    NotEnoughLeft = 5,
    OwnOffer = 6,
    TooManyOffers = 7,
    NothingToCancel = 8,
    NotReady = 9,
    AlreadySettled = 10,
    NotSettled = 11,
    NoCover = 12,
    NothingToClaim = 13,
    AlreadyPaid = 14,
    InvalidConfig = 15,
}

// ---------- events ----------

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SeriesCreated {
    #[topic]
    pub series_id: u64,
    pub currency: Symbol,
    pub strike: i128,
    pub pays_if: PaysIf,
    pub payout: i128,
    pub close_at: u64,
    pub settle_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Offered {
    #[topic]
    pub series_id: u64,
    pub offer_id: u64,
    pub seller: Address,
    pub premium: i128,
    pub quantity: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Bought {
    #[topic]
    pub series_id: u64,
    pub offer_id: u64,
    pub buyer: Address,
    pub quantity: u32,
    pub premium_paid: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Cancelled {
    #[topic]
    pub series_id: u64,
    pub offer_id: u64,
    pub returned: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Settled {
    #[topic]
    pub series_id: u64,
    pub outcome: Outcome,
    pub settle_price: i128,
    pub records_used: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Claimed {
    #[topic]
    pub series_id: u64,
    pub offer_id: u64,
    pub buyer: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Withdrawn {
    #[topic]
    pub series_id: u64,
    pub offer_id: u64,
    pub seller: Address,
    pub amount: i128,
    pub fee: i128,
}

// ---------- constants ----------

/// `settle` waits this long after `settle_at`, so the oracle has time to post the
/// last period. Without it, anyone could settle early and void the series.
pub const SETTLE_DELAY: u64 = 600;
/// If the oracle still lacks enough periods this long after `settle_at`, the
/// series is void. Well inside Reflector's 24 h history.
pub const VOID_AFTER: u64 = 6 * 3600;
pub const MAX_TWAP_RECORDS: u32 = 12;
pub const MAX_FEE_BPS: u32 = 500;
/// Bounds `series_offers`, so reading a series' offers stays cheap.
pub const MAX_OFFERS_PER_SERIES: u32 = 50;

const DAY_LEDGERS: u32 = 17_280;
const BUMP_THRESHOLD: u32 = 14 * DAY_LEDGERS;
const BUMP_TO: u32 = 60 * DAY_LEDGERS;

#[contract]
pub struct CoverContract;

#[contractimpl]
impl CoverContract {
    pub fn __constructor(env: Env, token: Address, oracle: Address, fee_bps: u32, fee_to: Address) {
        if fee_bps > MAX_FEE_BPS {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        let s = env.storage().instance();
        s.set(&DataKey::Token, &token);
        s.set(&DataKey::Oracle, &oracle);
        s.set(&DataKey::FeeBps, &fee_bps);
        s.set(&DataKey::FeeTo, &fee_to);
        s.set(&DataKey::NextSeries, &0u64);
        s.set(&DataKey::NextOffer, &0u64);
    }

    // ---------- series ----------

    /// Anyone can create a series; the terms are checked here.
    pub fn create_series(env: Env, params: SeriesParams) -> u64 {
        let now = env.ledger().timestamp();
        let resolution = OracleClient::new(&env, &Self::oracle(env.clone())).resolution() as u64;
        let p = &params;
        let valid = p.strike > 0
            && p.payout > 0
            && p.close_at > now
            && resolution > 0
            && p.settle_at.is_multiple_of(resolution)
            && p.twap_records <= MAX_TWAP_RECORDS
            && p.min_records >= 1
            && p.min_records <= p.twap_records; // so twap_records >= 1 too
        // Trading must close before the first averaged period, so nobody can buy
        // after part of the settlement price is already public.
        let first_period = (p.twap_records as u64)
            .checked_sub(1)
            .and_then(|n| n.checked_mul(resolution))
            .and_then(|back| p.settle_at.checked_sub(back));
        if !valid || first_period.is_none_or(|first| p.close_at > first) {
            panic_with_error!(&env, Error::InvalidParams);
        }

        let id = next_id(&env, &DataKey::NextSeries);
        save(
            &env,
            &DataKey::Series(id),
            &Series {
                params: params.clone(),
                outcome: Outcome::Pending,
                settle_price: 0,
                records_used: 0,
                settled_at: 0,
            },
        );
        SeriesCreated {
            series_id: id,
            currency: params.currency,
            strike: params.strike,
            pays_if: params.pays_if,
            payout: params.payout,
            close_at: params.close_at,
            settle_at: params.settle_at,
        }
        .publish(&env);
        id
    }

    // ---------- sellers ----------

    /// Lock `quantity × payout` and offer `quantity` contracts at `premium` each.
    pub fn offer(env: Env, seller: Address, series_id: u64, premium: i128, quantity: u32) -> u64 {
        seller.require_auth();
        let series = load_series(&env, series_id);
        if env.ledger().timestamp() >= series.params.close_at {
            panic_with_error!(&env, Error::Closed);
        }
        // A premium at or above the payout can never be worth buying.
        if quantity == 0 || premium <= 0 || premium >= series.params.payout {
            panic_with_error!(&env, Error::InvalidParams);
        }
        let mut offers = Self::series_offers(env.clone(), series_id);
        if offers.len() >= MAX_OFFERS_PER_SERIES {
            panic_with_error!(&env, Error::TooManyOffers);
        }

        let collateral = series.params.payout * quantity as i128;
        token_client(&env).transfer(&seller, env.current_contract_address(), &collateral);

        let id = next_id(&env, &DataKey::NextOffer);
        save(
            &env,
            &DataKey::Offer(id),
            &Offer {
                series_id,
                seller: seller.clone(),
                premium,
                quantity,
                sold: 0,
                withdrawn: false,
            },
        );
        offers.push_back(id);
        save(&env, &DataKey::SeriesOffers(series_id), &offers);
        Offered {
            series_id,
            offer_id: id,
            seller,
            premium,
            quantity,
        }
        .publish(&env);
        id
    }

    /// Take back the collateral of contracts not yet sold. Only before settlement;
    /// afterwards `withdraw` returns it.
    pub fn cancel(env: Env, offer_id: u64) -> i128 {
        let mut offer = load_offer(&env, offer_id);
        offer.seller.require_auth();
        let series = load_series(&env, offer.series_id);
        if series.outcome != Outcome::Pending {
            panic_with_error!(&env, Error::AlreadySettled);
        }
        let unsold = offer.quantity - offer.sold;
        if unsold == 0 {
            panic_with_error!(&env, Error::NothingToCancel);
        }
        let returned = series.params.payout * unsold as i128;
        offer.quantity = offer.sold;
        save(&env, &DataKey::Offer(offer_id), &offer);
        token_client(&env).transfer(&env.current_contract_address(), &offer.seller, &returned);
        Cancelled {
            series_id: offer.series_id,
            offer_id,
            returned,
        }
        .publish(&env);
        returned
    }

    // ---------- buyers ----------

    /// Pay `quantity × premium` for `quantity` contracts of an offer.
    pub fn buy(env: Env, buyer: Address, offer_id: u64, quantity: u32) {
        buyer.require_auth();
        let mut offer = load_offer(&env, offer_id);
        let series = load_series(&env, offer.series_id);
        if env.ledger().timestamp() >= series.params.close_at {
            panic_with_error!(&env, Error::Closed);
        }
        if quantity == 0 {
            panic_with_error!(&env, Error::InvalidParams);
        }
        if buyer == offer.seller {
            panic_with_error!(&env, Error::OwnOffer);
        }
        if quantity > offer.quantity - offer.sold {
            panic_with_error!(&env, Error::NotEnoughLeft);
        }

        let premium_paid = offer.premium * quantity as i128;
        token_client(&env).transfer(&buyer, env.current_contract_address(), &premium_paid);

        offer.sold += quantity;
        save(&env, &DataKey::Offer(offer_id), &offer);
        let key = DataKey::Cover(offer_id, buyer.clone());
        let mut cover: Cover = env.storage().persistent().get(&key).unwrap_or(Cover {
            quantity: 0,
            paid: false,
        });
        if cover.quantity == 0 {
            let mut mine = Self::covers_of(env.clone(), buyer.clone());
            mine.push_back(offer_id);
            save(&env, &DataKey::CoversOf(buyer.clone()), &mine);
        }
        cover.quantity += quantity;
        save(&env, &key, &cover);
        Bought {
            series_id: offer.series_id,
            offer_id,
            buyer,
            quantity,
            premium_paid,
        }
        .publish(&env);
    }

    // ---------- settlement ----------

    /// Anyone can settle. Averages the oracle periods
    /// `settle_at - (twap_records - 1) * resolution ..= settle_at`.
    pub fn settle(env: Env, series_id: u64) -> Outcome {
        let mut s = load_series(&env, series_id);
        if s.outcome != Outcome::Pending {
            panic_with_error!(&env, Error::AlreadySettled);
        }
        let now = env.ledger().timestamp();
        let p = &s.params;
        if now < p.settle_at + SETTLE_DELAY {
            panic_with_error!(&env, Error::NotReady);
        }

        let oracle = OracleClient::new(&env, &Self::oracle(env.clone()));
        let resolution = oracle.resolution() as u64;
        let asset = Asset::Other(p.currency.clone());
        let mut sum: i128 = 0;
        let mut found: u32 = 0;
        for k in 0..p.twap_records as u64 {
            let ts = p.settle_at - k * resolution; // create_series checked this can't underflow
            // Only accept the exact period, never a neighbour the oracle rounds to.
            if let Some(d) = oracle.price(&asset, &ts) {
                if d.timestamp == ts && d.price > 0 {
                    sum += d.price;
                    found += 1;
                }
            }
        }

        if found >= p.min_records {
            let avg = sum / found as i128;
            let pays = match p.pays_if {
                PaysIf::Below => avg < p.strike,
                PaysIf::Above => avg > p.strike,
            };
            s.outcome = if pays {
                Outcome::Triggered
            } else {
                Outcome::NotTriggered
            };
            s.settle_price = avg;
            s.records_used = found;
        } else if now >= p.settle_at + VOID_AFTER {
            s.outcome = Outcome::Void;
        } else {
            panic_with_error!(&env, Error::NotReady);
        }

        s.settled_at = now;
        save(&env, &DataKey::Series(series_id), &s);
        Settled {
            series_id,
            outcome: s.outcome,
            settle_price: s.settle_price,
            records_used: s.records_used,
        }
        .publish(&env);
        s.outcome
    }

    /// Pays a buyer: the payout if triggered, or the premium back if void.
    /// Anyone may call it; the money only goes to `buyer`.
    pub fn claim(env: Env, buyer: Address, offer_id: u64) -> i128 {
        let offer = load_offer(&env, offer_id);
        let series = load_series(&env, offer.series_id);
        let key = DataKey::Cover(offer_id, buyer.clone());
        let mut cover: Cover = match env.storage().persistent().get(&key) {
            Some(c) => c,
            None => panic_with_error!(&env, Error::NoCover),
        };
        let per_contract = match series.outcome {
            Outcome::Pending => panic_with_error!(&env, Error::NotSettled),
            Outcome::Triggered => series.params.payout,
            Outcome::Void => offer.premium,
            Outcome::NotTriggered => panic_with_error!(&env, Error::NothingToClaim),
        };
        if cover.paid {
            panic_with_error!(&env, Error::AlreadyPaid);
        }
        let amount = per_contract * cover.quantity as i128;
        cover.paid = true;
        save(&env, &key, &cover);
        token_client(&env).transfer(&env.current_contract_address(), &buyer, &amount);
        Claimed {
            series_id: offer.series_id,
            offer_id,
            buyer,
            amount,
        }
        .publish(&env);
        amount
    }

    /// Pays a seller after settlement: collateral not owed to buyers, plus earned
    /// premiums less the fee. Anyone may call it; the money only goes to the seller.
    pub fn withdraw(env: Env, offer_id: u64) -> i128 {
        let mut offer = load_offer(&env, offer_id);
        let series = load_series(&env, offer.series_id);
        if offer.withdrawn {
            panic_with_error!(&env, Error::AlreadyPaid);
        }
        let payout = series.params.payout;
        let premiums = offer.premium * offer.sold as i128;
        let unsold = (offer.quantity - offer.sold) as i128;
        let (collateral, earned) = match series.outcome {
            Outcome::Pending => panic_with_error!(&env, Error::NotSettled),
            // Sold contracts' collateral goes to the buyers.
            Outcome::Triggered => (payout * unsold, premiums),
            Outcome::NotTriggered => (payout * offer.quantity as i128, premiums),
            // Buyers take their premiums back through `claim`.
            Outcome::Void => (payout * offer.quantity as i128, 0),
        };
        let fee = earned * Self::fee_bps(env.clone()) as i128 / 10_000;
        let amount = collateral + earned - fee;

        offer.withdrawn = true;
        save(&env, &DataKey::Offer(offer_id), &offer);
        let token = token_client(&env);
        let this = env.current_contract_address();
        if fee > 0 {
            token.transfer(&this, Self::fee_to(env.clone()), &fee);
        }
        if amount > 0 {
            token.transfer(&this, &offer.seller, &amount);
        }
        Withdrawn {
            series_id: offer.series_id,
            offer_id,
            seller: offer.seller,
            amount,
            fee,
        }
        .publish(&env);
        amount
    }

    // ---------- reads ----------

    pub fn series(env: Env, series_id: u64) -> Series {
        load_series(&env, series_id)
    }

    pub fn offer_info(env: Env, offer_id: u64) -> Offer {
        load_offer(&env, offer_id)
    }

    pub fn cover(env: Env, offer_id: u64, buyer: Address) -> Option<Cover> {
        env.storage().persistent().get(&DataKey::Cover(offer_id, buyer))
    }

    /// Offer IDs in a series, oldest first.
    pub fn series_offers(env: Env, series_id: u64) -> Vec<u64> {
        env.storage()
            .persistent()
            .get(&DataKey::SeriesOffers(series_id))
            .unwrap_or(Vec::new(&env))
    }

    /// Offer IDs a buyer holds cover in, oldest first.
    pub fn covers_of(env: Env, buyer: Address) -> Vec<u64> {
        env.storage()
            .persistent()
            .get(&DataKey::CoversOf(buyer))
            .unwrap_or(Vec::new(&env))
    }

    pub fn series_count(env: Env) -> u64 {
        env.storage().instance().get(&DataKey::NextSeries).unwrap()
    }

    pub fn offer_count(env: Env) -> u64 {
        env.storage().instance().get(&DataKey::NextOffer).unwrap()
    }

    pub fn token(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Token).unwrap()
    }

    pub fn oracle(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Oracle).unwrap()
    }

    pub fn fee_bps(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::FeeBps).unwrap()
    }

    pub fn fee_to(env: Env) -> Address {
        env.storage().instance().get(&DataKey::FeeTo).unwrap()
    }
}

// ---------- storage helpers ----------

fn token_client(env: &Env) -> token::Client<'_> {
    token::Client::new(env, &env.storage().instance().get(&DataKey::Token).unwrap())
}

fn next_id(env: &Env, key: &DataKey) -> u64 {
    let id: u64 = env.storage().instance().get(key).unwrap();
    env.storage().instance().set(key, &(id + 1));
    env.storage().instance().extend_ttl(BUMP_THRESHOLD, BUMP_TO);
    id
}

fn save<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &DataKey, value: &V) {
    env.storage().persistent().set(key, value);
    env.storage()
        .persistent()
        .extend_ttl(key, BUMP_THRESHOLD, BUMP_TO);
}

fn load_series(env: &Env, id: u64) -> Series {
    match env.storage().persistent().get(&DataKey::Series(id)) {
        Some(s) => s,
        None => panic_with_error!(env, Error::SeriesNotFound),
    }
}

fn load_offer(env: &Env, id: u64) -> Offer {
    match env.storage().persistent().get(&DataKey::Offer(id)) {
        Some(o) => o,
        None => panic_with_error!(env, Error::OfferNotFound),
    }
}

mod test;
