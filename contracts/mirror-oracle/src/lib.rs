#![no_std]
//! Mirror oracle: a testnet copy of Reflector's mainnet FX feed.
//!
//! The read interface matches Reflector v7 (`base`, `decimals`, `resolution`,
//! `assets`, `last_timestamp`, `lastprice`, `price`, `prices`), so the markets
//! contract can read this mirror or the real Reflector oracle with the same code.
//!
//! Trust model: only the `admin` (the relayer) can write prices. Every price is
//! stored at the same timestamp it has on mainnet Reflector, so anyone can check
//! a mirrored value against `price(asset, timestamp)` on mainnet while mainnet
//! still holds that history (about 24 hours).

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, Address, Env, String,
    Symbol, Vec,
};

/// Same shape as Reflector's `Asset`, so values encode identically.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq, Ord, PartialOrd)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

/// Same shape as Reflector's `PriceData`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq, Ord, PartialOrd)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    Base,
    Decimals,
    Resolution,
    Assets,
    Source,
    LastTimestamp,
    Price(Asset, u64),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AssetMissing = 2,
    AssetAlreadyExists = 3,
    InvalidConfig = 4,
    InvalidTimestamp = 5,
    InvalidPricesUpdate = 8,
}

/// Most records `prices()` will walk back over (Reflector's own limit is about 20).
pub const MAX_RECORDS: u32 = 24;

/// Price entries live in temporary storage. Keep them about 3 days at 5 s ledgers,
/// longer than mainnet Reflector's 24 h history, so a market can always settle.
const PRICE_TTL_LEDGERS: u32 = 3 * 17_280;
const INSTANCE_BUMP_THRESHOLD: u32 = 7 * 17_280;
const INSTANCE_BUMP_TO: u32 = 30 * 17_280;

#[contract]
pub struct MirrorOracle;

#[contractimpl]
impl MirrorOracle {
    /// `source_note` is a human-readable note of what is mirrored, for example
    /// "Reflector FX mainnet CBKGPWGK...CJZC".
    pub fn __constructor(
        env: Env,
        admin: Address,
        base: Asset,
        decimals: u32,
        resolution: u32,
        assets: Vec<Asset>,
        source_note: String,
    ) {
        if resolution == 0 || decimals > 18 {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        let s = env.storage().instance();
        s.set(&DataKey::Admin, &admin);
        s.set(&DataKey::Base, &base);
        s.set(&DataKey::Decimals, &decimals);
        s.set(&DataKey::Resolution, &resolution);
        s.set(&DataKey::Assets, &dedup(&env, assets));
        s.set(&DataKey::Source, &source_note);
        s.set(&DataKey::LastTimestamp, &0u64);
    }

    // ----- writes (admin only) -----

    /// Store one price per asset for one period. `timestamp` must be aligned to
    /// `resolution`, later than the last stored period, and not in the future.
    pub fn set_prices(env: Env, timestamp: u64, assets: Vec<Asset>, prices: Vec<i128>) {
        Self::admin(env.clone()).require_auth();

        let resolution = Self::resolution(env.clone()) as u64;
        let last = Self::last_timestamp(env.clone());
        if !timestamp.is_multiple_of(resolution)
            || timestamp <= last
            || timestamp > env.ledger().timestamp()
        {
            panic_with_error!(&env, Error::InvalidTimestamp);
        }
        if assets.is_empty() || assets.len() != prices.len() {
            panic_with_error!(&env, Error::InvalidPricesUpdate);
        }

        let known = Self::assets(env.clone());
        let temp = env.storage().temporary();
        for i in 0..assets.len() {
            let asset = assets.get_unchecked(i);
            let price = prices.get_unchecked(i);
            if !known.contains(&asset) {
                panic_with_error!(&env, Error::AssetMissing);
            }
            if price <= 0 {
                panic_with_error!(&env, Error::InvalidPricesUpdate);
            }
            let key = DataKey::Price(asset, timestamp);
            temp.set(&key, &price);
            temp.extend_ttl(&key, PRICE_TTL_LEDGERS, PRICE_TTL_LEDGERS);
        }

        env.storage()
            .instance()
            .set(&DataKey::LastTimestamp, &timestamp);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_BUMP_THRESHOLD, INSTANCE_BUMP_TO);
    }

    pub fn add_assets(env: Env, assets: Vec<Asset>) {
        Self::admin(env.clone()).require_auth();
        let mut known = Self::assets(env.clone());
        for asset in assets.iter() {
            if known.contains(&asset) {
                panic_with_error!(&env, Error::AssetAlreadyExists);
            }
            known.push_back(asset);
        }
        env.storage().instance().set(&DataKey::Assets, &known);
    }

    // ----- reads (Reflector-compatible) -----

    pub fn admin(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Admin).unwrap()
    }

    pub fn base(env: Env) -> Asset {
        env.storage().instance().get(&DataKey::Base).unwrap()
    }

    pub fn decimals(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::Decimals).unwrap()
    }

    /// Seconds per price period.
    pub fn resolution(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::Resolution).unwrap()
    }

    pub fn assets(env: Env) -> Vec<Asset> {
        env.storage().instance().get(&DataKey::Assets).unwrap()
    }

    pub fn source(env: Env) -> String {
        env.storage().instance().get(&DataKey::Source).unwrap()
    }

    /// Timestamp of the most recent stored period, 0 before the first update.
    pub fn last_timestamp(env: Env) -> u64 {
        env.storage()
            .instance()
            .get(&DataKey::LastTimestamp)
            .unwrap_or(0)
    }

    /// Price for the period that contains `timestamp`, if one was stored.
    pub fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData> {
        let resolution = Self::resolution(env.clone()) as u64;
        let period = timestamp - timestamp % resolution;
        read(&env, asset, period)
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        let last = Self::last_timestamp(env.clone());
        if last == 0 {
            return None;
        }
        read(&env, asset, last)
    }

    /// Up to `records` most recent stored prices, newest first. Periods the
    /// relayer missed are skipped, not filled. `None` when nothing is stored.
    pub fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        let last = Self::last_timestamp(env.clone());
        if last == 0 || records == 0 || records > MAX_RECORDS {
            return None;
        }
        let resolution = Self::resolution(env.clone()) as u64;
        let mut out = Vec::new(&env);
        for i in 0..records as u64 {
            let back = i * resolution;
            if back > last {
                break;
            }
            if let Some(p) = read(&env, asset.clone(), last - back) {
                out.push_back(p);
            }
        }
        if out.is_empty() {
            None
        } else {
            Some(out)
        }
    }
}

fn read(env: &Env, asset: Asset, period: u64) -> Option<PriceData> {
    env.storage()
        .temporary()
        .get::<_, i128>(&DataKey::Price(asset, period))
        .map(|price| PriceData {
            price,
            timestamp: period,
        })
}

fn dedup(env: &Env, assets: Vec<Asset>) -> Vec<Asset> {
    let mut out = Vec::new(env);
    for a in assets.iter() {
        if !out.contains(&a) {
            out.push_back(a);
        }
    }
    out
}

mod test;
