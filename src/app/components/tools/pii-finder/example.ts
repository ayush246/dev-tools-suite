/** Made-up example data. Card numbers are public test numbers; the others are well-known samples or reserved for fiction. */

export const EXAMPLE_TEXT = `EXAMPLE — all details below are made up.

Hi team, details for Emma Example (customer 412).
Phone: +1 202 555 0143   Email: emma.example@example.com
ID: SSN 123-45-6789, passport K1234567, born 12/04/1985
Paid by card 4111 1111 1111 1111, exp 08/29, CVV 123 — please charge the balance today.
Refund to IBAN GB82 WEST 1234 5698 7654 32.
UK contact: 020 7946 0958, National Insurance AB 12 34 56 C.
`;

/** A small customer list with a hidden "Payments" sheet. */
export function exampleWorkbook(XLSX: any): Uint8Array {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Name', 'Phone', 'Email', 'National ID', 'Passport', 'Date of birth', 'Notes'],
    ['Example Person A', '(202) 555-0143', 'person.a@example.com', '123-45-6789', '', '1985-04-12', 'Prefers email'],
    ['Example Person B', '+44 20 7946 0958', 'person.b@example.com', 'AB 12 34 56 C', 'K1234567', '1979-11-03', 'Passport copy on file'],
    ['Example Person C', '07700 900123', 'person.c@example.com', '', '', '', 'Asked for a call back'],
    ['Example Person D', '+33 1 99 00 12 34', '', '', '', '', 'Refund to DE89 3704 0044 0532 0130 00'],
  ]), 'Customers');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Name', 'Card number', 'CVV', 'Amount'],
    ['Example Person A', '5555 5555 5555 4444', '321', 18500],
    ['Example Person C', '3782 822463 10005', '4567', 9200],
  ]), 'Payments');
  wb.Workbook = { Sheets: [{ Hidden: 0 }, { Hidden: 1 }] };
  return new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }));
}
