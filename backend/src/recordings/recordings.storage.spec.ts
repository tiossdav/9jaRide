import { randomBytes } from 'crypto';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { RIDER_RECORDING_NOTICE, recordingNoticeForRider, recordingsEnabled } from './recordings.policy';
import { EncryptedFolderStorage, decrypt, encrypt, parseKey } from './recordings.storage';

describe('the recording key', () => {
  it('accepts 32 bytes as base64 or hex, and nothing else, so a bad setting switches recording OFF instead of half on', () => {
    const k = randomBytes(32);
    expect(parseKey(k.toString('base64'))?.equals(k)).toBe(true);
    expect(parseKey(k.toString('hex'))?.equals(k)).toBe(true);
    expect(parseKey(undefined)).toBeNull();
    expect(parseKey('')).toBeNull();
    expect(parseKey('too short')).toBeNull();
    expect(parseKey(randomBytes(16).toString('base64'))).toBeNull();
  });

  it('shows the rider notice only when recording is really on', () => {
    expect(recordingsEnabled({})).toBe(false);
    expect(recordingsEnabled({ RECORDINGS_ENCRYPTION_KEY: randomBytes(32).toString('base64') })).toBe(true);
    const keep = process.env.RECORDINGS_ENCRYPTION_KEY;
    delete process.env.RECORDINGS_ENCRYPTION_KEY;
    expect(recordingNoticeForRider()).toBeNull();
    process.env.RECORDINGS_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    expect(recordingNoticeForRider()).toBe(RIDER_RECORDING_NOTICE);
    if (keep === undefined) delete process.env.RECORDINGS_ENCRYPTION_KEY; else process.env.RECORDINGS_ENCRYPTION_KEY = keep;
  });
});

describe('encryption', () => {
  const key = randomBytes(32);
  const audio = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypM4A '), randomBytes(500)]);

  it('round-trips, and the stored bytes contain no part of the audio', () => {
    const blob = encrypt(audio, key);
    expect(decrypt(blob, key).equals(audio)).toBe(true);
    expect(blob.includes(audio.subarray(20, 60))).toBe(false);
    expect(encrypt(audio, key).equals(blob)).toBe(false); // a fresh random IV every time
  });

  it('refuses the wrong key and any change to the stored bytes', () => {
    const blob = encrypt(audio, key);
    expect(() => decrypt(blob, randomBytes(32))).toThrow();
    const tampered = Buffer.from(blob); tampered[40] ^= 1;
    expect(() => decrypt(tampered, key)).toThrow();
    expect(() => decrypt(Buffer.alloc(5), key)).toThrow(/too short/);
  });
});

describe('the private folder', () => {
  it('stores encrypted, reads back, refuses keys that point outside the folder, and overwrites then removes on delete', async () => {
    const dir = await fs.mkdtemp(join(tmpdir(), 'rec-'));
    const store = new EncryptedFolderStorage(dir, randomBytes(32));
    const audio = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypM4A '), randomBytes(300)]);
    await store.put('2026/10/ride/0-abc.enc', audio);
    const onDisk = await fs.readFile(join(dir, '2026/10/ride/0-abc.enc'));
    expect(onDisk.includes(audio.subarray(20, 60))).toBe(false);
    expect((await store.get('2026/10/ride/0-abc.enc')).equals(audio)).toBe(true);
    await expect(store.get('../outside.enc')).rejects.toThrow(/outside/);
    await expect(store.put('../../escape.enc', audio)).rejects.toThrow(/outside/);
    await store.destroy('2026/10/ride/0-abc.enc');
    await expect(fs.stat(join(dir, '2026/10/ride/0-abc.enc'))).rejects.toThrow();
    await store.destroy('2026/10/ride/0-abc.enc'); // already gone is fine
    expect((await fs.readdir(join(dir, '2026/10/ride'))).filter((f) => f.endsWith('.part'))).toEqual([]); // no half-written file left behind
    await fs.rm(dir, { recursive: true, force: true });
  });
});
