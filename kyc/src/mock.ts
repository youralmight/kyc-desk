// Fixed sample data for the UI mock-up. Replaced by the database once the actions exist.

export type Role = 'support' | 'reviewer' | 'assistant';
export type State =
  | 'awaiting_document' | 'checking' | 'awaiting_fix' | 'ready_for_review' | 'approved' | 'rejected';

export type Submission = {
  id: number;
  image: string;
  receivedAt: string;
  readBy: string;
  fields: Record<'doc_type' | 'surname' | 'given_names' | 'dob' | 'doc_number' | 'expiry', string>;
  checks: { check: string; code: string; evidence: string }[]; // code is PASS or the reason code
};

export type Case = {
  id: number;
  account: { id: number; name: string; dob: string; status: 'unverified' | 'verified' };
  state: State;
  nameChangedDuringCase: boolean;
  latest: string; // failing codes of the latest submission, for the list
  updated: string;
  submissions: Submission[];
  conversationImages: { at: string; image: string; submission?: number }[]; // from desk
  audit: { at: string; actor: string; role: Role; action: string; detail: string }[];
};

export const users: Record<string, Role> = { sam: 'support', rita: 'reviewer' };

const card = '/kyc/files/demo-id-zhang-yi.png';

export const cases: Case[] = [
  {
    id: 1042,
    account: { id: 7, name: 'Justice Zhang', dob: '1990-01-01', status: 'unverified' },
    state: 'awaiting_fix',
    nameChangedDuringCase: false,
    latest: 'NAME_MISMATCH',
    updated: '11:41',
    submissions: [{
      id: 1, image: card, receivedAt: '11:40', readBy: 'assistant',
      fields: {
        doc_type: 'demo_identity_card', surname: 'ZHANG', given_names: 'YI', dob: '1990-01-01',
        doc_number: 'DEMO-000123', expiry: '2031-12-31',
      },
      checks: [
        { check: 'Readable', code: 'PASS', evidence: 'every field read' },
        { check: 'Accepted type', code: 'PASS', evidence: 'DEMO identity card' },
        { check: 'Not expired', code: 'PASS', evidence: 'valid until 2031-12-31' },
        { check: 'Name', code: 'NAME_MISMATCH', evidence: 'document ZHANG YI · account Justice Zhang' },
        { check: 'Date of birth', code: 'PASS', evidence: '1990-01-01 on both' },
        { check: 'No tampering', code: 'PASS', evidence: 'nothing seen' },
      ],
    }],
    conversationImages: [{ at: '11:40', image: card, submission: 1 }],
    audit: [
      { at: '11:38', actor: 'assistant', role: 'assistant', action: 'open_case', detail: 'case #1042 for account 7' },
      { at: '11:38', actor: 'assistant', role: 'assistant', action: 'request_document', detail: 'state → awaiting_document · customer notified' },
      { at: '11:40', actor: 'assistant', role: 'assistant', action: 'read_document', detail: 'submission 1 from conversation image · 6 fields' },
      { at: '11:40', actor: 'assistant', role: 'assistant', action: 'run_checks', detail: 'NAME_MISMATCH · state → awaiting_fix' },
      { at: '11:41', actor: 'assistant', role: 'assistant', action: 'request_fix', detail: '1 reason · customer notified' },
    ],
  },
  {
    id: 1039, account: { id: 4, name: 'Priya Nair', dob: '1987-04-12', status: 'unverified' },
    state: 'ready_for_review', nameChangedDuringCase: false, latest: 'all pass', updated: '11:20',
    submissions: [], conversationImages: [], audit: [],
  },
  {
    id: 1041, account: { id: 6, name: 'Marco Rossi', dob: '1979-11-03', status: 'unverified' },
    state: 'awaiting_fix', nameChangedDuringCase: false, latest: 'EXPIRED', updated: '11:31',
    submissions: [], conversationImages: [], audit: [],
  },
  {
    id: 1040, account: { id: 5, name: 'Lena Fischer', dob: '1995-08-21', status: 'unverified' },
    state: 'awaiting_document', nameChangedDuringCase: false, latest: '', updated: '10:58',
    submissions: [], conversationImages: [], audit: [],
  },
  {
    id: 1036, account: { id: 2, name: 'Tom Becker', dob: '1983-02-14', status: 'verified' },
    state: 'approved', nameChangedDuringCase: false, latest: 'all pass', updated: '09:12',
    submissions: [], conversationImages: [], audit: [],
  },
];
