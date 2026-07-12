import { config } from "../../config.js";

const lastNoticeByKey = new Map();

function readNestedCause(error) {
	let current = error;
	while (current?.cause) current = current.cause;

	return current;
}

function readConfiguredHost() {
	try {
		return process.env.LLM_BASE_URL ? new URL(process.env.LLM_BASE_URL).hostname : "unknown host";
	}
	catch {
		return "invalid LLM_BASE_URL";
	}
}

function describeLanguageModelIssue(error) {
	const root = readNestedCause(error);
	const code = root?.code ?? error?.code;
	const host = root?.hostname ?? readConfiguredHost();
	const message = error?.message ?? "unknown error";

	if (code === "ENOTFOUND") {
		return {
			key: `dns:${host}`,
			text: `LLM unavailable: cannot resolve ${host}. Check LLM_BASE_URL or network/DNS access.`,
		};
	}

	if (message.toLowerCase().includes("connection error") || root?.message?.toLowerCase?.().includes("fetch failed")) {
		return {
			key: `connection:${host}`,
			text: `LLM unavailable: connection to ${host} failed.`,
		};
	}

	return {
		key: `error:${message}`,
		text: `LLM request failed: ${message}`,
	};
}

export function reportLanguageModelIssue(context, error, now = Date.now()) {
	const issue = describeLanguageModelIssue(error);
	const noticeKey = `${context}:${issue.key}`;
	const lastNoticeAt = lastNoticeByKey.get(noticeKey) ?? 0;
	const interval = config.languageModel.unavailableNoticeIntervalMilliseconds;

	if (now - lastNoticeAt < interval) return;

	lastNoticeByKey.set(noticeKey, now);
	console.warn(`${context}: ${issue.text}`);
}
