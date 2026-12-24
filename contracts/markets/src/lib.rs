#![no_std]
//! Private currency markets: bet on a currency, and nobody sees your pick until
//! betting closes.
//!
//! A market asks whether a currency will be **stronger** or **weaker** than a strike
//! at a set time. A bet's stake is public. Its pick is not: the contract stores only
//! a hash of it, plus the pick and salt under timelock encryption (`sealed`), which
//! nobody can read before betting closes, not even us.
//!
//! 1. `create_market`: anyone sets the strike and the times.
//! 2. `bet`, before `close_at`: pay the stake, store the hash and the sealed pick.
//! 3. `open`, from `close_at`: the seal can now be decrypted by anyone, so anyone can
//!    open every pick. The hash proves the opened pick is the one that was bet.
//! 4. `settle`, from `settle_at + SETTLE_DELAY`: anyone; averages the oracle's prices
//!    over a short window ending at `settle_at`.
//! 5. `claim`: anyone; the money only goes to the bettor. Winners get their stake back
//!    plus a share of the losing stakes, less a fee on that share only. So a winner
//!    never gets back less than they put in.
//!
//! Claims start once every pick is open. A pick that can't be opened (its owner sealed
//! junk) holds them up for `OPEN_WINDOW` after settlement at most, then counts as lost.
//!
//! Everyone gets their stake back, with no fee, if the oracle has no data, the average
//! equals the strike, or nobody picked the winning side.
//!
//! There is no admin. Prices come from any oracle with Reflector's read interface:
//! Reflector itself on mainnet, or the mirror oracle on testnet.

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, token, xdr::ToXdr, Address, Bytes, BytesN, Env, Symbol, Vec,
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

/// A pick: will the currency be worth more or less than the strike? The oracle quotes
/// USD per unit, so "USD/BRL below 5.55" is `Stronger` than a strike of 1/5.55.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Side {
    Stronger,
    Weaker,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Outcome {
    Pending,
    Stronger,
    Weaker,
    Void,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MarketParams {
    /// Currency code in the oracle, e.g. "BRL".
    pub currency: Symbol,
    /// Strike in oracle units (USD per unit, oracle decimals).
    pub strike: i128,
    /// No bets from this time; picks can be opened from it. Must be at or before the
    /// first averaged period, `settle_at - (twap_records - 1) * resolution`.
    pub close_at: u64,
    /// Must be a multiple of the oracle resolution.
    pub settle_at: u64,
    /// Oracle periods averaged, ending at `settle_at`.
    pub twap_records: u32,
    /// Fewest periods that must exist for the market to settle.
    pub min_records: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Market {
    pub params: MarketParams,
    pub outcome: Outcome,
    /// Every stake, whether its pick is open or not.
    pub pool: i128,
    pub bets: u32,
    pub opened: u32,
    /// Stakes on picks opened so far, by side.
    pub stronger: i128,
    pub weaker: i128,
    /// Average price used to settle (0 while pending, or when there was no data).
    pub settle_price: i128,
    pub records_used: u32,
    pub settled_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Bet {
    pub user: Address,
    pub stake: i128,
    /// See `commitment_hash`.
    pub commitment: BytesN<32>,
    /// The side and salt, timelock-encrypted. The contract can't check it. A bettor
    /// who seals junk only hurts themselves: a pick that is never opened loses.
    pub sealed: Bytes,
    /// Empty until opened, then the pick.
    pub pick: Vec<Side>,
    pub paid: bool,
}

/// Where a bet is: its market, and its number in that market.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BetRef {
    pub market_id: u64,
    pub bet_id: u32,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Token,
    Oracle,
    MinStake,
    FeeBps,
    FeeTo,
    NextMarket,
    Market(u64),
    Bet(u64, u32),
    /// How many bets a user has placed, and where the nth one is. One entry per bet,
    /// because a single growing list would hit the ledger's entry size limit.
    UserBets(Address),
    UserBet(Address, u32),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidConfig = 101,
    InvalidParams = 102,
    MarketNotFound = 103,
    BetNotFound = 104,
    BettingClosed = 105,
    StakeTooSmall = 106,
    BadSeal = 107,
    BettingOpen = 108,
    AlreadyOpened = 109,
    WrongPick = 110,
    OpeningOver = 111,
    NotReady = 112,
    AlreadySettled = 113,
    NotSettled = 114,
    PicksStillSealed = 115,
    NothingToClaim = 116,
    AlreadyPaid = 117,
}

// ---------- events ----------

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MarketCreated {
    #[topic]
    pub market_id: u64,
    pub currency: Symbol,
    pub strike: i128,
    pub close_at: u64,
    pub settle_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BetPlaced {
    #[topic]
    pub market_id: u64,
    pub bet_id: u32,
    pub user: Address,
    pub stake: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Opened {
    #[topic]
    pub market_id: u64,
    pub bet_id: u32,
    pub side: Side,
    pub stake: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Settled {
    #[topic]
    pub market_id: u64,
    pub outcome: Outcome,
    pub settle_price: i128,
    pub records_used: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Paid {
    #[topic]
    pub market_id: u64,
    pub bet_id: u32,
    pub user: Address,
    pub amount: i128,
    pub fee: i128,
}

// ---------- constants ----------

/// `settle` waits this long after `settle_at`, so the oracle has time to post the
/// last period. Without it, anyone could settle early on partial data.
pub const SETTLE_DELAY: u64 = 600;
/// If the oracle still lacks enough periods this long after `settle_at`, the market
/// is void. Well inside Reflector's 24 h history.
pub const VOID_AFTER: u64 = 6 * 3600;
/// How long after settlement an unopened pick can still be opened.
pub const OPEN_WINDOW: u64 = 24 * 3600;
/// Keeps a market's whole life inside the storage lifetime set on every write.
pub const MAX_HORIZON: u64 = 30 * 86_400;
pub const MAX_TWAP_RECORDS: u32 = 12;
pub const MAX_FEE_BPS: u32 = 500;
/// A sealed pick is about 600 bytes.
pub const MAX_SEALED_BYTES: u32 = 1024;

const DAY_LEDGERS: u32 = 17_280;
const BUMP_THRESHOLD: u32 = 45 * DAY_LEDGERS;
const BUMP_TO: u32 = 60 * DAY_LEDGERS;

#[contract]
pub struct Markets;

#[contractimpl]
impl Markets {
    pub fn __constructor(
        env: Env,
        token: Address,
        oracle: Address,
        min_stake: i128,
        fee_bps: u32,
        fee_to: Address,
    ) {
        if fee_bps > MAX_FEE_BPS || min_stake <= 0 {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        let s = env.storage().instance();
        s.set(&DataKey::Token, &token);
        s.set(&DataKey::Oracle, &oracle);
        s.set(&DataKey::MinStake, &min_stake);
        s.set(&DataKey::FeeBps, &fee_bps);
        s.set(&DataKey::FeeTo, &fee_to);
        s.set(&DataKey::NextMarket, &0u64);
    }

    /// Anyone can create a market; the terms are checked here.
    pub fn create_market(env: Env, params: MarketParams) -> u64 {
        let now = env.ledger().timestamp();
        let resolution = OracleClient::new(&env, &Self::oracle(env.clone())).resolution() as u64;
        let p = &params;
        let valid = p.strike > 0
            && p.close_at > now
            && p.settle_at <= now + MAX_HORIZON
            && resolution > 0
            && p.settle_at.is_multiple_of(resolution)
            && p.twap_records <= MAX_TWAP_RECORDS
            && p.min_records >= 1
            && p.min_records <= p.twap_records; // so twap_records >= 1 too
                                                // Betting must close before the first averaged period, so nobody can bet
                                                // after part of the settlement price is already public.
        let first_period = (p.twap_records as u64)
            .checked_sub(1)
            .and_then(|n| n.checked_mul(resolution))
            .and_then(|back| p.settle_at.checked_sub(back));
        if !valid || first_period.is_none_or(|first| p.close_at > first) {
            panic_with_error!(&env, Error::InvalidParams);
        }

        let s = env.storage().instance();
        let id: u64 = s.get(&DataKey::NextMarket).unwrap();
        s.set(&DataKey::NextMarket, &(id + 1));
        s.extend_ttl(BUMP_THRESHOLD, BUMP_TO);
        save(
            &env,
            &DataKey::Market(id),
            &Market {
                params: params.clone(),
                outcome: Outcome::Pending,
                pool: 0,
                bets: 0,
                opened: 0,
                stronger: 0,
                weaker: 0,
                settle_price: 0,
                records_used: 0,
                settled_at: 0,
            },
        );
        MarketCreated {
            market_id: id,
            currency: params.currency,
            strike: params.strike,
            close_at: params.close_at,
            settle_at: params.settle_at,
        }
        .publish(&env);
        id
    }

    /// Pay `stake` on a hidden pick. Returns the bet's number in the market.
    pub fn bet(
        env: Env,
        user: Address,
        market_id: u64,
        stake: i128,
        commitment: BytesN<32>,
        sealed: Bytes,
    ) -> u32 {
        user.require_auth();
        let mut m = load_market(&env, market_id);
        if env.ledger().timestamp() >= m.params.close_at {
            panic_with_error!(&env, Error::BettingClosed);
        }
        if stake < Self::min_stake(env.clone()) {
            panic_with_error!(&env, Error::StakeTooSmall);
        }
        if sealed.is_empty() || sealed.len() > MAX_SEALED_BYTES {
            panic_with_error!(&env, Error::BadSeal);
        }
        token_client(&env).transfer(&user, env.current_contract_address(), &stake);

        let bet_id = m.bets;
        m.bets += 1;
        m.pool += stake;
        save(&env, &DataKey::Market(market_id), &m);
        save(
            &env,
            &DataKey::Bet(market_id, bet_id),
            &Bet {
                user: user.clone(),
                stake,
                commitment,
                sealed,
                pick: Vec::new(&env),
                paid: false,
            },
        );
        let n = Self::user_bet_count(env.clone(), user.clone());
        save(
            &env,
            &DataKey::UserBet(user.clone(), n),
            &BetRef { market_id, bet_id },
        );
        save(&env, &DataKey::UserBets(user.clone()), &(n + 1));
        BetPlaced {
            market_id,
            bet_id,
            user,
            stake,
        }
        .publish(&env);
        bet_id
    }

    /// Open a pick once betting has closed. Anyone can: the seal gives them the side
    /// and salt, and only the pair that was bet matches the hash.
    pub fn open(env: Env, market_id: u64, bet_id: u32, side: Side, salt: BytesN<32>) {
        let mut m = load_market(&env, market_id);
        let now = env.ledger().timestamp();
        if now < m.params.close_at {
            panic_with_error!(&env, Error::BettingOpen);
        }
        if m.outcome != Outcome::Pending && now >= m.settled_at + OPEN_WINDOW {
            panic_with_error!(&env, Error::OpeningOver);
        }
        let mut b = load_bet(&env, market_id, bet_id);
        if !b.pick.is_empty() {
            panic_with_error!(&env, Error::AlreadyOpened);
        }
        let this = env.current_contract_address();
        if commitment_hash(&env, &this, market_id, &b.user, side, &salt) != b.commitment {
            panic_with_error!(&env, Error::WrongPick);
        }

        b.pick.push_back(side);
        save(&env, &DataKey::Bet(market_id, bet_id), &b);
        m.opened += 1;
        match side {
            Side::Stronger => m.stronger += b.stake,
            Side::Weaker => m.weaker += b.stake,
        }
        save(&env, &DataKey::Market(market_id), &m);
        Opened {
            market_id,
            bet_id,
            side,
            stake: b.stake,
        }
        .publish(&env);
    }

    /// Anyone can settle. Averages the oracle periods
    /// `settle_at - (twap_records - 1) * resolution ..= settle_at`.
    pub fn settle(env: Env, market_id: u64) -> Outcome {
        let mut m = load_market(&env, market_id);
        if m.outcome != Outcome::Pending {
            panic_with_error!(&env, Error::AlreadySettled);
        }
        let now = env.ledger().timestamp();
        let p = &m.params;
        if now < p.settle_at + SETTLE_DELAY {
            panic_with_error!(&env, Error::NotReady);
        }

        let oracle = OracleClient::new(&env, &Self::oracle(env.clone()));
        let resolution = oracle.resolution() as u64;
        let asset = Asset::Other(p.currency.clone());
        let mut sum: i128 = 0;
        let mut found: u32 = 0;
        for k in 0..p.twap_records as u64 {
            let ts = p.settle_at - k * resolution; // create_market checked this can't underflow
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
            m.outcome = match avg.cmp(&p.strike) {
                core::cmp::Ordering::Greater => Outcome::Stronger,
                core::cmp::Ordering::Less => Outcome::Weaker,
                core::cmp::Ordering::Equal => Outcome::Void,
            };
            m.settle_price = avg;
            m.records_used = found;
        } else if now >= p.settle_at + VOID_AFTER {
            m.outcome = Outcome::Void;
        } else {
            panic_with_error!(&env, Error::NotReady);
        }

        m.settled_at = now;
        save(&env, &DataKey::Market(market_id), &m);
        Settled {
            market_id,
            outcome: m.outcome,
            settle_price: m.settle_price,
            records_used: m.records_used,
        }
        .publish(&env);
        m.outcome
    }

    /// Pay a bet what it is owed: stake plus winnings, or the stake back if the market
    /// is void or nobody won. Anyone may call it; the money only goes to the bettor.
    pub fn claim(env: Env, market_id: u64, bet_id: u32) -> i128 {
        let m = load_market(&env, market_id);
        let mut b = load_bet(&env, market_id, bet_id);
        let (won, winners) = match m.outcome {
            Outcome::Pending => panic_with_error!(&env, Error::NotSettled),
            Outcome::Stronger => (b.pick.first() == Some(Side::Stronger), m.stronger),
            Outcome::Weaker => (b.pick.first() == Some(Side::Weaker), m.weaker),
            Outcome::Void => (false, 0),
        };
        // Until every pick is open, or the window is over, the split isn't final.
        if m.outcome != Outcome::Void
            && m.opened < m.bets
            && env.ledger().timestamp() < m.settled_at + OPEN_WINDOW
        {
            panic_with_error!(&env, Error::PicksStillSealed);
        }
        if winners > 0 && !won {
            panic_with_error!(&env, Error::NothingToClaim);
        }
        if b.paid {
            panic_with_error!(&env, Error::AlreadyPaid);
        }

        // Unopened picks count as lost, so their stakes are part of the winnings.
        let winnings = if winners > 0 {
            (m.pool - winners) * b.stake / winners
        } else {
            0
        };
        let fee = winnings * Self::fee_bps(env.clone()) as i128 / 10_000;
        let amount = b.stake + winnings - fee;

        b.paid = true;
        save(&env, &DataKey::Bet(market_id, bet_id), &b);
        let token = token_client(&env);
        let this = env.current_contract_address();
        if fee > 0 {
            token.transfer(&this, Self::fee_to(env.clone()), &fee);
        }
        token.transfer(&this, &b.user, &amount);
        Paid {
            market_id,
            bet_id,
            user: b.user,
            amount,
            fee,
        }
        .publish(&env);
        amount
    }

    // ---------- reads ----------

    pub fn market(env: Env, market_id: u64) -> Market {
        load_market(&env, market_id)
    }

    pub fn bet_info(env: Env, market_id: u64, bet_id: u32) -> Bet {
        load_bet(&env, market_id, bet_id)
    }

    /// How many bets a user has placed, in all markets.
    pub fn user_bet_count(env: Env, user: Address) -> u32 {
        let key = DataKey::UserBets(user);
        env.storage().persistent().get(&key).unwrap_or(0)
    }

    /// Where a user's nth bet is, counting from 0.
    pub fn user_bet(env: Env, user: Address, n: u32) -> BetRef {
        match env.storage().persistent().get(&DataKey::UserBet(user, n)) {
            Some(r) => r,
            None => panic_with_error!(&env, Error::BetNotFound),
        }
    }

    pub fn market_count(env: Env) -> u64 {
        env.storage().instance().get(&DataKey::NextMarket).unwrap()
    }

    pub fn token(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Token).unwrap()
    }

    pub fn oracle(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Oracle).unwrap()
    }

    pub fn min_stake(env: Env) -> i128 {
        env.storage().instance().get(&DataKey::MinStake).unwrap()
    }

    pub fn fee_bps(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::FeeBps).unwrap()
    }

    pub fn fee_to(env: Env) -> Address {
        env.storage().instance().get(&DataKey::FeeTo).unwrap()
    }
}

/// `sha256(contract ‖ market_id ‖ user ‖ side ‖ salt)`.
///
/// `contract` and `user` are the XDR of the address as an ScVal, `market_id` is 8
/// bytes big-endian, `side` is one byte (1 = stronger, 0 = weaker), `salt` is 32
/// random bytes. Including `user` makes copying someone's hash and seal useless.
///
/// Compute it off-chain. Sending a salt to an RPC node before betting closes would
/// expose the pick, so the contract has no public function for it.
pub fn commitment_hash(
    env: &Env,
    contract: &Address,
    market_id: u64,
    user: &Address,
    side: Side,
    salt: &BytesN<32>,
) -> BytesN<32> {
    let mut b = Bytes::new(env);
    b.append(&contract.clone().to_xdr(env));
    b.extend_from_array(&market_id.to_be_bytes());
    b.append(&user.clone().to_xdr(env));
    b.push_back(match side {
        Side::Stronger => 1,
        Side::Weaker => 0,
    });
    b.extend_from_array(&salt.to_array());
    env.crypto().sha256(&b).into()
}

// ---------- storage helpers ----------

fn token_client(env: &Env) -> token::Client<'_> {
    token::Client::new(env, &env.storage().instance().get(&DataKey::Token).unwrap())
}

fn save<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &DataKey, value: &V) {
    env.storage().persistent().set(key, value);
    env.storage()
        .persistent()
        .extend_ttl(key, BUMP_THRESHOLD, BUMP_TO);
}

fn load_market(env: &Env, id: u64) -> Market {
    match env.storage().persistent().get(&DataKey::Market(id)) {
        Some(m) => m,
        None => panic_with_error!(env, Error::MarketNotFound),
    }
}

fn load_bet(env: &Env, market_id: u64, bet_id: u32) -> Bet {
    match env
        .storage()
        .persistent()
        .get(&DataKey::Bet(market_id, bet_id))
    {
        Some(b) => b,
        None => panic_with_error!(env, Error::BetNotFound),
    }
}

mod test;
