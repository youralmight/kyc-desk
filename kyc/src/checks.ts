// The checks of KNOWLEDGE.md as code, and the customer wording built from their results. No model involved.

export type Fields = {
  doc_type: string | null; surname: string | null; given_names: string | null; dob: string | null;
  doc_number: string | null; expiry: string | null; unreadable: string | null; tampering: string | null;
};
export type Check = { check_name: string; code: string; evidence: string };

// Coinbase's rule for customers in Canada (POLICY.md P-DOC-1); the DEMO card stands in for a passport.
export const ACCEPTED_TYPES = ['passport', 'drivers_licence', 'demo_identity_card'];
const CUSTOMER_FIXABLE = ['UNREADABLE', 'NOT_ACCEPTED_TYPE', 'EXPIRED', 'NAME_MISMATCH', 'DOB_MISMATCH'];
const ACCOUNT_SIDE = ['NAME_MISMATCH', 'DOB_MISMATCH'];

const fieldLabel: Record<string, string> = {
  doc_type: 'document type', surname: 'surname', given_names: 'given names', dob: 'date of birth',
  doc_number: 'document number', expiry: 'date of expiry',
};

// Case, extra spaces, hyphens and diacritics ignored; order of the name parts ignored. Nothing else.
const nameKey = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/-/g, ' ')
  .split(/\s+/).filter(Boolean).sort().join(' ');

export const docName = (f: Fields) => `${f.surname ?? ''} ${f.given_names ?? ''}`.trim();
const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (m) => m.toUpperCase());
const longDate = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export function unreadableList(f: Fields): { field: string; why: string }[] {
  return f.unreadable ? JSON.parse(f.unreadable) : [];
}

export function runChecks(f: Fields, account: { name: string; dob: string }, today: string): Check[] {
  const unreadable = unreadableList(f);
  const cannotRead = (field: string) => unreadable.some((u) => u.field === field);
  const out: Check[] = [];

  // An image that is not an identity document gets only NOT_ACCEPTED_TYPE.
  if (!f.doc_type || !ACCEPTED_TYPES.includes(f.doc_type)) {
    out.push({ check_name: 'Accepted type', code: 'NOT_ACCEPTED_TYPE', evidence: `received ${f.doc_type ?? 'an unrecognised image'}` });
    return out;
  }

  out.push(unreadable.length
    ? { check_name: 'Readable', code: 'UNREADABLE', evidence: unreadable.map((u) => `${fieldLabel[u.field] ?? u.field}: ${u.why}`).join('; ') }
    : { check_name: 'Readable', code: 'PASS', evidence: 'every field read' });
  out.push({ check_name: 'Accepted type', code: 'PASS', evidence: f.doc_type });
  if (!cannotRead('expiry') && f.expiry)
    out.push(f.expiry > today
      ? { check_name: 'Not expired', code: 'PASS', evidence: `valid until ${f.expiry}` }
      : { check_name: 'Not expired', code: 'EXPIRED', evidence: `expired on ${f.expiry}` });
  if (!cannotRead('surname') && !cannotRead('given_names'))
    out.push(nameKey(docName(f)) === nameKey(account.name)
      ? { check_name: 'Name', code: 'PASS', evidence: `${docName(f)} = ${account.name}` }
      : { check_name: 'Name', code: 'NAME_MISMATCH', evidence: `document ${docName(f)} · account ${account.name}` });
  if (!cannotRead('dob') && f.dob)
    out.push(f.dob === account.dob
      ? { check_name: 'Date of birth', code: 'PASS', evidence: `${f.dob} on both` }
      : { check_name: 'Date of birth', code: 'DOB_MISMATCH', evidence: `document ${f.dob} · account ${account.dob}` });
  out.push(f.tampering
    ? { check_name: 'No tampering', code: 'SUSPECTED_TAMPERING', evidence: f.tampering }
    : { check_name: 'No tampering', code: 'PASS', evidence: 'nothing seen' });
  return out;
}

export const failing = (checks: Check[]) => checks.filter((c) => c.code !== 'PASS');
export const hasTampering = (checks: Check[]) => checks.some((c) => c.code === 'SUSPECTED_TAMPERING');

// One message per round: every customer-fixable reason, what was found, then what to do.
export function fixMessage(checks: Check[], f: Fields, account: { name: string; dob: string }) {
  const reasons = failing(checks).filter((c) => CUSTOMER_FIXABLE.includes(c.code));
  const lines = reasons.map((c) => {
    switch (c.code) {
      case 'NAME_MISMATCH':
        return `Your document says ${docName(f)}, but your account name is ${account.name}. The account has to use your legal name exactly as on the document. Reply 'yes' and a colleague will change the account name to ${titleCase(docName(f))}; then your document will pass this check.`;
      case 'DOB_MISMATCH':
        return `Your document says you were born on ${longDate(f.dob!)}, but your account says ${longDate(account.dob)}. Reply with the right date; if it is the document's, a colleague will correct the account.`;
      case 'EXPIRED':
        return `Your document expired on ${longDate(f.expiry!)}. Please send a photo of a document that is still valid.`;
      case 'UNREADABLE':
        return `I can't read ${unreadableList(f).map((u) => `the ${fieldLabel[u.field] ?? u.field} (${u.why})`).join(' or ')}. Please retake the photo without flash, with all four corners in the frame.`;
      default: // NOT_ACCEPTED_TYPE
        return `That looks like ${f.doc_type ?? 'something else'}, not an ID document. Please send a photo of your passport or driver's licence.`;
    }
  });
  if (reasons.length && reasons.every((c) => ACCOUNT_SIDE.includes(c.code))) lines.push('Your document itself is fine.');
  return lines.length > 1 && reasons.length > 1
    ? `I found ${reasons.length} things to fix:\n\n${lines.join('\n\n')}` : lines.join(' ');
}

export const REQUEST_DOCUMENT =
  "To verify your identity, please send a photo of your passport or driver's licence, with all four corners in the frame.";
export const APPROVED = "You're verified. Thanks for your patience!";
export const FRAUD_REJECTION = "We can't verify this account.";
