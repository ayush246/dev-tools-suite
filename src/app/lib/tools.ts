/**
 * Single source of truth for the tool catalogue: used by the navigation tree,
 * the tool search (Ctrl/⌘ K) and the Home page. Add a new tool here, then
 * register its component in components/tools/tool-loaders.ts.
 */

export type ToolCategory = 'JSON & Data' | 'Encode & Decode' | 'Text' | 'Generators' | 'Test & Debug' | 'Security' | 'Productivity' | 'Time' | 'Files & Media';

export const CATEGORIES: ToolCategory[] = ['JSON & Data', 'Encode & Decode', 'Text', 'Generators', 'Test & Debug', 'Security', 'Productivity', 'Time', 'Files & Media'];

export const CATEGORY_ICON: Record<ToolCategory, string> = {
  'JSON & Data': 'database', 'Encode & Decode': 'code', 'Text': 'notes', 'Generators': 'add_box', 'Test & Debug': 'bug_report',
  'Security': 'shield', 'Productivity': 'work', 'Time': 'schedule', 'Files & Media': 'folder',
};

/** Colour of a category's icons on Home. */
export const CATEGORY_COLOR: Record<ToolCategory, string> = {
  'JSON & Data': 'var(--app-accent-ink)', 'Encode & Decode': 'var(--app-data-cyan)', 'Text': 'var(--app-data-purple)', 'Generators': 'var(--app-data-pink)',
  'Test & Debug': 'var(--app-orange-ink)', 'Security': 'var(--app-green-ink)', 'Productivity': 'var(--app-warn-ink)', 'Time': 'var(--app-data-teal)', 'Files & Media': 'var(--app-data-indigo)',
};

export interface ToolInfo {
  label: string;
  path: string;
  category: ToolCategory;
  description: string;
  /** Extra words people might search for. The first four count a little more. */
  keywords: string;
  /** Material Symbols name, rendered with <mat-icon>. */
  icon: string;
}

export const TOOLS: ToolInfo[] = [
  // JSON & Data
  { label: 'JSON Formatter', path: '/json-formatter', category: 'JSON & Data', icon: 'data_object',
    description: 'Format, validate and beautify JSON with syntax highlighting and tree view.',
    keywords: 'json viewer beautify prettify minify validate tree pretty print jsonlint format json lint error check' },
  { label: 'JSON Diff Checker', path: '/diff-checker', category: 'JSON & Data', icon: 'compare_arrows',
    description: 'Compare two JSON documents or API responses (e.g. QA vs Prod): lists matched by ID, fields that change every call ignored, number tolerance, and a Markdown report for Jira.',
    keywords: 'compare difference json patch changes api response compare qa prod staging environment regression contract ignore timestamp traceid tolerance report' },
  { label: 'JSON to Table', path: '/json-to-table', category: 'JSON & Data', icon: 'table',
    description: 'Open any JSON as a spreadsheet-like table: drill into nested data, sort, filter, edit cells, then export to CSV, Excel or Markdown.',
    keywords: 'grid spreadsheet rows columns csv export excel xlsx edit nested api response jsonl ndjson filter sort stats json to excel' },
  { label: 'CSV to JSON', path: '/csv-to-json', category: 'JSON & Data', icon: 'csv',
    description: 'Convert CSV ⇄ JSON with type detection, nested keys and a table preview.',
    keywords: 'spreadsheet excel convert comma tsv semicolon ndjson jsonl table json to csv converter' },
  { label: 'URL → JSON', path: '/url-json', category: 'JSON & Data', icon: 'link',
    description: 'Find, decode and format the JSON inside a URL — query, path, fragment or base64.',
    keywords: 'query string params decode url json extract base64 fragment utm parameters' },
  { label: 'Protobuf Decoder', path: '/protobuf-decoder', category: 'JSON & Data', icon: 'package_2',
    description: 'Read Protobuf bytes (hex, Base64, byte arrays, files) with or without a .proto — nested messages, gRPC frames, streams, field names and JSON.',
    keywords: 'protocol buffers protobuf proto grpc grpc-web binary hex base64 byte array decode_raw schema' },
  { label: 'MongoDB Helper', path: '/mongo-helper', category: 'JSON & Data', icon: 'database',
    description: 'Turn mongosh output (ObjectId, ISODate, NumberLong) into clean JSON, decode ObjectId timestamps, format pipelines, and translate SQL to Mongo queries.',
    keywords: 'mongo mongodb mongosh objectid isodate numberlong extended json ejson aggregation pipeline sql to mongo query find date range sql translate database query' },
  { label: 'JSON to Code', path: '/json-to-code', category: 'JSON & Data', icon: 'integration_instructions',
    description: 'Turn example JSON into TypeScript, Java, C#, Python, Go or Kotlin types, or a JSON Schema.',
    keywords: 'json to typescript interface class types generator quicktype json to java pojo lombok record json to c# csharp dataclass pydantic go golang struct kotlin json schema model dto code generate' },

  // Encode & Decode
  { label: 'Base64 Converter', path: '/base64-converter', category: 'Encode & Decode', icon: 'code_blocks',
    description: 'Encode text or files (data URI, CSS, HTML) and decode any Base64 — URL-safe, PEM, data: URIs — with image/JSON/gzip preview.',
    keywords: 'encode decode b64 base64url url-safe data uri pem binary file image gzip base 64 decoder encoder' },
  { label: 'URL Encoder / Decoder', path: '/url-encoder-decoder', category: 'Encode & Decode', icon: 'percent',
    description: 'Encode or decode percent-encoded URL strings in real time.',
    keywords: 'percent encode decode uri escape percent urlencode urldecode %20' },
  { label: 'JWT Decoder', path: '/jwt-decoder', category: 'Encode & Decode', icon: 'token',
    description: 'Decode a JWT from a token, Bearer header, URL or cookie — expiry countdown, claims in plain words, security checks and signature verification.',
    keywords: 'token bearer auth authorization claims expiry jwt jws jwe oidc id_token access_token verify signature jwks hs256 rs256 cognito keycloak azure' },

  // Text
  { label: 'Notepad', path: '/notepad', category: 'Text', icon: 'edit_note',
    description: 'Notes saved in your browser, with code blocks, search by meaning and a warning when you paste a secret. Write in Markdown if you like, and save as Markdown or a web page.',
    keywords: 'notes scratch write memo snippets code search semantic tags secrets mask checklist markdown markdown editor markdown preview md viewer readme markdown to html html table notion evernote google keep onenote sticky note jot' },
  { label: 'Text Compare', path: '/text-comparator', category: 'Text', icon: 'difference',
    description: 'Paste two versions of a text (a letter, contract, policy, menu or list) and see exactly what was added, removed or changed.',
    keywords: 'diff compare text difference two versions changes what changed letter contract policy document list redline track changes diffchecker compare documents spot the difference copy versions agreement' },
  { label: 'Grammar & Spelling Checker', path: '/grammar', category: 'Text', icon: 'spellcheck',
    description: 'Check an email, reply or notice for spelling and grammar mistakes, and phrases readers abroad may not understand. Fix them with one click.',
    keywords: 'grammar spelling spell check proofread english grammarly quillbot languagetool email writing correct typo mistakes proofreading punctuation sentence correction check my email improve writing ginger prowritingaid polite' },
  { label: 'Word Counter & Case Converter', path: '/word-counter', category: 'Text', icon: 'match_case',
    description: 'Count words and characters, check SMS, social post and web limits, change UPPER/lower/Title case, and tidy up spaces, line breaks and duplicate lines.',
    keywords: 'word count character count letters sms length twitter x instagram caption meta description title case uppercase lowercase sentence case capitalize camelcase snake remove duplicate lines sort lines line breaks reading time letter counter wordcounter characters limit capital letters all caps small letters' },
  { label: 'List Cleaner & Matcher', path: '/list-tools', category: 'Text', icon: 'checklist',
    description: 'Remove repeats, blanks and numbering from a list, sort it or pick out emails and phone numbers. Compare two lists (or Excel columns) to see what is missing from each.',
    keywords: 'list clean dedupe remove duplicates unique sort compare two lists match reconcile vlookup missing excel column customer list orders payments emails phone numbers extract common difference duplicate remover repeated names merge lists common names missing names alphabetical order' },
  { label: 'Regex Tester', path: '/regex-tester', category: 'Text', icon: 'regular_expression',
    description: 'Build and test regular expressions — plain-English explanation, live highlighting, replace, test cases, a library of ready patterns and code for JS, Java, MongoDB and Python.',
    keywords: 'regular expression pattern match regexp replace capture group explain java mongodb validator regex101 regexr' },
  { label: 'Code Formatter', path: '/code-formatter', category: 'Text', icon: 'format_indent_increase',
    description: 'Tidy up SQL, XML, YAML, HTML, CSS, JavaScript and JSON, or convert between JSON, YAML and XML. Shows the line where something is wrong.',
    keywords: 'code format formatter beautify beautifier pretty print prettier indent sql query formatter xml formatter yaml formatter yml html css scss javascript typescript json to yaml yaml to json xml to json json to xml convert validator validate minify lint' },

  // Generators
  { label: 'Fake Data Generator', path: '/fake-data', category: 'Generators', icon: 'dataset',
    description: 'Get a list of made-up people, orders, staff or app users for testing, training or demos. Pick what you need and download it as an Excel file.',
    keywords: 'fake test data faker mock dummy sample random names emails phones addresses orders customers people generate rows csv json sql insert excel mockaroo seed database' },
  { label: 'UUID Generator', path: '/uuid-generator', category: 'Generators', icon: 'fingerprint',
    description: 'Generate single or bulk UUID v4 unique identifiers instantly.',
    keywords: 'guid id unique random v4 random id' },
  { label: 'Cron Generator', path: '/cron-generator', category: 'Generators', icon: 'event_repeat',
    description: 'Build cron expressions visually, preview human-readable descriptions and next run times.',
    keywords: 'schedule crontab job expression crontab guru scheduler' },
  { label: 'QR Code Generator', path: '/qr-generator', category: 'Generators', icon: 'qr_code_2',
    description: 'Create QR codes for links, Wi-Fi, email, phone, SMS, contacts and calendar events, with error-correction, colour and size options. Download PNG or SVG.',
    keywords: 'qr code barcode wifi vcard contact link scan print png svg menu make create qr maker wi-fi password sign feedback form event calendar invite appointment' },
  { label: 'Barcode Generator', path: '/barcode-generator', category: 'Generators', icon: 'barcode',
    description: 'Make barcodes for products, stock and parcels: one at a time, or a sheet of labels from an Excel list, ready to print.',
    keywords: 'barcode bar code generator maker ean ean-13 upc upc-a isbn gtin code 128 code128 code 39 itf-14 gs1 data matrix datamatrix product label labels price tag sku stock inventory sticker avery print sheet bulk excel zebra' },
  { label: 'Color Tools', path: '/color-tools', category: 'Generators', icon: 'colorize',
    description: 'Pick a color and get its codes and matching palettes, make a CSS gradient, check that text is easy to read on its background, or take the colors out of a picture.',
    keywords: 'color colour picker hex rgb hsl hsb hsv cmyk oklch converter hex to rgb rgb to hex palette palettes scheme shades tints brand contrast checker wcag accessibility a11y readable eyedropper coolors adobe color colors from image complementary gradient css gradient generator linear radial conic background' },
  { label: 'Random Picker', path: '/random-picker', category: 'Generators', icon: 'casino',
    description: 'Draw a name, make even teams, roll dice, flip a coin or pick a number. Everyone has the same chance.',
    keywords: 'random picker name picker draw winner raffle giveaway lottery wheel of names spin the wheel team generator teams groups split people dice roll die coin flip toss heads tails random number generator secret santa who goes first choose shuffle' },

  // Test & Debug
  { label: 'Bug Report Builder', path: '/bug-report', category: 'Test & Debug', icon: 'bug_report',
    description: 'Write a complete bug report with steps, auto-captured environment and annotated screenshots; copy as Markdown or Jira.',
    keywords: 'bug report jira ticket defect issue qa tester screenshot annotate blur arrow environment steps reproduce report a problem error' },
  { label: 'Screen Recorder', path: '/screen-recorder', category: 'Test & Debug', icon: 'screen_record',
    description: 'Record a tab, window or screen with optional audio, trim it, and save as MP4/WebM or GIF. Nothing is uploaded.',
    keywords: 'screen record capture video gif repro reproduce mp4 webm loom screencast screen recording record my screen vidyard tutorial demo training video' },
  { label: 'HTTP Inspector', path: '/http-inspector', category: 'Test & Debug', icon: 'sync_alt',
    description: 'Paste request/response headers to explain caching, security headers, CORS, cookies and auth, and copy a redacted version.',
    keywords: 'http headers cors cache cache-control cookie set-cookie csp hsts security devtools network response request curl debug postman api' },
  { label: 'Beanstalk Log Viewer', path: '/beanstalk-logs', category: 'Test & Debug', icon: 'dns',
    description: 'Open the logs you downloaded from AWS Elastic Beanstalk: repeated errors counted and explained, failing pages, deployments, and every log in time order.',
    keywords: 'aws logs elastic beanstalk eb log viewer nginx access error 502 504 bad gateway web.stdout eb-engine deployment failed server cloudwatch bundle zip last 100 lines json logs ndjson serilog pino nlog winston log level request id correlation id' },
  { label: 'Java Stack Trace Reader', path: '/stack-trace', category: 'Test & Debug', icon: 'stacks',
    description: 'Paste a Java stack trace: framework noise folded away, the root cause and your own code lines highlighted.',
    keywords: 'java exception stacktrace stack trace caused by spring tomcat error log npe nullpointerexception root cause debug' },

  // Security
  { label: 'Password Generator', path: '/password-generator', category: 'Security', icon: 'password',
    description: 'Generate secure passwords with configurable length, character sets, exclusions and entropy meter.',
    keywords: 'secure random secret strong passphrase lastpass 1password strong new password' },
  { label: 'Hash & HMAC Generator', path: '/hash-generator', category: 'Security', icon: 'tag',
    description: 'MD5 and SHA-1/256/384/512 hashes of text or files, HMAC signatures, and a checker to verify webhook signatures.',
    keywords: 'md5 sha sha1 sha256 sha512 checksum digest hmac signature webhook verify stripe shopify slack github file integrity verify download' },
  { label: 'AWS IAM Policy Explainer', path: '/iam-policy', category: 'Security', icon: 'policy',
    description: 'Read an IAM, bucket or trust policy in plain English, flag risky wildcards and public access, and review security-group rules.',
    keywords: 'aws iam policy s3 bucket policy trust principal wildcard least privilege security group inbound 0.0.0.0/0 port review amazon cloud permission' },
  { label: 'Data Masker', path: '/data-masker', category: 'Security', icon: 'domino_mask',
    description: 'Mask names, emails, phones, IDs and card numbers in JSON, CSV or logs — consistently — so test data is safe to share.',
    keywords: 'mask anonymize anonymise redact pii gdpr dpdp personal data scrub sanitize logs json csv fake test data customer hide personal details remove names dummy' },
  { label: 'Suspicious Email Checker', path: '/email-check', category: 'Security', icon: 'phishing',
    description: 'Paste an email you are unsure about. It checks the sender, links, sign-in checks and wording, and tells you in plain words whether it looks like a scam.',
    keywords: 'phishing scam fraud fake email spoof sender headers spf dkim dmarc suspicious paypal invoice bank change lookalike domain phising junk spam is this email real safe genuine virus hacker report scam check email outlook gmail eml msg' },
  { label: 'Link Checker', path: '/link-check', category: 'Security', icon: 'travel_explore',
    description: 'See where a link really goes before you open it: the real website, lookalike letters, hidden redirects and other tricks.',
    keywords: 'url link safe check phishing lookalike domain punycode homoglyph redirect shortener real website unshorten is this website real safe genuine fake site virustotal bitly short link website check open' },
  { label: 'QR Code Checker', path: '/qr-check', category: 'Security', icon: 'qr_code_scanner',
    description: 'Read a QR code from a photo or screenshot and see where it leads before anyone scans it with a phone.',
    keywords: 'scan qr code read decode quishing sticker menu payment upi wifi check safe photo qr reader qr scanner decode what does this qr code do fake qr' },
  { label: 'Attachment Safety Check', path: '/file-check', category: 'Security', icon: 'plagiarism',
    description: 'Drop a file you were sent to see what it really is: fake extensions, Office macros, PDFs that run scripts, and what is inside ZIP files. Nothing is opened or run.',
    keywords: 'attachment virus file safe check malware macro docm xlsm exe double extension zip pdf javascript invoice magic bytes type virus antivirus virustotal scan file is this file safe open suspicious download docm trojan' },
  { label: 'Remove Hidden Info', path: '/metadata-cleaner', category: 'Security', icon: 'cleaning_services',
    description: 'Remove hidden details before you share files: photo location and camera info, author names, comments and tracked changes in Word, Excel, PowerPoint and PDF.',
    keywords: 'metadata exif gps location remove strip clean author comments tracked changes docx xlsx pptx pdf photo privacy share hidden data properties photo location privacy tracked change remove author' },
  { label: 'Encrypt a File or Message', path: '/encrypt', category: 'Security', icon: 'encrypted',
    description: 'Lock a message or file with a password so it is safe to email. The person you send it to unlocks it here with the same password.',
    keywords: 'encrypt decrypt password protect lock file message aes secure share email confidential password protect zip lock pdf excel secure send wetransfer secret unlock private' },
  { label: '2FA Code Generator', path: '/totp', category: 'Security', icon: 'pin',
    description: 'Make and check the login codes of an authenticator app from a secret key or QR code. The key stays on this device.',
    keywords: '2fa totp otp authenticator two factor two-factor two step verification code mfa one time password google authenticator authy otpauth secret key base32 login code rfc 6238' },
  { label: 'PGP Tool', path: '/pgp', category: 'Security', icon: 'signature',
    description: 'Make PGP keys, lock and open messages, and sign or check a text. Your keys never leave this device.',
    keywords: 'pgp gpg openpgp encrypt decrypt sign verify signature public key private key gnupg keypair key pair passphrase fingerprint armor asc email message kleopatra protonmail' },
  { label: 'Personal Data Finder', path: '/pii-finder', category: 'Security', icon: 'person_search',
    description: 'Find card numbers, ID and passport numbers, bank details, phone numbers and emails in spreadsheets, Word files, PDFs or text before you share or keep them.',
    keywords: 'pii personal data find scan card pci ssn social security national insurance iban bank account aadhaar pan passport phone email gdpr dpdp excel word pdf customer data audit sensitive information customer data privacy credit card number check' },
  { label: 'Secrets Finder', path: '/secrets-finder', category: 'Security', icon: 'vpn_key_alert',
    description: 'Paste code, config or logs to find API keys, tokens, passwords and private keys before you share or commit them, and hide them in one click.',
    keywords: 'secrets api key token password leak scan aws github private key connection string env config log commit redact leaked credentials env key scanner code' },
  { label: 'Certificate Reader', path: '/cert-reader', category: 'Security', icon: 'workspace_premium',
    description: 'Paste a certificate, chain or signing request (CSR) to see expiry, domains, key strength and chain order, and check that a private key matches.',
    keywords: 'ssl tls certificate x509 pem der csr chain expiry san domain key match private key fingerprint decode https website certificate ssl checker expired crt' },

  // Productivity
  { label: 'My Tasks', path: '/tasks', category: 'Productivity', icon: 'task_alt',
    description: 'Your personal to-do list: add tasks in plain words ("call vendor friday !high"), track them on a board, add checklists and notes, and see what is overdue.',
    keywords: 'tasks todo to do list ticket tracker kanban board checklist reminders follow up personal list due date overdue priority waiting trello asana todoist jira reminder work list things to do microsoft planner monday' },
  { label: 'Poster & Post Maker', path: '/poster-maker', category: 'Productivity', icon: 'palette',
    description: 'Make offers, notices, menus, welcome signs, greetings and Wi-Fi cards from ready designs, for Instagram, WhatsApp, screens or A4 printing.',
    keywords: 'poster social post instagram flyer banner design template offer menu notice sign signage welcome festival greeting story whatsapp status canva photoshop illustrator envato wifi card event print a4 marketing' },
  { label: 'Chart & Report Maker', path: '/chart-maker', category: 'Productivity', icon: 'insert_chart',
    description: 'Drop in an Excel list and get totals and charts. Change them, filter them, and save the report as a PDF, a picture or Excel.',
    keywords: 'chart graph report dashboard excel pivot table totals bar chart line chart pie donut column visualise data power bi tableau summary sales revenue analysis csv' },
  { label: 'Statistics & Graphs', path: '/statistics', category: 'Productivity', icon: 'query_stats',
    description: 'Get the average, median and spread of your numbers, see if two columns move together, and draw graphs of formulas.',
    keywords: 'statistics average mean median mode standard deviation variance histogram box plot quartile percentile outlier correlation regression trend line scatter plot graph graphing calculator function plotter formula math equation desmos maths' },
  { label: 'Excel Matcher', path: '/excel-match', category: 'Productivity', icon: 'join_inner',
    description: 'Compare two Excel or CSV lists, such as your bank statement and your accounts, and see what is missing or has a different amount.',
    keywords: 'reconcile reconciliation match compare excel two files vlookup xlookup bank statement books ledger tally orders invoices marketplace booking payment missing difference amount uipath settlement' },
  { label: 'Review Analyser', path: '/review-analyser', category: 'Productivity', icon: 'reviews',
    description: 'Load customer reviews and see the most common complaints and praise, by topic, month and store.',
    keywords: 'reviews customer feedback rating complaints praise sentiment analysis google reviews amazon app store trustpilot booking.com tripadvisor survey reputation comments product topics' },
  { label: 'Flowchart Maker', path: '/flowchart', category: 'Productivity', icon: 'flowchart',
    description: 'Draw a process as a flowchart: click to add steps, or just write them as a list. Save as a picture or PDF for Word, PowerPoint and SOPs.',
    keywords: 'flowchart flow chart diagram process sop draw.io drawio lucidchart visio miro org chart decision steps workflow whiteboard drawing process map org chart organisation chart organization chart hierarchy team structure sop canva figjam mind map steps' },
  { label: 'My Calendar', path: '/calendar', category: 'Productivity', icon: 'calendar_month',
    description: 'Your personal calendar: meetings, leave, birthdays and reminders, with holidays, your task due dates, a working-days counter and Outlook/Google import.',
    keywords: 'calendar schedule planner events meetings appointments reminders agenda week month day leave tracker birthdays anniversaries holidays working days business days count days between dates deadline payment terms ics outlook google import export google calendar holiday list leave planner date calculator how many days notice period add days week number age' },
  { label: 'Everyday Calculator', path: '/calculator', category: 'Productivity', icon: 'calculate',
    description: 'Percentages, discounts, tips, sales tax or VAT, loans, savings, pay, profit margin, body mass index, age and picture shapes, with the answer as you type.',
    keywords: 'calculator calculate percentage percent increase decrease discount sale price off tip split bill sales tax vat gst add remove tax loan mortgage emi car payment monthly interest amortization profit margin markup age birthday how old days between salary wage hourly rate pay per hour annual salary to hourly compound interest savings investment growth bmi body mass index weight height aspect ratio 16:9' },
  { label: 'Invoice Maker', path: '/invoice-maker', category: 'Productivity', icon: 'receipt_long',
    description: 'Make an invoice, quote, receipt or credit note with your logo, in any currency and with any tax rate, and save it as a PDF.',
    keywords: 'invoice maker generator bill billing quote quotation estimate receipt credit note proforma pdf freelance freelancer small business vat gst sales tax currency logo template payment due quickbooks zoho wave freshbooks' },

  // Time
  { label: 'Epoch Converter', path: '/epoch-converter', category: 'Time', icon: 'schedule',
    description: 'Convert Unix timestamps to human-readable UTC and local dates.',
    keywords: 'timestamp unix date time milliseconds seconds utc unixtime epoch convert date' },
  { label: 'Focus & Time', path: '/stopwatch', category: 'Time', icon: 'timer',
    description: 'Pomodoro focus sessions, task time tracking with a daily log and timesheet export, plus stopwatch and countdown.',
    keywords: 'pomodoro focus productivity time tracker timesheet task log stopwatch countdown timer laps clock break toggl clockify alarm countdown break reminder hours worked' },
  { label: 'Time Zone & Unit Converter', path: '/converter', category: 'Time', icon: 'public',
    description: 'World clock and meeting planner across time zones, plus unit conversion: area (sq ft ⇄ m²), weight, volume and cooking, temperature, force, internet speed, power and AC tons, pressure and more.',
    keywords: 'time zone timezone world clock meeting planner ist gmt utc dubai london new york convert units unit converter sq ft square feet metre area acre weight kg lb volume litre gallon cup temperature celsius fahrenheit kw hp ton refrigeration btu psi bar timezone difference what time is it metric feet to metre inches cm km miles kilogram pounds litres measurement calculator singapore call newton force mbps mb/s gbps internet speed download speed data rate' },

  // Files & Media
  { label: 'PDF Editor', path: '/pdf-editor', category: 'Files & Media', icon: 'edit_document',
    description: 'Fill forms, sign, highlight, edit or erase existing text, add text and truly redact PDFs (find every email or phone number), plus merge, reorder, rotate and extract pages. Opens PDFs with a password you know, and can add or remove one.',
    keywords: 'pdf annotate document edit erase whiteout white-out replace text change text sign signature fill form redact highlight merge combine split extract rotate reorder pages image to pdf ilovepdf smallpdf sejda adobe acrobat docusign e-sign esign join pdfs merge pdfs combine pdfs split pdf delete pages remove pages jpg to pdf fill form signature hide text unlock pdf remove password from pdf add password protect pdf encrypt pdf decrypt locked pdf' },
  { label: 'PDF Converter', path: '/pdf-convert', category: 'Files & Media', icon: 'picture_as_pdf',
    description: 'Turn PDF tables into Excel and PDF text into Word, make PDFs smaller, add page numbers or a watermark, and save pages as pictures. Reads scans too.',
    keywords: 'pdf to excel pdf to word convert compress reduce size shrink smaller watermark page numbers docx xlsx bank statement table extract pdf to jpg png picture scan ocr ilovepdf smallpdf adobe acrobat pdf converter confidential draft stamp bates' },
  { label: 'SVG Animator', path: '/svg-animate', category: 'Files & Media', icon: 'animation',
    description: 'Make an SVG logo or icon fade, slide, draw itself, spin or bounce, then save it as an animated SVG or a GIF.',
    keywords: 'svg animate animation logo icon motion gif svgator css animation moving logo loader lottie draw spin fade' },
  { label: 'Image Editor', path: '/image-editor', category: 'Files & Media', icon: 'imagesmode',
    description: 'Redact (solid box, pixelate or blur), annotate screenshots with arrows, boxes, text and numbered steps, remove the background, crop, rotate, resize and adjust images. Make passport and ID photos and website icons. Save as PNG, JPEG or WebP.',
    keywords: 'image photo picture screenshot editor remove background background remover transparent cut out cutout remove.bg white background product photo redact redactor blur pixelate hide mask annotate arrow box circle highlight text steps crop rotate flip resize brightness contrast grayscale convert png jpg jpeg webp paste photoshop paint canva snagit photopea crop picture hide face blur face mark screenshot photo editor draw on image passport photo id photo visa photo size 2x2 35x45 mm print sheet favicon favicon generator ico icon website icon app icon apple touch icon enlarge upscale bigger larger aspect ratio' },
  { label: 'Collage Maker', path: '/collage', category: 'Files & Media', icon: 'auto_awesome_mosaic',
    description: 'Put up to 12 photos together in one picture, in the right shape for a post, a story or a print.',
    keywords: 'collage photo collage picture grid combine photos merge pictures join images side by side montage layout instagram story post photo grid canva picsart before after mosaic' },
  { label: 'Image Compressor & Converter', path: '/image-compressor', category: 'Files & Media', icon: 'compress',
    description: 'Make photos smaller in bulk, convert iPhone HEIC to JPG, WebP or PNG, resize for web, email or upload limits, and remove photo location data.',
    keywords: 'compress image photo shrink reduce file size kb mb heic heif iphone jpg jpeg png webp convert resize bulk batch tinypng exif gps location upload limit zip tinyjpg squoosh make photo smaller reduce photo size image too large convert heic to jpg jpeg to png webp to jpg resize picture passport photo size' },
  { label: 'Text from Image (OCR)', path: '/ocr', category: 'Files & Media', icon: 'document_scanner',
    description: 'Copy text out of photos, screenshots and scanned PDFs in seven languages, with doubtful words marked so you can check them.',
    keywords: 'ocr text recognition extract text image to text scan scanned pdf photo screenshot picture read english spanish french german italian portuguese hindi invoice receipt visiting card business card copy text tesseract google lens picture to text photo to text scan document copy text from image scanned pdf to text read text from picture convert image to word' },
  { label: 'Excel Viewer & Converter', path: '/excel-viewer', category: 'Files & Media', icon: 'grid_on',
    description: 'Open .xlsx, .xls, .ods or .csv in the browser: browse sheets, filter, sort, see formulas, and export to CSV, JSON, Markdown or SQL.',
    keywords: 'excel xlsx xls ods spreadsheet workbook sheet viewer convert csv json markdown sql formula google sheets open excel file csv viewer xlsx to csv excel to json numbers' },
  { label: 'Audio Editor & Converter', path: '/audio-editor', category: 'Files & Media', icon: 'graphic_eq',
    description: 'Cut, join, fade and convert sound, make recordings equally loud, and save them as MP3, M4A, OGG or WAV.',
    keywords: 'audio sound music trim cut cutter join merge combine mp3 wav m4a ogg flac opus convert converter wav to mp3 m4a to mp3 mp3 cutter mp3 joiner ringtone volume louder normalize fade voice recording podcast audacity voice memo compress' },
  { label: 'Video Trimmer & Converter', path: '/video-editor', category: 'Files & Media', icon: 'movie_edit',
    description: 'Cut a video, make it smaller, turn it into a GIF or save only its sound. Works with MP4, MOV, WebM and MKV, and nothing is uploaded.',
    keywords: 'video trim cut trimmer cutter clip shorten compress compressor reduce size smaller convert converter mov to mp4 mkv to mp4 webm to mp4 video to gif mp4 to gif video to mp3 mp4 to mp3 extract audio sound mute remove sound email limit whatsapp discord handbrake clideo resize video wav m4a audio cutter ringtone' },
];

const BY_PATH = new Map(TOOLS.map(t => [t.path, t]));
export const toolAt = (path: string): ToolInfo | undefined => BY_PATH.get(path);

/** Words that say nothing about which tool is wanted ("how do i…", "tool", "online"). */
const FILLER = new Set('a an the i we you me my our your to for from of in on at is are be this that it its do does how can want need make with and or into online free tool tools app please help some any'.split(' '));

interface Indexed { tool: ToolInfo; label: string; labelWords: string[]; keys: string[]; keyText: string; other: string[] }
const split = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}.%+-]+/u).map(w => w.replace(/^[.-]+|[.-]+$/g, '')).filter(Boolean);
const INDEX: Indexed[] = TOOLS.map(tool => ({
  tool, label: tool.label.toLowerCase(), labelWords: split(tool.label), keys: split(tool.keywords), keyText: ` ${split(tool.keywords).join(' ')} `, other: split(`${tool.category} ${tool.description}`),
}));

/** "photos" and "photo", "signing" and "sign". */
const stem = (w: string) => (w.length > 5 ? w.replace(/(?:ing|ed|es|s)$/, '') : w.length > 3 ? w.replace(/s$/, '') : w);

/** One slip of the finger (two in long words): a wrong, missing, extra or swapped letter. */
function typo(a: string, b: string): boolean {
  const max = a.length >= 8 ? 2 : a.length >= 4 ? 1 : 0;
  if (!max || a[0] !== b[0] || Math.abs(a.length - b.length) > max) return false;
  let prev2: number[] = [], prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      row.push(v);
    }
    prev2 = prev; prev = row;
  }
  return prev[b.length] <= max;
}

/** How well one word fits a tool: name first, then keywords, then the description. */
function wordScore(w: string, t: Indexed): number {
  const s = stem(w);
  const hit = (list: string[], exact: number, start: number) => {
    let best = 0;
    for (const x of list) {
      if (x === w || stem(x) === s) return exact;
      if (w.length > 1 && x.startsWith(w)) best = start;
    }
    return best;
  };
  return Math.max(hit(t.labelWords, 30, 24), hit(t.keys, 16, 11), hit(t.keys.slice(0, 4), 19, 13), hit(t.other, 5, 3));
}

/**
 * Rank tools for a search query. Handles everyday phrases ("make photo smaller"), product
 * names people know ("ilovepdf") and small typos. Loose letters ("jsfmt") are the last resort.
 */
export function searchTools(query: string): ToolInfo[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!q) return TOOLS;
  const all = split(q), useful = all.filter(w => !FILLER.has(w) && !/^\d+$/.test(w));
  const words = useful.length ? useful : all;
  const phrase = words.join(' ');
  const rank = (fuzzy: boolean) => INDEX.map(t => {
    const each = words.map(w => {
      const s = wordScore(w, t);
      return s || !fuzzy ? s : t.labelWords.some(x => typo(w, x)) ? 14 : t.keys.some(x => typo(w, x)) ? 8 : 0;
    });
    let score = each.reduce((a, b) => a + b, 0);
    if (t.label.startsWith(q)) score += 60;
    else if (all.length > 1 && t.keyText.includes(` ${q} `)) score += 30;
    else if (words.length > 1 && (t.label.includes(phrase) || t.keyText.includes(` ${phrase} `))) score += 30;
    return { t: t.tool, score, found: each.filter(Boolean).length, top: Math.max(0, ...each) };
  }).filter(x => x.found);

  let hits = rank(false);
  if (!hits.some(x => x.found === words.length)) { const f = rank(true); if (f.length) hits = f; }
  const most = Math.max(0, ...hits.map(x => x.found));
  if (most) {
    hits = hits.filter(x => x.found === most);
    // A passing mention in a description only counts when nothing fits better.
    if (hits.some(x => x.top > 5)) hits = hits.filter(x => x.top > 5);
    return hits.sort((a, b) => b.score - a.score).map(x => x.t);
  }
  const letters = q.replace(/\s/g, '');
  return letters.length < 3 ? [] : TOOLS.filter(t => { let i = 0; for (const ch of t.label.toLowerCase()) if (ch === letters[i]) i++; return i === letters.length; });
}
