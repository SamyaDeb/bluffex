// Version and TEE attestation of devnet-tee. Exit code 1 if either is wrong.
import { errMsg, observer, PER_CORE_VERSION, TEE_URL, verifyTee } from "./lib.ts";
const version = await (await observer(null)).call("getVersion");
const attestation = await verifyTee(TEE_URL).then((r) => r.status, (e) => "error: " + errMsg(e));
console.log(JSON.stringify({ core: version.core, attestation }));
process.exit(version.core === PER_CORE_VERSION && !attestation.startsWith("error") ? 0 : 1);
