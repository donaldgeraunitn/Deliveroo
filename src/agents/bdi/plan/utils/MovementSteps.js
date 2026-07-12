const DIRECTION_BY_DELTA = new Map([
	["1,0", "right"],
	["-1,0", "left"],
	["0,1", "up"],
	["0,-1", "down"],
]);

export function getMoveDirection(from, to) {
	const key = `${Math.sign(to.x - from.x)},${Math.sign(to.y - from.y)}`;
	return DIRECTION_BY_DELTA.get(key) ?? "down";
}

export function buildMoveSteps(start, path) {
	return path.map((tile, index) => ({
		kind: "move",
		to: tile,
		direction: getMoveDirection(index === 0 ? start : path[index - 1], tile),
	}));
}
