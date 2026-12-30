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

/// Delete only retired chat bodies. Keep the parent and its durable queue entry until
/// every child table is empty, even when one snapshot spans multiple idle passes.
fn remove_chat_rows(tx: &mut dyn operit_host_api::RuntimeSqliteTransaction) -> HostResult<()> {
    const HEAD: &str = "SELECT opId FROM _operit_chat_reclaim ORDER BY rowid LIMIT 128";
    let mut remaining = 1024usize;
    for table in ["sync_sql_message_part_rows", "sync_sql_message_variant_rows",
                  "sync_sql_message_rows", "sync_sql_chat_rows", "sync_sql_deletions"] {
        // Drive indexed lookups from the queue even when most of the journal is live.
        let sql = format!("DELETE FROM {table} WHERE rowid IN (
            SELECT d.rowid FROM ({HEAD}) q CROSS JOIN {table} d ON d.opId=q.opId LIMIT {remaining})");
        remaining -= tx.execute(&sql, vec![])?;
        if remaining == 0 { return Ok(()); }
    }
    tx.execute(&format!("DELETE FROM sync_sql_operations WHERE opId IN ({HEAD})"), vec![])?;
    Ok(())
}

/// One committed slice is independently restartable. Page vacuum runs on a separate pass.
pub(crate) fn reclaim_chat_batch(db: &mut dyn RuntimeSqliteConnection) -> HostResult<bool> {
    if db.query("SELECT 1 FROM _operit_chat_reclaim LIMIT 1", vec![])?.is_empty() { return Ok(false); }
    let mut tx = db.beginTransaction()?;
    if let Err(error) = remove_chat_rows(tx.as_mut()) {
        tx.rollback()?;
        return Err(error);
    }
    tx.commit()?;
    Ok(true)
}
