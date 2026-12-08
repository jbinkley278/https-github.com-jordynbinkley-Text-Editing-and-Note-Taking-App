import assert from "node:assert/strict";
import test from "node:test";
import { checkProductionConfig, databaseNameFromUri } from "../server/productionChecks.js";

const good = {
  nodeEnv: "production",
  mongodbUri: "mongodb+srv://user:pw@cluster.example.net/groupflow?retryWrites=true",
  emailAdapter: "resend",
  resendApiKey: "re_placeholder",
  emailFrom: "GroupFlow <no-reply@mail.example>",
  registrationCodePepper: "x".repeat(64),
  turnstileSiteKey: "0x4AAAAAAAplaceholder",
  turnstileSecretKey: "0x4AAAAAAAplaceholder-secret",
  turnstileAllowedHostnames: ["groupflow.example"],
  allowedOrigins: ["https://groupflow.example"],
  trustProxyHops: 2,
  proxySharedSecret: "placeholder",
};
const goodEnv = { MONGODB_URI: good.mongodbUri };

test("database name is read from local and Atlas-style addresses", () => {
  assert.equal(databaseNameFromUri("mongodb://127.0.0.1:27017/groupflow_test"), "groupflow_test");
  assert.equal(databaseNameFromUri("mongodb+srv://u:p@c.example.net/groupflow?retryWrites=true&w=majority"), "groupflow");
  assert.equal(databaseNameFromUri("mongodb+srv://u:p@c.example.net/"), "");
  assert.equal(databaseNameFromUri("mongodb+srv://u:p@c.example.net"), "");
});

test("a complete production configuration has no findings", () => {
  assert.deepEqual(checkProductionConfig(good, goodEnv), { fatal: [], warnings: [] });
});

test("nothing is checked outside production", () => {
  const dev = { ...good, nodeEnv: "development", emailAdapter: "memory" };
  assert.deepEqual(checkProductionConfig(dev, {}), { fatal: [], warnings: [] });
});

test("production refuses the test, usability-study, and local databases", () => {
  for (const name of ["groupflow_test", "groupflow_usability", "groupflow_integration_local", "GroupFlow_TEST"]) {
    const uri = `mongodb+srv://u:p@c.example.net/${name}`;
    const { fatal } = checkProductionConfig({ ...good, mongodbUri: uri }, { MONGODB_URI: uri });
    assert.equal(fatal.length, 1, name);
    assert.match(fatal[0], /reserved for tests, the usability study, or local runs/);
  }
  const staging = "mongodb+srv://u:p@c.example.net/groupflow_staging";
  assert.deepEqual(checkProductionConfig({ ...good, mongodbUri: staging }, { MONGODB_URI: staging }).fatal, []);
});

test("production refuses a missing or shared database setting", () => {
  assert.match(checkProductionConfig(good, {}).fatal[0], /MONGODB_URI is not set/);
  const noName = "mongodb+srv://u:p@c.example.net/";
  assert.match(checkProductionConfig({ ...good, mongodbUri: noName }, { MONGODB_URI: noName }).fatal[0], /does not name a database/);
  const shared = checkProductionConfig(good, { ...goodEnv, MONGODB_URI_TEST: good.mongodbUri });
  assert.ok(shared.fatal.some((m) => /are the same/.test(m)));
  assert.ok(shared.warnings.some((m) => /MONGODB_URI_TEST is set/.test(m)));
});

test("production refuses the in-memory email adapter", () => {
  const { fatal } = checkProductionConfig({ ...good, emailAdapter: "memory" }, goodEnv);
  assert.equal(fatal.length, 1);
  assert.match(fatal[0], /EMAIL_ADAPTER=memory/);
});

test("test CAPTCHA keys, exposed codes, and missing proxy settings are reported", () => {
  const { fatal, warnings } = checkProductionConfig({
    ...good,
    turnstileSiteKey: "1x00000000000000000000AA",
    turnstileSecretKey: "1x0000000000000000000000000000000AA",
    turnstileAllowedHostnames: ["localhost", "127.0.0.1"],
    allowedOrigins: [],
    proxySharedSecret: "",
  }, { ...goodEnv, EXPOSE_DEV_VERIFICATION_CODE: "1" });
  assert.deepEqual(fatal, []);
  const all = warnings.join("\n");
  assert.match(all, /test keys/);
  assert.match(all, /EXPOSE_DEV_VERIFICATION_CODE/);
  assert.match(all, /TURNSTILE_ALLOWED_HOSTNAMES/);
  assert.match(all, /ALLOWED_ORIGINS is empty/);
  assert.match(all, /PROXY_SHARED_SECRET is not/);

  const noHops = checkProductionConfig({ ...good, trustProxyHops: 0, proxySharedSecret: "" }, goodEnv);
  assert.ok(noHops.warnings.some((m) => /TRUST_PROXY_HOPS is 0/.test(m)));
});

test("findings never include secret values", () => {
  const secretUri = "mongodb+srv://admin:SuperSecretPw@c.example.net/groupflow_test";
  const { fatal, warnings } = checkProductionConfig(
    { ...good, mongodbUri: secretUri, emailAdapter: "memory" },
    { MONGODB_URI: secretUri, MONGODB_URI_TEST: secretUri },
  );
  assert.doesNotMatch([...fatal, ...warnings].join("\n"), /SuperSecretPw|admin:/);
});
