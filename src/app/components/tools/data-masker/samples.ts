/** Synthetic examples only — invented people, example.com emails, numbers reserved for tests and fiction. */

export const SAMPLE_JSON = JSON.stringify({
  store: { name: 'Sample Store', city: 'Springfield' },
  orders: [
    {
      orderId: 'ORD-24017', orderDate: '2026-12-22', quantity: 2, total: 67.2,
      customer: {
        name: 'Emma Clark', email: 'emma.clark@example.com', phone: '+1 202 555 0143', dob: '1990-04-12',
        ssn: '123-45-6789', address: '12 Maple Street, Springfield', zip: '01101',
      },
      payment: { method: 'card', card: '4111 1111 1111 1111', iban: null },
      notes: 'Deliver after 6 pm. Customer asked to confirm on emma.alt@example.com or (202) 555-0178.',
    },
    {
      orderId: 'ORD-24018', orderDate: '2026-12-23', quantity: 3, total: 141.6,
      customer: {
        name: 'Lucas Silva', email: 'lucas.s@example.com', phone: '+44 20 7946 0958', dob: '14/02/1987',
        passport: 'K1234567', address: '7 Beach Road, Brighton', postcode: 'BN1 1AA',
      },
      payment: { method: 'transfer', card: null, iban: 'GB82 WEST 1234 5698 7654 32' },
      company: { name: 'Example Traders Ltd', city: 'London' },
      notes: '',
    },
  ],
}, null, 2);

export const SAMPLE_LOG = [
  '2026-12-21 10:01:02.114 INFO  [order-svc] Order ORD-24017 created for customerName=Emma Clark email=emma.clark@example.com phone=+1 202 555 0143',
  '2026-12-21 10:01:02.540 DEBUG [order-svc] Calling payment-svc Authorization: Bearer abc123def456ghi789jkl012 from ip=10.20.3.41',
  '2026-12-21 10:01:03.002 WARN  [payment-svc] Card 4111 1111 1111 1111 declined, retrying with iban=GB82 WEST 1234 5698 7654 32',
  '2026-12-21 10:01:03.870 ERROR [notify-svc] SMTP login failed: user=alerts password=Winter2026! host=smtp.example.com',
  '2026-12-21 10:01:04.010 INFO  [kyc-svc] Verified SSN 123-45-6789 for Name: Emma Clark, DOB: 12/04/1990',
].join('\n');
