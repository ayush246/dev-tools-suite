/** Shared shapes for Remove Hidden Info. */

export type Kind = 'jpeg' | 'png' | 'webp' | 'heic' | 'docx' | 'xlsx' | 'pptx' | 'pdf' | 'other';

export interface MetaField {
  /** Short plain-language name: "Author", "Location where the photo was taken". */
  label: string;
  value: string;
  /** high = personal or revealing (names, location, comments); normal = useful to know. */
  risk: 'high' | 'normal';
  /** Stays in the cleaned file on purpose (shown as "kept"). */
  keep?: boolean;
  /** Explains why it matters or why it is kept. */
  note?: string;
}

export interface MetaReport {
  kind: Kind;
  fields: MetaField[];
  /** Plain-language notes: things we can't remove, warnings. */
  notes: string[];
  /** Coordinates when the file contains a GPS position. */
  gps?: { lat: number; lon: number };
  cleanable: boolean;
  /** Reason it can't be cleaned. */
  reason?: string;
}

export interface CleanOptions {
  /** Office: accept tracked changes (the text ends up as it currently reads). */
  acceptChanges: boolean;
  /** Office: remove comments and their author list. */
  comments: boolean;
  /** Office/PDF: also clear title, subject, keywords and description. */
  docInfo: boolean;
  /** PDF: remove sticky notes, highlights and other markup (links and form fields are kept). */
  pdfMarkup: boolean;
  /** PDF: remove files attached inside the PDF. */
  pdfAttachments: boolean;
}

export const DEFAULT_OPTIONS: CleanOptions = { acceptChanges: true, comments: true, docInfo: true, pdfMarkup: true, pdfAttachments: true };
