import { createUtilityContext } from "../options/utility/UtilityContext.js";
import { Pickup } from "../options/utility/Pickup.js";
import { Delivery } from "../options/utility/Delivery.js";
import { Wait } from "../options/utility/Wait.js";
import { Explore } from "../options/utility/Explore.js";
import { tileKey } from "../../../utils/Utils.js";

function getOptions(options, type) {
	return options.get(type) ?? [];
}

function evaluateReachTileUtility(option, selfDistances, carriedValue) {
	const distance = selfDistances.get(tileKey(option.target));
	if (distance === undefined) return 0;
	return (option.reward + carriedValue) / (distance + 1);
}

function pushRankedOption(rankedEntries, beliefs, option, utility, priority, utilityContext, settings) {
	const failurePolicy = beliefs.episodicMemory?.getFailedTargetPolicy(option);
	if (failurePolicy?.excluded) return;

	const responsibilityPolicy = settings.applySpatialResponsibility === false
		? { excluded: false, multiplier: 1 }
		: beliefs.reservations?.getOptionPolicy(option, utilityContext, beliefs);
	if (responsibilityPolicy?.excluded) return;

	rankedEntries.push({
		option,
		utility: utility
			* (failurePolicy?.multiplier ?? 1)
			* (responsibilityPolicy?.multiplier ?? 1),
		priority,
		coordinationReason: responsibilityPolicy?.reason,
	});
}

export function rankOptions(options, beliefs, optionRules, zone = null, previousHoldTarget, settings = {}) {
	const rankedEntries = [];

	const utilityContext = createUtilityContext(beliefs, optionRules);
	if (!utilityContext) return rankedEntries;
	const { selfDistances: distances, opponentDistances, carriedCount, carriedValue } = utilityContext;

	for (const option of getOptions(options, "COLLECT_PARCEL")) {
		pushRankedOption(
			rankedEntries,
			beliefs,
			option,
			Pickup.measure(option, beliefs, distances, opponentDistances, optionRules, carriedValue, carriedCount, zone),
			1,
			utilityContext,
			settings,
		);
	}

	for (const option of getOptions(options, "DROP_AT_DELIVERY")) {
		if (!beliefs.mission.canDeliverWithLoad(carriedCount)) continue;
		pushRankedOption(
			rankedEntries,
			beliefs,
			option,
			Delivery.measure(option, beliefs, distances, optionRules, carriedValue, carriedCount),
			1,
			utilityContext,
			settings,
		);
	}

	for (const option of getOptions(options, "MOVE_TO_TILE")) {
		pushRankedOption(
			rankedEntries,
			beliefs,
			option,
			evaluateReachTileUtility(option, distances, carriedValue),
			1,
			utilityContext,
			settings,
		);
	}

	for (const option of getOptions(options, "WAIT_ON_TILE")) {
		const priority = option.releaseZone ? 2 : 1;
		pushRankedOption(
			rankedEntries,
			beliefs,
			option,
			Wait.measure(option, distances, carriedValue, previousHoldTarget),
			priority,
			utilityContext,
			settings,
		);
	}

	const now = Date.now();
	for (const option of getOptions(options, "SURVEY_SPAWN")) {
		const { utility, priority } = Explore.measure(option, distances, opponentDistances, beliefs, now);
		const explorationMultiplier = beliefs.episodicMemory?.getTeammateExplorationMultiplier(option.target, now) ?? 1;
		pushRankedOption(
			rankedEntries,
			beliefs,
			option,
			utility * explorationMultiplier,
			priority,
			utilityContext,
			settings,
		);
	}

	return rankedEntries.sort((a, b) => b.priority - a.priority || b.utility - a.utility);
}
