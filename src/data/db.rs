use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub id: i64,
    pub role: String,
    pub content: String,
    pub expression: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryItem {
    pub id: i64,
    pub content: String,
    pub importance: i32,
    pub created_at: i64,
}

pub struct MemoryDb {
    conn: Mutex<Connection>,
}

fn now_ts() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn ensure_column(conn: &Connection, table: &str, column: &str, ddl: &str) -> Result<(), String> {
    let sql = format!("PRAGMA table_info({table})");
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let mut rows = stmt.query([]).map_err(|e| e.to_string())?;
    let mut exists = false;
    while let Ok(Some(row)) = rows.next() {
        let name: String = row.get(1).unwrap_or_default();
        if name == column {
            exists = true;
            break;
        }
    }
    drop(rows);
    drop(stmt);
    if !exists {
        conn.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {ddl}"))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

impl MemoryDb {
    pub fn open(path: &Path) -> Result<Self, String> {
        let conn = Connection::open(path).map_err(|e| format!("SQLite open error: {e}"))?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA cache_size = -512;
            PRAGMA temp_store = MEMORY;
            CREATE TABLE IF NOT EXISTS messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                expression TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS memories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                content TEXT NOT NULL UNIQUE,
                importance INTEGER NOT NULL DEFAULT 1,
                created_at INTEGER NOT NULL
            );
            ",
        )
        .map_err(|e| format!("SQLite schema error: {e}"))?;

        // Multi-character support: every message/memory belongs to a character profile.
        ensure_column(
            &conn,
            "messages",
            "character_id",
            "character_id TEXT NOT NULL DEFAULT ''",
        )?;
        ensure_column(
            &conn,
            "memories",
            "character_id",
            "character_id TEXT NOT NULL DEFAULT ''",
        )?;
        let _ = conn.execute_batch(
            "CREATE INDEX IF NOT EXISTS idx_messages_char ON messages(character_id, id);
             CREATE INDEX IF NOT EXISTS idx_memories_char ON memories(character_id, importance);",
        );
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    /// One-time migration for legacy single-character rows: attach them to the active character.
    pub fn assign_unscoped_to(&self, character_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "DB lock poisoned")?;
        conn.execute(
            "UPDATE messages SET character_id = ?1 WHERE character_id = ''",
            params![character_id],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE memories SET character_id = ?1 WHERE character_id = ''",
            params![character_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn add_message(
        &self,
        character_id: &str,
        role: &str,
        content: &str,
        expression: &str,
    ) -> Result<ChatMessage, String> {
        let ts = now_ts();
        let conn = self.conn.lock().map_err(|_| "DB lock poisoned")?;
        conn.execute(
            "INSERT INTO messages (character_id, role, content, expression, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![character_id, role, content, expression, ts],
        )
        .map_err(|e| e.to_string())?;
        let id = conn.last_insert_rowid();
        Ok(ChatMessage {
            id,
            role: role.to_string(),
            content: content.to_string(),
            expression: expression.to_string(),
            created_at: ts,
        })
    }

    pub fn recent_messages(&self, character_id: &str, limit: usize) -> Result<Vec<ChatMessage>, String> {
        let conn = self.conn.lock().map_err(|_| "DB lock poisoned")?;
        let mut stmt = conn
            .prepare(
                "SELECT id, role, content, expression, created_at
                 FROM (SELECT id, role, content, expression, created_at FROM messages
                       WHERE character_id = ?1 ORDER BY id DESC LIMIT ?2)
                 ORDER BY id ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![character_id, limit as i64], |row| {
                Ok(ChatMessage {
                    id: row.get(0)?,
                    role: row.get(1)?,
                    content: row.get(2)?,
                    expression: row.get(3)?,
                    created_at: row.get(4)?,
                })
            })
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for r in rows {
            if let Ok(m) = r {
                out.push(m);
            }
        }
        Ok(out)
    }

    pub fn clear_messages(&self, character_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "DB lock poisoned")?;
        conn.execute(
            "DELETE FROM messages WHERE character_id = ?1",
            params![character_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn add_memory(
        &self,
        character_id: &str,
        content: &str,
        importance: i32,
    ) -> Result<Option<MemoryItem>, String> {
        let trimmed = content.trim();
        if trimmed.is_empty() {
            return Ok(None);
        }
        let ts = now_ts();
        let conn = self.conn.lock().map_err(|_| "DB lock poisoned")?;
        let changed = conn
            .execute(
                "INSERT OR IGNORE INTO memories (character_id, content, importance, created_at) VALUES (?1, ?2, ?3, ?4)",
                params![character_id, trimmed, importance, ts],
            )
            .map_err(|e| e.to_string())?;
        if changed == 0 {
            return Ok(None);
        }
        let id = conn.last_insert_rowid();
        Ok(Some(MemoryItem {
            id,
            content: trimmed.to_string(),
            importance,
            created_at: ts,
        }))
    }

    pub fn list_memories(&self, character_id: &str, limit: usize) -> Result<Vec<MemoryItem>, String> {
        let conn = self.conn.lock().map_err(|_| "DB lock poisoned")?;
        let mut stmt = conn
            .prepare(
                "SELECT id, content, importance, created_at
                 FROM memories
                 WHERE character_id = ?1
                 ORDER BY importance DESC, id DESC
                 LIMIT ?2",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![character_id, limit as i64], |row| {
                Ok(MemoryItem {
                    id: row.get(0)?,
                    content: row.get(1)?,
                    importance: row.get(2)?,
                    created_at: row.get(3)?,
                })
            })
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for r in rows {
            if let Ok(item) = r {
                out.push(item);
            }
        }
        Ok(out)
    }

    pub fn delete_memory(&self, id: i64) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "DB lock poisoned")?;
        conn.execute("DELETE FROM memories WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Remove every chat message and long-term memory owned by a character that was deleted.
    pub fn purge_character(&self, character_id: &str) -> Result<(), String> {
        if character_id.trim().is_empty() {
            return Ok(());
        }
        let conn = self.conn.lock().map_err(|_| "DB lock poisoned")?;
        conn.execute("DELETE FROM messages WHERE character_id = ?1", params![character_id])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM memories WHERE character_id = ?1", params![character_id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn shrink_memory(&self) {
        if let Ok(conn) = self.conn.lock() {
            let _ = conn.execute_batch("PRAGMA shrink_memory;");
        }
    }
}
