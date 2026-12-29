/**
 * POST /projects/:id/chat/suggestions — AI-powered suggestions.
 */
import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import { sql } from "../../db/index.js";
import { resolveAiEngine } from "../../ai/engine-resolver.js";
import { type ByokProviderConfig } from "../../ai/providers/copilot.js";
import { getCopilotManager } from "../../ai/providers/copilot-manager.js";
import type { AuthEnv } from "../../middleware/auth.js";




const suggestionsSchema = z.object({
  lastAssistantMessage: z.string().min(1).max(4000),
  userPrompt: z.string().min(1).max(4000),
});

export function registerSuggestionsRoute(app: Hono<AuthEnv>) {
  app.post(
    "/projects/:id/chat/suggestions",
    zValidator("json", suggestionsSchema),
    async (c) => {
      const projectId = c.req.param("id");
      const { lastAssistantMessage, userPrompt } = c.req.valid("json");

      try {
        // Suggestions share the same platform model and provider as chat.
        const resolved = await resolveAiEngine(projectId, c.get("userId")!, {});
        const runnableConfigs: Array<{ model: string; provider: ByokProviderConfig; githubToken?: string; label: string }> = [
          { model: resolved.model, provider: resolved.provider, label: "platform" },
        ];

        const suggestionSystemPrompt = `You generate short, contextual next-step suggestion chips for an AI app builder. Given the user's last prompt and the AI's response, return exactly 4 suggestions as a JSON array of strings. Each suggestion should be 2-6 words, actionable, and relevant to what was just built. Do NOT include generic suggestions. Focus on what the user would logically want to do next with THIS specific app. Return ONLY the JSON array, no other text. Do NOT wrap in markdown code fences.`;
        const suggestionUserMessage = `User asked: "${userPrompt.slice(0, 200)}"\n\nAI built: "${lastAssistantMessage.slice(0, 500)}"\n\nReturn 4 contextual next-step suggestions as a JSON array:`;

        console.log(`[Suggestions][${projectId.slice(0, 8)}] Starting — ${runnableConfigs.length} config(s): ${runnableConfigs.map(c => `${c.label}(${c.model})`).join(", ")}`);
        const suggestStartMs = Date.now();

        const manager = getCopilotManager();

        for (const config of runnableConfigs) {
          const configStartMs = Date.now();
          try {
            const suggestions = await manager.withAutoRetry("suggestions", config.githubToken, async (engine) => {
              const sessionId = await engine.createSession({
                projectId: "suggestions",
                userId: "system",
                model: config.model,
                ...(config.provider ? { provider: config.provider } : {}),
                systemPrompt: suggestionSystemPrompt,
              });
              const result = await engine.sendAndWait(sessionId, suggestionUserMessage, 15_000);
              engine.disconnectSession(sessionId).catch(() => {});
              const resultData = result?.data as Record<string, unknown> | undefined;
              const content = typeof resultData?.content === "string" ? resultData.content : "";
              console.log(`[Suggestions][${projectId.slice(0, 8)}] Raw response (${config.label}, ${Date.now() - configStartMs}ms): "${content.slice(0, 300)}"`);
              // Strip <think>...</think> and other reasoning tags before JSON extraction
              const stripped = content.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/<rationale>[\s\S]*?<\/rationale>/gi, "").trim();
              const jsonMatch = stripped.match(/\[[\s\S]*?\]/);
              if (!jsonMatch) {
                console.warn(`[Suggestions][${projectId.slice(0, 8)}] No JSON array found in response (${config.label})`);
                return null;
              }
              const parsed = JSON.parse(jsonMatch[0]) as string[];
              return parsed.filter((s): s is string => typeof s === "string").slice(0, 5);
            });

            if (suggestions && suggestions.length > 0) {
              console.log(`[Suggestions][${projectId.slice(0, 8)}] Success (${config.label}, ${Date.now() - suggestStartMs}ms): ${JSON.stringify(suggestions)}`);
              const userId = c.get("userId")!;
              try {
                const [dbSession] = await sql`SELECT id FROM ai_sessions WHERE project_id = ${projectId} AND user_id = ${userId} ORDER BY created_at DESC LIMIT 1`;
                if (dbSession) {
                  await sql`UPDATE ai_messages SET suggestions = ${sql.json(suggestions)} WHERE id = (SELECT id FROM ai_messages WHERE session_id = ${dbSession.id} AND role = 'assistant' ORDER BY created_at DESC LIMIT 1)`;
                }
              } catch (e) {
                console.warn("[Chat] Failed to save suggestions:", e);
              }
              return c.json({ data: suggestions });
            }
            console.warn(`[Suggestions] Config '${config.label}' returned empty — trying next`);
          } catch (err) {
            console.warn(`[Suggestions] Config '${config.label}' (model=${config.model}) failed:`, err instanceof Error ? err.message : err);
          }
        }

        console.warn("[Suggestions] All configs exhausted, returning empty");
        return c.json({ data: [] });
      } catch (err) {
        console.warn("[Suggestions] Failed:", err);
        return c.json({ data: [] });
      }
    },
  );
}
