import { sql } from "../db/index.js";
import { resolveRuntimeProject } from "./resolve-runtime-project.js";
export async function syncImportedRuntime(projectId: string, projectPath: string) {
  const detected = resolveRuntimeProject(projectPath).detected;
  if (!detected) return null;
  await sql`UPDATE projects SET framework_id = ${detected.frameworkId} WHERE id = ${projectId}`;
  return detected;
}
