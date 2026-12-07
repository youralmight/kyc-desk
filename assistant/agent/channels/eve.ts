import { eveChannel } from "eve/channels/eve";
import { httpBasic, localDev } from "eve/channels/auth";

// eve's own session API is not used by the desk; keep it closed except under `eve dev`.
export default eveChannel({
  auth: [httpBasic({ username: "assistant", password: process.env.ASSISTANT_TOKEN ?? "" }, { realm: "kyc-assistant" }), localDev()],
});
