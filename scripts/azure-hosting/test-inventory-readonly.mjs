// Guard: the inventory script may only contain read verbs and must never request secret values.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("./inventory-readonly.sh", import.meta.url), "utf8");
const az = src.split("\n").filter(l => !l.trim().startsWith("#")).flatMap(l => l.match(/\baz\s[^)\n]*/g) ?? []);
assert.ok(az.length >= 10);
const READ = /\baz\s+[\w-]+(?:\s+[\w-]+)*?\s+(show|list)\b/;
const MUTATING = /\b(create|update|delete|set|add|assign|deploy|restart|start|stop|purge|recover|restore|apply|import|upload|download|remove|revoke|rotate|backup|swap|login|logout|cancel)\b/;
for (const l of az) {
  const cmd = l.replace(/--query\s+"[^"]*"/g, "").replace(/\$\([^)]*\)/g, "").replace(/2>\/dev\/null/g, "");
  assert.match(cmd, READ, "not a show/list command: " + l.trim());
  assert.ok(!MUTATING.test(cmd.replace(/\b(show|list)\b/g, "")), "mutating verb: " + l.trim());
}
assert.ok(!/secret\s+show|--query[^\n]*\bvalue\b|get-access-token|keys\s+list|credential/i.test(src), "must not request secret values or tokens");
assert.ok(!/curl|wget|rm\s|>>?\s*\/etc|git\s/.test(src));
console.log(`Inventory script guard: ${az.length} az commands, all read-only; no secret values requested`);
