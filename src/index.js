const ALLOWED_ORIGIN =
  "https://futuremindnova-ai.swatihamdan70.workers.dev";

const MAX_BODY_SIZE = 64 * 1024;
const MAX_MESSAGE_LENGTH = 4000;
const MAX_HISTORY_MESSAGES = 12;
const MAX_HISTORY_CHARS = 20000;
const AI_TIMEOUT = 20000;

function json(data, status = 200, origin = ALLOWED_ORIGIN) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": origin,
      "Vary": "Origin",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname !== "/api/ask") {
      return env.ASSETS.fetch(request);
    }

    const origin = request.headers.get("Origin");

    if (origin && origin !== ALLOWED_ORIGIN) {
      return json({ error: "Origin not allowed." }, 403);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
          "Access-Control-Max-Age": "86400",
          "Vary": "Origin"
        }
      });
    }

    if (request.method !== "POST") {
      return json({ error: "Method not allowed." }, 405);
    }

    if (!request.headers.get("Content-Type")?.includes("application/json")) {
      return json({ error: "JSON requests only." }, 415);
    }

    const contentLength = Number(
      request.headers.get("Content-Length") || 0
    );

    if (contentLength > MAX_BODY_SIZE) {
      return json({ error: "Request is too large." }, 413);
    }

    try {
      const body = await request.arrayBuffer();

      if (body.byteLength > MAX_BODY_SIZE) {
        return json({ error: "Request is too large." }, 413);
      }

      const payload = JSON.parse(
        new TextDecoder().decode(body)
      );

      const { message } = payload;
      let history = payload.history ?? [];

      if (typeof message !== "string" || !message.trim()) {
        return json({ error: "Please enter a question." }, 400);
      }

      if (message.length > MAX_MESSAGE_LENGTH) {
        return json({
          error: "Your message is too long. Maximum 4000 characters."
        }, 413);
      }

      if (!Array.isArray(history)) {
        return json({ error: "Invalid conversation history." }, 400);
      }

      history = history.slice(-MAX_HISTORY_MESSAGES);

      let historyChars = 0;
      const contents = [];

      for (const item of history) {
        if (
          !item ||
          !["user", "assistant"].includes(item.role) ||
          typeof item.content !== "string" ||
          !item.content.trim()
        ) {
          return json({
            error: "Invalid conversation history."
          }, 400);
        }

        const content = item.content.trim();

        if (content.length > MAX_MESSAGE_LENGTH) {
          return json({
            error: "A previous message is too long."
          }, 413);
        }

        historyChars += content.length;

        if (historyChars > MAX_HISTORY_CHARS) {
          return json({
            error: "Conversation history is too large. Start a new chat."
          }, 413);
        }

        contents.push({
          role: item.role === "assistant" ? "model" : "user",
          parts: [{ text: content }]
        });
      }

      // Add the latest question after the previous conversation.
      contents.push({
        role: "user",
        parts: [{ text: message.trim() }]
      });

      if (!env.GEMINI_API_KEY) {
        return json({
          error: "AI service is not configured."
        }, 500);
      }

      const controller = new AbortController();

      const timeout = setTimeout(
        () => controller.abort(),
        AI_TIMEOUT
      );

      let aiResponse;

      try {
        aiResponse = await fetch(
          "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": env.GEMINI_API_KEY
            },
            body: JSON.stringify({
              contents,
              generationConfig: {
                temperature: 0.7
              }
            }),
            signal: controller.signal
          }
        );
      } finally {
        clearTimeout(timeout);
      }

      if (!aiResponse.ok) {
        return json({
          error: "The AI service could not answer. Please try again."
        }, 502);
      }

      const data = await aiResponse.json();

      const answer =
        data.candidates?.[0]?.content?.parts
          ?.map(part => part.text || "")
          .join("") || "No answer received.";

      return json({ answer });

    } catch (error) {
      if (error.name === "AbortError") {
        return json({
          error: "The AI request took too long. Please try again."
        }, 504);
      }

      return json({
        error: "Something went wrong. Please try again."
      }, 500);
    }
  }
};
