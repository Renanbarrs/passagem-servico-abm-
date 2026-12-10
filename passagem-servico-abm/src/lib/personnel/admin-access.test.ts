import assert from "node:assert/strict";
import test from "node:test";
import { isLocalDevelopmentAdminEnabled } from "@/lib/personnel/admin-access";

test("permite administração apenas no desenvolvimento explicitamente local", () => {
  assert.equal(
    isLocalDevelopmentAdminEnabled(
      "development",
      "true",
      "127.0.0.1:3000",
    ),
    true,
  );
  assert.equal(
    isLocalDevelopmentAdminEnabled("development", "true", "localhost:3000"),
    true,
  );
});

test("bloqueia produção, flag desligada e hosts remotos", () => {
  assert.equal(
    isLocalDevelopmentAdminEnabled("production", "true", "localhost:3000"),
    false,
  );
  assert.equal(
    isLocalDevelopmentAdminEnabled("development", "false", "localhost:3000"),
    false,
  );
  assert.equal(
    isLocalDevelopmentAdminEnabled("development", "true", "192.168.1.10:3000"),
    false,
  );
  assert.equal(
    isLocalDevelopmentAdminEnabled("development", "true", null),
    false,
  );
});
