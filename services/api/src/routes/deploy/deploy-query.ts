import { Hono } from "hono";
import type { AuthEnv } from "../../middleware/auth.js";
import { authMiddleware } from "../../middleware/auth.js";
import { sql } from "../../db/index.js";
import { deploymentQueries } from "@orbin/db/queries/deployments";
import { projectQueries } from "@orbin/db/queries/projects";
import { requireDeployAccess } from "./deploy-access.js";
import path from "node:path";
import { computeSitePublishLocation, getPublishedSiteDir, SITES_DIR } from "../../deploy/adapters/orbin-cloud.js";
import { archiveStaticRelease, restoreStaticRelease } from "../../deploy/release-snapshot.js";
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
  if (targetDeployment.adapter !== "doable-cloud" || !project.subdomain ||
      (environment !== "preview" && environment !== "production")) {
    return c.json({ error: "This release has no supported rollback artifact" }, 409);
  }
  const rollback = await deployments.createExclusive({
    projectId, environment, adapter: targetDeployment.adapter, deployedBy: userId,
  });
  if (!rollback) return c.json({ error: "A deployment is already in progress" }, 409);

  const currentLive = await deployments.getLatestLive(projectId, environment);
  const liveDir = path.join(getPublishedSiteDir(project.subdomain, environment), "live");
  await deployments.updateStatus(rollback.id, "deploying");
  try {
    await restoreStaticRelease(SITES_DIR, liveDir, { projectId, deploymentId, environment });
  } catch (error) {
    await deployments.updateStatus(rollback.id, "failed", {
      errorMessage: error instanceof Error ? error.message : "Release restoration failed",
    });
    return c.json({ error: "Release artifact is unavailable or failed validation", deploymentId: rollback.id }, 409);
  }
  const url = computeSitePublishLocation(project.subdomain, environment).url;
  await deployments.updateStatus(rollback.id, "live", { url });
  if (currentLive) {
    await deployments.rollback(currentLive.id, userId);
  }
  try {
    await archiveStaticRelease(SITES_DIR, liveDir, { projectId, deploymentId: rollback.id, environment });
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
