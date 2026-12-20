#![no_std]
//! Stellar Sentinel policy contract.
//!
//! A human admin sets the rules; an AI agent is only a restricted signer.
//! Every cross-chain transfer must pass `authorize` on-chain first:
//! spending cap per period, recipient whitelist, one active transfer.
//! A violating transfer is rejected by this contract, not by the UI.
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, symbol_short, Address, BytesN, Env,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    InvalidAmount = 3,
    CapExceeded = 4,
    RecipientNotWhitelisted = 5,
    TransferAlreadyActive = 6,
    UnknownTransfer = 7,
    TransferNotActive = 8,
    InvalidCap = 9,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Status {
    Pending,
    Settled,
    Failed,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Transfer {
    pub id: u64,
    pub amount: i128,
    pub dest_domain: u32,
    pub recipient: BytesN<32>,
    pub status: Status,
    pub created_at: u64,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    Agent,
    Cap,
    PeriodSecs,
    PeriodStart,
    SpentInPeriod,
    NextId,
    ActiveId,
    Whitelist(BytesN<32>),
    Transfer(u64),
}

#[contract]
pub struct SentinelPolicy;

#[contractimpl]
impl SentinelPolicy {
    pub fn init(
        env: Env,
        admin: Address,
        agent: Address,
        cap: i128,
        period_secs: u64,
    ) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Admin) {
            return Err(Error::AlreadyInitialized);
        }
        if cap <= 0 || period_secs == 0 {
            return Err(Error::InvalidCap);
        }
        admin.require_auth();
        let s = env.storage().instance();
        s.set(&DataKey::Admin, &admin);
        s.set(&DataKey::Agent, &agent);
        s.set(&DataKey::Cap, &cap);
        s.set(&DataKey::PeriodSecs, &period_secs);
        s.set(&DataKey::PeriodStart, &env.ledger().timestamp());
        s.set(&DataKey::SpentInPeriod, &0i128);
        s.set(&DataKey::NextId, &1u64);
        Ok(())
    }

    pub fn set_cap(env: Env, cap: i128) -> Result<(), Error> {
        Self::require_admin(&env)?;
        if cap <= 0 {
            return Err(Error::InvalidCap);
        }
        env.storage().instance().set(&DataKey::Cap, &cap);
        Ok(())
    }

    pub fn set_agent(env: Env, agent: Address) -> Result<(), Error> {
        Self::require_admin(&env)?;
        env.storage().instance().set(&DataKey::Agent, &agent);
        Ok(())
    }

    pub fn whitelist_add(env: Env, recipient: BytesN<32>) -> Result<(), Error> {
        Self::require_admin(&env)?;
        env.storage()
            .persistent()
            .set(&DataKey::Whitelist(recipient), &true);
        Ok(())
    }

    pub fn whitelist_remove(env: Env, recipient: BytesN<32>) -> Result<(), Error> {
        Self::require_admin(&env)?;
        env.storage()
            .persistent()
            .remove(&DataKey::Whitelist(recipient));
        Ok(())
    }

    pub fn is_whitelisted(env: Env, recipient: BytesN<32>) -> bool {
        env.storage()
            .persistent()
            .get(&DataKey::Whitelist(recipient))
            .unwrap_or(false)
    }

    /// The agent requests a transfer. All policy checks happen here,
    /// on-chain. On success the transfer is recorded Pending and locked
    /// as the single active transfer until settled/failed.
    pub fn authorize(
        env: Env,
        amount: i128,
        dest_domain: u32,
        recipient: BytesN<32>,
    ) -> Result<u64, Error> {
        let s = env.storage().instance();
        let agent: Address = s.get(&DataKey::Agent).ok_or(Error::NotInitialized)?;
        agent.require_auth();

        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if !Self::is_whitelisted(env.clone(), recipient.clone()) {
            return Err(Error::RecipientNotWhitelisted);
        }
        if s.has(&DataKey::ActiveId) {
            return Err(Error::TransferAlreadyActive);
        }

        // Roll the spending period if it has elapsed.
        let now = env.ledger().timestamp();
        let period_start: u64 = s.get(&DataKey::PeriodStart).unwrap_or(now);
        let period_secs: u64 = s.get(&DataKey::PeriodSecs).unwrap_or(86_400);
        let mut spent: i128 = s.get(&DataKey::SpentInPeriod).unwrap_or(0);
        if now >= period_start + period_secs {
            s.set(&DataKey::PeriodStart, &now);
            spent = 0;
        }
        let cap: i128 = s.get(&DataKey::Cap).ok_or(Error::NotInitialized)?;
        if spent + amount > cap {
            return Err(Error::CapExceeded);
        }

        let id: u64 = s.get(&DataKey::NextId).unwrap_or(1);
        let transfer = Transfer {
            id,
            amount,
            dest_domain,
            recipient,
            status: Status::Pending,
            created_at: now,
        };
        env.storage()
            .persistent()
            .set(&DataKey::Transfer(id), &transfer);
        s.set(&DataKey::SpentInPeriod, &(spent + amount));
        s.set(&DataKey::NextId, &(id + 1));
        s.set(&DataKey::ActiveId, &id);
        env.events()
            .publish((symbol_short!("auth"), id), (amount, dest_domain));
        Ok(id)
    }

    pub fn mark_settled(env: Env, id: u64) -> Result<(), Error> {
        Self::finish(&env, id, Status::Settled)
    }

    pub fn mark_failed(env: Env, id: u64) -> Result<(), Error> {
        Self::finish(&env, id, Status::Failed)
    }

    pub fn get_transfer(env: Env, id: u64) -> Result<Transfer, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Transfer(id))
            .ok_or(Error::UnknownTransfer)
    }

    pub fn spent_in_period(env: Env) -> i128 {
        env.storage()
            .instance()
            .get(&DataKey::SpentInPeriod)
            .unwrap_or(0)
    }

    pub fn cap(env: Env) -> i128 {
        env.storage().instance().get(&DataKey::Cap).unwrap_or(0)
    }

    pub fn active_id(env: Env) -> Option<u64> {
        env.storage().instance().get(&DataKey::ActiveId)
    }

    fn finish(env: &Env, id: u64, status: Status) -> Result<(), Error> {
        let s = env.storage().instance();
        let agent: Address = s.get(&DataKey::Agent).ok_or(Error::NotInitialized)?;
        agent.require_auth();
        let mut transfer: Transfer = env
            .storage()
            .persistent()
            .get(&DataKey::Transfer(id))
            .ok_or(Error::UnknownTransfer)?;
        if transfer.status != Status::Pending {
            return Err(Error::TransferNotActive);
        }
        transfer.status = status;
        env.storage()
            .persistent()
            .set(&DataKey::Transfer(id), &transfer);
        if s.get::<_, u64>(&DataKey::ActiveId) == Some(id) {
            s.remove(&DataKey::ActiveId);
        }
        env.events().publish((symbol_short!("done"), id), ());
        Ok(())
    }

    fn require_admin(env: &Env) -> Result<(), Error> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(Error::NotInitialized)?;
        admin.require_auth();
        Ok(())
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::{testutils::Address as _, Address, BytesN, Env};

    fn setup() -> (Env, SentinelPolicyClient<'static>, Address, Address, BytesN<32>) {
        let env = Env::default();
        env.mock_all_auths();
        let contract_id = env.register(SentinelPolicy, ());
        let client = SentinelPolicyClient::new(&env, &contract_id);
        let admin = Address::generate(&env);
        let agent = Address::generate(&env);
        // cap: 100 USDC in stroops (7 decimals)
        client.init(&admin, &agent, &1_000_000_000i128, &86_400u64);
        let recipient = BytesN::from_array(&env, &[7u8; 32]);
        client.whitelist_add(&recipient);
        (env, client, admin, agent, recipient)
    }

    #[test]
    fn authorize_within_cap_ok() {
        let (_env, client, _a, _g, recipient) = setup();
        let id = client.authorize(&500_000_000i128, &6u32, &recipient);
        assert_eq!(id, 1);
        assert_eq!(client.spent_in_period(), 500_000_000);
        assert_eq!(client.active_id(), Some(1));
    }

    #[test]
    fn authorize_over_cap_rejected() {
        let (_env, client, _a, _g, recipient) = setup();
        let res = client.try_authorize(&2_000_000_000i128, &6u32, &recipient);
        assert!(res.is_err());
    }

    #[test]
    fn authorize_non_whitelisted_rejected() {
        let (env, client, _a, _g, _r) = setup();
        let stranger = BytesN::from_array(&env, &[9u8; 32]);
        let res = client.try_authorize(&100i128, &6u32, &stranger);
        assert!(res.is_err());
    }

    #[test]
    fn second_active_transfer_rejected_then_settle_unlocks() {
        let (_env, client, _a, _g, recipient) = setup();
        let id = client.authorize(&100_000_000i128, &6u32, &recipient);
        let res = client.try_authorize(&100_000_000i128, &6u32, &recipient);
        assert!(res.is_err());
        client.mark_settled(&id);
        assert_eq!(client.active_id(), None);
        let id2 = client.authorize(&100_000_000i128, &6u32, &recipient);
        assert_eq!(id2, 2);
    }

    #[test]
    fn cumulative_cap_enforced() {
        let (_env, client, _a, _g, recipient) = setup();
        let id = client.authorize(&600_000_000i128, &6u32, &recipient);
        client.mark_settled(&id);
        // 60 + 50 > cap 100
        let res = client.try_authorize(&500_000_000i128, &6u32, &recipient);
        assert!(res.is_err());
    }
}
