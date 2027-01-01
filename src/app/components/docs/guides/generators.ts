import type { Guide } from '../guide';

export const GENERATOR_GUIDES: Guide[] = [
  {
    path: '/fake-data',
    intro: 'Get realistic, made-up people, orders, staff or users for testing, training and demos. No one in the list is real.',
    steps: [
      ['Pick a list', 'Start with people, orders, staff or app users, or build your own.', 'What do you need?'],
      ['Set the size and country', 'Up to 10,000 rows. The country decides the names, addresses and phone numbers.', 'How many, and from where?'],
      ['Change the columns', 'Click a column to rename it or change its settings. Drag to reorder, and use **Add columns** for more.', 'css=.cols, .columns, .fields'],
      ['Look at the preview', '**Different people** makes a new list with the same columns.', 'Different people'],
      ['Download', 'Save an Excel file. **Other formats** has CSV, JSON and SQL.', 'Download Excel'],
    ],
    options: [
      ['Leave blank', 'Leaves a share of the rows empty in a column, to test missing values.'],
      ['Dates', 'Choose a period. 0 is today, −7 is a week ago and 7 is a week from now.'],
      ['My own list', 'Write your own choices, separated by commas. Each row gets one at random.'],
      ['List number', 'The same number and settings always give the same list, so a colleague can make an identical one.'],
      ['File name', 'Also used as the table name in SQL.'],
    ],
    faq: [
      ['Are the phone numbers and emails safe to use?', 'Email addresses are made up. A phone number is random but could belong to someone, so don’t call or message any of them.'],
      ['How do I paste the list into a spreadsheet?', 'Press **Copy**, then paste into Excel or Google Sheets.'],
      ['Can I hide real data instead of inventing it?', 'Yes. The Data Masker replaces the personal details in your own file.'],
    ],
    related: ['/data-masker', '/uuid-generator', '/json-to-table', '/excel-viewer'],
  },
  {
    path: '/uuid-generator',
    intro: 'Create unique identifiers for records, files or test data, one at a time or thousands at once.',
    steps: [
      ['Make one', 'Press **Generate UUID**.', 'Generate UUID'],
      ['Or make many', 'Set the count, up to 10,000, and press **Generate Bulk**.', 'Generate Bulk'],
      ['Copy', 'Copy one from its row, or all of them with **Copy All**, one on each line.', 'Copy All'],
    ],
    options: [
      ['Version 4', 'Every UUID is random, and looks like `3f2b9c1e-8a4d-4f6b-9c2e-1d7a5b8e0f13`.'],
      ['Clear', 'Empties the list.'],
    ],
    faq: [
      ['Can two UUIDs ever be the same?', 'In practice, no. There are so many possibilities that you can treat each one as unique.'],
      ['Is a UUID the same as a GUID?', 'Yes. GUID is Microsoft’s name for it.'],
      ['Can I use a UUID as a password?', 'Use the Password Generator. Identifiers often end up in logs and links, where a secret shouldn’t be.'],
    ],
    related: ['/password-generator', '/fake-data', '/hash-generator', '/random-picker'],
  },
  {
    path: '/cron-generator',
    intro: 'Write a schedule for a job that repeats, and check in plain words when it will run.',
    steps: [
      ['Start with a preset', 'Choose the one closest to what you need, such as **Weekdays 9 AM**.', 'Presets'],
      ['Change the fields', 'Set the minute, hour, day of the month, month and day of the week.', 'Fields'],
      ['Read the description', 'The line under the expression says what it means. You can also type or paste an expression there.', 'css=[aria-label="Cron expression"]'],
      ['Check the next runs', 'Make sure the dates are what you expect.', 'css=.run'],
      ['Copy it', 'Press **Copy** and paste the expression in your scheduler.', 'Copy'],
    ],
    options: [
      ['`*`', 'Every value, for example every minute.'],
      ['`*/5`', 'Every fifth value, for example every 5 minutes.'],
      ['`1-5`', 'A range. In the last field, Monday to Friday.'],
      ['`1,15`', 'A list, for example the 1st and the 15th.'],
      ['Day of week', 'Sunday is 0 or 7, and Monday is 1.'],
    ],
    faq: [
      ['Which time zone do the next runs use?', 'Your device’s. Your server may use another one, often UTC, so allow for the difference.'],
      ['What if I set both a day of the month and a day of the week?', 'Most schedulers then run when either one matches. Check the list of next runs to be sure.'],
      ['Does it support seconds?', 'No. It uses the standard five fields, which start at the minute.'],
    ],
    related: ['/epoch-converter', '/converter', '/calendar', '/regex-tester'],
  },
  {
    path: '/qr-generator',
    intro: 'Create a QR code for a link, Wi-Fi network, contact, email or message, ready for screens and print.',
    steps: [
      ['Choose what it holds', 'A URL, text, Wi-Fi, email, phone number, SMS, contact or calendar event.', 'css=[aria-label="Content type"]'],
      ['Fill in the details', 'The code is drawn as you type.', 'css=input[placeholder^="https"]'],
      ['Adjust the look', 'Set the error correction, size, margin and colors.', 'Options'],
      ['Download it', '**PNG** suits screens and documents. **SVG** stays sharp at any size, so use it for print.', 'PNG'],
    ],
    options: [
      ['Error correction', 'How much of the code can be damaged and still scan. Medium is a good default, and High is best for outdoor use or with a logo on top.'],
      ['Quiet zone', 'The empty border around the code. Scanners need it, so keep it at 4 when you can.'],
      ['Colors', 'Keep the code dark on a light background. Light codes on dark often don’t scan.'],
      ['Event', 'Phones offer to add it to the calendar. The time is shown as you typed it, in every time zone.'],
      ['Exact encoded content', 'Shows precisely what a phone will read.'],
    ],
    faq: [
      ['Do these codes expire?', 'No. The content is in the code itself, and it works for as long as the link behind it does.'],
      ['Can I change the link after printing?', 'No. Make a new code, or print a link that you can redirect yourself.'],
      ['Why doesn’t my code scan?', 'Make it larger, use more contrast, keep the margin, or shorten the content so that the squares get bigger.'],
    ],
    related: ['/barcode-generator', '/qr-check', '/poster-maker', '/url-encoder-decoder'],
  },
  {
    path: '/barcode-generator',
    intro: 'Make barcodes for products, stock and parcels, one at a time or as sheets of labels from an Excel list.',
    steps: [
      ['Choose one or many', '**One barcode** makes a single picture. **Many from a list** makes labels from an Excel or CSV file.', 'css=[aria-label="How many"]'],
      ['Pick the kind of barcode', 'Code 128 suits stock and parcels. Shops use EAN-13 or UPC-A.', 'Kind of barcode'],
      ['Say what goes where', 'Choose the column for the barcode, for the text above and below, and for the number of copies.', 'What goes where'],
      ['Choose your label paper', 'Pick the sheet or label printer size. If a sheet is partly used, say how many labels are gone.', 'Your labels'],
      ['Print or save', 'Make a PDF and print it at 100%, or download the barcodes as pictures.', 'Make a PDF to print'],
    ],
    options: [
      ['Kinds', 'Code 128, EAN-13, UPC-A, EAN-8, Code 39, ITF-14, GS1-128 and Data Matrix.'],
      ['Number under the bars', 'Shows the value in readable text, in case a scanner fails.'],
      ['Check digit', 'For shop barcodes the last digit is worked out or checked for you.'],
      ['Rows left out', 'Lists the rows that can’t be a barcode, and why.'],
    ],
    faq: [
      ['Can I make up a number for a product I sell in shops?', 'No. Get your numbers from GS1. A made-up number can belong to someone else’s product.'],
      ['My labels are slightly off. Why?', 'The printer is probably scaling the page. Choose 100% or “Actual size”, not “Fit to page”.'],
      ['Why does the scanner not read it?', 'Keep the white space on both sides, don’t print too small, and test one label before you print them all.'],
    ],
    related: ['/qr-generator', '/excel-viewer', '/invoice-maker', '/fake-data'],
  },
  {
    path: '/color-tools',
    intro: 'Get the codes of any color, build a matching palette, check that text is easy to read, and take colors out of a picture.',
    steps: [
      ['Choose a task', '**Codes and palettes**, **Gradient**, **Is it easy to read?** or **Colors in a picture**.', 'What do you need?'],
      ['Give it a color', 'Click the swatch to pick one, or type any code or name, such as `#4c66f5` or `teal`.', 'Your color'],
      ['Copy a code', 'Click a code to copy it, as HEX, RGB, HSL, HSB, CMYK or OKLCH.', 'Codes'],
      ['Use a palette', 'Click a color to copy it, or copy a whole palette or its CSS.', 'Light to dark'],
    ],
    options: [
      ['Pick from the screen', 'Takes the color of any point on your screen. Works in Chrome and Edge.'],
      ['Gradient', 'Two to eight colors that flow into each other, straight, round or turning, ready to copy as CSS.'],
      ['Is it easy to read?', 'Compares text and background, and shows if they pass the accessibility rules (WCAG) for normal and large text.'],
      ['Closest readable colors', 'If the text is hard to read, suggests the nearest text or background color that works.'],
      ['Colors in a picture', 'Shows the main colors of a photo or logo and how much of it each one covers. Click anywhere in the picture to take that color.'],
    ],
    faq: [
      ['What contrast do I need?', 'At least 4.5 to 1 for normal text, and 3 to 1 for large text and icons. The strictest rule asks for 7 to 1.'],
      ['Will the CMYK values match in print?', 'They are close. The result depends on the printer, ink and paper, so ask your print shop for a proof when it matters.'],
    ],
    related: ['/image-editor', '/poster-maker', '/svg-animate', '/qr-generator'],
  },
  {
    path: '/random-picker',
    intro: 'Draw a winner, split people into teams, roll dice, flip a coin or pick a number. Everyone has the same chance.',
    steps: [
      ['Choose what to do', 'Draw names, make teams, roll dice, flip a coin or pick a number.', 'What do you need?'],
      ['Fill it in', 'For names and teams, type or paste one name on each line.', 'css=textarea'],
      ['Draw', 'Set how many you need and press the button.'],
      ['See the result', 'The result is shown in large type, and earlier ones are kept below it.', 'css=.stage, .result, .out'],
    ],
    options: [
      ['Take a name off the list once it’s drawn', 'So no one is picked twice in the next draw.'],
      ['Teams', 'Say how many teams you want, or how many people go in each.'],
      ['Dice', 'Up to 20 at once, with any number of sides. The total is added up for you.'],
      ['Pick a number', 'Choose the range, how many to pick, and whether the same number may come up twice.'],
    ],
    faq: [
      ['Is it really fair?', 'Yes. It uses your browser’s secure random numbers, the same kind used to make encryption keys, and no one is favored.'],
      ['Can I give someone a better chance?', 'Write the name twice to double its chance.'],
      ['Is the list saved?', 'No. It is gone when you close or reload the page.'],
    ],
    related: ['/list-tools', '/password-generator', '/uuid-generator', '/calculator'],
  },
];
