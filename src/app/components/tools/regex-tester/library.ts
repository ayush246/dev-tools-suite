/** Ready-made patterns and building blocks for the regex tester. All sample data is synthetic. */

export interface Preset { name: string; pattern: string; flags: string; group: string; note?: string }

export const PRESETS: Preset[] = [
  // Common
  { group: 'Common', name: 'Email address', pattern: '[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+', flags: 'gi' },
  { group: 'Common', name: 'URL (http/https)', pattern: 'https?:\\/\\/[\\w.-]+(?::\\d+)?(?:\\/[^\\s?#]*)?(?:\\?[^\\s#]*)?(?:#\\S*)?', flags: 'gi' },
  { group: 'Common', name: 'IPv4 address', pattern: '\\b(?:(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)\\b', flags: 'g' },
  { group: 'Common', name: 'UUID', pattern: '\\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\b', flags: 'gi' },
  { group: 'Common', name: 'Date YYYY-MM-DD', pattern: '\\b(?<year>\\d{4})-(?<month>0[1-9]|1[0-2])-(?<day>0[1-9]|[12]\\d|3[01])\\b', flags: 'g' },
  { group: 'Common', name: 'ISO date-time', pattern: '\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}(?::\\d{2}(?:\\.\\d+)?)?(?:Z|[+-]\\d{2}:?\\d{2})?', flags: 'g' },
  { group: 'Common', name: 'Time 24h HH:MM', pattern: '\\b(?:[01]\\d|2[0-3]):[0-5]\\d\\b', flags: 'g' },
  { group: 'Common', name: 'Hex colour', pattern: '#(?:[0-9a-f]{3}){1,2}\\b', flags: 'gi' },
  { group: 'Common', name: 'Semantic version', pattern: '\\bv?(\\d+)\\.(\\d+)\\.(\\d+)(?:-[\\w.]+)?(?:\\+[\\w.]+)?\\b', flags: 'g' },
  { group: 'Common', name: 'Strong password', pattern: '^(?=.*[a-z])(?=.*[A-Z])(?=.*\\d)(?=.*[^\\w\\s]).{8,}$', flags: 'gm', note: 'One line per password' },
  // By country
  { group: 'By country', name: 'Phone, international', pattern: '\\+[1-9]\\d{0,2}(?:[\\s.-]?\\(?\\d{1,5}\\)?){2,5}', flags: 'g' },
  { group: 'By country', name: 'US phone', pattern: '(?:\\([2-9]\\d{2}\\)\\s?|\\b[2-9]\\d{2}[\\s.-])\\d{3}[\\s.-]\\d{4}\\b', flags: 'g' },
  { group: 'By country', name: 'US ZIP code', pattern: '\\b\\d{5}(?:-\\d{4})?\\b', flags: 'g' },
  { group: 'By country', name: 'UK postcode', pattern: '\\b[A-Z]{1,2}\\d[A-Z\\d]?\\s?\\d[A-Z]{2}\\b', flags: 'gi' },
  { group: 'By country', name: 'Canada postal code', pattern: '\\b[ABCEGHJ-NPRSTVXY]\\d[A-Z]\\s?\\d[A-Z]\\d\\b', flags: 'gi' },
  { group: 'By country', name: 'IBAN', pattern: '\\b[A-Z]{2}\\d{2}(?:\\s?[A-Z0-9]{4}){2,7}(?:\\s?[A-Z0-9]{1,3})?\\b', flags: 'g', note: 'Format only — no checksum' },
  { group: 'By country', name: 'India PIN code', pattern: '\\b[1-9]\\d{5}\\b', flags: 'g' },
  // Dev
  { group: 'Dev', name: 'JWT', pattern: 'eyJ[\\w-]+\\.eyJ[\\w-]+\\.[\\w-]*', flags: 'g' },
  { group: 'Dev', name: 'MongoDB ObjectId', pattern: '\\b[0-9a-f]{24}\\b', flags: 'gi' },
  { group: 'Dev', name: 'Java stack frame', pattern: '^\\s*at (?<cls>[\\w$.]+)\\.(?<method>[\\w$<>]+)\\((?<file>[\\w$]+\\.java):(?<line>\\d+)\\)', flags: 'gm' },
  { group: 'Dev', name: 'Log line (time + level)', pattern: '^(?<time>\\d{4}-\\d{2}-\\d{2}[ T]\\d{2}:\\d{2}:\\d{2}(?:[.,]\\d+)?)\\s+(?<level>TRACE|DEBUG|INFO|WARN|ERROR|FATAL)\\b', flags: 'gm' },
  { group: 'Dev', name: 'Spring ${placeholder}', pattern: '\\$\\{(?<key>[\\w.-]+)(?::(?<default>[^}]*))?\\}', flags: 'g' },
  { group: 'Dev', name: 'Order ID (ORD-12345)', pattern: '\\bORD-\\d{5}\\b', flags: 'g' },
  { group: 'Dev', name: 'Query param', pattern: '[?&](?<key>[^=&#]+)=(?<value>[^&#]*)', flags: 'g' },
];

export const SAMPLE_TEXT = `2026-12-22 09:14:03.512 INFO  Order ORD-24017 confirmed for alex@example.com (3 items)
2026-12-22 09:14:05.020 WARN  Retry 2 for https://api.example.com/v1/orders?id=ORD-24017&source=web
2026-12-22 09:15:41,778 ERROR Payment failed for +1 202 555 0143, request 3f2b9c1e-8a4d-4f6b-9c2e-1d7a5b8e0f13
    at com.example.order.PaymentService.charge(PaymentService.java:88)
    at com.example.order.OrderController.confirm(OrderController.java:41)
Contact: support@example.org · SW1A 1AA London · (202) 555-0178 · served from 10.0.12.7`;

export interface Block { code: string; text: string; insert?: string }

export const BLOCKS: Block[] = [
  { code: '\\d', text: 'digit' }, { code: '\\w', text: 'letter, digit, _' }, { code: '\\s', text: 'whitespace' }, { code: '.', text: 'any character' },
  { code: '[abc]', text: 'one of' }, { code: '[^abc]', text: 'none of' }, { code: '[a-z]', text: 'range' },
  { code: '^', text: 'start' }, { code: '$', text: 'end' }, { code: '\\b', text: 'word edge' },
  { code: '*', text: '0 or more' }, { code: '+', text: '1 or more' }, { code: '?', text: 'optional' }, { code: '{2,4}', text: '2 to 4 times' }, { code: '+?', text: 'as few as possible' },
  { code: '(…)', text: 'capture', insert: '()' }, { code: '(?<name>…)', text: 'named capture', insert: '(?<name>)' }, { code: '(?:…)', text: 'group only', insert: '(?:)' },
  { code: 'a|b', text: 'either', insert: '|' }, { code: '(?=…)', text: 'followed by', insert: '(?=)' }, { code: '(?!…)', text: 'not followed by', insert: '(?!)' }, { code: '(?<=…)', text: 'preceded by', insert: '(?<=)' },
];
