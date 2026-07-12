import { tileKey } from "../../../../utils/Utils.js";
import { config } from "../../../../config.js";
import { createUtilityContext } from "./UtilityContext.js";
import { Pickup } from "./Pickup.js";
import { Delivery } from "./Delivery.js";
import { Wait } from "./Wait.js";
import { compileOptions } from "../OptionGenerator.js";

function readFiniteNumbers(payload, keys) {
	if (typeof payload !== "object" || payload === null) return null;

	const values = {};
	for (const key of keys) {
		if (!Number.isFinite(payload[key])) return null;
		values[key] = payload[key];
	}
	return values;
}

function bestStandaloneUtility(beliefs, ctx, optionRules) {
	const { selfDistances, opponentDistances, carriedCount, carriedValue } = ctx;
	const measures = {
		COLLECT_PARCEL: option =>
			Pickup.measure(option, beliefs, selfDistances, opponentDistances, optionRules, carriedValue, carriedCount),
		DROP_AT_DELIVERY: option =>
			Delivery.measure(option, beliefs, selfDistances, optionRules, carriedValue, carriedCount),
	};

	let best = 0;
	for (const [type, options] of compileOptions(beliefs)) {
		const measure = measures[type];
		if (!measure) continue;
		for (const option of options) best = Math.max(best, measure(option));
	}
	return best;
}

function remainingValueAfterWait(ctx, beliefs, waitMilliseconds) {
	const decayInterval = beliefs.parcels.getSettings()?.reward_decay_interval ?? 0;
	if (ctx.carriedCount === 0 || decayInterval <= 0) return ctx.carriedValue;

	const lostReward = ctx.carriedCount * Math.floor(waitMilliseconds / decayInterval);
	return ctx.carriedValue - Math.min(ctx.carriedValue, lostReward);
}

function holdUtilityAtTile(tile, zone, priority, ctx, beliefs) {
	const key = tileKey(tile);
	const arrivalSteps = [
		ctx.selfDistances.get(key) ?? Infinity,
		...ctx.teammateDistances.map(distances => distances.get(key) ?? Infinity),
	];
	const meetingSteps = Math.max(...arrivalSteps);

	const movementDuration = beliefs.agents.getSettings()?.movement_duration ?? 500;
	const waitMilliseconds = Number.isFinite(meetingSteps) ? meetingSteps * movementDuration : 0;

	const holdOption = {
		type: "WAIT_ON_TILE",
		target: tile,
		sourceId: "cooperation_approval",
		reward: priority,
		releaseZone: zone,
	};
	return Wait.measure(holdOption, ctx.selfDistances, remainingValueAfterWait(ctx, beliefs, waitMilliseconds));
}

export function shouldApproveRendezvous(beliefs, optionRules, rawPayload) {
	const request = readFiniteNumbers(rawPayload, ["centerX", "centerY", "radius", "priority"]);
	if (!request) return false;

	const ctx = createUtilityContext(beliefs, optionRules);
	if (!ctx) return false;

	const candidateTiles = beliefs.map.allRendezvousTiles(ctx.me.lastPosition, request.centerX, request.centerY, request.radius);
	if (candidateTiles.length === 0) return false;

	const zone = { center: { x: request.centerX, y: request.centerY }, maxDistance: request.radius };
	const bestHoldUtility = candidateTiles.reduce(
		(best, tile) => Math.max(best, holdUtilityAtTile(tile, zone, request.priority, ctx, beliefs)),
		0,
	);

	return bestHoldUtility >= bestStandaloneUtility(beliefs, ctx, optionRules);
}

export function shouldApproveHandover(beliefs, optionRules, rawPayload) {
	const request = readFiniteNumbers(rawPayload, ["meetingX", "meetingY"]);
	if (!request) return false;

	const ctx = createUtilityContext(beliefs, optionRules);
	if (!ctx) return false;

	const reachableTiles = beliefs.map.allRendezvousTiles(
		ctx.me.lastPosition,
		request.meetingX,
		request.meetingY,
		config.cooperation.handoverMeetingSearchRadius,
	);
	return reachableTiles.length > 0;
}

export function shouldApproveNavigation(beliefs, optionRules, rawPayload) {
	const request = readFiniteNumbers(rawPayload, ["targetX", "targetY", "priority"]);
	if (!request) return false;

	const ctx = createUtilityContext(beliefs, optionRules);
	if (!ctx) return false;

	const distance = ctx.selfDistances.get(tileKey({ x: request.targetX, y: request.targetY }));
	if (distance === undefined) return false;

	const navigationUtility = (request.priority + ctx.carriedValue) / (distance + 1);
	return navigationUtility >= bestStandaloneUtility(beliefs, ctx, optionRules);
}
