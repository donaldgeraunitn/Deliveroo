import { config } from "../../config.js";
import { reportLanguageModelIssue } from "./LlmDiagnostics.js";
import { renderTemplate } from "./Prompts.js";

function clip(text) {
	const trimmed = text?.trim() ?? "";
	return trimmed.length <= config.languageModel.reflection.reflectionMaxCharacters
		? trimmed
		: `${trimmed.slice(0, Math.max(0, config.languageModel.reflection.reflectionMaxCharacters - 3))}...`;
}

function clipPrompt(text) {
	return text.length <= config.languageModel.reflection.reflectionPromptMaxCharacters
		? text
		: `${text.slice(0, Math.max(0, config.languageModel.reflection.reflectionPromptMaxCharacters - 3))}...`;
}

function formatAge(timestamp) {
	const ageSeconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
	return `${ageSeconds}s ago`;
}

export class Reflection {
	#client;
	#model;
	#lessons = [];

	constructor({ client, model }) {
		this.#client = client;
		this.#model = model;
	}

	format() {
		if (this.#lessons.length === 0) return "";
		return clipPrompt(this.#lessons
			.map(entry => `${entry.lesson} (${formatAge(entry.timestamp)})`)
			.join("\n"));
	}

	async reflectToolFailure({ toolName, args, result, episodicMemorySummary }) {
		const content = [
			`Failed tool: ${toolName}`,
			`Arguments: ${JSON.stringify(args)}`,
			`Tool result: ${result}`,
			episodicMemorySummary ? `Episodic memory: ${episodicMemorySummary}` : "",
		].filter(Boolean).join("\n");

		return this.#reflectAndRemember(renderTemplate("prompts/reflection/tool_failure"), content);
	}

	async reflectTaskFailure({ failure, episodicMemorySummary }) {
		const content = [
			`Failed task: ${failure.optionType ?? "unknown"}`,
			`Target: (${failure.target.x},${failure.target.y})`,
			`Step kind: ${failure.stepKind ?? "unknown"}`,
			`Reason: ${failure.reason ?? "unknown"}`,
			`Source: ${failure.source ?? "unknown"}`,
			episodicMemorySummary ? `Episodic memory: ${episodicMemorySummary}` : "",
		].filter(Boolean).join("\n");

		return this.#reflectAndRemember(renderTemplate("prompts/reflection/task_failure"), content);
	}

	async reflectCooperationIssue({ plan, latestGain, performance, episodicMemorySummary }) {
		const content = [
			`Plan: ${plan}`,
			`Latest team score gain: ${latestGain}`,
			`Feedback:\n${performance}`,
			episodicMemorySummary ? `Episodic memory: ${episodicMemorySummary}` : "",
		].filter(Boolean).join("\n");

		return this.#reflectAndRemember(renderTemplate("prompts/reflection/cooperation_issue"), content);
	}

	async #reflectAndRemember(system, user) {
		try {
			const response = await this.#client.chat.completions.create({
				model: this.#model,
				messages: [
					{ role: "system", content: system },
					{ role: "user", content: user },
				],
				temperature: 0.2,
				max_tokens: config.languageModel.reflection.maxTokens,
			});

			const lesson = clip(response.choices[0]?.message.content);
			if (!lesson) return null;
			this.#remember(lesson);
			return lesson;
		} catch (error) {
			reportLanguageModelIssue("Reflection skipped", error);
			return null;
		}
	}

	#remember(lesson) {
		this.#lessons.push({ lesson, timestamp: Date.now() });
		while (this.#lessons.length > config.languageModel.reflection.reflectionLimit) {
			this.#lessons.shift();
		}
	}
}
