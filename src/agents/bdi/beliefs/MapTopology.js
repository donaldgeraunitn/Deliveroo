import { TILE_TYPE } from "../../../utils/contracts/WorldState.js";
import { CARDINAL_STEPS, findSafeTiles, gridDistance, tileKey } from "../../../utils/Utils.js";

export function createMapTopology(width, height, serverTiles, canMove) {
	const matrix = Array.from({ length: height }, () => Array(width).fill(TILE_TYPE.WALL));
	const categorized = { spawn: [], delivery: [], crateSpace: [] };

	for (const serverTile of serverTiles) {
		const tile = { x: serverTile.x, y: serverTile.y, type: String(serverTile.type) };
		matrix[tile.y][tile.x] = tile.type;
		if (tile.type === TILE_TYPE.SPAWNER) categorized.spawn.push(tile);
		if (tile.type === TILE_TYPE.DELIVERY) categorized.delivery.push(tile);
		if (tile.type === TILE_TYPE.CRATE || tile.type === TILE_TYPE.CRATE_OCCUPIED) {
			categorized.crateSpace.push(tile);
		}
	}

	const reachable = findSafeTiles(
		width,
		height,
		matrix,
		categorized.delivery,
		categorized.spawn,
		canMove,
	);

	for (const [y, row] of matrix.entries()) {
		for (const [x, type] of row.entries()) {
			if (type !== TILE_TYPE.WALL && !reachable.has(`${x},${y}`)) row[x] = TILE_TYPE.WALL;
		}
	}

	const grid = { width, height, tiles: matrix };
	return {
		grid,
		tilesByPurpose: {
			spawners: categorized.spawn,
			deliveries: categorized.delivery,
			crateSlots: categorized.crateSpace.filter(tile => reachable.has(tileKey(tile))),
		},
		regionsByPurpose: {
			spawners: groupAdjacentTiles(categorized.spawn),
			deliveries: groupAdjacentTiles(categorized.delivery),
		},
		transferAnchor: findSpawnEdge(categorized.spawn, categorized.delivery),
		isNarrowCorridor: isSingleFileMap(grid, canMove),
	};
}

function findSpawnEdge(spawnTiles, deliveryTiles) {
	if (spawnTiles.length === 0 || deliveryTiles.length === 0) return null;
	const deliveryCenter = centroidOf(deliveryTiles);
	return spawnTiles.reduce((closest, tile) =>
		gridDistance(tile, deliveryCenter) < gridDistance(closest, deliveryCenter) ? tile : closest);
}

function isSingleFileMap(map, canMove) {
	for (const [y, row] of map.tiles.entries()) {
		for (const [x, type] of row.entries()) {
			if (type === TILE_TYPE.WALL) continue;
			const origin = { x, y };
			const exits = CARDINAL_STEPS.reduce((count, offset) => {
				const destination = { x: x + offset.x, y: y + offset.y };
				return count + Number(canMove(map.tiles, map.width, map.height, origin, destination));
			}, 0);
			if (exits > 2) return false;
		}
	}
	return true;
}

function groupAdjacentTiles(tiles) {
	const available = new Map(tiles.map(tile => [tileKey(tile), tile]));
	const groups = [];

	while (available.size > 0) {
		const seed = available.values().next().value;
		const pending = [seed];
		const component = [];
		available.delete(tileKey(seed));

		while (pending.length > 0) {
			const current = pending.pop();
			component.push(current);
			for (const offset of CARDINAL_STEPS) {
				const neighbourKey = `${current.x + offset.x},${current.y + offset.y}`;
				const neighbour = available.get(neighbourKey);
				if (!neighbour) continue;
				available.delete(neighbourKey);
				pending.push(neighbour);
			}
		}

		groups.push({ centroid: centroidOf(component), tileCount: component.length });
	}

	return groups;
}

function centroidOf(tiles) {
	const total = tiles.reduce((sum, tile) => ({ x: sum.x + tile.x, y: sum.y + tile.y }), { x: 0, y: 0 });
	return {
		x: Math.round(total.x / tiles.length),
		y: Math.round(total.y / tiles.length),
	};
}
