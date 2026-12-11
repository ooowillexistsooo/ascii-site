import { saveRsvp } from "./rsvp-service.js";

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

function rsvpUnfurl() {
    return {
        blocks: [
            {
                type: "section",
                text: {
                    type: "mrkdwn",
                    text: "Want to hear when ascii opens? RSVP below."
                }
            },
            {
                type: "actions",
                elements: [
                    {
                        type: "button",
                        action_id: "ascii_rsvp",
                        text: { type: "plain_text", text: "RSVP" },
                        value: "rsvp"
                    }
                ]
            }
        ]
    };
}

async function handleLinkShared(payload, request, env) {
    if (!env.SLACK_BOT_TOKEN) {
        console.error("Slack bot token is not configured.");
        return jsonResponse({ error: "Slack integration is not configured." }, 500);
    }

    const siteUrl = new URL(request.url);
    const links = (payload.event.links || []).filter(link => {
        try {
            const linkedUrl = new URL(link.url);
            return linkedUrl.protocol === "https:" && linkedUrl.host === siteUrl.host;
        } catch {
            return false;
        }
    });

    if (links.length === 0) {
        return responseText("");
    }

    const unfurls = Object.fromEntries(links.map(link => [link.url, rsvpUnfurl()]));
    const ok = await slackApi("chat.unfurl", env.SLACK_BOT_TOKEN, {
        channel: payload.event.channel,
        ts: payload.event.message_ts,
        unfurls
    });
    return responseText("", ok ? 200 : 502);
}

function rsvpModal() {
    return {
        type: "modal",
        callback_id: "ascii_rsvp_submission",
        title: { type: "plain_text", text: "RSVP" },
        submit: { type: "plain_text", text: "RSVP" },
        close: { type: "plain_text", text: "Cancel" },
        blocks: [
            {
                type: "input",
                block_id: "email_block",
                label: { type: "plain_text", text: "Email address" },
                element: {
                    type: "email_text_input",
                    action_id: "email",
                    placeholder: { type: "plain_text", text: "me@coolsite.com" }
                }
            }
        ]
    };
}

async function handleInteraction(payload, env) {
    if (payload.type === "block_actions" &&
        payload.actions?.some(action => action.action_id === "ascii_rsvp")) {
        if (!env.SLACK_BOT_TOKEN) {
            console.error("Slack bot token is not configured.");
            return jsonResponse({ error: "Slack integration is not configured." }, 500);
        }

        const ok = await slackApi("views.open", env.SLACK_BOT_TOKEN, {
            trigger_id: payload.trigger_id,
            view: rsvpModal()
        });
        return responseText("", ok ? 200 : 502);
    }

    if (payload.type === "view_submission" && payload.view?.callback_id === "ascii_rsvp_submission") {
        const email = payload.view.state?.values?.email_block?.email?.value;
        try {
            const result = await saveRsvp(email, env);
            if (result.status !== 200) {
                return jsonResponse({
                    response_action: "errors",
                    errors: { email_block: result.body.error }
                });
            }

            return jsonResponse({
                response_action: "update",
                view: {
                    type: "modal",
                    callback_id: "ascii_rsvp_success",
                    title: { type: "plain_text", text: "RSVP" },
                    close: { type: "plain_text", text: "Close" },
                    blocks: [
                        {
                            type: "section",
                            text: { type: "mrkdwn", text: result.body.message }
                        }
                    ]
                }
            });
        } catch (err) {
            console.error("Slack RSVP submission failed:", err);
            return jsonResponse({
                response_action: "errors",
                errors: { email_block: "Could not save your RSVP. Please try again." }
            });
        }
    }

    return responseText("");
}

export async function handleSlackRequest(request, env) {
    if (request.method !== "POST") {
        return jsonResponse({ error: "Method not allowed." }, 405);
    }

    const parsed = await parseSlackPayload(request, env);
    if (parsed.response) {
        return parsed.response;
    }

    if (new URL(request.url).pathname === "/api/slack/events") {
        if (parsed.payload.type === "url_verification") {
            return jsonResponse({ challenge: parsed.payload.challenge });
        }
        if (parsed.payload.event?.type === "link_shared") {
            return handleLinkShared(parsed.payload, request, env);
        }
        return responseText("");
    }

    if (new URL(request.url).pathname === "/api/slack/interactions") {
        return handleInteraction(parsed.payload, env);
    }

    return jsonResponse({ error: "Not found." }, 404);
}
