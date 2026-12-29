//! Page reclamation shared by the transaction journal and the chat database.
use operit_host_api::{HostResult, RuntimeSqliteConnection};

/// Write configuration applied whenever the chat database is opened: WAL journal with a 64 MiB
/// cap on stale journals, `synchronous=NORMAL` (commits are atomic and WAL frames checksummed, so
/// only the last few committed transactions can be lost on power failure — never corruption), and
/// a 256-page autocheckpoint (8 MiB at the 32 KiB chat page size) to keep that loss window short.
/// Connection-scoped settings reset on every reopen.
pub(crate) const CHAT_WRITE_CONFIG: &str = "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA journal_size_limit=67108864; PRAGMA wal_autocheckpoint=256;";

/// Applies the chat database write configuration. WAL is persisted in the database header, so
/// this also repairs a file installed by a restore or a schema rebuild. Call it after page_size.
pub(crate) fn configure_chat_database(db: &mut dyn RuntimeSqliteConnection) -> HostResult<()> {
    db.executeBatch(CHAT_WRITE_CONFIG)?;
    Ok(())
}

/// Folds pending WAL frames back into the main file during idle maintenance so checkpoint debt
/// (and the journal file) cannot accumulate while the database would otherwise be quiet.
pub(crate) fn checkpoint_chat_database(db: &mut dyn RuntimeSqliteConnection) -> HostResult<()> {
    db.executeBatch("PRAGMA wal_checkpoint(TRUNCATE)")?;
    Ok(())
}

/// New files can opt in before their first table. Existing NONE files need a pointer-map rebuild.
pub(crate) fn enable_incremental(db: &mut dyn RuntimeSqliteConnection) -> HostResult<()> {
    db.executeBatch("PRAGMA auto_vacuum=INCREMENTAL;")?;
    if db.query("PRAGMA auto_vacuum", vec![])?[0].valueAt(0)?.asI64()? == 0 {
        db.executeBatch("VACUUM")?;
    }
    Ok(())
}

/// Defer legacy rebuilds until there is space to release; subsequent passes return at most four MiB.
pub(crate) fn reclaim(db: &mut dyn RuntimeSqliteConnection) -> HostResult<()> {
    let free = db.query("PRAGMA freelist_count", vec![])?[0].valueAt(0)?.asI64()?;
    let page_size = db.query("PRAGMA page_size", vec![])?[0].valueAt(0)?.asI64()?;
    if free * page_size < 256 * 1024 { return Ok(()); }
    if db.query("PRAGMA auto_vacuum", vec![])?[0].valueAt(0)?.asI64()? != 2 {
        enable_incremental(db)?;
    }
    // SQLite yields one row per returned page. Executing only the first step leaks the rest of the budget.
    let pages = (4 * 1024 * 1024 / page_size).max(1);
    db.visitRows(&format!("PRAGMA incremental_vacuum({pages})"), vec![], &mut |_| Ok(()))?;
    Ok(())
}
