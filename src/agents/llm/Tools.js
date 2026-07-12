import { config } from "../../config.js";
import { CooperationRole, CooperationPlan, UtilityTarget } from "../../utils/contracts/DecisionContracts.js";
import { CooperationEvent } from "../../utils/contracts/CooperationEvents.js";
import { TILE_TYPE } from "../../utils/contracts/WorldState.js";
import {
	applyCooperationDirective,
	readNavigationDirective,
	readPlanAssignmentDirective,
} from "../../utils/contracts/CooperationDirectives.js";

export const FOLLOWUP_TOOLS = new Set(["calculate"]);

const toolModules = {
	navigate_to: createBroadcastTool({
		event: CooperationEvent.NavigationInstruction,
		definition: {
			type: "function",
			function: {
				name: "navigate_to",
				description: "Register a temporary navigation goal.",
				parameters: createNavigationParameters(),
			},
		},
	}),

	pickup_at: createBroadcastTool({
		event: CooperationEvent.CollectionInstruction,
		definition: {
			type: "function",
			function: {
				name: "pickup_at",
				description: "Navigate to a tile and pick up the parcel located there.",
				parameters: createNavigationParameters(),
			},
		},
	}),

	deliver_at: createBroadcastTool({
		event: CooperationEvent.DeliveryInstruction,
		definition: {
			type: "function",
			function: {
				name: "deliver_at",
				description: "Navigate to the target tile and drop all carried parcels on arrival.",
				parameters: createNavigationParameters(),
			},
		},
	}),

	set_delivery_goal: createBroadcastTool({
		event: CooperationEvent.DeliveryTotalMission,
		definition: {
			type: "function",
			function: {
				name: "set_delivery_goal",
				description: "Track a mission requiring the team to deliver a total number of parcels.",
				parameters: {
					type: "object",
					properties: {
						parcelTotal: { type: "integer", description: "Total number of parcels that must be delivered." },
					},
					required: ["parcelTotal"],
				},
			},
		},
	}),

	set_delivery_load: createBroadcastTool({
		event: CooperationEvent.DeliveryLoadMission,
		definition: {
			type: "function",
			function: {
				name: "set_delivery_load",
				description: "Require delivery only with an exact or minimum carried parcel count.",
				parameters: {
					type: "object",
					properties: {
						count: { type: "integer", description: "Number of carried parcels required before delivery." },
						mode: { type: "string", enum: ["exact", "minimum"], description: "`exact` means deliver only with count parcels; `minimum` means deliver with count or more." },
					},
					required: ["count", "mode"],
				},
			},
		},
	}),

	avoid_tile: createBroadcastTool({
		event: CooperationEvent.ForbiddenTileInstruction,
		definition: {
			type: "function",
			function: {
				name: "avoid_tile",
				description: "Temporarily mark a tile as forbidden for pathfinding.",
				parameters: {
					type: "object",
					properties: {
						tileX: { type: "integer", description: "Horizontal coordinate of the forbidden tile." },
						tileY: { type: "integer", description: "Vertical coordinate of the forbidden tile." },
						durationSeconds: { type: "integer", description: "How long the avoidance constraint lasts. Defaults to the mission setting." },
					},
					required: ["tileX", "tileY"],
				},
			},
		},
	}),

	hold_mission: createBroadcastTool({
		event: CooperationEvent.PauseMission,
		definition: {
			type: "function",
			function: {
				name: "hold_mission",
				description: "Stop movement until an explicit release mission is received.",
				parameters: {
					type: "object",
					properties: {
						reason: { type: "string", description: "Optional short reason for the hold." },
					},
				},
			},
		},
	}),

	release_mission: createBroadcastTool({
		event: CooperationEvent.ContinueMission,
		definition: {
			type: "function",
			function: {
				name: "release_mission",
				description: "Release a previous mission hold so the agent can proceed.",
				parameters: {
					type: "object",
					properties: {},
				},
			},
		},
	}),

	tune_option_utility: createBroadcastTool({
		event: CooperationEvent.UtilityRuleReplacement,
		definition: createUtilityRuleDefinition(),
	}),

	arrange_meeting: {
		definition: {
			type: "function",
			function: {
				name: "arrange_meeting",
				description: "Bring both agents inside a rendezvous radius and wait until both are present.",
				parameters: {
					type: "object",
					properties: {
						centerX: { type: "integer", description: "Horizontal coordinate of the rendezvous centre." },
						centerY: { type: "integer", description: "Vertical coordinate of the rendezvous centre." },
						radius: { type: "integer", description: "Allowed Manhattan radius around the centre, from 0 to 10." },
						priority: { type: "integer", description: "Utility priority assigned to the rendezvous." },
					},
					required: ["centerX", "centerY", "radius", "priority"],
				},
			},
		},
		execute: async (rawArgs, context) => {
			if (!context.requestRendezvousApproval) return JSON.stringify({ error: "rendezvous not available in this mode" });
			return context.requestRendezvousApproval(rawArgs);
		},
	},

	assign_navigation: {
		definition: {
			type: "function",
			function: {
				name: "assign_navigation",
				description: "Send a specific agent, yourself or a known teammate, to a target tile.",
				parameters: {
					type: "object",
					properties: {
						agentId: { type: "string", description: "ID of the agent receiving the navigation assignment." },
						targetX: { type: "integer", description: "Horizontal coordinate of the destination." },
						targetY: { type: "integer", description: "Vertical coordinate of the destination." },
						priority: { type: "integer", description: "Utility priority for the assignment." },
						validForSeconds: { type: "integer", description: "How many seconds this goal stays active, from 5 to 120." },
					},
					required: ["agentId", "targetX", "targetY", "priority", "validForSeconds"],
				},
			},
		},
		execute: executeAssignedNavigation,
	},

	assign_role: {
		definition: {
			type: "function",
			function: {
				name: "assign_role",
				description: "Assign a cooperation role to yourself or a known teammate.",
				parameters: {
					type: "object",
					properties: {
						agentId: { type: "string", description: "ID of the agent receiving the role." },
						plan: { type: "string", enum: Object.values(CooperationPlan), description: "Plan to assign." },
						role: { type: "string", enum: Object.values(CooperationRole), description: "Role for the selected plan." },
						meetingX: { type: "integer", description: "Horizontal coordinate of the shared meeting tile." },
						meetingY: { type: "integer", description: "Vertical coordinate of the shared meeting tile." },
						radius: { type: "integer", description: "Hold radius around the meeting tile, from 0 to 10." },
						validForSeconds: { type: "integer", description: "How long the plan stays active, from 5 to 120." },
						bonus: { type: "integer", description: "Optional delivery bonus for handover decisions." },
						partnerId: { type: "string", description: "Required for source_chain: the teammate paired with this agent." },
						rationale: { type: "string", description: "Optional one-line explanation for logging." },
					},
					required: ["agentId", "plan", "role", "meetingX", "meetingY", "radius", "validForSeconds"],
				},
			},
		},
		execute: executePlanAssignment,
	},

	start_handover: {
		definition: {
			type: "function",
			function: {
				name: "start_handover",
				description: "Immediately trigger a parcel handover invitation using the current carried parcels.",
				parameters: {
					type: "object",
					properties: {
						bonus: { type: "integer", description: "Optional mission bonus that makes the handover more valuable." },
						validForSeconds: { type: "integer", description: "How long handover mode remains active, from 5 to 120 seconds." },
					},
				},
			},
		},
		execute: executeImmediateHandover,
	},

	reply: {
		definition: {
			type: "function",
			function: {
				name: "reply",
				description: "Send a concise text response to the mission operator when no physical action is needed.",
				parameters: {
					type: "object",
					properties: {
						text: { type: "string", description: `The reply text (1-${config.languageModel.replyCharacterLimit} characters).` },
					},
					required: ["text"],
				},
			},
		},
		execute: async (rawArgs, context) => {
			const reply = readReplyRequest(rawArgs);
			if ("error" in reply) return JSON.stringify({ error: reply.error });
			context.cooperationChannel.whisper(context.sourceId, reply.text).catch(() => {});
			return JSON.stringify({ ok: true });
		},
	},

	calculate: {
		definition: {
			type: "function",
			function: {
				name: "calculate",
				description: "Evaluate a mathematical expression and return the numeric result. Use when the sender asks you to compute arithmetic or math.",
				parameters: {
					type: "object",
					properties: {
						expression: { type: "string", description: "A mathematical expression using digits, +, -, *, /, **, %, and parentheses." },
					},
					required: ["expression"],
				},
			},
		},
		execute: async rawArgs => executeCalculation(rawArgs),
	},
};

export function getTools() {
	return Object.values(toolModules).map(module => module.definition);
}

export async function executeToolCall(name, rawArgs, context) {
	const module = toolModules[name];
	if (!module) return JSON.stringify({ error: `Unknown tool: ${name}` });
	return module.execute(rawArgs, context);
}

function createBroadcastTool({ event, definition, payload }) {
	return {
		definition,
		execute: async (rawArgs, context) => {
			const result = applyCooperationDirective(event, rawArgs, context);
			if ("error" in result) return JSON.stringify(result);
			await context.cooperationChannel.announce(event, payload ? payload(rawArgs) : rawArgs);
			return JSON.stringify({ ok: true });
		},
	};
}

function createNavigationParameters() {
	return {
		type: "object",
		properties: {
			targetX: { type: "integer", description: "Horizontal coordinate of the target tile." },
			targetY: { type: "integer", description: "Vertical coordinate of the target tile." },
			priority: { type: "integer", description: "Utility priority for this temporary goal." },
			validForSeconds: { type: "integer", description: "How many seconds this goal stays active, from 5 to 120." },
		},
		required: ["targetX", "targetY", "priority", "validForSeconds"],
	};
}

function createUtilityRuleDefinition() {
	return {
		type: "function",
		function: {
			name: "tune_option_utility",
			description: "Register or replace a persistent utility rule that reweights option utility each deliberation cycle.",
			parameters: {
				type: "object",
				properties: {
					id: { type: "string", description: "Unique identifier for this rule. Re-registering with the same id replaces it." },
					utilityTarget: { type: "string", enum: Object.values(UtilityTarget), description: "Utility dimension changed by this rule." },
					equals: { type: "integer", description: "(carried_load only) Exact carried-parcel count to match." },
					min: { type: "integer", description: "(carried_load only) Minimum carried-parcel count to match." },
					max: { type: "integer", description: "(carried_load only) Maximum carried-parcel count to match." },
					tileX: { type: "integer", description: "(delivery_location only) Horizontal coordinate of the delivery tile." },
					tileY: { type: "integer", description: "(delivery_location only) Vertical coordinate of the delivery tile." },
					minimumParcelWorth: { type: "number", description: "(parcel_worth only) Lowest matching parcel reward." },
					maximumParcelWorth: { type: "number", description: "(parcel_worth only) Highest matching parcel reward." },
					multiplier: { type: "number", description: "Score multiplier. Must be non-negative." },
					additive: { type: "number", description: "Flat additive bonus or penalty applied after the multiplier." },
				},
				required: ["id", "utilityTarget"],
			},
		},
	};
}

async function executeAssignedNavigation(rawArgs, context) {
	const request = readAssignedNavigation(rawArgs);
	if ("error" in request) return JSON.stringify({ error: request.error });

	const { agentId, targetX, targetY, priority, validForSeconds } = request;
	const me = context.beliefs.agents.getCurrentMe();

	if (agentId === me?.id) {
		const result = applyCooperationDirective(CooperationEvent.NavigationInstruction, { targetX, targetY, priority, validForSeconds }, context);
		if ("error" in result) return JSON.stringify(result);
		return JSON.stringify({ ok: true, agentId, target: { x: targetX, y: targetY } });
	}

	const map = context.beliefs.map.getMap();
	if (!map) return JSON.stringify({ error: "Map not yet loaded" });
	if (!context.beliefs.map.checkMapBounds(targetX, targetY)) return JSON.stringify({ error: "Coordinates out of map bounds" });
	if (map.tiles[targetY][targetX] === TILE_TYPE.WALL) return JSON.stringify({ error: "Target tile is a wall" });
	if (!context.beliefs.agents.getTeammateIds().has(agentId)) return JSON.stringify({ error: `Agent ${agentId} is not a known teammate` });
	if (!context.requestNavigationApproval) return JSON.stringify({ error: "navigation approval is unavailable in this context" });

	return context.requestNavigationApproval(agentId, { targetX, targetY, priority, validForSeconds });
}

function readAssignedNavigation(rawArgs) {
	if (typeof rawArgs !== "object" || rawArgs === null) return { error: "args must be an object" };
	if (typeof rawArgs.agentId !== "string" || rawArgs.agentId.trim() === "") return { error: "agentId must be a non-empty string" };

	const request = readNavigationDirective(rawArgs);
	if ("error" in request) return request;

	return { agentId: rawArgs.agentId, ...request };
}

async function executePlanAssignment(rawArgs, context) {
	if (typeof rawArgs !== "object" || rawArgs === null) return JSON.stringify({ error: "args must be an object" });
	const agentId = rawArgs.agentId;
	if (typeof agentId !== "string" || agentId.trim() === "") return JSON.stringify({ error: "agentId must be a non-empty string" });

	const assignment = readPlanAssignmentDirective(rawArgs);
	if ("error" in assignment) return JSON.stringify({ error: assignment.error });

	const payload = {
		plan: assignment.plan,
		role: assignment.role,
		meetingX: assignment.meetingX,
		meetingY: assignment.meetingY,
		radius: assignment.radius,
		validForSeconds: assignment.validForSeconds,
		bonus: assignment.bonus,
		partnerId: assignment.partnerId,
	};

	const me = context.beliefs.agents.getCurrentMe();
	if (agentId === me?.id) {
		const result = applyCooperationDirective(CooperationEvent.CooperationAssignment, payload, context);
		if ("error" in result) return JSON.stringify(result);
	} else {
		if (!context.beliefs.agents.getTeammateIds().has(agentId)) return JSON.stringify({ error: `Agent ${agentId} is not a known teammate` });
		if (!context.beliefs.map.getMap()) return JSON.stringify({ error: "Map not yet loaded" });
		if (!context.beliefs.map.checkMapBounds(assignment.meetingX, assignment.meetingY)) return JSON.stringify({ error: "Coordinates out of map bounds" });
		await context.cooperationChannel.deliver(agentId, CooperationEvent.CooperationAssignment, payload);
	}

	return JSON.stringify({ ok: true, agentId, plan: assignment.plan, role: assignment.role });
}

async function executeImmediateHandover(rawArgs, context) {
	if (typeof rawArgs !== "object" || rawArgs === null) return JSON.stringify({ error: "args must be an object" });
	if (!context.openHandoverWindow || !context.startHandover) return JSON.stringify({ error: "handover not available in this mode" });

	const me = context.beliefs.agents.getCurrentMe();
	const carried = me ? context.beliefs.parcels.getCarriedByAgent(me.id) : [];
	if (carried.length === 0) return JSON.stringify({ error: "Cannot start handover without carried parcels" });

	const bonus = typeof rawArgs.bonus === "number" ? rawArgs.bonus : undefined;
	const validForSeconds = typeof rawArgs.validForSeconds === "number"
		? Math.max(5, Math.min(120, Math.round(rawArgs.validForSeconds)))
		: config.missions.defaultValiditySeconds;

	context.openHandoverWindow(bonus, validForSeconds * 1_000);
	await context.startHandover();
	return JSON.stringify({ ok: true, carried: carried.length, validForSeconds });
}

function readReplyRequest(rawArgs) {
	if (typeof rawArgs !== "object" || rawArgs === null) return { error: "args must be an object" };
	const text = rawArgs.text;
	if (typeof text !== "string" || text.trim().length === 0) return { error: "text must be a non-empty string" };
	if (text.length > config.languageModel.replyCharacterLimit) {
		return { error: `text must be ${config.languageModel.replyCharacterLimit} characters or fewer` };
	}
	return { text };
}

function executeCalculation(rawArgs) {
	const request = readCalculation(rawArgs);
	if ("error" in request) return JSON.stringify({ error: request.error });
	if (!/^[\d\s+\-*/^%().]+$/.test(request.expression)) return JSON.stringify({ error: "Expression contains invalid characters" });

	try {
		const result = Function(`"use strict"; return (${request.expression})`)();
		if (typeof result !== "number" || !Number.isFinite(result)) {
			return JSON.stringify({ error: "Expression did not evaluate to a finite number" });
		}
		return JSON.stringify({ result });
	} catch {
		return JSON.stringify({ error: "Failed to evaluate expression" });
	}
}

function readCalculation(rawArgs) {
	if (typeof rawArgs !== "object" || rawArgs === null) return { error: "args must be an object" };
	const expression = rawArgs.expression;
	if (typeof expression !== "string" || expression.trim().length === 0) {
		return { error: "expression must be a non-empty string" };
	}
	return { expression: expression.trim() };
}
