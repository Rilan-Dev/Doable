import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { deploymentQueries } from "../../../../../packages/db/src/queries/deployments.js";

const url = process.env.ORBIN_AGENT_TEST_DATABASE_URL;
test("only one deployment can reserve a project across concurrent callers", { skip: !url }, async () => {
  const admin = postgres(url!, { max: 1 });
  const [db] = await admin`SELECT current_database() AS name`;
  assert.match(db?.name ?? "", /^orbin_agent_test_[a-z0-9_]+$/);
  const schema = "qa_deploy_" + randomUUID().replaceAll("-", "");
  await admin.unsafe(`CREATE SCHEMA ${schema}`);
  const q = postgres(url!, { max: 4, connection: { search_path: schema } });
  try {
    await q`CREATE TABLE deployments (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL,
      environment text NOT NULL, adapter text NOT NULL, deployed_by uuid NOT NULL,
      status text NOT NULL DEFAULT 'queued', created_at timestamptz NOT NULL DEFAULT now()
    )`;
    const repo = deploymentQueries(q);
    const input = { projectId: randomUUID(), deployedBy: randomUUID(), environment: "production", adapter: "doable-cloud" };
    const results = await Promise.all(Array.from({ length: 8 }, () => repo.createExclusive(input)));
    assert.equal(results.filter(Boolean).length, 1);
    await q`UPDATE deployments SET status = 'live' WHERE project_id = ${input.projectId}`;
    assert.ok(await repo.createExclusive(input));
  } finally {
    await q.end();
    await admin.unsafe(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
});
