import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ITEM_STATUSES, assertItemStatus } from "./item-statuses.js";

const adminSource = readFileSync(new URL("./admin.js", import.meta.url), "utf8");

for (const status of ITEM_STATUSES) {
  assert.doesNotThrow(() => assertItemStatus(status), status);
}

assert.throws(
  () => assertItemStatus("claimed"),
  /Invalid item status/
);

assert.match(adminSource, /ITEM_STATUSES\.forEach/);
assert.doesNotMatch(adminSource, /"claimed"/);
assert.match(adminSource, /assertItemStatus\(newStatus\)/);
