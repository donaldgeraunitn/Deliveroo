export const TILE_TYPE = Object.freeze({
	WALL: "0",
	SPAWNER: "1",
	DELIVERY: "2",
	FLOOR: "3",
	CRATE: "5",
	CRATE_OCCUPIED: "5!",
	DIRECTIONAL_LEFT: "\u2190",
	DIRECTIONAL_UP: "\u2191",
	DIRECTIONAL_RIGHT: "\u2192",
	DIRECTIONAL_DOWN: "\u2193",
});

export const DELIVEROO_EVENT = Object.freeze({
	Controller: "controller",
	Configuration: "config",
	Message: "msg",
	Self: "you",
	Map: "map",
	Sensing: "sensing",
});

const ENTRY_RESTRICTIONS = new Map([
	[TILE_TYPE.DIRECTIONAL_LEFT, new Set(["1,0"])],
	[TILE_TYPE.DIRECTIONAL_RIGHT, new Set(["-1,0"])],
	[TILE_TYPE.DIRECTIONAL_UP, new Set(["0,-1"])],
	[TILE_TYPE.DIRECTIONAL_DOWN, new Set(["0,1"])],
]);

export function staticBlocksEntry(tileType, deltaX, deltaY) {
	if (tileType === TILE_TYPE.WALL) return true;
	return ENTRY_RESTRICTIONS.get(tileType)?.has(`${deltaX},${deltaY}`) ?? false;
}
