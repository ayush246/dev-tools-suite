// The test browser has its own Uint8Array, which the library doesn't recognise next to Node's.
(globalThis as { Uint8Array: unknown }).Uint8Array = new TextEncoder().encode('').constructor;

describe('PGP', () => {
  it('locks, opens, signs and checks', async () => {
    const pgp = await import('./pgp');
    const a = await pgp.create('Alex Sample', 'alex@example.com', 'sunflower harbour', 2, 'ecc'), b = await pgp.create('Mia Clark', '', '', 0, 'ecc');
    const [ka] = await pgp.keys(a.privateKey), ia = await pgp.info(ka), ib = await pgp.info((await pgp.keys(b.publicKey))[0]);
    expect([ia.users[0], ia.secret, ia.locked, ia.expired]).toEqual(['Alex Sample <alex@example.com>', true, true, false]);
    expect([ib.secret, ib.expires]).toEqual([false, null]);

    const locked = await pgp.encrypt('Guten Tag ✓', a.publicKey, { key: b.privateKey, passphrase: '' });
    expect(locked).toContain('BEGIN PGP MESSAGE');
    const quoted = locked.split('\n').map(l => '> ' + l).join('\n');
    expect(await pgp.decrypt(quoted, a.privateKey, 'sunflower harbour', b.publicKey)).toEqual({ text: 'Guten Tag ✓', signer: { state: 'good', who: 'Mia Clark' } });
    expect((await pgp.decrypt(locked, a.privateKey, 'sunflower harbour')).signer.state).toBe('unknown');
    await expect(pgp.decrypt(locked, a.privateKey, 'wrong')).rejects.toThrow(/passphrase/);
    await expect(pgp.decrypt(locked, b.privateKey, '')).rejects.toThrow(/different key/);
    await expect(pgp.encrypt('x', 'nothing here')).rejects.toThrow(/no PGP key/);

    const signed = await pgp.sign('Price: 48.50\n- two cups', b.privateKey, '');
    expect((await pgp.verify(signed, b.publicKey)).signer).toEqual({ state: 'good', who: 'Mia Clark' });
    expect((await pgp.verify(signed, b.publicKey)).text).toContain('- two cups');
    expect((await pgp.verify(signed.replace('48.50', '98.50'), b.publicKey)).signer.state).toBe('bad');
    expect((await pgp.verify(signed, a.publicKey)).signer.state).toBe('unknown');
  }, 30_000);
});
