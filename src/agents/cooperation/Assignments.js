import { config } from "../../config.js";
import { CooperationRole, CooperationPlan } from "../../utils/contracts/DecisionContracts.js";
import { CooperationEvent } from "../../utils/contracts/CooperationEvents.js";
import { calculateOpponentThreat, calculateOpponentThreatRange, createDistanceMap, gridDistance, tileKey } from "../../utils/Utils.js";
import { Map as DeliveryMap } from "../bdi/beliefs/entities/Map.js";
import { findHandoverApproaches } from "./Handover.js";

export class Assignments {
	#beliefs;
	#cooperationChannel;
	#setCooperationPlan;
	#openHandoverWindow;
	#closeHandoverWindow;

	constructor(beliefs, cooperationChannel, setCooperationPlan, openHandoverWindow = () => {}, closeHandoverWindow = () => {}) {
		this.#beliefs = beliefs;
		this.#cooperationChannel = cooperationChannel;
		this.#setCooperationPlan = setCooperationPlan;
		this.#openHandoverWindow = openHandoverWindow;
		this.#closeHandoverWindow = closeHandoverWindow;
	}

	async assign(plan, context) {
		if (plan === "NONE") {
			return this.#clearHandoverPlan();
		}

		if (plan === CooperationPlan.ParcelHandover) {
			return this.#openHandoverPlan(context.bonus);
		}

		if (plan !== CooperationPlan.SourceChain) return JSON.stringify({ error: `Unknown plan: ${plan}` });

		this.#closeHandoverWindow();
		await this.#cooperationChannel.announce(CooperationEvent.HandoverAvailability, { available: false });

		const mapSnapshot = this.#beliefs.map.getMap();
		if (!mapSnapshot) return JSON.stringify({ error: "Map not yet loaded" });

		const validForSeconds = this.#cooperationPlanValiditySeconds();
		const roster = this.#createAgentRoster(context.reports, mapSnapshot);
		if (roster.length === 0) return JSON.stringify({ error: "No agents with known positions" });

		return this.#assignSourceChain(roster, validForSeconds, context.geometry, context.bonus);
	}

	async #clearHandoverPlan() {
		this.#closeHandoverWindow();
		await this.#cooperationChannel.announce(CooperationEvent.HandoverAvailability, { available: false });
		return JSON.stringify({ ok: true, plan: "NONE" });
	}

	async #openHandoverPlan(bonus) {
		const validForSeconds = this.#cooperationPlanValiditySeconds();
		this.#openHandoverWindow(bonus, validForSeconds * 1_000);
		await this.#cooperationChannel.announce(CooperationEvent.HandoverAvailability, {
			available: true,
			bonus: bonus ?? null,
			validForSeconds,
		});
		return JSON.stringify({ ok: true, plan: CooperationPlan.ParcelHandover, bonus });
	}

	#cooperationPlanValiditySeconds() {
		return Math.min(120, Math.ceil(config.cooperation.reviewIntervalMilliseconds / 1000) * 2);
	}

	#createAgentRoster(reports, mapSnapshot) {
		const canWalk = (from, to) => DeliveryMap.isStaticWalkable(mapSnapshot.tiles, mapSnapshot.width, mapSnapshot.height, from, to);
		const roster = [];

		const me = this.#beliefs.agents.getCurrentMe();
		const myPosition = this.#beliefs.agents.getCurrentPosition();
		if (me && myPosition) roster.push({ id: me.id, position: myPosition, distances: createDistanceMap(myPosition, canWalk) });

		for (const [id, report] of reports) {
			if (report.position) roster.push({ id, position: report.position, distances: createDistanceMap(report.position, canWalk) });
		}

		return roster;
	}

	#chooseTransferTile(spawnAnchor, reachableOrigin, geometry) {
		if (geometry.deliveryClusters.length === 0) return reachableOrigin;

		const nearestDelivery = geometry.deliveryClusters.reduce((best, cluster) =>
			gridDistance(spawnAnchor, cluster.centroid) < gridDistance(spawnAnchor, best.centroid) ? cluster : best
		).centroid;

		const center = {
			x: Math.round((spawnAnchor.x + nearestDelivery.x) / 2),
			y: Math.round((spawnAnchor.y + nearestDelivery.y) / 2),
		};

		const reachableTiles = this.#beliefs.map.allRendezvousTiles(
			reachableOrigin,
			center.x,
			center.y,
			config.cooperation.handoverMeetingSearchRadius,
		);

		return reachableTiles[0] ?? reachableOrigin;
	}

	async #assignSourceChain(roster, validForSeconds, geometry, bonus) {
		if (roster.length < 2) {
			return JSON.stringify({ ok: true, plan: CooperationPlan.SourceChain, assignments: [] });
		}

		const spawnEdge = geometry.spawnEdge;
		if (!spawnEdge) return JSON.stringify({ error: "No spawn region edge tile for source_chain" });

		const anchors = geometry.spawnClusters.map(cluster => ({
			position: cluster.centroid,
			value: cluster.tileCount - this.#opponentPressure(cluster.centroid),
		}));
		if (anchors.length === 0) return JSON.stringify({ error: "No spawn clusters for source_chain" });

		let sourceMatch = null;
		let bestScore = -Infinity;

		for (const agent of roster) {
			for (const anchor of anchors) {
				const distance = agent.distances.get(tileKey(anchor.position)) ?? Infinity;
				const score = anchor.value - 0.5 * distance;
				if (score > bestScore) {
					bestScore = score;
					sourceMatch = { agentId: agent.id, anchor };
				}
			}
		}

		if (!sourceMatch) return JSON.stringify({ error: "Could not assign source_picker" });

		const deliveryRunner = roster.find(agent => agent.id !== sourceMatch.agentId);
		if (!deliveryRunner) return JSON.stringify({ error: "No remaining agent for delivery_runner" });

		const meetingTile = this.#chooseTransferTile(sourceMatch.anchor.position, spawnEdge, geometry);
		const sourcePicker = roster.find(agent => agent.id === sourceMatch.agentId);
		const approaches = sourcePicker ? findHandoverApproaches(this.#beliefs, sourcePicker.position, deliveryRunner.position, meetingTile) : null;

		const assignments = [];

		assignments.push(await this.#deliverAssignment(sourceMatch.agentId, {
			plan: CooperationPlan.SourceChain,
			role: CooperationRole.SourcePicker,
			partnerId: deliveryRunner.id,
			meetingTile,
			approachTile: approaches?.senderApproach,
			maxDistance: config.cooperation.handoverZoneRadius,
			validForSeconds,
			bonus,
		}));

		assignments.push(await this.#deliverAssignment(deliveryRunner.id, {
			plan: CooperationPlan.SourceChain,
			role: CooperationRole.DeliveryRunner,
			partnerId: sourceMatch.agentId,
			meetingTile,
			approachTile: approaches?.receiverApproach,
			maxDistance: config.cooperation.handoverZoneRadius,
			validForSeconds,
			bonus,
		}));

		return JSON.stringify({ ok: true, plan: CooperationPlan.SourceChain, assignments });
	}

	#opponentPressure(position) {
		const distances = this.#beliefs.agents.getCurrentOpponents()
			.map(opponent => opponent.lastPosition)
			.filter(Boolean)
			.map(opponentPosition => gridDistance(position, opponentPosition));
		return calculateOpponentThreat(
			distances,
			calculateOpponentThreatRange(this.#beliefs.agents.getObservationDistance()),
		);
	}

	async #deliverAssignment(agentId, assignment) {
		const me = this.#beliefs.agents.getCurrentMe();

		if (agentId === me?.id) {
			this.#applyLocalAssignment(assignment);
			return JSON.stringify({ ok: true, agentId, role: assignment.role });
		}

		await this.#cooperationChannel.deliver(agentId, CooperationEvent.CooperationAssignment, this.#createAssignmentMessage(assignment));
		return JSON.stringify({ ok: true, agentId, role: assignment.role });
	}

	#applyLocalAssignment(assignment) {
		this.#setCooperationPlan({
			plan: assignment.plan,
			role: assignment.role,
			meetTile: assignment.meetingTile,
			approachTile: assignment.approachTile,
			maxDistance: assignment.maxDistance,
			bonus: assignment.bonus,
			partnerId: assignment.partnerId,
			expiresAt: Date.now() + assignment.validForSeconds * 1_000,
		});
	}

	#createAssignmentMessage(assignment) {
		return {
			plan: assignment.plan,
			role: assignment.role,
			meetingX: assignment.meetingTile.x,
			meetingY: assignment.meetingTile.y,
			approachX: assignment.approachTile?.x,
			approachY: assignment.approachTile?.y,
			radius: assignment.maxDistance,
			bonus: assignment.bonus,
			partnerId: assignment.partnerId,
			validForSeconds: assignment.validForSeconds,
		};
	}
}
