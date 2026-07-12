import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const templateRoot = dirname(fileURLToPath(import.meta.url));
const templateCache = new Map();

export function renderTemplate(templatePath, values = {}) {
	const cacheKey = join(templateRoot, templatePath);
	if (!templateCache.has(cacheKey)) {
		templateCache.set(cacheKey, readFileSync(`${cacheKey}.txt`, "utf-8"));
	}

	return templateCache.get(cacheKey).replace(/\{\{(\w+)\}\}/g, (_, key) => {
		if (!(key in values)) throw new Error(`Template "${templatePath}.txt" has unknown placeholder: {{${key}}}`);
		return values[key];
	});
}

export function buildMissionSystemPrompt() {
	return renderTemplate("prompts/main/system");
}

export function buildMissionUserPrompt({ senderName, senderId, content, beliefs, optionRules, episodicMemory = "", reflections = "" }) {
	const context = [beliefs.mission.format(), optionRules.format()].filter(Boolean).join("\n");
	const episodicMemoryText = episodicMemory.trim() ? `--- Episodic memory ---\n${episodicMemory.trim()}` : "";
	const reflectionText = reflections.trim() ? `--- Reflections ---\n${reflections.trim()}` : "";
	return renderTemplate("prompts/main/user_message", {
		senderName,
		senderId,
		content,
		context,
		episodicMemory: episodicMemoryText,
		reflections: reflectionText,
	});
}

export function buildCooperationPrompt(reports, geometry, beliefs, optionRules, missionNote = "", performance = "", episodicMemory = "", reflections = "") {
	const me = beliefs.agents.getCurrentMe();
	const myPosition = beliefs.agents.getCurrentPosition();
	const carriedCount = me ? beliefs.parcels.getCarriedByAgent(me.id).length : 0;

	const roster = formatRoster(me?.id ?? "unknown", myPosition, carriedCount, reports);
	const mapSummary = formatMapSummary(geometry);
	const context = [beliefs.mission.format(), optionRules.format()].filter(Boolean).join("\n");
	const missionLine = missionNote.trim() ? `Mission constraint: ${missionNote.trim()}` : "";
	const episodicMemoryText = episodicMemory.trim() ? `--- Episodic memory ---\n${episodicMemory.trim()}` : "";
	const reflectionText = reflections.trim() ? `--- Reflections ---\n${reflections.trim()}` : "";

	return {
		system: renderTemplate("prompts/cooperation/system"),
		user: renderTemplate("prompts/cooperation/user", {
			roster,
			geometry: mapSummary,
			context,
			missionNote: missionLine,
			performance,
			episodicMemory: episodicMemoryText,
			reflections: reflectionText,
		}),
	};
}

function formatRoster(myId, myPosition, carriedCount, reports) {
	const lines = [];
	const myPositionText = myPosition ? `(${myPosition.x},${myPosition.y})` : "unknown";
	lines.push(`Self | id=${myId} | tile=${myPositionText} | load=${carriedCount}`);

	for (const [id, report] of reports) {
		const positionText = report.position ? `(${report.position.x},${report.position.y})` : "unknown";
		const opponentsText = report.opponents.length > 0
			? ` | opponents=${report.opponents.map(opponent => `(${opponent.x},${opponent.y})`).join(",")}`
			: "";
		lines.push(`Partner | id=${id} | tile=${positionText} | load=${report.carriedParcelCount}${opponentsText}`);
	}

	return lines.join("\n");
}

function formatMapSummary(geometry) {
	const lines = [];
	lines.push(`Spawn region: ${geometry.totalSpawnTiles} total tiles, ${geometry.spawnClusters.length} cluster(s), region diameter=${geometry.spawnRegionDiameter} tiles`);
	geometry.spawnClusters.forEach((cluster, index) => {
		lines.push(`  Cluster ${index + 1}: centroid=(${cluster.centroid.x},${cluster.centroid.y}), ${cluster.tileCount} tiles`);
	});

	lines.push(`Delivery zones (${geometry.deliveryClusters.length}):`);
	geometry.deliveryClusters.forEach((cluster, index) => {
		lines.push(`  Zone ${index + 1}: centroid=(${cluster.centroid.x},${cluster.centroid.y}), ${cluster.tileCount} tiles`);
	});

	const midpointText = geometry.routeMidpoints.length > 0
		? geometry.routeMidpoints.map(midpoint => `(${midpoint.x},${midpoint.y})`).join(" ")
		: "none";
	lines.push(`Route midpoints: ${midpointText}`);
	lines.push(`Single-file corridor: ${geometry.singleFile ? "yes (agents cannot pass each other)" : "no"}`);
	lines.push(`Spawn->delivery separation: ${geometry.spawnDeliverySeparation !== null ? `${geometry.spawnDeliverySeparation} tiles` : "unknown"}`);

	return lines.join("\n");
}
