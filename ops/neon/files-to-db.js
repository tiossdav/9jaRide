// Copies uploaded documents and photos from the API container's upload folder into the table file_blobs of the target database,
// then reads every row back and compares the bytes. Adds rows only; deletes nothing; safe to repeat. Plain JavaScript so it runs
// inside the existing API container (which has node and the pg package) without deploying anything:
//
//   docker exec -i --env-file /root/neon-load/target.env hostinger-api-1 sh -c 'DATABASE_URL="$NEON_MIGRATOR_URL" node -' < files-to-db.js
//
// Source list = uploaded_files in the TARGET database (already loaded from production); source bytes = /uploads (UPLOAD_DIR).
const { readFileSync } = require('fs');
const { join } = require('path');
const { Pool } = require('pg');

(async () => {
  const dir = process.env.UPLOAD_DIR || '/uploads';
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  let copied = 0, already = 0, missing = 0, bad = 0, bytes = 0;
  try {
    const { rows } = await pool.query('SELECT storage_key, size_bytes FROM uploaded_files ORDER BY created_at');
    console.log(rows.length + ' files listed in the database; reading them from ' + dir);
    for (const r of rows) {
      let data = null;
      try { data = readFileSync(join(dir, r.storage_key)); } catch (e) { /* not in the folder */ }
      const have = await pool.query('SELECT bytes FROM file_blobs WHERE storage_key = $1', [r.storage_key]);
      if (have.rows[0]) { if (data && !have.rows[0].bytes.equals(data)) { bad++; console.log('DIFFERENT ' + r.storage_key); } else already++; continue; }
      if (!data) { missing++; console.log('MISSING ' + r.storage_key); continue; }
      if (data.length !== Number(r.size_bytes)) { bad++; console.log('SIZE MISMATCH ' + r.storage_key); continue; }
      await pool.query('INSERT INTO file_blobs (storage_key, bytes) VALUES ($1, $2) ON CONFLICT (storage_key) DO NOTHING', [r.storage_key, data]);
      const back = await pool.query('SELECT bytes FROM file_blobs WHERE storage_key = $1', [r.storage_key]);
      if (!back.rows[0] || !back.rows[0].bytes.equals(data)) { bad++; console.log('VERIFY FAILED ' + r.storage_key); continue; }
      copied++; bytes += data.length;
    }
  } finally { await pool.end(); }
  console.log('copied and verified: ' + copied + ' files (' + (bytes / 1024 / 1024).toFixed(2) + ' MB); already there: ' + already + '; missing from the folder: ' + missing + '; problems: ' + bad);
  process.exit(missing || bad ? 1 : 0);
})().catch((e) => { console.error(e.message); process.exit(1); });
