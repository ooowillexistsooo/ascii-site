const signatureToleranceSeconds = 300;

function jsonResponse(body, status = 200) {
    return Response.json(body, { status });
}

function responseText(body, status = 200) {
    return new Response(body, { status });
}

function signaturesMatch(expected, actual) {
    if (expected.length !== actual.length) {
        return false;
    }

    let difference = 0;
    for (let index = 0; index < expected.length; index += 1) {
        difference |= expected.charCodeAt(index) ^ actual.charCodeAt(index);
    }
    return difference === 0;
}

async function isAuthenticSlackRequest(request, rawBody, signingSecret) {
    const timestamp = request.headers.get("x-slack-request-timestamp") || "";
    const signature = request.headers.get("x-slack-signature") || "";
    const timestampSeconds = Number(timestamp);

    if (!Number.isInteger(timestampSeconds) ||
        Math.abs(Date.now() / 1000 - timestampSeconds) > signatureToleranceSeconds) {
        return false;
    }

    const key = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(signingSecret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"]
    );
    const signed = await crypto.subtle.sign(
        "HMAC",
        key,
        new TextEncoder().encode(`v0:${timestamp}:${rawBody}`)
    );
    const digest = Array.from(new Uint8Array(signed), byte => byte.toString(16).padStart(2, "0")).join("");
    return signaturesMatch(`v0=${digest}`, signature);
}

async function parseSlackPayload(request, env) {
    if (!env.SLACK_SIGNING_SECRET) {
        console.error("Slack signing secret is not configured.");
        return { response: jsonResponse({ error: "Slack integration is not configured." }, 500) };
    }

    const rawBody = await request.text();
    if (!await isAuthenticSlackRequest(request, rawBody, env.SLACK_SIGNING_SECRET)) {
        return { response: jsonResponse({ error: "Invalid Slack signature." }, 401) };
    }

    try {
        if (request.headers.get("content-type")?.includes("application/json")) {
            return { payload: JSON.parse(rawBody) };
        }

        const formData = new URLSearchParams(rawBody);
        const payload = formData.get("payload");
        if (!payload) {
            return { response: jsonResponse({ error: "Missing Slack payload." }, 400) };
        }
        return { payload: JSON.parse(payload) };
    } catch (err) {
        console.error("Invalid Slack request payload:", err);
        return { response: jsonResponse({ error: "Invalid Slack payload." }, 400) };
    }
}

async function slackApi(method, token, body) {
    const response = await fetch(`https://slack.com/api/${method}`, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json; charset=utf-8"
        },
        body: JSON.stringify(body)
    });
    const result = await response.json();

    if (!response.ok || !result.ok) {
        console.error(`Slack ${method} failed:`, result);
        return false;
    }
    return true;
}

function helperReply(message) {
    const text = message.toLowerCase();

    if (/\b(when|opening|opens|launch|sponsor|sponsorship)\b/.test(text)) {
        return "ascii is waiting for a Hack Club sponsor; the YSWS is planned to happen soon after one is found. RSVP at <https://ascii.willexists.space/|the site> for updates.";
    }

    if (/\b(rule|rules|image|images|picture|pictures|photo|photos|ascii art)\b/.test(text)) {
        return "The project must use ASCII art made from text characters instead of images. See <https://ascii.willexists.space/docs.html|the docs>.";
    }

    if (/\b(rsvp|sign up|signup|updates)\b/.test(text)) {
        return "You can RSVP with your email at <https://ascii.willexists.space/|ascii.willexists.space>.";
    }

    if (/\b(what|ascii|ysws|project|how)\b/.test(text)) {
        return "ascii is a Hack Club YSWS: make and ship a website using ASCII art instead of images to get cool stuff. Read <https://ascii.willexists.space/docs.html|the docs>.";
    }

    return "I'm the ascii helper. Ask me about the project, when it opens, the ASCII-art rules, or RSVPs. More info: <https://ascii.willexists.space/docs.html|docs>.";
}

async function handleMessageEvent(event, env) {
    if (!env.SLACK_HELPER_CHANNEL_ID) {
        console.error("Slack helper channel ID is not configured.");
        return jsonResponse({ error: "Slack helper channel is not configured." }, 500);
    }

    if (event.channel !== env.SLACK_HELPER_CHANNEL_ID ||
        event.subtype ||
        event.bot_id ||
        !event.user ||
        typeof event.text !== "string" ||
        !event.text.trim()) {
        return responseText("");
    }

    if (!env.SLACK_BOT_TOKEN) {
        console.error("Slack bot token is not configured.");
        return jsonResponse({ error: "Slack helper is not configured." }, 500);
    }

    const ok = await slackApi("chat.postMessage", env.SLACK_BOT_TOKEN, {
        channel: event.channel,
        thread_ts: event.thread_ts || event.ts,
        text: helperReply(event.text),
        mrkdwn: true,
        reply_broadcast: false
    });
    return responseText("", ok ? 200 : 502);
}

export async function handleSlackRequest(request, env) {
    if (request.method !== "POST") {
        return jsonResponse({ error: "Method not allowed." }, 405);
    }

    const parsed = await parseSlackPayload(request, env);
    if (parsed.response) {
        return parsed.response;
    }

    if (new URL(request.url).pathname !== "/api/slack/events") {
        return jsonResponse({ error: "Not found." }, 404);
    }

    if (parsed.payload.type === "url_verification") {
        return jsonResponse({ challenge: parsed.payload.challenge });
    }
    if (parsed.payload.event?.type === "message") {
        return handleMessageEvent(parsed.payload.event, env);
    }

    return responseText("");
}
