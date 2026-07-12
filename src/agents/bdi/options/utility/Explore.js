import { calculateOpponentSafety, calculateOpponentThreatRange, tileKey } from "../../../../utils/Utils.js";

export class Explore {
	static measure(option, selfDistances, opponentDistances, beliefs, now) {
		const targetKey = tileKey(option.target);
		const distance = selfDistances.get(targetKey);
		if (distance === undefined) return { utility: 0, priority: 0 };

		const averageParcelValue = getAverageParcelValue(beliefs);
		const spawnPotential = getSpawnPotential(option.target, beliefs);
		const observationNeed = calculateObservationNeed(option.target, beliefs, now);
		const opponentSafety = calculateExploreSafety(targetKey, opponentDistances, beliefs);

		const informationValue = averageParcelValue * spawnPotential * observationNeed;
		const utility = informationValue * opponentSafety / (distance + 1);

		return { utility, priority: 0 };
	}
}

function getAverageParcelValue(beliefs) {
	return beliefs.parcels.getSettings()?.reward_avg ?? 1;
}

function getSpawnPotential(target, beliefs) {
	const spawnPotential = beliefs.map.getSpawnTileClusterWeight(target);
	return spawnPotential > 0 ? spawnPotential : 1;
}

function calculateObservationNeed(target, beliefs, now) {
	const spawnInterval = beliefs.parcels.getSettings()?.parcel_spawn_interval;
	const lastSeen = beliefs.map.getSpawnTileSensingTime(target);
	if (lastSeen === undefined) return 1;
	if (!Number.isFinite(spawnInterval) || spawnInterval <= 0) return 1;

	return Math.min(1, (now - lastSeen) / spawnInterval);
}

function calculateExploreSafety(targetKey, opponentDistances, beliefs) {
	const opponentThreatRange = calculateOpponentThreatRange(beliefs.agents.getObservationDistance());
	const distancesToTarget = opponentDistances.map(distanceMap => distanceMap.get(targetKey) ?? Infinity);
	return calculateOpponentSafety(distancesToTarget, opponentThreatRange);
}
