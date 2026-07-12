import { config } from "../../config.js";
import { readNavigationDirective, readRendezvousDirective } from "../../utils/contracts/CooperationDirectives.js";
import { CooperationEvent } from "../../utils/contracts/CooperationEvents.js";
import { createAgreementId } from "./Messages.js";
import { createHoldOptions } from "../bdi/options/OptionGenerator.js";

export class CooperationManager {
	#beliefs;
	#cooperationChannel;
	#messages;
	#registerExternalOption;

	constructor(beliefs, cooperationChannel, messages, registerExternalOption) {
		this.#beliefs = beliefs;
		this.#cooperationChannel = cooperationChannel;
		this.#messages = messages;
		this.#registerExternalOption = registerExternalOption;
	}

	async requestHandoverApproval(teammateId, meeting, receiverApproach, applyLocally) {
		const agreementId = createAgreementId("handover");
		const invitation = this.#includeAgreementId(agreementId, meeting);
		const confirmation = this.#includeAgreementId(agreementId, { ...meeting, ...receiverApproach });

		return this.#requestApproval({
			title: "Handover",
			agreementId,
			participants: [teammateId],
			events: {
				invitation: CooperationEvent.HandoverInvitation,
				confirmation: CooperationEvent.HandoverConfirmation,
				cancellation: CooperationEvent.HandoverCancellation,
			},
			invitation,
			confirmation,
			onApproved: applyLocally,
		});
	}

	async requestNavigationApproval(teammateId, rawRequest) {
		const request = readNavigationDirective(rawRequest);
		if ("error" in request) return JSON.stringify(request);
		if (!this.#beliefs.map.checkMapBounds(request.targetX, request.targetY)) return JSON.stringify({ error: "Coordinates out of map bounds" });
		if (!this.#beliefs.agents.getTeammateIds().has(teammateId)) return JSON.stringify({ error: `Agent ${teammateId} is not a known teammate` });

		const agreementId = createAgreementId("navigation");
		const invitation = this.#includeAgreementId(agreementId, request);

		return this.#requestApproval({
			title: "Navigation",
			agreementId,
			participants: [teammateId],
			events: {
				invitation: CooperationEvent.NavigationInvitation,
				confirmation: CooperationEvent.NavigationConfirmation,
				cancellation: CooperationEvent.NavigationCancellation,
			},
			invitation,
			onApproved: () => {},
		});
	}

	async requestRendezvousApproval(rawRequest) {
		const request = readRendezvousDirective(rawRequest);
		if ("error" in request) return JSON.stringify(request);
		if (!this.#beliefs.map.checkMapBounds(request.centerX, request.centerY)) return JSON.stringify({ error: "Coordinates out of map bounds" });

		const origin = this.#beliefs.agents.getCurrentPosition();
		if (!origin) return JSON.stringify({ error: "Agent position not yet known" });

		const agreementId = createAgreementId("rendezvous");
		const center = { x: request.centerX, y: request.centerY };
		const rendezvousTiles = this.#beliefs.map.allRendezvousTiles(origin, center.x, center.y, request.radius);
		const localOptions = createHoldOptions(rendezvousTiles, request.priority, {
			releaseZone: { center, maxDistance: request.radius },
			rendezvousId: agreementId,
			sourceId: "cooperation",
		});

		if (localOptions.length === 0) return JSON.stringify({ error: "No reachable tile within rendezvous zone for self" });

		return this.#requestApproval({
			title: "Rendezvous",
			agreementId,
			events: {
				invitation: CooperationEvent.RendezvousInvitation,
				confirmation: CooperationEvent.RendezvousConfirmation,
				cancellation: CooperationEvent.RendezvousCancellation,
			},
			invitation: this.#includeAgreementId(agreementId, request),
			onApproved: () => this.#registerOptions(localOptions),
		});
	}

	async #requestApproval(agreement) {
		const participants = agreement.participants ?? [...this.#beliefs.agents.getTeammateIds()];

		if (participants.length === 0) {
			agreement.onApproved();
			return JSON.stringify({ ok: true });
		}

		const requestedAt = Date.now();
		await this.#sendToParticipants(participants, agreement.events.invitation, agreement.invitation);
		await this.#waitForResponses();

		if (this.#messages.hasUnanimousApproval(participants, agreement.agreementId, requestedAt)) {
			await this.#confirmAgreement(participants, agreement);
			return JSON.stringify({ ok: true });
		}

		await this.#cancelAgreement(participants, agreement);
		return JSON.stringify({ ok: false, reason: `${agreement.title} rejected because teammate approval was incomplete` });
	}

	async #confirmAgreement(participants, agreement) {
		await this.#sendToParticipants(
			participants,
			agreement.events.confirmation,
			agreement.confirmation ?? agreement.invitation,
		);
		agreement.onApproved();
	}

	async #cancelAgreement(participants, agreement) {
		await this.#sendToParticipants(participants, agreement.events.cancellation, { agreementId: agreement.agreementId });
	}

	async #sendToParticipants(participants, event, payload) {
		for (const agentId of participants) {
			await this.#cooperationChannel.deliver(agentId, event, payload);
		}
	}

	async #waitForResponses() {
		await new Promise(resolve => setTimeout(resolve, config.cooperation.approvalWindowMilliseconds));
	}

	#registerOptions(options) {
		for (const option of options) this.#registerExternalOption(option);
	}

	#includeAgreementId(agreementId, payload) {
		return { agreementId, ...payload };
	}
}
