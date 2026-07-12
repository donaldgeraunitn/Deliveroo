import { createDistanceMap, hasOpponentPickupAdvantage as hasSharedOpponentPickupAdvantage, tileKey } from "../../../../utils/Utils.js";

export function createUtilityContext(beliefs, optionRules) {
	const me = beliefs.agents.getCurrentMe();
	if (!me?.lastPosition || !beliefs.map.getMap()) return null;

	const distancesFrom = origin => createDistanceMap(origin, (from, to) => beliefs.map.isWalkable(from, to));

	const teammateDistanceEntries = beliefs.agents.getRecentlyLocatedTeammates().map(teammate => ({
		agentId: teammate.id,
		distances: distancesFrom(teammate.lastPosition),
	}));

	const opponentDistances = beliefs.agents.getCurrentOpponents()
		.map(opponent => opponent.lastPosition)
		.filter(Boolean)
		.map(position => distancesFrom({ x: Math.round(position.x), y: Math.round(position.y) }));

	const carried = beliefs.parcels.getCarriedByAgent(me.id);

	return {
		me: { id: me.id, lastPosition: me.lastPosition },
		selfDistances: distancesFrom(me.lastPosition),
		teammateDistances: teammateDistanceEntries.map(entry => entry.distances),
		teammateDistanceEntries,
		opponentDistances,
		carriedCount: carried.length,
		carriedValue: calculateEffectiveCarriedValue(carried, optionRules),
	};
}

export function calculateLossPerMovement(beliefs) {
	const movementDuration = beliefs.agents.getSettings()?.movement_duration ?? 0;
	const rewardDecayInterval = beliefs.parcels.getSettings()?.reward_decay_interval ?? 0;

	if (movementDuration <= 0 || rewardDecayInterval <= 0) return 0;
	return movementDuration / rewardDecayInterval;
}

function calculateEffectiveCarriedValue(carried, optionRules) {
	let total = 0;
	for (const parcel of carried) {
		const effect = optionRules.getParcelWorthEffect(parcel.reward);
		total += parcel.reward * effect.multiplier + effect.additive;
	}
	return total;
}

export function findNearestDeliveryDistance(from, beliefs) {
	const map = beliefs.map.getMap();
	const deliveryTiles = beliefs.map.getDeliveryTiles();
	if (!map || deliveryTiles.length === 0) return Infinity;

	const distances = createDistanceMap(from, (current, next) => beliefs.map.isWalkable(current, next));
	return deliveryTiles.reduce((bestDistance, tile) => {
		const distance = distances.get(tileKey(tile)) ?? Infinity;
		return Math.min(bestDistance, distance);
	}, Infinity);
}

export function hasOpponentPickupAdvantage(opponentDistances, targetKey, selfDistance) {
	const distancesToTarget = opponentDistances.map(distanceMap => distanceMap.get(targetKey) ?? Infinity);
	return hasSharedOpponentPickupAdvantage(distancesToTarget, selfDistance);
}
