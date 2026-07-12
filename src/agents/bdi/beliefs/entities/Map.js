import { TILE_TYPE, staticBlocksEntry } from "../../../../utils/contracts/WorldState.js";
import { createDistanceMap, gridDistance, tileKey } from "../../../../utils/Utils.js";
import { config } from "../../../../config.js";
import { createMapTopology } from "../MapTopology.js";

const NativeMap = globalThis.Map;

export class Map {
	#topology = null;
	#spawnKnowledge = new NativeMap();
	#temporaryBlocked = new NativeMap();
	#missionAvoided = new NativeMap();
	#crates;

	constructor(crates) {
		this.#crates = crates;
	}

	loadMap(width, height, tiles) {
		this.#topology = createMapTopology(width, height, tiles, Map.isStaticWalkable);
		this.#spawnKnowledge.clear();
		for (const tile of this.#topology.tilesByPurpose.spawners) {
			this.#spawnKnowledge.set(tileKey(tile), { lastObservedAt: undefined, coverageWeight: 0 });
		}
	}

	getMap() {
		return this.#topology?.grid ?? null;
	}

	checkMapBounds(x, y) {
		const grid = this.#topology?.grid;
		const dimensions = grid && { columns: grid.width, rows: grid.height };
		if (!dimensions) return false;
		const withinColumns = x >= 0 && x < dimensions.columns;
		const withinRows = y >= 0 && y < dimensions.rows;
		return withinColumns && withinRows;
	}

	getTileAt(position) {
		const { x, y } = position;
		if (!this.checkMapBounds(x, y)) return null;
		return { x, y, type: this.#topology.grid.tiles[y][x] };
	}

	isWalkable(from, to) {
		if (gridDistance(from, to) !== 1) return false;
		const tile = this.getTileAt(to);
		if (tile === null) return false;
		if (this.#crates.isCrateAt(to)) return false;
		if (this.isBlocked(to)) return false;
		if (this.isAvoided(to)) return false;
		return !staticBlocksEntry(tile.type, to.x - from.x, to.y - from.y);
	}

	static isStaticWalkable(matrix, width, height, from, to) {
		const insideGrid = to.x >= 0 && to.y >= 0 && to.x < width && to.y < height;
		if (!insideGrid) return false;
		const movement = { x: to.x - from.x, y: to.y - from.y };
		return !staticBlocksEntry(matrix[to.y][to.x], movement.x, movement.y);
	}

	getSpawnTiles() {
		return this.#topology?.tilesByPurpose.spawners ?? [];
	}

	update(sensedPositions) {
		const currentTime = Date.now();

			sensedPositions.forEach(position => {
			const tile = this.getTileAt(position);
			if (tile && tile.type === TILE_TYPE.SPAWNER) {
				const key = tileKey(position);
				const knowledge = this.#spawnKnowledge.get(key);
				if (knowledge) this.#spawnKnowledge.set(key, { ...knowledge, lastObservedAt: currentTime });
			}
		});
	}

	getSpawnTileSensingTime(position) {
		return this.#spawnKnowledge.get(tileKey(position))?.lastObservedAt;
	}

	getRecentlyExploredSpawnTiles(durationMilliseconds, now = Date.now()) {
		return this.getSpawnTiles()
			.map(tile => ({
				x: tile.x,
				y: tile.y,
				observedAt: this.#spawnKnowledge.get(tileKey(tile))?.lastObservedAt,
			}))
			.filter(tile => Number.isFinite(tile.observedAt) && now - tile.observedAt <= durationMilliseconds)
			.sort((a, b) => b.observedAt - a.observedAt)
			.map(tile => ({
				x: tile.x,
				y: tile.y,
				observedAt: tile.observedAt,
				observedAgeMilliseconds: now - tile.observedAt,
			}));
	}

	computeClusterWeights(observationDistance) {
		const spawnTiles = this.getSpawnTiles();
		for (const tile of spawnTiles) {
			const weight = spawnTiles.reduce((sum, neighbor) => {
				const distance = gridDistance(tile, neighbor);
				return distance <= observationDistance
					? sum + 1 / (distance + 1)
					: sum;
			}, 0);
			const key = tileKey(tile);
			const knowledge = this.#spawnKnowledge.get(key);
			this.#spawnKnowledge.set(key, { ...knowledge, coverageWeight: weight });
		}
	}

	getSpawnTileClusterWeight(position) {
		return this.#spawnKnowledge.get(tileKey(position))?.coverageWeight ?? 0;
	}

	getSpawnClusters() {
		return this.#topology?.regionsByPurpose.spawners ?? [];
	}

	getDeliveryClusters() {
		return this.#topology?.regionsByPurpose.deliveries ?? [];
	}

	getDeliveryTiles() {
		return this.#topology?.tilesByPurpose.deliveries ?? [];
	}

	getSpawnRegionEdgeTile() {
		return this.#topology?.transferAnchor ?? null;
	}

	isSingleFileCorridor() {
		return this.#topology?.isNarrowCorridor ?? false;
	}

	getCrateSpaceTiles() {
		return this.#topology?.tilesByPurpose.crateSlots ?? [];
	}

	markBlocked(position, blockDuration = config.planning.map.defaultBlockedDurationMilliseconds) {
		this.#temporaryBlocked.set(tileKey(position), Date.now() + blockDuration);
	}

	avoidTile(position, duration = config.missions.avoidTileDurationMilliseconds) {
		this.#missionAvoided.set(tileKey(position), Date.now() + duration);
	}

	isBlocked(position) {
		const key = tileKey(position);
		const expiration = this.#temporaryBlocked.get(key);
		if (expiration === undefined) return false;
		if (Date.now() >= expiration) { this.#temporaryBlocked.delete(key); return false; }
		return true;
	}

	isAvoided(position) {
		const key = tileKey(position);
		const expiration = this.#missionAvoided.get(key);
		if (expiration === undefined) return false;
		if (Date.now() >= expiration) { this.#missionAvoided.delete(key); return false; }
		return true;
	}

	validateTargetTile(x, y) {
		const target = { x, y };
		const grid = this.#topology?.grid;
		const rejectionChecks = [
			[() => !grid, "Map data is not available"],
			[() => !this.checkMapBounds(x, y), "Target is outside the known grid"],
			[() => grid?.tiles[y]?.[x] === TILE_TYPE.WALL, "Target is not a traversable tile"],
			[() => this.isBlocked(target), "Target is temporarily obstructed"],
			[() => this.isAvoided(target), "Target is forbidden by the active mission"],
		];
		return rejectionChecks.find(([reject]) => reject())?.[1] ?? null;
	}

	allRendezvousTiles(from, cx, cy, maxDistance) {
		const grid = this.#topology?.grid;
		if (!grid) return [];
		const { tiles, width, height } = grid;
		const walkable = (a, b) => Map.isStaticWalkable(tiles, width, height, a, b);
		const distances = createDistanceMap(from, walkable);
		const reachableTiles = [];
		for (const [key, distance] of distances) {
			const [x, y] = key.split(",").map(Number);
			if (gridDistance({ x, y }, { x: cx, y: cy }) > maxDistance) continue;
			reachableTiles.push({ position: { x, y }, distance });
		}
		return reachableTiles.sort((a, b) => a.distance - b.distance).map(tile => tile.position);
	}

}
