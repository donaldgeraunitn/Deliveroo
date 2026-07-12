import { DjsConnect } from "@unitn-asa/deliveroo-js-sdk";
import { config } from "../config.js";
import { TILE_TYPE } from "./contracts/WorldState.js";

export function connectToDeliverooServer(token) {
	const socket = DjsConnect(process.env.HOST, token ?? process.env.TOKEN);

	socket.once("connect", () => console.log(`Connected to ${process.env.HOST}`));
	socket.once("connect_error", error => {
		console.error("Unable to reach the Deliveroo server:", error?.message ?? error);
		process.exit(1);
	});

	return socket;
}

export function parseClockInterval(clockEvent) {
	if (clockEvent === "infinite") return Number.POSITIVE_INFINITY;
	if (clockEvent === "frame") return 0;

	const seconds = clockEvent.match(/^(\d+)s$/);
	if (!seconds) {
		console.warn(`Unrecognized time interval format: "${clockEvent}". Defaulting to 1 second.`);
		return 1_000;
	}

	return Number(seconds[1]) * 1_000;
}

export function gridDistance(origin, destination) {
	return Math.abs(origin.x - destination.x) + Math.abs(origin.y - destination.y);
}

export function tileKey(tile) {
	return `${tile.x},${tile.y}`;
}

export function isBetweenTiles(position) {
	return !Number.isInteger(position.x) || !Number.isInteger(position.y);
}

export const CARDINAL_STEPS = [
	{ x: 0, y: 1 },
	{ x: 0, y: -1 },
	{ x: -1, y: 0 },
	{ x: 1, y: 0 },
];

export function findSafeTiles(width, height, matrix, deliveryTiles, spawnTiles, isWalkable) {
	const safeTiles = new Set();
	if (deliveryTiles.length === 0 || spawnTiles.length === 0) return safeTiles;

	const visitOrderByTile = new Map();
	const lowestReachableOrderByTile = new Map();
	const componentByTile = new Map();
	const activeTiles = new Set();
	const pathStack = [];

	let nextVisitOrder = 0;
	let nextComponentId = 0;

	const isInsideMap = (tile) => tile.x >= 0 && tile.x < width && tile.y >= 0 && tile.y < height;
	const isOpenTile = (tile) => isInsideMap(tile) && matrix[tile.y][tile.x] !== TILE_TYPE.WALL;

	const reachableNeighbours = (tile) => CARDINAL_STEPS
		.map(delta => ({ x: tile.x + delta.x, y: tile.y + delta.y }))
		.filter(neighbour =>
			isOpenTile(neighbour) &&
			isWalkable(matrix, width, height, tile, neighbour)
		);

	const closeComponentAt = (rootKey) => {
		while (pathStack.length > 0) {
			const tile = pathStack.pop();
			const key = tileKey(tile);
			activeTiles.delete(key);
			componentByTile.set(key, nextComponentId);
			if (key === rootKey) break;
		}
		nextComponentId++;
	};

	const visitTile = (tile) => {
		const key = tileKey(tile);

		visitOrderByTile.set(key, nextVisitOrder);
		lowestReachableOrderByTile.set(key, nextVisitOrder);
		nextVisitOrder++;

		pathStack.push(tile);
		activeTiles.add(key);

		for (const neighbour of reachableNeighbours(tile)) {
			const neighbourKey = tileKey(neighbour);

			if (!visitOrderByTile.has(neighbourKey)) {
				visitTile(neighbour);
				const currentLowest = lowestReachableOrderByTile.get(key);
				const neighbourLowest = lowestReachableOrderByTile.get(neighbourKey);
				lowestReachableOrderByTile.set(key, Math.min(currentLowest, neighbourLowest));
				continue;
			}

			if (activeTiles.has(neighbourKey)) {
				const currentLowest = lowestReachableOrderByTile.get(key);
				const neighbourOrder = visitOrderByTile.get(neighbourKey);
				lowestReachableOrderByTile.set(key, Math.min(currentLowest, neighbourOrder));
			}
		}

		if (lowestReachableOrderByTile.get(key) === visitOrderByTile.get(key)) {
			closeComponentAt(key);
		}
	};

	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const tile = { x, y };
			const key = tileKey(tile);
			if (!isOpenTile(tile) || visitOrderByTile.has(key)) continue;
			visitTile(tile);
		}
	}

	const deliveryComponents = new Set(
		deliveryTiles
			.map(tile => componentByTile.get(tileKey(tile)))
			.filter(component => component !== undefined)
	);

	const safeComponents = new Set(
		spawnTiles
			.map(tile => componentByTile.get(tileKey(tile)))
			.filter(component => component !== undefined && deliveryComponents.has(component))
	);

	for (const [key, component] of componentByTile) {
		if (safeComponents.has(component)) safeTiles.add(key);
	}

	return safeTiles;
}

export function predictOpponentNextPosition(opponent, history, isWalkable) {
	if (!opponent.lastPosition) return null;

	const currentPosition = opponent.lastPosition;
	if (!Number.isInteger(currentPosition.x) || !Number.isInteger(currentPosition.y)) {
		const hasFractionalX = !Number.isInteger(currentPosition.x);
		const hasFractionalY = !Number.isInteger(currentPosition.y);

		if (hasFractionalX && hasFractionalY) return null;

		if (hasFractionalX) {
			const projectedX = projectFractionalCoordinate(currentPosition.x);
			if (!projectedX) return null;
			return { position: { x: projectedX, y: currentPosition.y }, confidence: 1.0 };
		}

		const projectedY = projectFractionalCoordinate(currentPosition.y);
		if (!projectedY || !Number.isInteger(currentPosition.x)) return null;
		return { position: { x: currentPosition.x, y: projectedY }, confidence: 1.0 };
	}

	if (history.length < 5) return null;

	const observedPositions = history.map(observation => observation.value.lastPosition);
	const predictedPositions = new Map();
	let fallbackNextPosition = { x: currentPosition.x, y: currentPosition.y };
	let validTransitionCount = 0;

	for (let i = 0; i < observedPositions.length - 1; i++) {
		const previousPosition = observedPositions[i];
		const nextObservedPosition = observedPositions[i + 1];
		if (previousPosition === null || nextObservedPosition === null) continue;

		const stepX = nextObservedPosition.x - previousPosition.x;
		const stepY = nextObservedPosition.y - previousPosition.y;
		if (stepX !== 0 && stepY !== 0) continue;

		validTransitionCount++;

		const candidateStep = { x: currentPosition.x + stepX, y: currentPosition.y + stepY };
		if (isWalkable && !isWalkable(currentPosition, candidateStep)) continue;

		const projectedNextPosition = { x: nextObservedPosition.x + stepX, y: nextObservedPosition.y + stepY };
		const key = tileKey(projectedNextPosition);
		const existing = predictedPositions.get(key);
		if (existing) existing.count += 1;
		else predictedPositions.set(key, { position: projectedNextPosition, count: 1 });
		fallbackNextPosition = projectedNextPosition;
	}

	if (validTransitionCount < 5) return null;

	let selectedPosition = { x: currentPosition.x, y: currentPosition.y };
	let highestCount = 0;
	for (const { position, count } of predictedPositions.values()) {
		if (count > highestCount) { selectedPosition = position; highestCount = count; }
	}

	const tiedPredictions = [...predictedPositions.values()].filter(({ count }) => count === highestCount);
	if (tiedPredictions.length > 1) selectedPosition = fallbackNextPosition;

	return { position: selectedPosition, confidence: highestCount / validTransitionCount };
}

function projectFractionalCoordinate(value) {
	const lowerCoordinate = Math.floor(value);
	const upperCoordinate = Math.ceil(value);
	const fractionalPart = value - lowerCoordinate;

	if (fractionalPart >= config.beliefs.opponents.upperTileThreshold) return upperCoordinate;
	if (fractionalPart <= config.beliefs.opponents.lowerTileThreshold) return lowerCoordinate;
	return null;
}

export function entityOccupiesTile(entity, tile) {
	const position = entity.lastPosition;
	if (!position) return false;

	return position.x === tile.x && position.y === tile.y;
}

function closestByGridDistance(origin, candidates) {
	if (candidates.length === 0) return undefined;

	return candidates.reduce((closest, candidate) =>
		gridDistance(origin, candidate) < gridDistance(origin, closest) ? candidate : closest
	);
}

export function createDistanceMap(source, canEnterTile) {
	const distances = new Map();
	const frontier = [source];
	distances.set(tileKey(source), 0);

	while (frontier.length > 0) {
		const currentTile = frontier.shift();
		const currentDistance = distances.get(tileKey(currentTile));

		for (const step of CARDINAL_STEPS) {
			const nextTile = { x: currentTile.x + step.x, y: currentTile.y + step.y };
			const nextKey = tileKey(nextTile);

			if (distances.has(nextKey)) continue;
			if (!canEnterTile(currentTile, nextTile)) continue;

			distances.set(nextKey, currentDistance + 1);
			frontier.push(nextTile);
		}
	}

	return distances;
}

export function calculateOpponentThreatRange(observationDistance, opponentThreatExtra = config.beliefs.opponents.opponentThreatExtra) {
	const extraRange = Math.max(0, opponentThreatExtra ?? 0);
	return Number.isFinite(observationDistance)
		? observationDistance + extraRange
		: Infinity;
}

function findNearestOpponentDistance(opponentDistances) {
	return opponentDistances.reduce((nearestDistance, distance) =>
		Number.isFinite(distance) && distance < nearestDistance ? distance : nearestDistance,
		Infinity);
}

export function calculateOpponentThreat(opponentDistances, opponentThreatRange) {
	if (opponentThreatRange <= 0) return 0;

	const totalThreat = opponentDistances.reduce((sum, distance) => {
		if (!Number.isFinite(distance) || distance >= opponentThreatRange) return sum;
		return sum + Math.max(0, (opponentThreatRange - distance) / opponentThreatRange);
	}, 0);

	return 1 - Math.exp(-totalThreat);
}

export function calculateOpponentSafety(opponentDistances, opponentThreatRange) {
	return 1 - calculateOpponentThreat(opponentDistances, opponentThreatRange);
}

export function hasOpponentPickupAdvantage(opponentDistances, selfDistance, advantageSteps = config.beliefs.opponents.opponentPickupAdvantageSteps) {
	if (!Number.isFinite(selfDistance)) return false;

	const nearestOpponentDistance = findNearestOpponentDistance(opponentDistances);
	if (!Number.isFinite(nearestOpponentDistance)) return false;

	return nearestOpponentDistance + advantageSteps <= selfDistance;
}

export function summarizeMapForCooperation(beliefs) {
	const spawnClusters = beliefs.map.getSpawnClusters();
	const deliveryClusters = beliefs.map.getDeliveryClusters();

	const routeMidpoints = [];
	for (const spawnCluster of spawnClusters) {
		if (deliveryClusters.length === 0) break;

		const closestDelivery = closestByGridDistance(spawnCluster.centroid, deliveryClusters.map(cluster => cluster.centroid));
		if (!closestDelivery) break;

		routeMidpoints.push({
			x: Math.round((spawnCluster.centroid.x + closestDelivery.x) / 2),
			y: Math.round((spawnCluster.centroid.y + closestDelivery.y) / 2),
		});
	}

	const spawnEdge = beliefs.map.getSpawnRegionEdgeTile();
	const singleFile = beliefs.map.isSingleFileCorridor();

	let spawnDeliverySeparation = null;
	if (spawnEdge && deliveryClusters.length > 0) {
		const closestDelivery = closestByGridDistance(spawnEdge, deliveryClusters.map(cluster => cluster.centroid));
		if (closestDelivery) spawnDeliverySeparation = gridDistance(spawnEdge, closestDelivery);
	}

	const totalSpawnTiles = spawnClusters.reduce((total, cluster) => total + cluster.tileCount, 0);

	let spawnRegionDiameter = 0;
	for (let firstIndex = 0; firstIndex < spawnClusters.length; firstIndex++) {
		for (let secondIndex = firstIndex + 1; secondIndex < spawnClusters.length; secondIndex++) {
			const distance = gridDistance(spawnClusters[firstIndex].centroid, spawnClusters[secondIndex].centroid);
			if (distance > spawnRegionDiameter) spawnRegionDiameter = distance;
		}
	}

	return {
		deliveryClusters,
		routeMidpoints,
		singleFile,
		spawnClusters,
		spawnDeliverySeparation,
		spawnEdge,
		spawnRegionDiameter,
		totalSpawnTiles,
	};
}
