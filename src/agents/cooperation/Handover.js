import { config } from "../../config.js";
import { CooperationRole, CooperationPlan } from "../../utils/contracts/DecisionContracts.js";
import { tileKey } from "../../utils/Utils.js";

export function findHandoverApproaches(beliefs, senderPosition, receiverPosition, meetingTile) {
	const meetingKey = tileKey(meetingTile);

	const senderOptions = beliefs.map
		.allRendezvousTiles(senderPosition, meetingTile.x, meetingTile.y, 1)
		.filter(tile => tileKey(tile) !== meetingKey);

	const receiverOptions = beliefs.map
		.allRendezvousTiles(receiverPosition, meetingTile.x, meetingTile.y, 1)
		.filter(tile => tileKey(tile) !== meetingKey);

	if (senderOptions.length === 0 || receiverOptions.length === 0) return null;

	const senderApproach = senderOptions[0];
	const receiverApproach = receiverOptions.find(tile => tileKey(tile) !== tileKey(senderApproach));

	return receiverApproach ? { senderApproach, receiverApproach } : null;
}

function selectHandoverGeometry(beliefs, senderPosition, receiverPosition, center, radius) {
	const candidates = beliefs.map.allRendezvousTiles(senderPosition, center.x, center.y, radius);

	for (const meetingTile of candidates) {
		const approaches = findHandoverApproaches(beliefs, senderPosition, receiverPosition, meetingTile);
		if (approaches) return { meetingTile, ...approaches };
	}

	return null;
}

export class HandoverManager {
	#beliefs;
	#cooperationManager;
	#setCooperationPlan;
	#availableUntil = null;
	#lastAttemptAt = 0;
	#invitationPending = false;

	constructor(beliefs, cooperationManager, setCooperationPlan) {
		this.#beliefs = beliefs;
		this.#cooperationManager = cooperationManager;
		this.#setCooperationPlan = setCooperationPlan;
	}

	openWindow(bonus, durationMilliseconds = 120_000) {
		this.#availableUntil = { bonus, expiresAt: Date.now() + durationMilliseconds };
	}

	closeWindow() {
		this.#availableUntil = null;
	}

	async attempt() {
		await this.#tryStartHandover();
	}

	#isAvailable() {
		if (!this.#availableUntil) return false;
		if (Date.now() <= this.#availableUntil.expiresAt) return true;

		this.#availableUntil = null;
		return false;
	}

	async #tryStartHandover() {
		if (!this.#isAvailable() || this.#invitationPending) return;

		const now = Date.now();
		const cooldownDuration = config.cooperation.handoverInvitationCooldownMilliseconds;
		if (now - this.#lastAttemptAt < cooldownDuration) return;

		const teammateIds = this.#beliefs.agents.getTeammateIds();
		if (teammateIds.size !== 1) return;

		const teammateId = [...teammateIds][0];
		const me = this.#beliefs.agents.getCurrentMe();
		const myPosition = this.#beliefs.agents.getCurrentPosition();
		if (!me || !myPosition) return;

		const carriedParcels = this.#beliefs.parcels.getCarriedByAgent(me.id);
		if (carriedParcels.length === 0) return;

		const teammatePosition = this.#beliefs.agents
			.getCurrentTeammates()
			.find(teammate => teammate.id === teammateId)?.lastPosition ?? null;
		if (!teammatePosition) return;

		const center = {
			x: Math.round((myPosition.x + teammatePosition.x) / 2),
			y: Math.round((myPosition.y + teammatePosition.y) / 2),
		};
		const handover = selectHandoverGeometry(
			this.#beliefs,
			myPosition,
			teammatePosition,
			center,
			config.cooperation.handoverMeetingSearchRadius,
		);
		if (!handover) return;

		const bonus = this.#availableUntil?.bonus ?? 0;
		const carriedValue = carriedParcels.reduce((total, parcel) => total + parcel.reward, 0);
		const priority = Math.max(1, bonus + carriedValue);
		const validForSeconds = 30;

		this.#lastAttemptAt = now;
		this.#invitationPending = true;

		try {
			await this.#cooperationManager.requestHandoverApproval(
				teammateId,
				{ meetingX: handover.meetingTile.x, meetingY: handover.meetingTile.y, priority, validForSeconds },
				{ approachX: handover.receiverApproach.x, approachY: handover.receiverApproach.y },
				() => {
					this.#setCooperationPlan({
						plan: CooperationPlan.ParcelHandover,
						role: CooperationRole.HandoverSender,
						meetTile: handover.meetingTile,
						approachTile: handover.senderApproach,
						maxDistance: config.cooperation.handoverZoneRadius,
						partnerId: teammateId,
						expiresAt: now + validForSeconds * 1_000,
					});
					this.#availableUntil = null;
				},
			);
		}
		finally {
			this.#invitationPending = false;
		}
	}
}
