import { Hono } from "hono";
import type { AuthEnv } from "../../middleware/auth.js";
import { authMiddleware } from "../../middleware/auth.js";
import { sql } from "../../db/index.js";
import { deploymentQueries } from "@orbin/db/queries/deployments";
import { projectQueries } from "@orbin/db/queries/projects";
import { requireDeployAccess } from "./deploy-access.js";
import path from "node:path";
import { getPublishedSiteDir, SITES_DIR } from "../../deploy/adapters/orbin-cloud.js";
import { archiveProcessRelease, archiveStaticRelease, getArchivedReleaseKind, restoreStaticRelease } from "../../deploy/release-snapshot.js";
import { restoreProcessRelease } from "../../deploy/process-release.js";
import { computePublishLocation } from "../../deploy/topology.js";
import { getProjectPath } from "../../ai/project-files.js";
import { isProjectIdValid } from "../projects/helpers.js";

const deployments = deploymentQueries(sql);
const projects = projectQueries(sql);

export const deployQueryRoutes = new Hono<AuthEnv>({ strict: false });

deployQueryRoutes.use("/*", authMiddleware);
deployQueryRoutes.use("/:projectId", requireDeployAccess);
deployQueryRoutes.use("/:projectId/*", requireDeployAccess);

// ─── GET /deploy/:projectId/status ──────────────────────────
deployQueryRoutes.get("/:projectId/status", async (c) => {
  const projectId = c.req.param("projectId");
  const environment = c.req.query("environment") ?? "production";

  const project = await projects.findById(projectId);
  if (!project) {
    return c.json({ error: "Project not found" }, 404);
  }

  const deployment = await deployments.getLatestLive(projectId, environment);

  return c.json({
    data: deployment ?? null,
    publishedUrl: project.published_url,
    subdomain: project.subdomain,
  });
});

// ─── GET /deploy/:projectId/history ─────────────────────────
deployQueryRoutes.get("/:projectId/history", async (c) => {
  const projectId = c.req.param("projectId");

  const project = await projects.findById(projectId);
  if (!project) {
    return c.json({ error: "Project not found" }, 404);
  }

  const page = Math.max(1, parseInt(c.req.query("page") ?? "1", 10) || 1);
  const pageSize = Math.min(Math.max(parseInt(c.req.query("pageSize") ?? "20", 10) || 20, 1), 100);
  const environment = c.req.query("environment");

  const { rows, total } = await deployments.listByProject(projectId, {
    limit: pageSize,
    offset: (page - 1) * pageSize,
    environment,
  });

  return c.json({
    data: rows,
    pagination: {
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    },
  });
});

// ─── GET /deploy/:projectId/deployments (alias for history) ──
deployQueryRoutes.get("/:projectId/deployments", async (c) => {
  const projectId = c.req.param("projectId");

  const project = await projects.findById(projectId);
  if (!project) {
    return c.json({ error: "Project not found" }, 404);
  }

  const page = Math.max(1, parseInt(c.req.query("page") ?? "1", 10) || 1);
  const pageSize = Math.min(Math.max(parseInt(c.req.query("pageSize") ?? "20", 10) || 20, 1), 100);
  const environment = c.req.query("environment");

  const { rows, total } = await deployments.listByProject(projectId, {
    limit: pageSize,
    offset: (page - 1) * pageSize,
    environment,
  });

  return c.json({
    data: rows,
    pagination: {
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    },
  });
});

// ─── GET /deploy/:projectId/deployments/:deploymentId ────────
deployQueryRoutes.get("/:projectId/deployments/:deploymentId", async (c) => {
  const deploymentId = c.req.param("deploymentId");
  if (!isProjectIdValid(deploymentId)) return c.json({ error: "Deployment not found" }, 404);

  const deployment = await deployments.findById(deploymentId);
  if (!deployment || deployment.project_id !== c.req.param("projectId")) {
    return c.json({ error: "Deployment not found" }, 404);
  }

  return c.json({ data: deployment });
});

// ─── POST /deploy/:projectId/rollback/:deploymentId ──────────
deployQueryRoutes.post("/:projectId/rollback/:deploymentId", async (c) => {
  const projectId = c.req.param("projectId");
  const deploymentId = c.req.param("deploymentId");
  const userId = c.get("userId");
  if (!isProjectIdValid(deploymentId)) return c.json({ error: "Deployment not found" }, 404);

  const project = await projects.findById(projectId);
  if (!project) {
    return c.json({ error: "Project not found" }, 404);
  }

  // Find the target deployment to rollback to
  const targetDeployment = await deployments.findById(deploymentId);
  if (!targetDeployment) {
    return c.json({ error: "Deployment not found" }, 404);
  }

  if (targetDeployment.project_id !== projectId) {
    return c.json({ error: "Deployment does not belong to this project" }, 400);
  }

  if (targetDeployment.status !== "live" && targetDeployment.status !== "rolled_back") {
    return c.json(
      { error: "Can only rollback to a previously successful deployment" },
      400
    );
  }

  const environment = targetDeployment.environment;
  if (!["doable-cloud", "doable-path"].includes(targetDeployment.adapter) || !project.subdomain ||
      (environment !== "preview" && environment !== "production")) {
    return c.json({ error: "This release has no supported rollback artifact" }, 409);
  }
  const identity = { projectId, deploymentId, environment: environment as "preview" | "production" };
  let kind: "static" | "process";
  try { kind = await getArchivedReleaseKind(SITES_DIR, identity); }
  catch { return c.json({ error: "Release artifact is unavailable or failed validation" }, 409); }

  const rollback = await deployments.createExclusive({
    projectId, environment, adapter: targetDeployment.adapter, deployedBy: userId,
  });
  if (!rollback) return c.json({ error: "A deployment is already in progress" }, 409);

  const currentLive = await deployments.getLatestLive(projectId, environment);
  const projectDir = getProjectPath(projectId);
  const location = computePublishLocation(project.subdomain, environment, targetDeployment.adapter === "doable-path" ? "path" : "subdomain");
  const liveDir = targetDeployment.adapter === "doable-path"
    ? path.join(SITES_DIR, location.dirKey)
    : path.join(getPublishedSiteDir(project.subdomain, environment), "live");
  await deployments.updateStatus(rollback.id, "deploying");
  try {
    if (currentLive && currentLive.adapter !== targetDeployment.adapter) throw new Error("Cannot roll back across hosting topologies");
    if (kind === "process") {
      if (targetDeployment.adapter !== "doable-cloud") throw new Error("Process releases require subdomain hosting");
      const otherEnvironment = environment === "production" ? "preview" : "production";
      if (await deployments.getLatestLive(projectId, otherEnvironment)) throw new Error("Process runtime is shared by both environments");
      const [runtime] = await sql<{ runtime_kind: string; listen_kind: string; listen_addr: string | null; systemd_unit: string | null }[]>`
        SELECT runtime_kind, listen_kind, listen_addr, systemd_unit FROM project_runtime WHERE project_id = ${projectId}
      `;
      const address = /^127\.0\.0\.1:(\d+)$/.exec(runtime?.listen_addr ?? "");
      const unit = /^orbin-proc:([^:]+):\d+$/.exec(runtime?.systemd_unit ?? "");
      if (runtime?.runtime_kind !== "process" || runtime.listen_kind !== "tcp-port" || !address || !unit) {
        throw new Error("This release requires a managed Node process runtime");
      }
      const pid = await restoreProcessRelease(SITES_DIR, {
        projectDir, host: "127.0.0.1", port: Number(address[1]),
        env: { ORBIN_PROJECT_ID: projectId, ORBIN_PROJECT_SLUG: project.subdomain },
      }, identity);
      await sql`UPDATE project_runtime SET systemd_unit = ${`orbin-proc:${unit[1]}:${pid}`},
        state = 'running', last_started_at = now(), updated_at = now() WHERE project_id = ${projectId}`;
    } else {
      await restoreStaticRelease(SITES_DIR, liveDir, identity);
    }
  } catch (error) {
    await deployments.updateStatus(rollback.id, "failed", {
      errorMessage: error instanceof Error ? error.message : "Release restoration failed",
    });
    return c.json({ error: "Release artifact is unavailable or failed validation", deploymentId: rollback.id }, 409);
  }
  const url = location.url;
  await deployments.updateStatus(rollback.id, "live", { url });
  if (currentLive) {
    await deployments.rollback(currentLive.id, userId);
  }
  try {
    const restoredIdentity = { ...identity, deploymentId: rollback.id };
    if (kind === "process") await archiveProcessRelease(SITES_DIR, path.join(projectDir, "dist-server"), restoredIdentity);
    else await archiveStaticRelease(SITES_DIR, liveDir, restoredIdentity);
  } catch (error) {
    console.warn("[rollback] Could not archive restored release", rollback.id, error);
  }

  return c.json({
    data: {
      deploymentId: rollback.id,
      url,
      status: "live",
      rolledBackFrom: currentLive?.id,
      rolledBackTo: deploymentId,
    },
  });
});
