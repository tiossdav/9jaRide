import 'dotenv/config';
import { readFile } from 'fs/promises';
import { join, resolve } from 'path';
import { Pool } from 'pg';

/**
 * Copies the uploaded documents and photos that live in a folder (UPLOAD_DIR) into the database table file_blobs, which is what
 * FILE_STORAGE=db reads. Run it once before switching a server to FILE_STORAGE=db (for example when moving to Neon), so files
 * uploaded earlier are found. It only adds rows and deletes nothing; the folder stays as the rollback. Safe to repeat.
 *
 *   npm run files:to-db              dry run: counts what would be copied
 *   npm run files:to-db -- --go      copies, then reads every row back and compares
 *
 * Uses DATABASE_URL (the migrator or an owner is fine; the application role may also insert) and UPLOAD_DIR (default ./uploads).
 */
async function main() {
  const go = process.argv.includes('--go');
  const dir = resolve(process.env.UPLOAD_DIR ?? join(process.cwd(), 'uploads'));
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  let copied = 0, already = 0, missing = 0, bad = 0, bytes = 0;
  try {
    const { rows } = await pool.query(`SELECT storage_key, size_bytes FROM uploaded_files ORDER BY created_at`);
    console.log(`${rows.length} files are listed in the database; reading them from ${dir}`);
    for (const r of rows) {
      const have = await pool.query(`SELECT bytes FROM file_blobs WHERE storage_key = $1`, [r.storage_key]);
      let data: Buffer | null = null;
      try { data = await readFile(join(dir, r.storage_key)); } catch { /* not in the folder */ }
      if (have.rows[0]) {
        if (data && !(have.rows[0].bytes as Buffer).equals(data)) { bad++; console.log(`DIFFERENT  ${r.storage_key} (database copy differs from the folder)`); } else already++;
        continue;
      }
      if (!data) { missing++; console.log(`MISSING  ${r.storage_key}`); continue; }
      if (data.length !== Number(r.size_bytes)) { bad++; console.log(`SIZE MISMATCH  ${r.storage_key}`); continue; }
      if (go) {
        await pool.query(`INSERT INTO file_blobs (storage_key, bytes) VALUES ($1, $2) ON CONFLICT (storage_key) DO NOTHING`, [r.storage_key, data]);
        const back = await pool.query(`SELECT bytes FROM file_blobs WHERE storage_key = $1`, [r.storage_key]);
        if (!back.rows[0] || !(back.rows[0].bytes as Buffer).equals(data)) { bad++; console.log(`VERIFY FAILED  ${r.storage_key}`); continue; }
      }
      copied++; bytes += data.length;
    }
  } finally { await pool.end(); }
  console.log(`${go ? 'copied and verified' : 'would copy'}: ${copied} files (${(bytes / 1024 / 1024).toFixed(2)} MB); already in the database: ${already}; missing from the folder: ${missing}; problems: ${bad}`);
  if (missing || bad) process.exit(1);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
