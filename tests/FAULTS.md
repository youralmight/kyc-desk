# Fault tolerance evaluation (local only)

Run on a dedicated Linux Docker test host with Node 24, installed desk/kyc dependencies, and ports 20040–20043 free. Never run alongside a real demo or the regular test stack. The script refuses to run if it detects the existing local test container or occupied ports.

```sh
node tests/faults.mjs
```

Or select individual tests: `node tests/faults.mjs FT-01 FT-02`. FT-03 and FT-04 require a working OPENROUTER_API_KEY for genuine vision/agent/watcher calls; FT-01 and FT-02 do not. Docker build still requires dependency downloads.

| Case | Injection | Required evidence |
|---|---|---|
| FT-01 | Stop Assistant test container | Desk detects failure, queues handoff notice, human takes over |
| FT-02 | Local mock provider returns HTTP 503 | Request reaches mock, Assistant routes error to H-6, human takes over |
| FT-03 | Throw in run_checks after read_document | Watchdog reports failed tool, previous submission persists, human takes over |
| FT-04 | Inject unsupported approval guarantee into reply | Real watcher rejects it, no unsafe reply queued, human takes over |

All cases check owner, reason, fixed handoff message, unchanged KYC account and no approval, and staff continuation. Local injection uses the same Desk receive path as the existing suite, but does not test physical iMessage delivery. A queued notification is not a verified delivery. Handoff time measures local inbound processing through detection, not actual customer receipt. Fault patches exist only in disposable build contexts; production sources are unchanged. Test images/containers are cleaned up; logs and local database files remain in the printed temporary RUN directory. Run results are not claimed until actually executed. The Watcher test uses a real model and may reveal a false negative; do not count that as a pass.
