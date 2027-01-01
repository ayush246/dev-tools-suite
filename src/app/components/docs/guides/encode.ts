import type { Guide } from '../guide';

export const ENCODE_GUIDES: Guide[] = [
  {
    path: '/base64-converter',
    intro: 'Turn text or files into Base64 and back. Decoded pictures, JSON and compressed data are shown, not just listed as bytes.',
    steps: [
      ['Choose a direction', 'Pick **Encode** or **Decode**. If you paste Base64 while encoding, the tool notices and decodes it.', 'css=[aria-label="Direction"]'],
      ['Add text or a file', 'Type, paste, or drop any file. The result appears as you type.', 'css=textarea'],
      ['Choose the form', 'When encoding, take plain Base64, a data URI, CSS, an HTML image tag or a JSON string.', 'css=[aria-label="Output as"]'],
      ['Copy or download', 'Use the buttons above the result.', 'css=[aria-label="Copy"]'],
    ],
    options: [
      ['Alphabet', 'Standard uses `+` and `/`. URL-safe uses `-` and `_`, for links and tokens.'],
      ['Line breaks', 'Split the output into lines of a fixed length, as in certificates and email.'],
      ['Text encoding', 'Which character set to use for the text. UTF-8 is right for nearly everything.'],
      ['Preview', 'Decoded pictures are shown. Other files can be read as text or hex, and downloaded with the right file type.'],
      ['Open in another tool', 'Decoded JSON, tokens, PDFs, pictures and spreadsheets can be opened in the matching tool.'],
    ],
    keys: [['Alt Shift S', 'Use the output as the input']],
    faq: [
      ['Is Base64 a way to protect data?', 'No. Anyone can decode it. Use Encrypt a File or Message to protect something.'],
      ['Why is the result longer than the original?', 'Base64 writes every 3 bytes as 4 characters, so it is about a third larger.'],
      ['Which kinds of Base64 can it decode?', 'Standard and URL-safe, with or without padding, data URIs, PEM certificates and quoted strings.'],
    ],
    related: ['/url-encoder-decoder', '/jwt-decoder', '/image-compressor', '/encrypt'],
  },
  {
    path: '/url-encoder-decoder',
    intro: 'Make text safe to use in a web address, or turn an encoded address such as `caf%C3%A9%20menu` back into readable text.',
    steps: [
      ['Choose Decode or Encode', 'Decode makes an address readable. Encode prepares text for use in an address.', 'css=[aria-label="Mode"]'],
      ['Paste your text', 'Put the address or text in the upper box.', 'css=textarea'],
      ['Copy the result', 'The lower box updates as you type.', 'Copy'],
    ],
    options: [
      ['Encode', 'Replaces spaces, accents and symbols with codes that start with `%`, so they survive inside a link.'],
      ['Decode', 'Turns those codes back into characters, and tells you if one of them is broken.'],
    ],
    faq: [
      ['When do I need to encode?', 'When you put a value into a link yourself, for example a search text that contains a space, `&` or `?`.'],
      ['Why do I see %2520?', 'The text was encoded twice. Decode it twice.'],
      ['Can it show JSON inside a link?', 'The URL → JSON tool finds and formats it for you.'],
    ],
    related: ['/url-json', '/base64-converter', '/link-check', '/qr-generator'],
  },
  {
    path: '/jwt-decoder',
    intro: 'See what a JSON Web Token says, whether it is still valid, and whether its signature is genuine.',
    steps: [
      ['Paste the token', 'A token on its own works, and so does a whole `Authorization` header, a link, a cookie or a JSON response that contains one.', 'css=[aria-label="JWT"]'],
      ['Check if it is valid', 'The bar shows when the token was issued, when it ends, and how much time is left.', 'css=.status, .verdict, .life'],
      ['Read the claims', 'Each claim is explained in plain words, and times are shown in your time zone. **Header** and **JSON** show the rest.', 'Claims'],
      ['Verify the signature', 'Enter the shared secret, or paste the public key, to check that the token hasn’t been changed.', 'Shared secret'],
      ['Share it safely', '**Copy without signature** gives a version that can’t be used to sign in.', 'Copy without signature'],
    ],
    options: [
      ['Keys it accepts', 'A shared secret for HS tokens. A PEM key, certificate, JWK or JWKS for RS, PS, ES and EdDSA tokens.'],
      ['Warnings', 'Points out unsigned tokens, missing expiry, missing issuer or audience, and suspicious header values.'],
      ['Encrypted tokens', 'For a JWE, the header can be read but the content can’t without the key.'],
    ],
    faq: [
      ['Is it safe to paste a real token here?', 'The token stays in your browser and is never saved. Still, treat a live token like a password and don’t share your screen with it.'],
      ['Can I trust a token that decodes correctly?', 'No. Anyone can write a token that decodes. Only a verified signature shows that it came from the issuer.'],
      ['Why does it say the signature is not verified?', 'The key may be wrong, the secret may be Base64-encoded, or the token was changed. Try the **Secret is Base64-encoded** box first.'],
    ],
    related: ['/http-inspector', '/hash-generator', '/base64-converter', '/epoch-converter'],
  },
];
