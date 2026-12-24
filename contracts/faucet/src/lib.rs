#![no_std]
//! Hands out test dollars (TUSD) so anyone can try the app without asking us.
//!
//! The faucet holds a balance that anyone may top up, and pays a fixed amount per
//! account per cooldown. It has no admin and no way to withdraw. Testnet only: a
//! cooldown per account does not stop someone who makes many accounts.

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, token, Address, Env,
};

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Token,
    Amount,
    Cooldown,
    /// When an account last took test dollars.
    Last(Address),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidConfig = 1,
    TooSoon = 2,
}

const DAY_LEDGERS: u32 = 17_280;

#[contract]
pub struct Faucet;

#[contractimpl]
impl Faucet {
    /// `amount` in token units per claim; `cooldown` in seconds.
    pub fn __constructor(env: Env, token: Address, amount: i128, cooldown: u64) {
        if amount <= 0 {
            panic_with_error!(&env, Error::InvalidConfig);
        }
        let s = env.storage().instance();
        s.set(&DataKey::Token, &token);
        s.set(&DataKey::Amount, &amount);
        s.set(&DataKey::Cooldown, &cooldown);
    }

    /// Pay `to` the fixed amount. `to` signs, so nobody can use up its turn.
    pub fn drip(env: Env, to: Address) -> i128 {
        to.require_auth();
        let now = env.ledger().timestamp();
        if now < Self::next_drip(env.clone(), to.clone()) {
            panic_with_error!(&env, Error::TooSoon);
        }
        let key = DataKey::Last(to.clone());
        env.storage().persistent().set(&key, &now);
        env.storage()
            .instance()
            .extend_ttl(14 * DAY_LEDGERS, 60 * DAY_LEDGERS);

        let amount = Self::amount(env.clone());
        token::Client::new(&env, &Self::token(env.clone())).transfer(
            &env.current_contract_address(),
            &to,
            &amount,
        );
        amount
    }

    /// Earliest time `to` can take test dollars (0 if it never has).
    pub fn next_drip(env: Env, to: Address) -> u64 {
        let last: Option<u64> = env.storage().persistent().get(&DataKey::Last(to));
        let cooldown: u64 = env.storage().instance().get(&DataKey::Cooldown).unwrap();
        last.map_or(0, |t| t.saturating_add(cooldown))
    }

    pub fn token(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Token).unwrap()
    }

    pub fn amount(env: Env) -> i128 {
        env.storage().instance().get(&DataKey::Amount).unwrap()
    }
}

mod test;
