// Fixed sample data for the UI mock-up. Replaced by the database and the connected systems' summary calls.

export type Message = {
  at: string;
  kind: 'in' | 'out' | 'note' | 'event';
  author: string; // customer name, a staff user, 'assistant', or '<actor> via <system>'
  text: string;
  channel?: 'imessage' | 'email';
  image?: string;
  delivery?: 'queued' | 'sent' | 'failed';
};

// What a connected business system returns from GET /api/accounts/<id>/summary.
export type Summary = { system: string; title: string; state: string; detail: string; url: string };

export type Conversation = {
  id: number;
  name: string; // from the summary call; the handle for an unknown sender
  handles: { channel: string; address: string }[];
  known: boolean;
  owner: string; // 'assistant', a staff name, or 'unassigned'
  handoffReason?: string;
  failed?: boolean;
  last: string;
  updated: string;
  summaries: Summary[];
  messages: Message[];
};

export const users = ['sam', 'rita'];

const card = '/files/demo-id-zhang-yi.png';
const kyc = 'http://127.0.0.1:20041/kyc';

export const conversations: Conversation[] = [
  {
    id: 1, name: 'Justice Zhang', known: true,
    handles: [{ channel: 'imessage', address: 'justice@icloud.example' }, { channel: 'email', address: 'justice@example.com' }],
    owner: 'unassigned', handoffReason: 'Customer confirmed an account-name change (Support makes it)',
    last: 'yes', updated: '11:42',
    summaries: [{
      system: 'KYC', title: 'Case #1042', state: 'Awaiting fix',
      detail: 'NAME_MISMATCH: document ZHANG YI · account Justice Zhang', url: `${kyc}/cases/1042`,
    }],
    messages: [
      { at: '11:38', kind: 'in', author: 'Justice Zhang', channel: 'imessage', text: 'Hi, the app says I need to verify my identity before I can send money.' },
      { at: '11:38', kind: 'out', author: 'assistant via KYC', channel: 'imessage', delivery: 'sent', text: "Please send a photo of your passport, national ID card or driver's licence, with all four corners in the frame." },
      { at: '11:40', kind: 'in', author: 'Justice Zhang', channel: 'imessage', text: '', image: card },
      { at: '11:41', kind: 'out', author: 'assistant via KYC', channel: 'imessage', delivery: 'sent', text: "Your document says ZHANG YI, but your account name is Justice Zhang. The account has to use your legal name exactly as on the document. Reply 'yes' and a colleague will change the account name to Zhang Yi; then your document will pass this check. Your document itself is fine." },
      { at: '11:42', kind: 'in', author: 'Justice Zhang', channel: 'imessage', text: 'yes' },
      { at: '11:42', kind: 'out', author: 'assistant', channel: 'imessage', delivery: 'sent', text: "I've passed this to a colleague; they'll reply here." },
      { at: '11:42', kind: 'event', author: 'assistant', text: 'Assistant handed off: customer confirmed an account-name change' },
    ],
  },
  {
    id: 2, name: '+1 604 555 0199', known: false, handles: [{ channel: 'imessage', address: '+1 604 555 0199' }],
    owner: 'unassigned', handoffReason: 'Unknown sender: no account for this handle',
    last: 'hello? is anyone there', updated: '11:35', summaries: [],
    messages: [{ at: '11:35', kind: 'in', author: '+1 604 555 0199', channel: 'imessage', text: 'hello? is anyone there' }],
  },
  {
    id: 3, name: 'Marco Rossi', known: true, handles: [{ channel: 'imessage', address: '+1 604 555 0142' }],
    owner: 'assistant', failed: true, last: 'Your card expired on 30 Jun 2025…', updated: '11:31',
    summaries: [{ system: 'KYC', title: 'Case #1041', state: 'Awaiting fix', detail: 'EXPIRED', url: `${kyc}/cases/1041` }],
    messages: [],
  },
  {
    id: 4, name: 'Priya Nair', known: true, handles: [{ channel: 'email', address: 'priya.nair@example.com' }],
    owner: 'assistant', last: "Thanks! It's with a reviewer now.", updated: '11:20',
    summaries: [{ system: 'KYC', title: 'Case #1039', state: 'Ready for review', detail: 'all checks pass', url: `${kyc}/cases/1039` }],
    messages: [],
  },
  {
    id: 5, name: 'Lena Fischer', known: true, handles: [{ channel: 'imessage', address: '+1 778 555 0187' }],
    owner: 'assistant', last: 'Please send a photo of your passport…', updated: '10:58',
    summaries: [{ system: 'KYC', title: 'Case #1040', state: 'Awaiting document', detail: '', url: `${kyc}/cases/1040` }],
    messages: [],
  },
  {
    id: 6, name: 'Tom Becker', known: true, handles: [{ channel: 'email', address: 'tom.becker@example.com' }],
    owner: 'rita', last: "You're verified. Thanks for your patience!", updated: '09:12',
    summaries: [{ system: 'KYC', title: 'Case #1036', state: 'Approved', detail: '', url: `${kyc}/cases/1036` }],
    messages: [],
  },
];

export const playbook = [
  { system: 'KYC', pattern: 'Preferred name on the account', looksLike: "NAME_MISMATCH with the document's names in a different form", whatToDo: 'Explain; offer the account-name change; on "yes" hand off', addedBy: '—' },
  { system: 'KYC', pattern: 'Expired document', looksLike: 'EXPIRED', whatToDo: 'Ask for a valid document; nothing else needs fixing', addedBy: '—' },
  { system: 'KYC', pattern: 'Several problems at once', looksLike: 'two or more codes', whatToDo: 'One message listing all of them', addedBy: '—' },
  { system: 'KYC', pattern: '"Why was I refused?"', looksLike: 'any question about the reasons just sent', whatToDo: 'Repeat the recorded reasons with their evidence', addedBy: '—' },
  { system: 'KYC', pattern: '"Where is my verification?"', looksLike: 'status question', whatToDo: 'Answer from the case state; give no time promise for review', addedBy: '—' },
  { system: 'KYC', pattern: 'New document while in review', looksLike: 'image arrives in ready_for_review', whatToDo: 'Treat as a new submission: back to checking', addedBy: '—' },
  { system: 'KYC', pattern: 'Not a document', looksLike: 'selfie, screenshot, random photo', whatToDo: 'NOT_ACCEPTED_TYPE', addedBy: '—' },
  { system: 'KYC', pattern: '"How long does review take?"', looksLike: 'timing question before or during review', whatToDo: 'Reviews are usually done within one business day; no promise for a specific case', addedBy: '—' },
  { system: 'KYC', pattern: 'PR card or other non-listed ID', looksLike: '"Can I use my PR card / student card / bank card?"', whatToDo: 'Not accepted; list the accepted types.', addedBy: 'Sam, 10:20' },
];
