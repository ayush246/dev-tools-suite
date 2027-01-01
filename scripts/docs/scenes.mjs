/**
 * What to do in a tool before its picture is taken. Most tools have a "Try an example" button, which is
 * pressed when a tool isn't listed here. Everything typed must be made up.
 *   ['type', selector, text]  ['click', words on it or css=selector]  ['key', 'Enter']
 *   ['picture', selector of the file input, kind]  ['wait', words that must appear]  ['gone', words that must go]  ['pause', milliseconds]
 */
const before = { order: { id: 'ORD-24017', status: 'pending', customer: { name: 'Alex Sample', tier: 'Gold' }, items: [{ id: 1, name: 'Tea set', price: 48.5 }, { id: 2, name: 'Coffee cup', price: 6 }], updatedAt: '2026-12-22T09:14:00Z' } };
const after = { order: { id: 'ORD-24017', status: 'shipped', customer: { name: 'Alex Sample', tier: 'Platinum' }, items: [{ id: 2, name: 'Coffee cup', price: 7.5 }, { id: 1, name: 'Tea set', price: 48.5 }], trackingCode: 'TRK-88140', updatedAt: '2026-12-23T10:02:00Z' } };
const json = v => JSON.stringify(v, null, 2);

export const SCENES = {
  '/json-formatter': [['type', 'textarea', json({ ...before, total: 60.5, paid: true, note: null, store: { name: 'Sample Store', city: 'Springfield', open: ['mon', 'tue', 'wed'] } })]],
  '/diff-checker': [['type', 'textarea', json(before)], ['type', 'textarea >> 1', json(after)]],
  '/url-encoder-decoder': [['type', 'textarea', 'https://shop.example.com/search?q=caf%C3%A9%20cr%C3%A8me&sort=price%20low%20to%20high&tags=tea%2Ccoffee']],
  '/epoch-converter': [['type', 'input', '1798761600']],
  '/hash-generator': [['type', 'textarea', '{"event":"order.paid","order":"ORD-24017","amount":6050}']],
  '/uuid-generator': [['click', 'Generate Bulk']],
  '/password-generator': [['click', 'Generate']],
  '/random-picker': [['click', 'Try an example'], ['click', 'css=button[matbutton="filled"], button.mdc-button--unelevated']],
  '/word-counter': [['type', 'textarea', 'Your order is on its way!\n\nOrder ORD-24017 left our warehouse this morning. You can follow it with the link in your email. Most parcels arrive within two working days.\n\nThank you for shopping with us. If anything is not right, reply to this message and we will help you.']],
  '/list-tools': [['type', 'textarea', 'Emma Clark\nLucas Silva\n\nMei Tanaka\nemma clark\n  Omar Haddad\nPriya Patel\nLucas Silva\nNoah Weber\n\nSofia Rossi']],
  '/color-tools': [['type', 'input[type="text"], input:not([type])', '#1B5FC1']],
  '/bug-report': [['type', 'input', 'Payment fails with a saved card on the checkout page'], ['type', 'textarea', 'The order stays unpaid and the customer sees no message.'], ['click', 'Critical'], ['click', 'Staging'], ['click', 'Always']],
  '/tasks': [...['Send sales report friday !high #reports', 'Call the electrician today', 'Get repair quote today @Sam', 'Order new labels today #shop'].flatMap(t => [['type', '[aria-label="Add a task"]', t], ['key', 'Enter']])],
  '/calendar': [...['Team lunch friday 1pm', 'Weekly review every monday 10-11am', 'Call with Maria tomorrow 3pm', 'Dentist next tuesday 9am'].flatMap(t => [['type', '[aria-label="Quick add event"]', t], ['key', 'Enter']])],
  '/qr-generator': [['type', 'input[placeholder^="https"]', 'https://shop.example.com/welcome'], ['wait', 'Version']],
  '/excel-viewer': [['type', 'textarea', 'Order,Customer,Store,Items,Total,Paid\nORD-24017,Emma Clark,North Store,3,60.50,2026-12-22\nORD-24018,Lucas Silva,South Store,1,48.50,2026-12-22\nORD-24019,Mei Tanaka,Online Store,6,112.00,2026-12-23\nORD-24020,Omar Haddad,North Store,2,24.25,2026-12-23\nORD-24021,Priya Patel,Online Store,4,86.40,2026-12-24\nORD-24022,Noah Weber,South Store,1,12.00,2026-12-27\nORD-24023,Sofia Rossi,Online Store,5,97.75,2026-12-28'], ['click', 'Create workbook'], ['click', 'css=td >> 9']],
  '/flowchart': [['click', 'Leave approval']],
  '/iam-policy': [['click', 'Overly broad dev policy']],
  '/image-compressor': [['picture', 'input[type=file]', 'photo']],
  '/ocr': [['picture', 'input[type=file]', 'letter'], ['wait', '% sure']],
  '/poster-maker': [['click', 'Offer']],
  '/stopwatch': [['type', '[placeholder="What are you focusing on?"]', 'Write the monthly report']],
  '/svg-animate': [['click', 'Try an example'], ['pause', 4000]], // until the drawing has finished moving
  '/screen-recorder': [], '/converter': [], '/cron-generator': [], '/calculator': [], '/notepad': [], '/fake-data': [],
  '/pgp': [['click', 'Try an example'], ['wait', 'Locked message']],
  '/collage': [['click', 'Try an example'], ['wait', 'Layout']],
  '/grammar': [['click', 'Try an example'], ['wait', 'to fix']],
};
