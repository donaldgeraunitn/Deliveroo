import { findMoveSteps } from "./pathfinder/AStar.js";
import { CollisionHandler } from "./collision/CollisionHandler.js";

const COMPLETION_ACTION = new Map([
	["COLLECT_PARCEL", { kind: "pickup" }],
	["DROP_AT_DELIVERY", { kind: "putdown" }],
]);

export class AStarPlanner {
	#beliefs;
	#recovery;

	constructor(beliefs) {
		this.#beliefs = beliefs;
		this.#recovery = new CollisionHandler(
			(from, intention, forbiddenTile) => this.plan(from, intention, forbiddenTile),
			beliefs,
		);
	}

	plan(origin, intention, forbiddenTile = null) {
		const movement = findMoveSteps(this.#beliefs, origin, intention.target, forbiddenTile);
		if (!movement) return null;
		const completion = COMPLETION_ACTION.get(intention.type);
		const steps = completion ? [...movement, completion] : movement;
		return steps.length === 0 ? null : { source: "pathfinder", target: intention, steps, cursor: 0 };
	}

	nextStep(plan, position) {
		const candidate = plan.steps[plan.cursor];
		if (!candidate || candidate.kind !== "move") return candidate ?? null;

		const occupancy = this.#classifyOccupancy(candidate.to);
		if (occupancy === "clear") return candidate;
		if (occupancy === "yield" || !this.#supportsRecovery(plan.target)) return "wait";

		const detour = this.#recovery.buildDetour(plan, position, candidate.to);
		if (detour) {
			plan.steps.splice(plan.cursor, plan.steps.length - plan.cursor, ...detour);
			return plan.steps[plan.cursor] ?? null;
		}

		const response = this.#recovery.handleBlockedStep(candidate.to);
		if (response.kind === "wait") return "wait";

		const replacement = this.#recovery.rebuildAfterBlock(
			plan,
			position,
			candidate.to,
			response.duration,
		);
		plan.steps = replacement ?? [];
		plan.cursor = 0;
		return plan.steps[plan.cursor] ?? null;
	}

	advance(plan) {
		plan.cursor += 1;
		this.#recovery.reset();
		return plan.cursor === plan.steps.length;
	}

	invalidate(plan) {
		const failed = plan.steps[plan.cursor];
		if (failed?.kind !== "move") return false;
		const response = this.#recovery.handleMoveFailure(failed.to);
		if (response.kind === "block") this.#beliefs.map.markBlocked(failed.to, response.duration);
		this.#recovery.reset();
		return true;
	}

	validate(plan, position) {
		for (const step of plan.steps.slice(plan.cursor)) {
			if (step.kind !== "move") continue;
			if (!this.#beliefs.map.isWalkable(position, step.to)) return false;
			position = step.to;
		}
		return true;
	}

	reset() {
		this.#recovery.reset();
	}

	#classifyOccupancy(tile) {
		const walkable = (from, to) => this.#beliefs.map.isWalkable(from, to);
		if (!this.#beliefs.agents.isNextBlockedByAgents(tile, walkable)) return "clear";
		return this.#beliefs.agents.isTileOccupiedByHigherPriorityTeammate(tile) ? "yield" : "blocked";
	}

	#supportsRecovery(intention) {
		return COMPLETION_ACTION.has(intention?.type);
	}
}
