# KYC desk: agent-in-the-loop identity verification

Hackathon build (Agent Building Competition, Vancouver, 2026-12-05, Eve track). A customer verifies
their identity over iMessage; the work happens in two staff apps, and an AI assistant works in
both as one more operator.

- **kyc** (`/kyc/`): the business system: accounts, cases, documents, checks as code, approval, audit.
- **desk** (`/`): a generic conversation desk: iMessage (Keiki) and email (JMAP), ownership,
  hand-off queue, and the Policy page the assistant works by.
- **assistant**: an [eve](https://eve.dev) app; it calls kyc and desk with its own account.

Read in this order: [PRINCIPLES.md](PRINCIPLES.md), [KNOWLEDGE.md](KNOWLEDGE.md) (the business),
[POLICY.md](POLICY.md) and [HANDOFF.md](HANDOFF.md) (what the assistant may say, when it hands
off), [DESIGN.md](DESIGN.md) (the system), [TALK.md](TALK.md) (the 4-minute demo).

## Run

```sh
cp .env.example .env    # fill in passwords, tokens, Keiki, mail and OpenRouter keys
docker compose up -d --build
```

desk listens on `127.0.0.1:20040`, kyc on `127.0.0.1:20041`; a reverse proxy sends `/kyc/` to
kyc and everything else to desk. State is `volumes/` only. Reset the demo:
`docker compose down`, delete `volumes/`, `docker compose up -d`.

The DEMO identity cards in `demo-cards/` are sample documents made for this demo.
