import test from "node:test";
import assert from "node:assert/strict";
import { insertPublishIngress } from "../cloudflare-publish-ingress.js";

test("publish ingress preserves existing rules and precedes a matching wildcard and fallback", () => {
  const rules = [
    { hostname: "app.example.com", service: "http://app" },
    { hostname: "*.example.com", service: "http://other" },
    { service: "http_status:404" },
  ];
  assert.equal(insertPublishIngress(rules, "site.example.com", "http://127.0.0.1:80"), true);
  assert.deepEqual(rules.map((r) => r.hostname), ["app.example.com", "site.example.com", "*.example.com", undefined]);
  assert.equal(insertPublishIngress(rules, "site.example.com", "http://127.0.0.1:80"), false);
  assert.throws(() => insertPublishIngress(rules, "site.example.com", "http://other"));
});

test("publish ingress is inserted before the catch-all", () => {
  const rules = [{ hostname: "app.example.com", service: "http://app" }, { service: "http_status:404" }];
  insertPublishIngress(rules, "site.example.com", "http://127.0.0.1:80");
  assert.equal(rules[1]?.hostname, "site.example.com");
  assert.equal(rules[2]?.service, "http_status:404");
});
