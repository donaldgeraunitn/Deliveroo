import OpenAI from "openai";
import { config } from "../../config.js";
import { CooperationPlan } from "../../utils/contracts/DecisionContracts.js";
import { buildMissionSystemPrompt, buildMissionUserPrompt, buildCooperationPrompt } from "./Prompts.js";
import { Reflection } from "./Reflection.js";
import { executeToolCall, FOLLOWUP_TOOLS, getTools } from "./Tools.js";
import { reportLanguageModelIssue } from "./LlmDiagnostics.js";

function parseTextToolCall(text) {
	try {
		const candidate = JSON.parse(text);
		if (candidate?.type === "function" && typeof candidate.name === "string") {
			return { name: candidate.name, args: candidate.parameters ?? candidate.arguments ?? {} };
		}
	} catch {
		return null;
	}
	return null;
}

export class LlmClient {
	#client;
	#model;
	#addExternalOption;
	#setCooperationPlan;
	#cooperationChannel;
	#optionRules;
	#requestRendezvousApproval;
	#requestNavigationApproval;
	#openHandoverWindow;
	#startHandover;
	#reflection;
	#lastCooperationReflectionKey = null;

	constructor({
		addExternalOption,
		setCooperationPlan,
		cooperationChannel,
		optionRules,
		requestRendezvousApproval,
		requestNavigationApproval,
		openHandoverWindow,
		startHandover,
	}) {
		this.#client = new OpenAI({
			baseURL: process.env.LLM_BASE_URL,
			apiKey: process.env.LLM_API_KEY || "no-key",
			timeout: config.languageModel.requestTimeoutMilliseconds,
		});
		this.#model = config.languageModel.model;
		this.#addExternalOption = addExternalOption;
		this.#setCooperationPlan = setCooperationPlan;
		this.#cooperationChannel = cooperationChannel;
		this.#optionRules = optionRules;
		this.#requestRendezvousApproval = requestRendezvousApproval;
		this.#requestNavigationApproval = requestNavigationApproval;
		this.#openHandoverWindow = openHandoverWindow;
		this.#startHandover = startHandover;
		this.#reflection = new Reflection({ client: this.#client, model: this.#model });
	}

	async processMessage(senderId, senderName, content, beliefs) {
		const toolContext = this.#createToolContext(senderId, beliefs);
		const messages = [
			{ role: "system", content: buildMissionSystemPrompt() },
			{ role: "user", content: buildMissionUserPrompt({
				senderName,
				senderId,
				content,
				beliefs,
				optionRules: this.#optionRules,
				episodicMemory: this.#formatEpisodicMemory(beliefs),
				reflections: this.#reflection.format(),
			}) },
		];

		await this.#runToolConversation(messages, toolContext);
	}

	async chooseCooperationPlan(reports, geometry, beliefs, missionNote = "", performance = "") {
		await this.#reflectOnPoorCooperation(performance, beliefs);

		const prompt = buildCooperationPrompt(
			reports,
			geometry,
			beliefs,
			this.#optionRules,
			missionNote,
			performance,
			this.#formatEpisodicMemory(beliefs),
			this.#reflection.format(),
		);
		const response = await this.#requestCompletion("Cooperation review skipped", {
			model: this.#model,
			messages: [
				{ role: "system", content: prompt.system },
				{ role: "user", content: prompt.user },
			],
			temperature: 0.1,
		});
		if (!response) return { plan: "NONE" };

		const text = response.choices[0]?.message.content?.trim() ?? "";
		const decision = this.#readPlanDecision(text);
		return decision;
	}

	#createToolContext(senderId, beliefs) {
		return {
			beliefs,
			addExternalOption: this.#addExternalOption,
			setCooperationPlan: this.#setCooperationPlan,
			cooperationChannel: this.#cooperationChannel,
			sourceId: senderId,
			optionRules: this.#optionRules,
			requestRendezvousApproval: this.#requestRendezvousApproval,
			requestNavigationApproval: this.#requestNavigationApproval,
			openHandoverWindow: this.#openHandoverWindow,
			startHandover: this.#startHandover,
		};
	}

	async #runToolConversation(messages, toolContext) {
		for (let hop = 0; hop < config.languageModel.toolHopLimit; hop++) {
			const response = await this.#requestCompletion("Mission LLM skipped", {
				model: this.#model,
				messages,
				tools: getTools(),
				tool_choice: "auto",
				temperature: 0.1,
			});
			if (!response) return;

			const choice = response.choices[0];
			if (!choice) break;

			const toolCalls = choice.message.tool_calls ?? [];
			if (toolCalls.length === 0) {
				const shouldContinue = await this.#handleTextResponse(choice.message.content, messages, toolContext, hop);
				if (shouldContinue) continue;
				break;
			}

			messages.push(choice.message);
			const needsFollowUp = await this.#runToolCalls(toolCalls, messages, toolContext, hop);
			if (!needsFollowUp) break;
		}
	}

	async #handleTextResponse(content, messages, toolContext, hop) {
		const text = content?.trim();
		if (!text) return false;

		const textCall = parseTextToolCall(text);
		if (!textCall) {
			const args = { text: text.slice(0, config.languageModel.replyCharacterLimit) };
			const result = await executeToolCall("reply", args, toolContext);
			await this.#rememberToolOutcome("reply", args, result, toolContext.beliefs);
			return false;
		}

		const result = await executeToolCall(textCall.name, textCall.args, toolContext);
		await this.#rememberToolOutcome(textCall.name, textCall.args, result, toolContext.beliefs);
		if (!FOLLOWUP_TOOLS.has(textCall.name)) return false;

		messages.push({ role: "assistant", content: text });
		messages.push({ role: "user", content: `Tool result: ${result}` });
		return true;
	}

	async #runToolCalls(toolCalls, messages, toolContext, hop) {
		let needsFollowUp = false;

		for (const call of toolCalls) {
			if (call.type !== "function") continue;
			const args = parseToolArguments(call.function.arguments);
			const result = await executeToolCall(call.function.name, args, toolContext);
			await this.#rememberToolOutcome(call.function.name, args, result, toolContext.beliefs);
			messages.push({ role: "tool", tool_call_id: call.id, content: result });
			if (FOLLOWUP_TOOLS.has(call.function.name)) needsFollowUp = true;
		}

		return needsFollowUp;
	}

	async #rememberToolOutcome(toolName, args, result, beliefs) {
		const error = readToolError(result);
		if (!error) return;

		const target = readToolTarget(args);
		if (target) {
			beliefs.episodicMemory.rememberFailedTarget({
				optionType: optionTypeForTool(toolName),
				target,
				reason: error,
				source: toolName,
			});
		}

		await this.#reflection.reflectToolFailure({
			toolName,
			args,
			result,
			episodicMemorySummary: this.#formatEpisodicMemory(beliefs),
		});
	}

	async rememberTaskFailure(failure, beliefs) {
		await this.#reflection.reflectTaskFailure({
			failure,
			episodicMemorySummary: this.#formatEpisodicMemory(beliefs),
		});
	}

	async #reflectOnPoorCooperation(performance, beliefs) {
		const signal = this.#readPoorCooperationSignal(performance);
		if (!signal) return;

		await this.#reflection.reflectCooperationIssue({
			plan: signal.plan,
			latestGain: signal.latestGain,
			performance,
			episodicMemorySummary: this.#formatEpisodicMemory(beliefs),
		});
	}

	#formatEpisodicMemory(beliefs) {
		return beliefs.episodicMemory.format(beliefs);
	}

	#readPoorCooperationSignal(performance) {
		const currentMatch = performance.match(/^Current:\s*(.+)$/m);
		const plan = currentMatch?.[1]?.trim();
		if (!plan || plan === "none") return null;

		const escaped = plan.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		const lineMatch = performance.match(new RegExp(`^${escaped}:.*latest\\s+(-?\\d+(?:\\.\\d+)?)\\)`, "m"));
		if (!lineMatch) return null;

		const latestGain = Number(lineMatch[1]);
		if (latestGain > config.languageModel.reflection.poorCooperationGainThreshold) return null;

		const key = `${plan}:${latestGain}`;
		if (key === this.#lastCooperationReflectionKey) return null;
		this.#lastCooperationReflectionKey = key;

		return { plan, latestGain, key };
	}

	#readPlanDecision(text) {
		const match = text.match(/\{[\s\S]*?\}/);
		if (!match) {
			return { plan: "NONE" };
		}

		try {
			const payload = JSON.parse(match[0]);
			const knownPlans = [...Object.values(CooperationPlan), "NONE"];
			const plan = typeof payload.plan === "string" && knownPlans.includes(payload.plan)
				? payload.plan
				: "NONE";
			const bonus = typeof payload.bonus === "number" ? Math.round(payload.bonus) : undefined;
			return bonus === undefined ? { plan } : { plan, bonus };
		} catch {
			return { plan: "NONE" };
		}
	}

	async #requestCompletion(context, request) {
		try {
			return await this.#client.chat.completions.create(request);
		} catch (error) {
			reportLanguageModelIssue(context, error);
			return null;
		}
	}
}

function parseToolArguments(rawArguments) {
	try {
		return JSON.parse(rawArguments);
	} catch {
		return {};
	}
}

function readToolError(result) {
	if (typeof result !== "string") return null;
	const text = result.trim();
	if (text.toLowerCase().startsWith("error")) return text;

	try {
		const payload = JSON.parse(text);
		return typeof payload?.error === "string" ? payload.error : null;
	} catch {
		return null;
	}
}

function readToolTarget(args) {
	if (!args || typeof args !== "object") return null;
	const x = args.targetX ?? args.centerX ?? args.tileX ?? args.meetingX;
	const y = args.targetY ?? args.centerY ?? args.tileY ?? args.meetingY;
	return Number.isInteger(x) && Number.isInteger(y) ? { x, y } : null;
}

function optionTypeForTool(toolName) {
	switch (toolName) {
		case "deliver_at":
			return "DROP_AT_DELIVERY";
		case "pickup_at":
			return "COLLECT_PARCEL";
		case "navigate_to":
		case "assign_navigation":
			return "MOVE_TO_TILE";
		case "arrange_meeting":
		case "assign_role":
			return "WAIT_ON_TILE";
		default:
			return undefined;
	}
}
