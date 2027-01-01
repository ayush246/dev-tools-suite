import { detect, toolsForFile } from './detect';

describe('What was pasted or dropped on Home', () => {
  it.each([
    ['otpauth://totp/Shop:mia?secret=GEZDGNBVGY3TQOJQ&issuer=Shop', '/totp'],
    ['-----BEGIN PGP MESSAGE-----\n\nwV4D\n-----END PGP MESSAGE-----', '/pgp'],
    ['-----BEGIN PGP PRIVATE KEY BLOCK-----\n\nxVgE\n-----END PGP PRIVATE KEY BLOCK-----', '/pgp'],
    ['-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----', '/cert-reader'],
    ['{"id":1}', '/json-formatter'],
  ])('%s', (text, path) => { expect(detect(text)?.actions[0].path).toBe(path); });
  it('offers to turn JSON into code', () => { expect(detect('{"id":1}')?.actions.map(a => a.path)).toContain('/json-to-code'); });
  it.each([['voice.m4a', 'audio/mp4', '/audio-editor'], ['clip.mp4', 'video/mp4', '/video-editor'], ['key.asc', '', '/pgp'], ['photo.jpg', 'image/jpeg', '/image-editor']])('%s', (name, type, path) => { expect(toolsForFile(name, type).actions[0].path).toBe(path); });
});
