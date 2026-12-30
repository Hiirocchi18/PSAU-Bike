import { GoogleGenAI } from "@google/genai";

/**
 * Mints a Genie 4 (`models/genie-4`) Live Interaction + short-lived ephemeral
 * auth token (`auth_tokens/...`) on `v1beta` so GEMINI_API_KEY never ships to
 * the browser client.
 */
export async function createGenieSession(apiKey = process.env.GEMINI_API_KEY) {
  if (!apiKey) {
    const err = new Error(
      "GEMINI_API_KEY is not configured on the server. Set GEMINI_API_KEY in your environment (paid Gemini API tier required for models/genie-4)."
    );
    err.statusCode = 503;
    throw err;
  }

  const serverAi = new GoogleGenAI({
    apiKey,
    apiVersion: "v1beta",
  });

  const interaction = await serverAi.interactions.create(
    {
      model: "models/genie-4",
      api_version: "v1beta",
    },
    { timeout_ms: 30_000 }
  );

  try {
    const tokenResp = await serverAi.interactions.authTokens.create(
      interaction.id,
      { api_version: "v1beta" },
      { timeout_ms: 30_000 }
    );

    return {
      interactionId: interaction.id,
      authToken: tokenResp.auth_token,
      model: "models/genie-4",
      maxDurationSeconds: 120,
    };
  } catch (err) {
    await serverAi.interactions
      .cancel(interaction.id, { api_version: "v1beta" }, { timeout_ms: 15_000 })
      .catch(() => {});
    throw err;
  }
}

/**
 * Vite dev/preview middleware plugin exposing POST /api/genie-session and GET /api/genie-status.
 */
export function genieVitePlugin() {
  const attach = (middlewares) => {
    middlewares.use("/api/genie-status", (req, res) => {
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          configured: Boolean(process.env.GEMINI_API_KEY),
          model: "models/genie-4",
          apiVersion: "v1beta",
        })
      );
    });

    middlewares.use("/api/genie-session", async (req, res) => {
      if (req.method !== "POST") {
        res.statusCode = 405;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ error: "Method Not Allowed. Use POST." }));
        return;
      }
      try {
        const session = await createGenieSession(process.env.GEMINI_API_KEY);
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(session));
      } catch (err) {
        res.statusCode = err.statusCode || 500;
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            error: err.message || String(err),
            configured: Boolean(process.env.GEMINI_API_KEY),
          })
        );
      }
    });
  };

  return {
    name: "psau-bike-genie-4-api",
    configureServer(server) {
      attach(server.middlewares);
    },
    configurePreviewServer(server) {
      attach(server.middlewares);
    },
  };
}
