// A stand-in for D1 on real SQLite, with every migration applied.
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export function memoryD1() {
  const db = new DatabaseSync(':memory:');
  const folder = new URL('./migrations/', import.meta.url);
  for (const name of readdirSync(folder).sort()) db.exec(readFileSync(new URL(name, folder), 'utf8'));
  // D1 returns null when a statement yields no row.
  const prepare = (sql, args = []) => ({
    bind: (...values) => prepare(sql, values),
    first: async () => db.prepare(sql).get(...args) ?? null,
    run: async () => ({ results: db.prepare(sql).all(...args) }),
    now: () => ({ results: db.prepare(sql).all(...args) })
  });
  const batch = async list => {
    db.exec('BEGIN');
    try {
      const results = list.map(item => item.now());
      db.exec('COMMIT');
      return results;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
  return { db, DB: { prepare: sql => prepare(sql), batch } };
}
