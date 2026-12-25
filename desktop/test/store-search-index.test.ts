import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../electron/store';

test('opening a workspace again indexes only chats whose text changed, and recovers a lost or stale index', () => {
  const dir = mkdtempSync(join(tmpdir(), 'step-index-'));
  const path = join(dir, 'workspace.sqlite');
  try {
    const store = new Store(path);
    const add = (text: string) => {
      const session = store.create('c', 'cc');
      session.messages.push({ role: 'user', text, at: '2026-12-25T00:00:00.000Z' });
      store.save(session);
      return session.id;
    };
    const kept = add('ใบเสร็จค่าเดินทางเชียงใหม่'),
      stale = add('รายงานการประชุมเดิม'),
      gone = add('งานที่ถูกลบภายนอก');
    store.close();

    const rowids = (db: DatabaseSync) =>
      Object.fromEntries(
        db
          .prepare('SELECT rowid,id FROM session_search')
          .all()
          .map(r => [String(r.id), Number(r.rowid)]),
      );
    const db = new DatabaseSync(path);
    const before = rowids(db);
    // Written by something that did not touch the index, as an update cut off half way would leave it.
    const session = JSON.parse(String(db.prepare("SELECT value FROM records WHERE kind='session' AND id=?").get(stale)!.value));
    session.messages[0].text = 'ร่างหนังสือเชิญวิทยากร';
    db.prepare("UPDATE records SET value=? WHERE kind='session' AND id=?").run(JSON.stringify(session), stale);
    db.prepare("DELETE FROM records WHERE kind='session' AND id=?").run(gone);
    db.close();

    const again = new Store(path);
    assert.deepEqual(again.search('ค่าเดินทาง'), [kept]);
    assert.deepEqual(again.search('เชิญวิทยากร'), [stale]);
    assert.deepEqual(again.search('รายงานการประชุม'), []);
    assert.deepEqual(again.search('ถูกลบภายนอก'), []);
    again.close();

    const after = new DatabaseSync(path);
    assert.equal(rowids(after)[kept], before[kept], 'the unchanged chat was not indexed again');
    // A database from before the digests: everything is indexed afresh, without doubles.
    after.exec('DELETE FROM session_index_digest');
    after.close();
    const older = new Store(path);
    assert.deepEqual(older.search('ค่าเดินทาง'), [kept]);
    older.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
