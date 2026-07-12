import { entityOccupiesTile, isBetweenTiles, predictOpponentNextPosition } from "../../../../utils/Utils.js";
import { State } from "../State.js";
import { config } from "../../../../config.js";

export class Agents {
	#me = null;
	#teammates = new State();
	#opponents = new State({ acceptIntermediatePositions: true });
	#episodicMemory;
	#teammateIds;
	#playerSettings = null;

	constructor(episodicMemory, teammateIds = new Set()) {
		this.#episodicMemory = episodicMemory;
		this.#teammateIds = teammateIds;
	}

	setSettings(settings) {
		this.#playerSettings = settings;
	}

	getSettings() {
		return this.#playerSettings;
	}

	update(sensedAgents, sensedPositions = []) {
		if (Array.isArray(sensedAgents)) {
			this.updateOtherAgents(sensedAgents, sensedPositions);
			return;
		}
		this.#updateSelf(sensedAgents);
	}

	#updateSelf(sensedMe) {
		if (isBetweenTiles(sensedMe)) return;

		this.#me = {
			id: sensedMe.id,
			name: sensedMe.name,
			teamName: sensedMe.teamName,
			score: sensedMe.score,
			penalty: sensedMe.penalty,
			lastPosition: { x: sensedMe.x, y: sensedMe.y },
		};
	}

	updateMyPosition(position) {
		if (!this.#me) return;
		this.#me = {
			...this.#me,
			lastPosition: { x: position.x, y: position.y },
		};
	}

	updateOtherAgents(sensedAgents, sensedPositions) {
		const observedAt = Date.now();
		sensedAgents.forEach(agent => {
			const collection = this.#teammateIds.has(agent.id) ? this.#teammates : this.#opponents;
			const previous = collection.values().find(snapshot => snapshot.id === agent.id);
			const agentSnapshot = {
				id: agent.id,
				name: agent.name ?? previous?.name,
				teamName: agent.teamName ?? previous?.teamName ?? "",
				score: agent.score ?? previous?.score ?? 0,
				penalty: agent.penalty ?? previous?.penalty ?? 0,
				lastPosition: (agent.x != null && agent.y != null) ? { x: agent.x, y: agent.y } : null,
			};

			if (this.#teammateIds.has(agent.id)) {
				collection.record(agent.id, agentSnapshot, observedAt);
			} else {
				collection.record(agent.id, agentSnapshot, observedAt);
				this.#episodicMemory.rememberOpponent(agentSnapshot, observedAt);
			}
		});

		this.#opponents.clearMissingAt(sensedAgents, sensedPositions, observedAt);
		this.#teammates.clearMissingAt(sensedAgents, sensedPositions, observedAt);
	}

	getCurrentMe() {
		return this.#me;
	}

	getCurrentPosition() {
		return this.#me?.lastPosition ?? null;
	}

	getObservationDistance() {
		return this.#playerSettings?.observation_distance ?? null;
	}

	getTeammateIds() {
		return this.#teammateIds;
	}

	getCurrentTeammates() {
		return this.#teammates.values();
	}

	getRecentlyLocatedTeammates(now = Date.now()) {
		return this.getCurrentTeammates().filter(teammate => {
			const lastSeen = this.#teammates.observedAt(teammate.id);
			return teammate.lastPosition !== null
				&& lastSeen !== undefined
				&& now - lastSeen <= config.beliefs.agents.positionStaleAfterMilliseconds;
		});
	}

	getCurrentOpponents() {
		return this.#opponents.values();
	}

	isNextBlockedByAgents(nextTile, isWalkable) {
		const now = Date.now();

		const recentlySeenAgents = (list, tracker) =>
			list.filter(agent => {
				const lastSeen = tracker.observedAt(agent.id);
				return lastSeen !== undefined && (now - lastSeen) <= config.beliefs.agents.positionStaleAfterMilliseconds;
			});

		const checkAgent = (agent) => {
			if (entityOccupiesTile(agent, nextTile)) return true;
			const history = this.#episodicMemory.getOpponentHistoryForBdi(agent.id, now);
			const predicted = predictOpponentNextPosition(agent, history, isWalkable);
			return (
				predicted !== null &&
				predicted.confidence >= config.beliefs.opponents.blockingConfidenceThreshold &&
				predicted.position.x === nextTile.x &&
				predicted.position.y === nextTile.y
			);
		};

		for (const agent of recentlySeenAgents(this.getCurrentOpponents(), this.#opponents)) {
			if (checkAgent(agent)) return true;
		}

		const myId = this.getCurrentMe()?.id;
		for (const agent of this.getCurrentTeammates()) {
			if (myId !== undefined && myId > agent.id) continue;
			if (checkAgent(agent)) return true;
		}

		return false;
	}

	isTileOccupiedByHigherPriorityTeammate(tile) {
		const myId = this.getCurrentMe()?.id;
		if (myId === undefined) return false;
		return this.getCurrentTeammates().some(teammate => myId > teammate.id && entityOccupiesTile(teammate, tile));
	}

}
