import { config } from "../../../../config.js";
import { tileKey } from "../../../../utils/Utils.js";

export class CollisionHandler {
	#beliefs;
	#createPlan;
	#encounter = null;
	#failedAttempts = 0;

	constructor(createPlan, beliefs) {
		this.#createPlan = createPlan;
		this.#beliefs = beliefs;
	}

	reset() {
		this.#encounter = null;
		this.#failedAttempts = 0;
	}

	handleBlockedStep(tile, now = Date.now()) {
		const key = tileKey(tile);
		if (this.#encounter?.key === key) {
			this.#failedAttempts += 1;
		}
		else {
			this.#encounter = {
				key,
				waitUntil: now + randomWaitDuration(),
			};
		}
		return this.#blockingDecision(now);
	}

	handleMoveFailure(tile, now = Date.now()) {
		this.#failedAttempts += 1;
		if (this.#failedAttempts > config.planning.collision.invalidationRetryLimit) {
			return invalidationBlock();
		}
		return this.handleBlockedStep(tile, now);
	}

	buildDetour(plan, from, blockedTile) {
		if (!supportsRouteRecovery(plan.target)) return null;
		const candidate = this.#createPlan(from, plan.target, blockedTile);
		if (!candidate) return null;
		const remainingLength = plan.steps.length - plan.cursor;
		if (candidate.steps.length > remainingLength + config.planning.collision.detourLimitSteps) return null;

		this.#beliefs.map.markBlocked(
			blockedTile,
			config.planning.collision.blockAfterWaitExpirationMilliseconds,
		);
		this.reset();
		return candidate.steps;
	}

	rebuildAfterBlock(plan, from, blockedTile, duration) {
		if (!supportsRouteRecovery(plan.target)) return null;
		this.#beliefs.map.markBlocked(blockedTile, duration);
		this.reset();
		return this.#createPlan(from, plan.target)?.steps ?? null;
	}

	#blockingDecision(now) {
		if (this.#failedAttempts > config.planning.collision.invalidationRetryLimit) {
			return invalidationBlock();
		}
		if (now < this.#encounter.waitUntil) return { kind: "wait" };
		return {
			kind: "block",
			duration: config.planning.collision.blockAfterWaitExpirationMilliseconds,
		};
	}
}

function supportsRouteRecovery(intention) {
	return intention?.type === "COLLECT_PARCEL" || intention?.type === "DROP_AT_DELIVERY";
}

function invalidationBlock() {
	return {
		kind: "block",
		duration: config.planning.collision.blockAfterInvalidationMilliseconds,
	};
}

function randomWaitDuration() {
	const minimum = config.planning.collision.waitMinimumMilliseconds;
	const maximum = config.planning.collision.waitMaximumMilliseconds;
	if (maximum <= minimum) return minimum;
	return Math.floor(Math.random() * (maximum - minimum + 1)) + minimum;
}
