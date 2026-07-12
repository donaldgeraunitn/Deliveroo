import { CARDINAL_STEPS, gridDistance, tileKey } from "../../../../utils/Utils.js";
import { buildMoveSteps } from "../utils/MovementSteps.js";

export function AStar(origin, destination, canMove, movementCost = () => 1) {
	const frontier = [{ position: origin, priority: 0 }];
	const predecessor = new Map();
	const knownCost = new Map([[tileKey(origin), 0]]);

	while (frontier.length > 0) {
		const current = takeBestCandidate(frontier);
		if (sameTile(current, destination)) return traceRoute(origin, destination, predecessor);

		for (const offset of CARDINAL_STEPS) {
			const next = { x: current.x + offset.x, y: current.y + offset.y };
			if (!canMove(current, next)) continue;

			const nextKey = tileKey(next);
			const routeCost = knownCost.get(tileKey(current)) + movementCost(current, next);
			if (routeCost >= (knownCost.get(nextKey) ?? Infinity)) continue;

			knownCost.set(nextKey, routeCost);
			predecessor.set(nextKey, current);
			queueCandidate(frontier, next, routeCost + gridDistance(next, destination));
		}
	}

	return null;
}

export function findMoveSteps(beliefs, from, to, forbiddenTile = null) {
	const route = AStar(
		from,
		to,
		(current, next) => !sameTile(next, forbiddenTile) && beliefs.map.isWalkable(current, next),
		(_current, next) => 1 + (beliefs.reservations?.getTileConflictCost(next) ?? 0),
	);
	return route ? buildMoveSteps(from, route) : null;
}

function takeBestCandidate(frontier) {
	let bestIndex = 0;
	for (let index = 1; index < frontier.length; index++) {
		if (frontier[index].priority < frontier[bestIndex].priority) bestIndex = index;
	}
	return frontier.splice(bestIndex, 1)[0].position;
}

function queueCandidate(frontier, position, priority) {
	const existing = frontier.find(candidate => sameTile(candidate.position, position));
	if (existing) existing.priority = priority;
	else frontier.push({ position, priority });
}

function traceRoute(origin, destination, predecessor) {
	const reversed = [];
	let cursor = destination;
	while (!sameTile(cursor, origin)) {
		reversed.push(cursor);
		cursor = predecessor.get(tileKey(cursor));
		if (!cursor) return null;
	}
	return reversed.reverse();
}

function sameTile(first, second) {
	return Boolean(first && second && first.x === second.x && first.y === second.y);
}
